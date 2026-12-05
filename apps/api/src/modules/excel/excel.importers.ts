import { createHash } from 'node:crypto';
import type { PoolClient } from '../../db/pool.js'
import { query, queryOne } from '../../db/pool.js';
import { businessToday } from '../../lib/dates.js';
import { conflict } from '../../lib/errors.js';
import { round2 } from '../../lib/paging.js';
import type { AuthContext } from '../../types/auth.js';
import { purchaseBalance, recordPayment, saleBalance } from '../../services/ledger.service.js';
import { applyStockChanges } from '../../services/stock.service.js';
import { createReceipt, insertPurchase, verifyReceipt } from '../purchases/purchases.service.js';
import { createSale } from '../sales/sales.service.js';
import type { FieldDef, MappedValues } from './excel.parse.js';

export const IMPORT_TYPES = ['sales', 'stock', 'purchases', 'expenses', 'attendance', 'payments', 'suppliers'] as const;
export type ImportType = (typeof IMPORT_TYPES)[number];

export interface ImportOptions {
  /** Sales: deduct branch stock for imported bills. */
  update_stock?: boolean;
  /** Purchases: record and verify the goods receipt so stock increases immediately. */
  receive_and_verify?: boolean;
  /** Expenses: import as pending (needs approval) or approved. */
  expense_status?: 'pending' | 'approved';
}

export interface ImportContext {
  branchId: string | null;
  userId: string;
  importId: string;
  options: ImportOptions;
  auth: AuthContext;
}

export interface WorkRow {
  rowNumber: number;
  values: MappedValues;
  errors: string[];
  status: 'valid' | 'invalid' | 'duplicate';
  /** Explains why a row is a duplicate and what importing it with "update" would change. */
  note?: string | null;
  meta: Record<string, unknown>;
}

export interface Importer {
  type: ImportType;
  label: string;
  description: string;
  fields: FieldDef[];
  branchRequired: boolean;
  /** Whether duplicates can overwrite existing records (always behind explicit confirmation). */
  supportsUpdate: boolean;
  /** Rows sharing a key are validated and imported together (e.g. lines of one invoice). */
  groupKey?: (row: WorkRow) => string;
  check(ctx: ImportContext, rows: WorkRow[]): Promise<void>;
  run(client: PoolClient, ctx: ImportContext, rows: WorkRow[], mode: 'insert' | 'update'): Promise<{ entityId: string; status: 'imported' | 'updated' }>;
}

// ---------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------

const str = (row: WorkRow, key: string) => (row.values[key] == null ? null : String(row.values[key]));
const num = (row: WorkRow, key: string) => (row.values[key] == null ? null : Number(row.values[key]));
const usable = (row: WorkRow) => row.status === 'valid' && row.errors.length === 0;
const fail = (row: WorkRow, message: string) => { row.errors.push(message); row.status = 'invalid'; };
const markDuplicate = (row: WorkRow, note: string) => { if (usable(row)) { row.status = 'duplicate'; row.note = note; } };

const PRODUCT_FIELDS: FieldDef[] = [
  { key: 'sku', label: 'SKU', type: 'text', aliases: ['item code', 'product code', 'code'], maxLength: 60, help: 'SKU or barcode is required' },
  { key: 'barcode', label: 'Barcode', type: 'text', aliases: ['ean', 'upc'], maxLength: 60 },
];

/** Resolves product SKU/barcode columns to product ids (meta.productId). */
async function resolveProducts(rows: WorkRow[]) {
  const skus = [...new Set(rows.map((r) => str(r, 'sku')?.toUpperCase()).filter(Boolean))] as string[];
  const barcodes = [...new Set(rows.map((r) => str(r, 'barcode')).filter(Boolean))] as string[];
  const products = skus.length || barcodes.length
    ? await query<{ id: string; sku: string; barcode: string | null; name: string; tax_rate: number; is_active: boolean }>(
      `select id, sku, barcode, name, tax_rate, is_active from products where upper(sku) = any($1) or barcode = any($2)`, [skus, barcodes],
    )
    : [];
  for (const row of rows) {
    const sku = str(row, 'sku')?.toUpperCase();
    const barcode = str(row, 'barcode');
    if (!sku && !barcode) { fail(row, 'SKU or Barcode is required'); continue; }
    const product = (sku && products.find((p) => p.sku.toUpperCase() === sku)) || (barcode && products.find((p) => p.barcode === barcode));
    if (!product) { fail(row, `No product found with ${sku ? `SKU "${sku}"` : `barcode "${barcode}"`}`); continue; }
    row.meta.productId = product.id;
    row.meta.productName = product.name;
    row.meta.productTax = product.tax_rate;
  }
}

function notInFuture(row: WorkRow, key: string, label: string) {
  const value = str(row, key);
  if (value && value > businessToday()) fail(row, `${label} cannot be in the future`);
}

const METHOD_OPTIONS: Record<string, string> = {
  cash: 'cash', card: 'card', credit_card: 'card', debit_card: 'card', upi: 'upi', gpay: 'upi', phonepe: 'upi', paytm: 'upi',
  bank_transfer: 'bank_transfer', neft: 'bank_transfer', rtgs: 'bank_transfer', imps: 'bank_transfer', bank: 'bank_transfer', other: 'other',
};

