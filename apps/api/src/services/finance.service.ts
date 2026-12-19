import { query, queryOne } from '../db/pool.js';
import { receivedValueSql } from './ledger.service.js';

type BranchIds = string[] | null;

/**
 * Net sales recognised in a window: completed/returned sales minus refunds, excluding voided bills.
 * Revenue figures exclude tax; tax collected is reported separately.
 */
export async function salesMetrics(branchIds: BranchIds, from: string, to: string) {
  const row = await queryOne<{
    gross_sales: number; returns: number; net_sales: number; tax: number; net_revenue: number; cogs: number;
    discount: number; bills: number; items_sold: number;
  }>(
    `select coalesce(sum(s.total_amount), 0) as gross_sales,
            coalesce(sum(s.refunded_amount), 0) as returns,
            coalesce(sum(s.total_amount - s.refunded_amount), 0) as net_sales,
            coalesce(sum(s.tax_amount - s.refunded_tax), 0) as tax,
            coalesce(sum(s.total_amount - s.refunded_amount - (s.tax_amount - s.refunded_tax)), 0) as net_revenue,
            coalesce(sum(s.cost_amount), 0) as cogs,
            coalesce(sum(s.discount_amount), 0) as discount,
            count(*)::int as bills,
            coalesce((select sum(si.quantity - si.returned_quantity) from sale_items si join sales x on x.id = si.sale_id
                       where x.status <> 'void' and ($1::uuid[] is null or x.branch_id = any($1))
                         and x.sale_date >= $2::date and x.sale_date < $3::date + 1), 0)::int as items_sold
       from sales s
      where s.status <> 'void' and ($1::uuid[] is null or s.branch_id = any($1))
        and s.sale_date >= $2::date and s.sale_date < $3::date + 1`,
    [branchIds, from, to],
  );
  return row!;
}

export async function financeTotals(branchIds: BranchIds, from: string, to: string) {
  const [sales, other, expenses, purchases, cash] = await Promise.all([
    salesMetrics(branchIds, from, to),
    queryOne<{ amount: number }>(
      `select coalesce(sum(amount), 0) as amount from other_income
        where status = 'recorded' and ($1::uuid[] is null or branch_id = any($1)) and income_date between $2 and $3`,
      [branchIds, from, to],
    ),
    queryOne<{ approved: number; pending: number }>(
      `select coalesce(sum(amount) filter (where status in ('approved', 'paid')), 0) as approved,
              coalesce(sum(amount) filter (where status = 'pending'), 0) as pending
         from expenses where ($1::uuid[] is null or branch_id = any($1)) and expense_date between $2 and $3`,
      [branchIds, from, to],
    ),
    queryOne<{ amount: number; count: number }>(
      `select coalesce(sum(total_amount), 0) as amount, count(*)::int as count from purchases
        where status not in ('draft', 'cancelled') and ($1::uuid[] is null or branch_id = any($1)) and purchase_date between $2 and $3`,
      [branchIds, from, to],
    ),
    queryOne<{ cash_in: number; cash_out: number }>(
      `select coalesce(sum(amount) filter (where direction = 'in'), 0) as cash_in,
              coalesce(sum(amount) filter (where direction = 'out'), 0) as cash_out
         from payments where status = 'completed' and ($1::uuid[] is null or branch_id = any($1))
          and payment_date >= $2::date and payment_date < $3::date + 1`,
      [branchIds, from, to],
    ),
  ]);
  const grossProfit = round(sales.net_revenue - sales.cogs);
  const otherIncome = other?.amount ?? 0;
  const totalExpenses = expenses?.approved ?? 0;
  return {
    sales,
    other_income: otherIncome,
    total_income: round(sales.net_revenue + otherIncome),
    total_expenses: totalExpenses,
    pending_expenses: expenses?.pending ?? 0,
    gross_profit: grossProfit,
    net_profit: round(grossProfit + otherIncome - totalExpenses),
    purchases: purchases ?? { amount: 0, count: 0 },
    cash_in: cash?.cash_in ?? 0,
    cash_out: cash?.cash_out ?? 0,
  };
}

