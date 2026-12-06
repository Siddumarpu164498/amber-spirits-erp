/**
 * Cheques importer. Creates cheques exactly like POST /cheques: always in the initial "received" status
 * (for both received and issued cheques). Clearing, depositing and bouncing have accounting side effects
 * and must go through the Cheques module.
 */
import { query, queryOne } from '../../../db/pool.js';
import { conflict } from '../../../lib/errors.js';
import { round2 } from '../../../lib/paging.js';
import { purchaseBalance, saleBalance } from '../../../services/ledger.service.js';
import { fail, markDuplicate, num, str, usable, type Importer, type WorkRow } from '../excel.importer-kit.js';

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const CHEQUE_NUMBER = /^[0-9]{6,12}$/;
const ACCOUNT_NUMBER = /^[0-9]{6,20}$/;

/** Duplicate key used by the database: unique (branch_id, bank_name, cheque_number). Bank is compared case-insensitively here. */
const chequeKey = (row: WorkRow) => `${str(row, 'cheque_number')}|${str(row, 'bank_name')?.trim().toLowerCase()}`;

export const chequesImporter: Importer = {
  type: 'cheques',
  label: 'Cheques',
  description: 'Cheques received from customers or issued to suppliers, recorded as not yet deposited. A cheque number can appear only once per bank in a branch. Deposit, clear or bounce them in the Cheques module afterwards.',
  branchRequired: true,
  supportsUpdate: false,
  fields: [
    { key: 'cheque_number', label: 'Cheque number', type: 'text', required: true, aliases: ['cheque no', 'chq no', 'cheque', 'chq number', 'instrument no'], maxLength: 12, help: '6-12 digits. Format the column as Text to keep leading zeros.' },
    { key: 'cheque_date', label: 'Cheque date', type: 'date', required: true, aliases: ['date', 'chq date', 'instrument date'] },
    { key: 'bank_name', label: 'Bank name', type: 'text', required: true, aliases: ['bank', 'drawee bank'], maxLength: 120 },
    { key: 'ifsc_code', label: 'IFSC', type: 'text', aliases: ['ifsc code', 'ifsc', 'bank branch', 'branch ifsc'], maxLength: 11 },
    { key: 'amount', label: 'Amount', type: 'number', required: true, min: 0.01, max: 99_999_999, aliases: ['value', 'cheque amount'] },
    {
      key: 'direction', label: 'Direction', type: 'enum', required: true, aliases: ['type', 'in/out', 'received/issued'],
      options: { received: 'received', receive: 'received', incoming: 'received', in: 'received', inward: 'received', issued: 'issued', issue: 'issued', outgoing: 'issued', out: 'issued', outward: 'issued', given: 'issued', paid: 'issued' },
      help: 'received (from a customer) or issued (to a supplier)',
    },
    { key: 'party_name', label: 'Party name', type: 'text', required: true, aliases: ['party', 'from / to', 'received from', 'issued to', 'payee', 'drawer', 'name'], maxLength: 150 },
    { key: 'account_holder', label: 'Account holder', type: 'text', aliases: ['account name', 'holder'], maxLength: 150 },
    { key: 'account_number', label: 'Account number', type: 'text', aliases: ['account no', 'a/c no', 'ac no'], maxLength: 30, help: 'Only the last four digits are stored' },
    { key: 'invoice_number', label: 'Sale invoice', type: 'text', aliases: ['invoice', 'invoice no', 'sale invoice no'], maxLength: 40, help: 'Received cheques only; amount cannot exceed the outstanding balance' },
    { key: 'purchase_number', label: 'Purchase / supplier invoice', type: 'text', aliases: ['purchase', 'po', 'po number', 'supplier invoice'], maxLength: 60, help: 'Issued cheques only; amount cannot exceed the outstanding balance' },
    { key: 'notes', label: 'Notes', type: 'text', aliases: ['remarks', 'narration'], maxLength: 500 },
  ],
  async check(ctx, rows) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      const number = str(row, 'cheque_number');
      if (number && !CHEQUE_NUMBER.test(number)) fail(row, `Cheque number "${number}" must have 6-12 digits (format the column as Text to keep leading zeros)`);
      const bank = str(row, 'bank_name');
      if (bank != null && bank.trim().length < 2) fail(row, 'Bank name is required');
      const ifsc = str(row, 'ifsc_code')?.replace(/\s/g, '').toUpperCase();
      if (ifsc && !IFSC.test(ifsc)) fail(row, `IFSC "${str(row, 'ifsc_code')}" is not valid (e.g. SBIN0001234)`);
      row.meta.ifsc = ifsc || null;
      const account = str(row, 'account_number')?.replace(/\s/g, '');
      if (account && !ACCOUNT_NUMBER.test(account)) fail(row, 'Account number must have 6-20 digits');
      row.meta.accountLast4 = account ? account.slice(-4) : null;
      const party = str(row, 'party_name');
      if (party != null && party.trim().length < 2) fail(row, 'Enter who the cheque is from / to');
      if (str(row, 'invoice_number') && str(row, 'purchase_number')) fail(row, 'Give either a sale invoice or a purchase, not both');
      if (str(row, 'invoice_number') && str(row, 'direction') === 'issued') fail(row, 'Cheques against customer invoices must be received cheques');
      if (str(row, 'purchase_number') && str(row, 'direction') === 'received') fail(row, 'Cheques against supplier bills must be issued cheques');
      if (!number || !bank) continue;
      const key = chequeKey(row);
      if (seen.has(key)) fail(row, `Same cheque number and bank as row ${seen.get(key)}`);
      else seen.set(key, row.rowNumber);
    }

    const invoices = [...new Set(rows.map((r) => str(r, 'invoice_number')?.toUpperCase()).filter(Boolean))] as string[];
    const purchaseRefs = [...new Set(rows.map((r) => str(r, 'purchase_number')?.toUpperCase()).filter(Boolean))] as string[];
    const [existing, sales, purchases] = await Promise.all([
      query<{ number: string; bank: string; direction: string; status: string; amount: number }>(
        `select cheque_number as number, lower(trim(bank_name)) as bank, direction, status, amount from cheques
          where branch_id = $1 and cheque_number = any($2)`,
        [ctx.branchId, rows.map((r) => str(r, 'cheque_number')).filter(Boolean)],
      ),
      invoices.length
        ? query<{ id: string; invoice: string; customer_id: string | null; status: string; balance: number }>(
          `select id, upper(invoice_number) as invoice, customer_id, status, greatest(total_amount - refunded_amount - paid_amount, 0) as balance
             from sales where branch_id = $1 and upper(invoice_number) = any($2)`,
          [ctx.branchId, invoices],
        )
        : [],
      purchaseRefs.length
        ? query<{ id: string; number: string; invoice: string | null; supplier_id: string; status: string; balance: number }>(
          `select id, upper(purchase_number) as number, upper(supplier_invoice) as invoice, supplier_id, status, greatest(total_amount - paid_amount, 0) as balance
             from purchases where branch_id = $1 and (upper(purchase_number) = any($2) or upper(supplier_invoice) = any($2))`,
          [ctx.branchId, purchaseRefs],
        )
        : [],
    ]);

    // Running totals so several cheques in one file cannot together exceed an invoice's outstanding balance.
    const allocated = new Map<string, number>();
    for (const row of rows) {
      if (!usable(row)) continue;
      const amount = num(row, 'amount')!;
      const invoice = str(row, 'invoice_number')?.toUpperCase();
      const purchaseRef = str(row, 'purchase_number')?.toUpperCase();
      if (invoice) {
        const sale = sales.find((s) => s.invoice === invoice);
        if (!sale) { fail(row, `Invoice ${str(row, 'invoice_number')} not found in this branch`); continue; }
        if (sale.status === 'void') { fail(row, `Invoice ${str(row, 'invoice_number')} was cancelled`); continue; }
        const used = allocated.get(sale.id) ?? 0;
        const left = round2(sale.balance - used);
        if (round2(amount) > left) { fail(row, `Only ${left.toFixed(2)} is outstanding on invoice ${str(row, 'invoice_number')}`); continue; }
        allocated.set(sale.id, round2(used + amount));
        row.meta.saleId = sale.id;
        row.meta.customerId = sale.customer_id;
      } else if (purchaseRef) {
        const matches = purchases.filter((p) => p.number === purchaseRef || p.invoice === purchaseRef);
        if (matches.length === 0) { fail(row, `Purchase ${str(row, 'purchase_number')} not found in this branch`); continue; }
        if (matches.length > 1) { fail(row, `Several purchases match ${str(row, 'purchase_number')}; use the purchase number`); continue; }
        const purchase = matches[0]!;
        if (['draft', 'cancelled'].includes(purchase.status)) { fail(row, `Purchase ${str(row, 'purchase_number')} is ${purchase.status}`); continue; }
        const used = allocated.get(purchase.id) ?? 0;
        const left = round2(purchase.balance - used);
        if (round2(amount) > left) { fail(row, `Only ${left.toFixed(2)} is outstanding on purchase ${str(row, 'purchase_number')}`); continue; }
        allocated.set(purchase.id, round2(used + amount));
        row.meta.purchaseId = purchase.id;
        row.meta.supplierId = purchase.supplier_id;
      }
      const match = existing.find((e) => e.number === str(row, 'cheque_number') && e.bank === str(row, 'bank_name')!.trim().toLowerCase());
      if (match) {
        markDuplicate(row, `Cheque #${match.number} from this bank is already recorded (${match.direction} cheque, status ${match.status}, amount ${Number(match.amount).toFixed(2)}); it is skipped`);
      }
    }
  },
  async run(client, ctx, rows) {
    const row = rows[0]!;
    const amount = num(row, 'amount')!;
    const saleId = (row.meta.saleId as string | undefined) ?? null;
    const purchaseId = (row.meta.purchaseId as string | undefined) ?? null;
    // Re-check the balance under a lock, exactly like the create route.
    if (saleId) {
      await client.query(`select 1 from sales where id = $1 for update`, [saleId]);
      const balance = await saleBalance(client, saleId);
      if (round2(amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on invoice ${str(row, 'invoice_number')}`);
    }
    if (purchaseId) {
      await client.query(`select 1 from purchases where id = $1 for update`, [purchaseId]);
      const balance = await purchaseBalance(client, purchaseId);
      if (round2(amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on purchase ${str(row, 'purchase_number')}`);
    }
    const taken = await queryOne(
      `select 1 from cheques where branch_id = $1 and cheque_number = $2 and lower(trim(bank_name)) = lower(trim($3))`,
      [ctx.branchId, str(row, 'cheque_number'), str(row, 'bank_name')], client,
    );
    if (taken) throw conflict('This cheque was recorded after validation; it was not imported again');
    const inserted = await queryOne<{ id: string }>(
      `insert into cheques (branch_id, direction, cheque_number, bank_name, account_holder, account_last4, ifsc_code, amount, cheque_date,
                            party_name, customer_id, supplier_id, sale_id, purchase_id, notes, status, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'received',$16) returning id`,
      [ctx.branchId, str(row, 'direction'), str(row, 'cheque_number'), str(row, 'bank_name')!.trim(), str(row, 'account_holder'),
        row.meta.accountLast4 ?? null, row.meta.ifsc ?? null, amount, str(row, 'cheque_date'), str(row, 'party_name')!.trim(),
        row.meta.customerId ?? null, row.meta.supplierId ?? null, saleId, purchaseId, str(row, 'notes'), ctx.userId],
      client,
    );
    if (!inserted) throw new Error('Cheque insert failed');
    // Same history entry the create route writes (shown on the cheque's timeline).
    await client.query(
      `insert into activity_logs (user_id, branch_id, action, entity_type, entity_id, details) values ($1,$2,'cheque.recorded','cheque',$3,$4)`,
      [ctx.userId, ctx.branchId, inserted.id, JSON.stringify({ number: str(row, 'cheque_number'), amount, direction: str(row, 'direction'), import_id: ctx.importId })],
    );
    return { entityId: inserted.id, status: 'imported' };
  },
};