/** Marks every row of a group invalid/duplicate when one row is, so groups are imported all-or-nothing. */
export function propagateGroups(importer: Importer, rows: WorkRow[]) {
  if (!importer.groupKey) return;
  const groups = new Map<string, WorkRow[]>();
  for (const row of rows) {
    const key = importer.groupKey(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const [key, group] of groups) {
    const invalid = group.filter((r) => r.status === 'invalid');
    if (invalid.length) {
      for (const row of group) if (row.status !== 'invalid') fail(row, `Another row of "${key}" (row ${invalid[0]!.rowNumber}) has errors`);
      continue;
    }
    const duplicate = group.find((r) => r.status === 'duplicate');
    if (duplicate) for (const row of group) markDuplicate(row, duplicate.note ?? 'Already imported');
  }
}

// ---------------------------------------------------------------------
// Daily sales: one row per invoice line, grouped by invoice number
// ---------------------------------------------------------------------

const salesImporter: Importer = {
  type: 'sales',
  label: 'Daily sales',
  description: 'One row per item sold. Rows with the same invoice number become one bill. Prices default to the catalogue price.',
  branchRequired: true,
  supportsUpdate: false,
  fields: [
    { key: 'invoice_number', label: 'Invoice number', type: 'text', required: true, aliases: ['invoice', 'invoice no', 'bill no', 'bill number', 'receipt no'], maxLength: 40 },
    { key: 'sale_date', label: 'Sale date', type: 'date', required: true, aliases: ['date', 'bill date', 'invoice date'] },
    ...PRODUCT_FIELDS,
    { key: 'quantity', label: 'Quantity', type: 'integer', required: true, min: 1, max: 100000, aliases: ['qty', 'units', 'bottles'] },
    { key: 'unit_price', label: 'Unit price', type: 'number', min: 0, max: 10_000_000, aliases: ['price', 'rate', 'selling price'], help: 'Leave empty to use the catalogue price' },
    { key: 'bill_discount', label: 'Bill discount', type: 'number', min: 0, max: 10_000_000, aliases: ['discount'], help: 'Discount for the whole invoice (enter on any one row)' },
    { key: 'payment_method', label: 'Payment method', type: 'enum', aliases: ['payment', 'mode', 'payment mode'], options: { ...METHOD_OPTIONS, credit: 'credit' }, help: 'cash, card, upi, bank_transfer or credit. Defaults to cash.' },
    { key: 'payment_reference', label: 'Payment reference', type: 'text', aliases: ['txn id', 'transaction id', 'utr'], maxLength: 100 },
    { key: 'customer_phone', label: 'Customer phone', type: 'text', aliases: ['phone', 'mobile'], maxLength: 20, help: 'Required for credit sales' },
  ],
  groupKey: (row) => str(row, 'invoice_number')?.toUpperCase() ?? `row-${row.rowNumber}`,
  async check(ctx, rows) {
    await resolveProducts(rows);
    for (const row of rows) notInFuture(row, 'sale_date', 'Sale date');
    const groups = new Map<string, WorkRow[]>();
    for (const row of rows) groups.set(this.groupKey!(row), [...(groups.get(this.groupKey!(row)) ?? []), row]);
    const phones = [...new Set(rows.map((r) => str(r, 'customer_phone')).filter(Boolean))] as string[];
    const customers = phones.length
      ? await query<{ id: string; phone: string }>(`select id, phone from customers where branch_id = $1 and phone = any($2)`, [ctx.branchId, phones])
      : [];
    for (const group of groups.values()) {
      const first = group[0]!;
      for (const key of ['sale_date', 'payment_method', 'customer_phone'] as const) {
        const values = new Set(group.map((r) => str(r, key) ?? ''));
        if (values.size > 1) fail(first, `Rows of invoice ${str(first, 'invoice_number')} have different ${key.replace('_', ' ')} values`);
      }
      const phone = str(first, 'customer_phone');
      const customer = phone ? customers.find((c) => c.phone === phone) : null;
      if (phone && !customer) fail(first, `No customer with phone ${phone} at this branch`);
      if (str(first, 'payment_method') === 'credit' && !customer) fail(first, 'Credit sales need a known customer phone');
      for (const row of group) row.meta.customerId = customer?.id ?? null;
    }
    const invoices = [...groups.keys()];
    const existing = await query<{ invoice_number: string }>(
      `select upper(invoice_number) as invoice_number from sales where branch_id = $1 and upper(invoice_number) = any($2)`, [ctx.branchId, invoices],
    );
    const taken = new Set(existing.map((r) => r.invoice_number));
    for (const row of rows) if (taken.has(this.groupKey!(row))) markDuplicate(row, 'This invoice number already exists in the system');
  },
  async run(client, ctx, rows) {
    const first = rows[0]!;
    const discount = rows.map((r) => num(r, 'bill_discount')).find((v) => v != null) ?? 0;
    const sale = await createSale(client, {
      branchId: ctx.branchId!, userId: ctx.userId, customerId: (first.meta.customerId as string | null) ?? null,
      items: rows.map((r) => ({ productId: r.meta.productId as string, quantity: num(r, 'quantity')!, ...(num(r, 'unit_price') != null ? { unitPrice: num(r, 'unit_price')! } : {}) })),
      discountAmount: discount, paymentMethod: (str(first, 'payment_method') ?? 'cash') as 'cash',
      paymentReference: str(first, 'payment_reference'), invoiceNumber: str(first, 'invoice_number')!, saleDate: str(first, 'sale_date'),
      source: 'excel', importId: ctx.importId, updateStock: ctx.options.update_stock !== false, notes: 'Imported from Excel',
    });
    return { entityId: sale.id, status: 'imported' };
  },
};

// ---------------------------------------------------------------------
// Product stock: counted quantity per product (replaces current stock only with confirmation)
// ---------------------------------------------------------------------

const stockImporter: Importer = {
  type: 'stock',
  label: 'Product stock',
  description: 'Counted stock per product for the branch. Products that already have stock are flagged; replacing their quantity needs confirmation and is recorded as a stock adjustment.',
  branchRequired: true,
  supportsUpdate: true,
  fields: [
    ...PRODUCT_FIELDS,
    { key: 'quantity', label: 'Quantity', type: 'integer', required: true, min: 0, max: 10_000_000, aliases: ['qty', 'stock', 'closing stock', 'available', 'count'] },
    { key: 'reorder_level', label: 'Reorder level', type: 'integer', min: 0, max: 1_000_000, aliases: ['reorder', 'min stock', 'minimum'] },
    { key: 'shelf_location', label: 'Shelf location', type: 'text', aliases: ['shelf', 'location', 'rack'], maxLength: 60 },
  ],
  async check(ctx, rows) {
    await resolveProducts(rows);
    const seen = new Map<string, number>();
    for (const row of rows) {
      const id = row.meta.productId as string | undefined;
      if (!id) continue;
      if (seen.has(id)) fail(row, `Same product as row ${seen.get(id)}`);
      else seen.set(id, row.rowNumber);
    }
    const ids = [...seen.keys()];
    const inventory = ids.length
      ? await query<{ product_id: string; quantity: number }>(`select product_id, quantity from branch_inventory where branch_id = $1 and product_id = any($2)`, [ctx.branchId, ids])
      : [];
    for (const row of rows) {
      const current = inventory.find((i) => i.product_id === row.meta.productId);
      row.meta.currentQuantity = current?.quantity ?? 0;
      if (current && current.quantity > 0 && current.quantity !== num(row, 'quantity')) {
        markDuplicate(row, `Current stock ${current.quantity} would be replaced by ${num(row, 'quantity')}`);
      }
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const productId = row.meta.productId as string;
    await client.query(`insert into branch_inventory (branch_id, product_id) values ($1, $2) on conflict (branch_id, product_id) do nothing`, [ctx.branchId, productId]);
    const current = await queryOne<{ id: string; quantity: number }>(
      `select id, quantity from branch_inventory where branch_id = $1 and product_id = $2 for update`, [ctx.branchId, productId], client,
    );
    if (mode === 'insert' && current!.quantity > 0 && current!.quantity !== num(row, 'quantity')) {
      throw conflict(`Stock changed to ${current!.quantity} since validation; re-validate the file`);
    }
    const change = num(row, 'quantity')! - current!.quantity;
    if (change !== 0) {
      await applyStockChanges(client, [{
        branchId: ctx.branchId!, productId, change, type: 'import', userId: ctx.userId, referenceType: 'excel_import',
        referenceId: ctx.importId, notes: `Excel stock import (row ${row.rowNumber}): ${current!.quantity} → ${num(row, 'quantity')}`,
      }]);
    }
    await client.query(
      `update branch_inventory set is_active = true, reorder_level = coalesce($2, reorder_level), shelf_location = coalesce($3, shelf_location) where id = $1`,
      [current!.id, num(row, 'reorder_level'), str(row, 'shelf_location')],
    );
    return { entityId: current!.id, status: mode === 'update' ? 'updated' : 'imported' };
  },
};

// ---------------------------------------------------------------------
// Purchases: one row per line, grouped by supplier + supplier invoice
// ---------------------------------------------------------------------

const purchasesImporter: Importer = {
  type: 'purchases',
  label: 'Purchases',
  description: 'One row per item. Rows with the same supplier and supplier invoice become one purchase. Received purchases create a goods receipt; stock only increases once it is verified.',
  branchRequired: true,
  supportsUpdate: false,
  fields: [
    { key: 'supplier_invoice', label: 'Supplier invoice', type: 'text', required: true, aliases: ['invoice', 'invoice no', 'bill no', 'supplier bill'], maxLength: 60 },
    { key: 'supplier_name', label: 'Supplier name', type: 'text', required: true, aliases: ['supplier', 'vendor', 'distributor'], maxLength: 150 },
    { key: 'purchase_date', label: 'Purchase date', type: 'date', required: true, aliases: ['date', 'invoice date', 'bill date'] },
    ...PRODUCT_FIELDS,
    { key: 'quantity', label: 'Quantity', type: 'integer', required: true, min: 1, max: 10_000_000, aliases: ['qty', 'units'] },
    { key: 'unit_cost', label: 'Unit cost', type: 'number', required: true, min: 0, max: 10_000_000, aliases: ['cost', 'rate', 'price', 'purchase price'] },
    { key: 'tax_rate', label: 'Tax rate %', type: 'number', min: 0, max: 100, aliases: ['tax', 'gst', 'gst %', 'tax %'], help: 'Defaults to the product tax rate' },
    { key: 'received', label: 'Received', type: 'boolean', aliases: ['delivered', 'status'], help: 'Yes (default) or No' },
  ],
  groupKey: (row) => `${str(row, 'supplier_name')?.toLowerCase() ?? ''} / ${str(row, 'supplier_invoice')?.toUpperCase() ?? `row-${row.rowNumber}`}`,
  async check(ctx, rows) {
    await resolveProducts(rows);
    for (const row of rows) notInFuture(row, 'purchase_date', 'Purchase date');
    const names = [...new Set(rows.map((r) => str(r, 'supplier_name')?.toLowerCase()).filter(Boolean))] as string[];
    const suppliers = names.length
      ? await query<{ id: string; name: string; status: string }>(
        `select id, lower(name) as name, status from suppliers where lower(name) = any($1) and (branch_id is null or branch_id = $2)`, [names, ctx.branchId],
      )
      : [];
    for (const row of rows) {
      const supplier = suppliers.find((s) => s.name === str(row, 'supplier_name')?.toLowerCase());
      if (!supplier) { fail(row, `Supplier "${str(row, 'supplier_name')}" not found for this branch (import suppliers first)`); continue; }
      if (supplier.status !== 'active') fail(row, `Supplier "${str(row, 'supplier_name')}" is inactive`);
      row.meta.supplierId = supplier.id;
    }
    const groups = new Map<string, WorkRow[]>();
    for (const row of rows) groups.set(this.groupKey!(row), [...(groups.get(this.groupKey!(row)) ?? []), row]);
    for (const group of groups.values()) {
      for (const key of ['purchase_date', 'received'] as const) {
        if (new Set(group.map((r) => str(r, key) ?? '')).size > 1) fail(group[0]!, `Rows of this invoice have different ${key.replace('_', ' ')} values`);
      }
      const productIds = group.map((r) => r.meta.productId).filter(Boolean);
      if (new Set(productIds).size !== productIds.length) fail(group[0]!, 'The same product appears twice in this invoice; combine the rows');
    }
    const existing = await query<{ supplier_id: string; invoice: string }>(
      `select supplier_id, upper(supplier_invoice) as invoice from purchases
        where branch_id = $1 and status <> 'cancelled' and supplier_invoice is not null and upper(supplier_invoice) = any($2)`,
      [ctx.branchId, [...new Set(rows.map((r) => str(r, 'supplier_invoice')?.toUpperCase()).filter(Boolean))]],
    );
    for (const row of rows) {
      if (existing.some((e) => e.supplier_id === row.meta.supplierId && e.invoice === str(row, 'supplier_invoice')?.toUpperCase())) {
        markDuplicate(row, 'A purchase with this supplier invoice already exists');
      }
    }
  },
  async run(client, ctx, rows) {
    const first = rows[0]!;
    const purchase = await insertPurchase(client, {
      branchId: ctx.branchId!, supplierId: first.meta.supplierId as string, userId: ctx.userId, status: 'ordered',
      supplierInvoice: str(first, 'supplier_invoice'), purchaseDate: str(first, 'purchase_date'), billDiscount: 0,
      notes: 'Imported from Excel', importId: ctx.importId,
      items: rows.map((r) => ({
        product_id: r.meta.productId as string, quantity: num(r, 'quantity')!, unit_cost: num(r, 'unit_cost')!,
        tax_rate: num(r, 'tax_rate') ?? (r.meta.productTax as number) ?? 0, discount_amount: 0,
      })),
    });
    if (first.values.received !== false) {
      const items = await query<{ id: string; quantity: number }>(`select id, quantity from purchase_items where purchase_id = $1`, [purchase.id], client);
      const receipt = await createReceipt(client, purchase.id, {
        items: items.map((i) => ({ purchase_item_id: i.id, quantity: i.quantity })), receivedDate: str(first, 'purchase_date'),
        notes: 'Imported from Excel', userId: ctx.userId,
      });
      if (ctx.options.receive_and_verify) await verifyReceipt(client, receipt.id, ctx.userId);
    }
    return { entityId: purchase.id, status: 'imported' };
  },
};

// ---------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------

const expensesImporter: Importer = {
  type: 'expenses',
  label: 'Expenses',
  description: 'One row per expense. A reference column (voucher number) is used to detect duplicates; without it a fingerprint of date, category, amount and description is used.',
  branchRequired: true,
  supportsUpdate: true,
  fields: [
    { key: 'expense_date', label: 'Expense date', type: 'date', required: true, aliases: ['date'] },
    {
      key: 'category', label: 'Category', type: 'enum', required: true, aliases: ['type', 'head', 'expense type'],
      options: {
        rent: 'rent', electricity: 'electricity', power: 'electricity', eb: 'electricity', electricity_bill: 'electricity',
        salaries: 'salaries', salary: 'salaries', wages: 'salaries', transportation: 'transportation', transport: 'transportation',
        fuel: 'transportation', freight: 'transportation', maintenance: 'maintenance', repairs: 'maintenance', repair: 'maintenance', other: 'other', misc: 'other', miscellaneous: 'other',
      },
    },
    { key: 'description', label: 'Description', type: 'text', required: true, aliases: ['details', 'particulars', 'narration'], maxLength: 500 },
    { key: 'amount', label: 'Amount', type: 'number', required: true, min: 0.01, max: 99_999_999, aliases: ['value', 'total'] },
    { key: 'reference', label: 'Reference', type: 'text', aliases: ['voucher', 'voucher no', 'bill no', 'ref', 'ref no'], maxLength: 100 },
    { key: 'vendor', label: 'Vendor', type: 'text', aliases: ['paid to', 'payee'], maxLength: 150 },
    { key: 'payment_method', label: 'Payment method', type: 'enum', aliases: ['mode', 'payment mode'], options: { ...METHOD_OPTIONS, cheque: 'cheque' } },
  ],
  async check(ctx, rows) {
    for (const row of rows) {
      notInFuture(row, 'expense_date', 'Expense date');
      row.meta.externalReference = str(row, 'reference')
        ?? `auto:${createHash('sha1').update([str(row, 'expense_date'), str(row, 'category'), num(row, 'amount'), str(row, 'description')?.toLowerCase(), str(row, 'vendor')?.toLowerCase()].join('|')).digest('hex').slice(0, 20)}`;
    }
    const seen = new Map<string, number>();
    for (const row of rows) {
      const ref = row.meta.externalReference as string;
      if (seen.has(ref)) fail(row, `Duplicate of row ${seen.get(ref)} in this file`);
      else seen.set(ref, row.rowNumber);
    }
    const existing = await query<{ external_reference: string; status: string; amount: number }>(
      `select external_reference, status, amount from expenses where branch_id = $1 and external_reference = any($2)`, [ctx.branchId, [...seen.keys()]],
    );
    for (const row of rows) {
      const match = existing.find((e) => e.external_reference === row.meta.externalReference);
      if (!match) continue;
      row.meta.existingStatus = match.status;
      markDuplicate(row, match.status === 'pending'
        ? `Already imported (amount ${match.amount}); updating will overwrite it`
        : `Already imported and ${match.status}; it cannot be overwritten`);
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const approved = ctx.options.expense_status === 'approved';
    const ref = row.meta.externalReference as string;
    if (mode === 'update') {
      const updated = await queryOne<{ id: string }>(
        `update expenses set category=$3, description=$4, amount=$5, expense_date=$6, vendor=$7, payment_method=$8, reference=$9, import_id=$10
          where branch_id = $1 and external_reference = $2 and status = 'pending' returning id`,
        [ctx.branchId, ref, str(row, 'category'), str(row, 'description'), num(row, 'amount'), str(row, 'expense_date'), str(row, 'vendor'),
          str(row, 'payment_method'), str(row, 'reference'), ctx.importId],
        client,
      );
      if (!updated) throw conflict('The existing expense is no longer pending and cannot be overwritten');
      return { entityId: updated.id, status: 'updated' };
    }
    const inserted = await queryOne<{ id: string }>(
      `insert into expenses (branch_id, category, description, amount, expense_date, vendor, payment_method, reference, external_reference,
                             import_id, status, approved_by, approved_at, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
      [ctx.branchId, str(row, 'category'), str(row, 'description'), num(row, 'amount'), str(row, 'expense_date'), str(row, 'vendor'),
        str(row, 'payment_method'), str(row, 'reference'), ref, ctx.importId, approved ? 'approved' : 'pending',
        approved ? ctx.userId : null, approved ? new Date().toISOString() : null, ctx.userId],
      client,
    );
    return { entityId: inserted!.id, status: 'imported' };
  },
};

// ---------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------

const attendanceImporter: Importer = {
  type: 'attendance',
  label: 'Attendance',
  description: 'One row per employee per day, matched by employee code. Existing entries are only replaced with confirmation.',
  branchRequired: true,
  supportsUpdate: true,
  fields: [
    { key: 'employee_code', label: 'Employee code', type: 'text', required: true, aliases: ['emp code', 'employee id', 'emp id', 'code', 'staff id'], maxLength: 20 },
    { key: 'date', label: 'Date', type: 'date', required: true, aliases: ['attendance date', 'day'] },
    {
      key: 'status', label: 'Status', type: 'enum', aliases: ['attendance'],
      options: { present: 'present', p: 'present', absent: 'absent', a: 'absent', half_day: 'half_day', half: 'half_day', hd: 'half_day', leave: 'leave', l: 'leave', holiday: 'holiday', h: 'holiday' },
      help: 'present, absent, half_day, leave or holiday. Defaults to present.',
    },
    { key: 'check_in', label: 'Check in', type: 'time', aliases: ['in', 'in time', 'checkin', 'time in'] },
    { key: 'check_out', label: 'Check out', type: 'time', aliases: ['out', 'out time', 'checkout', 'time out'] },
    { key: 'notes', label: 'Notes', type: 'text', aliases: ['remarks'], maxLength: 300 },
  ],
  async check(ctx, rows) {
    const codes = [...new Set(rows.map((r) => str(r, 'employee_code')?.toUpperCase()).filter(Boolean))] as string[];
    const employees = codes.length
      ? await query<{ id: string; code: string; branch_id: string; shift_id: string | null }>(
        `select id, upper(employee_code) as code, branch_id, shift_id from employees where upper(employee_code) = any($1)`, [codes],
      )
      : [];
    const seen = new Map<string, number>();
    for (const row of rows) {
      notInFuture(row, 'date', 'Date');
      const employee = employees.find((e) => e.code === str(row, 'employee_code')?.toUpperCase());
      if (!employee) { if (str(row, 'employee_code')) fail(row, `No employee with code ${str(row, 'employee_code')}`); continue; }
      if (employee.branch_id !== ctx.branchId) { fail(row, `Employee ${str(row, 'employee_code')} belongs to another branch`); continue; }
      row.meta.employeeId = employee.id;
      row.meta.shiftId = employee.shift_id;
      const status = str(row, 'status') ?? 'present';
      const working = status === 'present' || status === 'half_day';
      if (!working && (str(row, 'check_in') || str(row, 'check_out'))) fail(row, `Check-in/out times are not allowed for status "${status}"`);
      if (str(row, 'check_in') && str(row, 'check_out') && str(row, 'check_out')! < str(row, 'check_in')!) fail(row, 'Check out is before check in');
      const key = `${employee.id}|${str(row, 'date')}`;
      if (seen.has(key)) fail(row, `Same employee and date as row ${seen.get(key)}`);
      else seen.set(key, row.rowNumber);
    }
    const ids = [...new Set(rows.map((r) => r.meta.employeeId).filter(Boolean))];
    const dates = [...new Set(rows.map((r) => str(r, 'date')).filter(Boolean))];
    const existing = ids.length
      ? await query<{ employee_id: string; attendance_date: string; status: string }>(
        `select employee_id, attendance_date, status from attendance where employee_id = any($1) and attendance_date = any($2::date[])`, [ids, dates],
      )
      : [];
    for (const row of rows) {
      const match = existing.find((e) => e.employee_id === row.meta.employeeId && e.attendance_date === str(row, 'date'));
      if (match) markDuplicate(row, `Already recorded as ${match.status}; updating will overwrite it`);
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const date = str(row, 'date')!;
    const at = (time: string | null) => (time ? `${date} ${time}` : null);
    const result = await queryOne<{ id: string; inserted: boolean }>(
      `insert into attendance (branch_id, employee_id, attendance_date, status, check_in, check_out, shift_id, notes, recorded_by, import_id)
       values ($1,$2,$3,$4,$5::timestamp at time zone current_setting('TimeZone'),$6::timestamp at time zone current_setting('TimeZone'),$7,$8,$9,$10)
       on conflict (employee_id, attendance_date) do update set status = excluded.status, check_in = excluded.check_in, check_out = excluded.check_out,
          notes = coalesce(excluded.notes, attendance.notes), recorded_by = excluded.recorded_by, import_id = excluded.import_id
          where $11
       returning id, (xmax = 0) as inserted`,
      [ctx.branchId, row.meta.employeeId, date, str(row, 'status') ?? 'present', at(str(row, 'check_in')), at(str(row, 'check_out')),
        row.meta.shiftId ?? null, str(row, 'notes'), ctx.userId, ctx.importId, mode === 'update'],
      client,
    );
    if (!result) throw conflict('Attendance for this day was recorded after validation; re-validate to overwrite');
    return { entityId: result.id, status: result.inserted ? 'imported' : 'updated' };
  },
};

// ---------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------

const paymentsImporter: Importer = {
  type: 'payments',
  label: 'Payments',
  description: 'Money received from customers or paid to suppliers. The reference (UTR / transaction ID / voucher) must be unique; invoices and purchases are settled up to their outstanding balance.',
  branchRequired: true,
  supportsUpdate: false,
  fields: [
    { key: 'reference', label: 'Reference', type: 'text', required: true, aliases: ['utr', 'transaction id', 'txn id', 'voucher', 'ref'], maxLength: 100 },
    { key: 'payment_date', label: 'Payment date', type: 'date', required: true, aliases: ['date'] },
    { key: 'direction', label: 'Direction', type: 'enum', required: true, aliases: ['type', 'in/out'], options: { in: 'in', received: 'in', receipt: 'in', credit: 'in', out: 'out', paid: 'out', payment: 'out', debit: 'out' } },
    { key: 'amount', label: 'Amount', type: 'number', required: true, min: 0.01, max: 99_999_999 },
    { key: 'method', label: 'Method', type: 'enum', required: true, aliases: ['mode', 'payment mode'], options: METHOD_OPTIONS, help: 'Cheques are recorded in the Cheques module and counted when cleared' },
    { key: 'invoice_number', label: 'Sale invoice', type: 'text', aliases: ['invoice', 'invoice no', 'bill no'], maxLength: 40 },
    { key: 'purchase_number', label: 'Purchase / supplier invoice', type: 'text', aliases: ['po', 'po number', 'supplier invoice'], maxLength: 60 },
    { key: 'supplier_name', label: 'Supplier name', type: 'text', aliases: ['supplier', 'vendor'], maxLength: 150 },
    { key: 'customer_phone', label: 'Customer phone', type: 'text', aliases: ['phone', 'mobile'], maxLength: 20 },
    { key: 'party_name', label: 'Party name', type: 'text', aliases: ['name', 'received from', 'paid to'], maxLength: 150 },
    { key: 'notes', label: 'Notes', type: 'text', aliases: ['remarks', 'narration'], maxLength: 300 },
  ],
  async check(ctx, rows) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      notInFuture(row, 'payment_date', 'Payment date');
      const ref = str(row, 'reference')?.toUpperCase();
      if (!ref) continue;
      if (seen.has(ref)) fail(row, `Same reference as row ${seen.get(ref)}`);
      else seen.set(ref, row.rowNumber);
    }
    const [existing, sales, purchases, suppliers, customers] = await Promise.all([
      query<{ ref: string }>(`select upper(external_reference) as ref from payments where branch_id = $1 and upper(external_reference) = any($2)`, [ctx.branchId, [...seen.keys()]]),
      query<{ id: string; invoice: string; customer_id: string | null; status: string }>(
        `select id, upper(invoice_number) as invoice, customer_id, status from sales where branch_id = $1 and upper(invoice_number) = any($2)`,
        [ctx.branchId, rows.map((r) => str(r, 'invoice_number')?.toUpperCase()).filter(Boolean)],
      ),
      query<{ id: string; number: string; invoice: string | null; supplier_id: string; supplier: string; status: string }>(
        `select p.id, upper(p.purchase_number) as number, upper(p.supplier_invoice) as invoice, p.supplier_id, lower(s.name) as supplier, p.status
           from purchases p join suppliers s on s.id = p.supplier_id
          where p.branch_id = $1 and (upper(p.purchase_number) = any($2) or upper(p.supplier_invoice) = any($2))`,
        [ctx.branchId, rows.map((r) => str(r, 'purchase_number')?.toUpperCase()).filter(Boolean)],
      ),
      query<{ id: string; name: string }>(`select id, lower(name) as name from suppliers where (branch_id is null or branch_id = $1) and lower(name) = any($2)`,
        [ctx.branchId, rows.map((r) => str(r, 'supplier_name')?.toLowerCase()).filter(Boolean)]),
      query<{ id: string; phone: string }>(`select id, phone from customers where branch_id = $1 and phone = any($2)`, [ctx.branchId, rows.map((r) => str(r, 'customer_phone')).filter(Boolean)]),
    ]);
    const taken = new Set(existing.map((e) => e.ref));
    for (const row of rows) {
      if (!usable(row)) continue;
      const direction = str(row, 'direction');
      const invoice = str(row, 'invoice_number')?.toUpperCase();
      const purchaseRef = str(row, 'purchase_number')?.toUpperCase();
      const supplierName = str(row, 'supplier_name')?.toLowerCase();
      const supplier = supplierName ? suppliers.find((s) => s.name === supplierName) : null;
      if (supplierName && !supplier) fail(row, `Supplier "${str(row, 'supplier_name')}" not found`);
      const phone = str(row, 'customer_phone');
      const customer = phone ? customers.find((c) => c.phone === phone) : null;
      if (phone && !customer) fail(row, `No customer with phone ${phone}`);
      if (invoice) {
        const sale = sales.find((s) => s.invoice === invoice);
        if (!sale) fail(row, `Invoice ${str(row, 'invoice_number')} not found in this branch`);
        else if (sale.status === 'void') fail(row, `Invoice ${str(row, 'invoice_number')} was cancelled`);
        else if (direction !== 'in') fail(row, 'Payments against sale invoices must be "in"');
        else { row.meta.saleId = sale.id; row.meta.customerId = sale.customer_id; }
      } else if (purchaseRef) {
        const matches = purchases.filter((p) => (p.number === purchaseRef || p.invoice === purchaseRef) && (!supplier || p.supplier_id === supplier.id));
        if (matches.length === 0) fail(row, `Purchase ${str(row, 'purchase_number')} not found in this branch`);
        else if (matches.length > 1) fail(row, `Several purchases match ${str(row, 'purchase_number')}; add the supplier name`);
        else if (['draft', 'cancelled'].includes(matches[0]!.status)) fail(row, `Purchase ${str(row, 'purchase_number')} is ${matches[0]!.status}`);
        else if (direction !== 'out') fail(row, 'Payments against purchases must be "out"');
        else { row.meta.purchaseId = matches[0]!.id; row.meta.supplierId = matches[0]!.supplier_id; }
      } else if (supplier) {
        row.meta.supplierId = supplier.id;
      } else if (customer) {
        row.meta.customerId = customer.id;
      } else if (!str(row, 'party_name')) {
        fail(row, 'Give a sale invoice, purchase, supplier, customer phone or party name');
      }
      if (taken.has(str(row, 'reference')!.toUpperCase())) markDuplicate(row, 'A payment with this reference is already recorded');
    }
  },
  async run(client, ctx, rows) {
    const row = rows[0]!;
    const amount = num(row, 'amount')!;
    if (row.meta.saleId) {
      await client.query(`select 1 from sales where id = $1 for update`, [row.meta.saleId]);
      const balance = await saleBalance(client, row.meta.saleId as string);
      if (round2(amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on invoice ${str(row, 'invoice_number')}`);
    }
    if (row.meta.purchaseId) {
      await client.query(`select 1 from purchases where id = $1 for update`, [row.meta.purchaseId]);
      const balance = await purchaseBalance(client, row.meta.purchaseId as string);
      if (round2(amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on purchase ${str(row, 'purchase_number')}`);
    }
    const payment = await recordPayment(client, {
      branchId: ctx.branchId!, direction: str(row, 'direction') as 'in' | 'out',
      partyType: row.meta.customerId ? 'customer' : row.meta.supplierId ? 'supplier' : 'other',
      customerId: (row.meta.customerId as string) ?? null, supplierId: (row.meta.supplierId as string) ?? null,
      saleId: (row.meta.saleId as string) ?? null, purchaseId: (row.meta.purchaseId as string) ?? null, amount,
      method: str(row, 'method') as 'cash', reference: str(row, 'reference'), externalReference: str(row, 'reference'),
      paymentDate: str(row, 'payment_date'), notes: str(row, 'notes') ?? 'Imported from Excel', userId: ctx.userId,
      importId: ctx.importId, receivedFrom: str(row, 'party_name'),
    });
    return { entityId: payment.id, status: 'imported' };
  },
};

// ---------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const suppliersImporter: Importer = {
  type: 'suppliers',
  label: 'Supplier records',
  description: 'Suppliers for the selected branch (or company-wide when "All branches" is chosen by head office). Existing suppliers with the same name are only updated with confirmation; opening balances are never overwritten.',
  branchRequired: false,
  supportsUpdate: true,
  fields: [
    { key: 'name', label: 'Supplier name', type: 'text', required: true, aliases: ['supplier', 'name', 'vendor', 'company'], maxLength: 150 },
    { key: 'contact_person', label: 'Contact person', type: 'text', aliases: ['contact', 'contact name'], maxLength: 100 },
    { key: 'phone', label: 'Phone', type: 'text', aliases: ['mobile', 'contact number'], maxLength: 20 },
    { key: 'email', label: 'Email', type: 'text', aliases: ['email id', 'mail'], maxLength: 150 },
    { key: 'tax_number', label: 'GSTIN', type: 'text', aliases: ['gst', 'gst no', 'gst number', 'tax number'], maxLength: 15 },
    { key: 'license_number', label: 'License number', type: 'text', aliases: ['license', 'licence'], maxLength: 60 },
    { key: 'address', label: 'Address', type: 'text', maxLength: 500 },
    { key: 'city', label: 'City', type: 'text', maxLength: 80 },
    { key: 'state', label: 'State', type: 'text', maxLength: 80 },
    { key: 'payment_terms_days', label: 'Payment terms (days)', type: 'integer', min: 0, max: 365, aliases: ['credit days', 'terms'] },
    { key: 'opening_balance', label: 'Opening balance', type: 'number', min: -99_999_999, max: 99_999_999, aliases: ['balance', 'opening'] },
  ],
  async check(ctx, rows) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      const gst = str(row, 'tax_number')?.toUpperCase();
      if (gst && !GSTIN.test(gst)) fail(row, `GSTIN "${gst}" is not valid`);
      const email = str(row, 'email');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(row, `Email "${email}" is not valid`);
      const name = str(row, 'name')?.toLowerCase();
      if (!name) continue;
      if (seen.has(name)) fail(row, `Same supplier as row ${seen.get(name)}`);
      else seen.set(name, row.rowNumber);
    }
    const existing = await query<{ id: string; name: string }>(
      `select id, lower(name) as name from suppliers where coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
          and lower(name) = any($2)`,
      [ctx.branchId, [...seen.keys()]],
    );
    for (const row of rows) {
      const match = existing.find((e) => e.name === str(row, 'name')?.toLowerCase());
      if (match) { row.meta.existingId = match.id; markDuplicate(row, 'Supplier already exists; updating will replace its contact details'); }
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const values = [str(row, 'contact_person'), str(row, 'phone'), str(row, 'email'), str(row, 'tax_number')?.toUpperCase() ?? null,
      str(row, 'license_number'), str(row, 'address'), str(row, 'city'), str(row, 'state'), num(row, 'payment_terms_days')];
    if (mode === 'update' && row.meta.existingId) {
      await client.query(
        `update suppliers set contact_person = coalesce($2, contact_person), phone = coalesce($3, phone), email = coalesce($4, email),
                tax_number = coalesce($5, tax_number), license_number = coalesce($6, license_number), address = coalesce($7, address),
                city = coalesce($8, city), state = coalesce($9, state), payment_terms_days = coalesce($10, payment_terms_days)
          where id = $1`,
        [row.meta.existingId, ...values],
      );
      return { entityId: row.meta.existingId as string, status: 'updated' };
    }
    const inserted = await queryOne<{ id: string }>(
      `insert into suppliers (branch_id, name, contact_person, phone, email, tax_number, license_number, address, city, state, payment_terms_days,
                              opening_balance, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
      [ctx.branchId, str(row, 'name'), ...values, num(row, 'opening_balance') ?? 0, ctx.userId],
      client,
    );
    return { entityId: inserted!.id, status: 'imported' };
  },
};

export const IMPORTERS: Record<ImportType, Importer> = {
  sales: salesImporter,
  stock: stockImporter,
  purchases: purchasesImporter,
  expenses: expensesImporter,
  attendance: attendanceImporter,
  payments: paymentsImporter,
  suppliers: suppliersImporter,
};

/** Permission needed to import each data type (on top of excel.create). */
export const IMPORT_PERMISSIONS: Record<ImportType, string[]> = {
  sales: ['sales.create'],
  stock: ['inventory.update'],
  purchases: ['purchases.create'],
  expenses: ['expenses.create'],
  attendance: ['attendance.update'],
  payments: ['payments.create'],
  suppliers: ['suppliers.create'],
};