/** Balances that are not tied to a date window. */
export async function outstandingBalances(branchIds: BranchIds) {
  const row = await queryOne<{
    receivables: number; receivable_bills: number; payables: number; payable_bills: number;
    cheques_received_pending: number; cheques_received_count: number; cheques_issued_pending: number; cheques_issued_count: number;
  }>(
    `select
       (select coalesce(sum(total_amount - refunded_amount - paid_amount), 0) from sales
         where status <> 'void' and total_amount - refunded_amount - paid_amount > 0 and ($1::uuid[] is null or branch_id = any($1))) as receivables,
       (select count(*)::int from sales
         where status <> 'void' and total_amount - refunded_amount - paid_amount > 0 and ($1::uuid[] is null or branch_id = any($1))) as receivable_bills,
       (select coalesce(sum(${receivedValueSql('pu')} - pu.paid_amount), 0) from purchases pu
         where pu.status not in ('draft', 'cancelled') and ${receivedValueSql('pu')} - pu.paid_amount > 0 and ($1::uuid[] is null or pu.branch_id = any($1))) as payables,
       (select count(*)::int from purchases pu
         where pu.status not in ('draft', 'cancelled') and ${receivedValueSql('pu')} - pu.paid_amount > 0 and ($1::uuid[] is null or pu.branch_id = any($1))) as payable_bills,
       (select coalesce(sum(amount), 0) from cheques where direction = 'received' and status in ('received', 'deposited') and ($1::uuid[] is null or branch_id = any($1))) as cheques_received_pending,
       (select count(*)::int from cheques where direction = 'received' and status in ('received', 'deposited') and ($1::uuid[] is null or branch_id = any($1))) as cheques_received_count,
       (select coalesce(sum(amount), 0) from cheques where direction = 'issued' and status in ('received', 'deposited') and ($1::uuid[] is null or branch_id = any($1))) as cheques_issued_pending,
       (select count(*)::int from cheques where direction = 'issued' and status in ('received', 'deposited') and ($1::uuid[] is null or branch_id = any($1))) as cheques_issued_count`,
    [branchIds],
  );
  return row!;
}

/** Supplier balances: opening balance + received goods value − net payments (company-wide suppliers appear for every branch). */
export async function supplierBalances(branchIds: BranchIds, limit = 10) {
  return query(
    `select s.id, s.name, s.phone, b.name as branch_name,
            s.opening_balance + coalesce(pu.total, 0) - coalesce(pa.paid, 0) as balance
       from suppliers s
       left join branches b on b.id = s.branch_id
       left join lateral (select sum(${receivedValueSql('p')}) as total from purchases p
                           where p.supplier_id = s.id and p.status not in ('draft', 'cancelled')
                             and ($1::uuid[] is null or p.branch_id = any($1))) pu on true
       left join lateral (select sum(case when direction = 'out' then amount else -amount end) as paid from payments p
                           where p.supplier_id = s.id and p.status = 'completed'
                             and ($1::uuid[] is null or p.branch_id = any($1))) pa on true
      where ($1::uuid[] is null or s.branch_id is null or s.branch_id = any($1))
        and s.opening_balance + coalesce(pu.total, 0) - coalesce(pa.paid, 0) > 0
      order by balance desc limit $2`,
    [branchIds, limit],
  );
}

/** Per-day or per-month series of income, expenses and profit. */
export async function financeSeries(branchIds: BranchIds, from: string, to: string, bucket: 'day' | 'month') {
  const step = bucket === 'day' ? '1 day' : '1 month';
  const fmt = bucket === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM';
  return query<{ period: string; revenue: number; cogs: number; other_income: number; expenses: number; profit: number; bills: number }>(
    `with periods as (
       select generate_series(date_trunc($4, $2::date), date_trunc($4, $3::date), $5::interval)::date as p
     ),
     s as (
       select date_trunc($4, sale_date)::date as p,
              sum(total_amount - refunded_amount - (tax_amount - refunded_tax)) as revenue, sum(cost_amount) as cogs, count(*) as bills
         from sales where status <> 'void' and ($1::uuid[] is null or branch_id = any($1))
          and sale_date >= $2::date and sale_date < $3::date + 1 group by 1
     ),
     o as (
       select date_trunc($4, income_date)::date as p, sum(amount) as amount from other_income
        where status = 'recorded' and ($1::uuid[] is null or branch_id = any($1)) and income_date between $2 and $3 group by 1
     ),
     e as (
       select date_trunc($4, expense_date)::date as p, sum(amount) as amount from expenses
        where status in ('approved', 'paid') and ($1::uuid[] is null or branch_id = any($1)) and expense_date between $2 and $3 group by 1
     )
     select to_char(periods.p, '${fmt}') as period,
            coalesce(s.revenue, 0) as revenue, coalesce(s.cogs, 0) as cogs, coalesce(o.amount, 0) as other_income,
            coalesce(e.amount, 0) as expenses,
            coalesce(s.revenue, 0) - coalesce(s.cogs, 0) + coalesce(o.amount, 0) - coalesce(e.amount, 0) as profit,
            coalesce(s.bills, 0)::int as bills
       from periods
       left join s on s.p = periods.p left join o on o.p = periods.p left join e on e.p = periods.p
      order by periods.p`,
    [branchIds, from, to, bucket, step],
  );
}

export async function branchPerformance(branchIds: BranchIds, from: string, to: string) {
  return query(
    `select b.id, b.name, b.code, b.status,
            coalesce(s.net_sales, 0) as net_sales, coalesce(s.revenue, 0) as revenue, coalesce(s.cogs, 0) as cogs,
            coalesce(s.bills, 0)::int as bills,
            coalesce(o.amount, 0) as other_income, coalesce(e.amount, 0) as expenses,
            coalesce(s.revenue, 0) - coalesce(s.cogs, 0) as gross_profit,
            coalesce(s.revenue, 0) - coalesce(s.cogs, 0) + coalesce(o.amount, 0) - coalesce(e.amount, 0) as net_profit,
            coalesce(pu.amount, 0) as purchases
       from branches b
       left join lateral (
         select sum(total_amount - refunded_amount) as net_sales,
                sum(total_amount - refunded_amount - (tax_amount - refunded_tax)) as revenue,
                sum(cost_amount) as cogs, count(*) as bills
           from sales where branch_id = b.id and status <> 'void' and sale_date >= $2::date and sale_date < $3::date + 1
       ) s on true
       left join lateral (select sum(amount) as amount from other_income where branch_id = b.id and status = 'recorded' and income_date between $2 and $3) o on true
       left join lateral (select sum(amount) as amount from expenses where branch_id = b.id and status in ('approved', 'paid') and expense_date between $2 and $3) e on true
       left join lateral (select sum(total_amount) as amount from purchases where branch_id = b.id and status not in ('draft', 'cancelled') and purchase_date between $2 and $3) pu on true
      where ($1::uuid[] is null or b.id = any($1))
      order by net_sales desc nulls last, b.name`,
    [branchIds, from, to],
  );
}

export async function expensesByCategory(branchIds: BranchIds, from: string, to: string) {
  return query<{ category: string; amount: number }>(
    `select category, coalesce(sum(amount), 0) as amount from expenses
      where status in ('approved', 'paid') and ($1::uuid[] is null or branch_id = any($1)) and expense_date between $2 and $3
      group by 1 order by amount desc`,
    [branchIds, from, to],
  );
}

export async function otherIncomeByCategory(branchIds: BranchIds, from: string, to: string) {
  return query<{ category: string; amount: number }>(
    `select category, coalesce(sum(amount), 0) as amount from other_income
      where status = 'recorded' and ($1::uuid[] is null or branch_id = any($1)) and income_date between $2 and $3
      group by 1 order by amount desc`,
    [branchIds, from, to],
  );
}

/** Profit and loss statement for a window. */
export async function profitAndLoss(branchIds: BranchIds, from: string, to: string) {
  const [totals, expenses, other] = await Promise.all([
    financeTotals(branchIds, from, to),
    expensesByCategory(branchIds, from, to),
    otherIncomeByCategory(branchIds, from, to),
  ]);
  const s = totals.sales;
  return {
    lines: {
      gross_sales: s.gross_sales,
      returns: s.returns,
      net_sales: s.net_sales,
      tax: s.tax,
      net_revenue: s.net_revenue,
      cogs: s.cogs,
      gross_profit: totals.gross_profit,
      other_income: totals.other_income,
      total_expenses: totals.total_expenses,
      net_profit: totals.net_profit,
      gross_margin_percent: s.net_revenue > 0 ? round((totals.gross_profit / s.net_revenue) * 100) : null,
      net_margin_percent: totals.total_income > 0 ? round((totals.net_profit / totals.total_income) * 100) : null,
    },
    expenses_by_category: expenses,
    other_income_by_category: other,
  };
}

const round = (value: number) => Math.round(value * 100) / 100;
