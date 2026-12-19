import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { resolveBranchFilter } from '../../lib/branchScope.js';
import { resolveDateRange } from '../../lib/dates.js';
import { forbidden } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { canSeeCost, hasPermission } from '../../services/access.service.js';
import { receivedValueSql } from '../../services/ledger.service.js';
import { profitAndLoss } from '../../services/finance.service.js';

const router = Router();

type ColumnType = 'text' | 'number' | 'money' | 'percent' | 'date' | 'datetime' | 'status';
interface Column {
  key: string; label: string; type: ColumnType; total?: boolean;
  /** Cost / margin data: shown only to roles with finance, P&L or purchasing access. */
  cost?: true;
}
interface ReportDef {
  title: string;
  group: 'Sales' | 'Inventory' | 'Purchasing' | 'People' | 'Finance' | 'Fleet' | 'System';
  /** Any one of these permissions allows the report. */
  permissions: string[];
  columns: Column[];
  /** SQL using $1 = branch ids (null = all), $2 = from date, $3 = to date. */
  sql: string;
  orderBy: string;
  usesDates?: boolean;
}

const SALES_NET = `s.total_amount - s.refunded_amount`;
const SALES_REVENUE = `s.total_amount - s.refunded_amount - (s.tax_amount - s.refunded_tax)`;
const SALES_WHERE = `s.status <> 'void' and ($1::uuid[] is null or s.branch_id = any($1)) and s.sale_date >= $2::date and s.sale_date < $3::date + 1`;

const REPORTS: Record<string, ReportDef> = {
  daily_sales: {
    title: 'Daily sales', group: 'Sales', permissions: ['reports.view', 'sales.view'], orderBy: 'day desc, branch',
    columns: [
      { key: 'day', label: 'Date', type: 'date' }, { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'bills', label: 'Bills', type: 'number', total: true }, { key: 'items', label: 'Units', type: 'number', total: true },
      { key: 'gross_sales', label: 'Gross sales', type: 'money', total: true }, { key: 'discount', label: 'Discounts', type: 'money', total: true },
      { key: 'returns', label: 'Returns', type: 'money', total: true }, { key: 'net_sales', label: 'Net sales', type: 'money', total: true },
      { key: 'tax', label: 'Tax', type: 'money', total: true }, { key: 'cogs', label: 'Cost of goods', type: 'money', total: true, cost: true },
      { key: 'gross_profit', label: 'Gross profit', type: 'money', total: true, cost: true },
    ],
    sql: `select to_char(date_trunc('day', s.sale_date), 'YYYY-MM-DD') as day, b.name as branch, count(*)::int as bills,
                 coalesce(sum((select sum(si.quantity - si.returned_quantity) from sale_items si where si.sale_id = s.id)), 0)::int as items,
                 sum(s.total_amount) as gross_sales, sum(s.discount_amount) as discount, sum(s.refunded_amount) as returns,
                 sum(${SALES_NET}) as net_sales, sum(s.tax_amount - s.refunded_tax) as tax, sum(s.cost_amount) as cogs,
                 sum(${SALES_REVENUE} - s.cost_amount) as gross_profit
            from sales s join branches b on b.id = s.branch_id where ${SALES_WHERE} group by 1, 2`,
  },
  monthly_sales: {
    title: 'Monthly sales', group: 'Sales', permissions: ['reports.view', 'sales.view'], orderBy: 'month desc, branch',
    columns: [
      { key: 'month', label: 'Month', type: 'text' }, { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'bills', label: 'Bills', type: 'number', total: true }, { key: 'net_sales', label: 'Net sales', type: 'money', total: true },
      { key: 'tax', label: 'Tax', type: 'money', total: true }, { key: 'revenue', label: 'Revenue (ex tax)', type: 'money', total: true },
      { key: 'cogs', label: 'Cost of goods', type: 'money', total: true, cost: true }, { key: 'gross_profit', label: 'Gross profit', type: 'money', total: true, cost: true },
      { key: 'avg_bill', label: 'Average bill', type: 'money' },
    ],
    sql: `select to_char(date_trunc('month', s.sale_date), 'YYYY-MM') as month, b.name as branch, count(*)::int as bills,
                 sum(${SALES_NET}) as net_sales, sum(s.tax_amount - s.refunded_tax) as tax, sum(${SALES_REVENUE}) as revenue,
                 sum(s.cost_amount) as cogs, sum(${SALES_REVENUE} - s.cost_amount) as gross_profit,
                 round(avg(${SALES_NET}), 2) as avg_bill
            from sales s join branches b on b.id = s.branch_id where ${SALES_WHERE} group by 1, 2`,
  },
  branch_comparison: {
    title: 'Branch comparison', group: 'Sales', permissions: ['reports.view', 'profit_loss.view'], orderBy: 'net_sales desc',
    columns: [
      { key: 'branch', label: 'Branch', type: 'text' }, { key: 'bills', label: 'Bills', type: 'number', total: true },
      { key: 'net_sales', label: 'Net sales', type: 'money', total: true }, { key: 'gross_profit', label: 'Gross profit', type: 'money', total: true },
      { key: 'other_income', label: 'Other income', type: 'money', total: true }, { key: 'expenses', label: 'Expenses', type: 'money', total: true },
      { key: 'net_profit', label: 'Net profit', type: 'money', total: true }, { key: 'purchases', label: 'Purchases', type: 'money', total: true },
      { key: 'stock_value', label: 'Stock value (cost)', type: 'money', total: true },
    ],
    sql: `select b.name as branch, coalesce(s.bills, 0)::int as bills, coalesce(s.net_sales, 0) as net_sales,
                 coalesce(s.revenue, 0) - coalesce(s.cogs, 0) as gross_profit, coalesce(o.amount, 0) as other_income, coalesce(e.amount, 0) as expenses,
                 coalesce(s.revenue, 0) - coalesce(s.cogs, 0) + coalesce(o.amount, 0) - coalesce(e.amount, 0) as net_profit,
                 coalesce(pu.amount, 0) as purchases, coalesce(st.value, 0) as stock_value
            from branches b
            left join lateral (select count(*) as bills, sum(${SALES_NET}) as net_sales, sum(${SALES_REVENUE}) as revenue, sum(s.cost_amount) as cogs
                                 from sales s where s.branch_id = b.id and s.status <> 'void' and s.sale_date >= $2::date and s.sale_date < $3::date + 1) s on true
            left join lateral (select sum(amount) as amount from other_income where branch_id = b.id and status = 'recorded' and income_date between $2 and $3) o on true
            left join lateral (select sum(amount) as amount from expenses where branch_id = b.id and status in ('approved', 'paid') and expense_date between $2 and $3) e on true
            left join lateral (select sum(total_amount) as amount from purchases where branch_id = b.id and status not in ('draft', 'cancelled') and purchase_date between $2 and $3) pu on true
            left join lateral (select sum(bi.quantity * p.cost_price) as value from branch_inventory bi join products p on p.id = bi.product_id where bi.branch_id = b.id) st on true
           where ($1::uuid[] is null or b.id = any($1))`,
  },
  product_sales: {
    title: 'Product sales', group: 'Sales', permissions: ['reports.view', 'sales.view'], orderBy: 'revenue desc',
    columns: [
      { key: 'sku', label: 'SKU', type: 'text' }, { key: 'product', label: 'Product', type: 'text' }, { key: 'brand', label: 'Brand', type: 'text' },
      { key: 'category', label: 'Category', type: 'text' }, { key: 'size', label: 'Size (ml)', type: 'number' },
      { key: 'units', label: 'Units sold', type: 'number', total: true }, { key: 'returned', label: 'Returned', type: 'number', total: true },
      { key: 'revenue', label: 'Net sales', type: 'money', total: true }, { key: 'cost', label: 'Cost', type: 'money', total: true, cost: true },
      { key: 'profit', label: 'Gross profit', type: 'money', total: true, cost: true }, { key: 'margin', label: 'Margin %', type: 'percent', cost: true },
    ],
    sql: `select p.sku, p.name as product, p.brand, c.name as category, p.volume_ml as size,
                 sum(si.quantity)::int as units, sum(si.returned_quantity)::int as returned,
                 sum(si.line_total * (si.quantity - si.returned_quantity) / si.quantity) as revenue,
                 sum(si.unit_cost * (si.quantity - si.returned_quantity)) as cost,
                 sum((si.line_total - si.tax_amount) * (si.quantity - si.returned_quantity) / si.quantity - si.unit_cost * (si.quantity - si.returned_quantity)) as profit,
                 case when sum((si.line_total - si.tax_amount) * (si.quantity - si.returned_quantity) / si.quantity) > 0
                      then round(100 * sum((si.line_total - si.tax_amount) * (si.quantity - si.returned_quantity) / si.quantity - si.unit_cost * (si.quantity - si.returned_quantity))
                                 / sum((si.line_total - si.tax_amount) * (si.quantity - si.returned_quantity) / si.quantity), 2) end as margin
            from sale_items si join sales s on s.id = si.sale_id join products p on p.id = si.product_id
            left join product_categories c on c.id = p.category_id
           where ${SALES_WHERE} group by p.id, c.name`,
  },
  stock: {
    title: 'Stock', group: 'Inventory', permissions: ['reports.view', 'inventory.view'], orderBy: 'branch, product', usesDates: false,
    columns: [
      { key: 'branch', label: 'Branch', type: 'text' }, { key: 'sku', label: 'SKU', type: 'text' }, { key: 'product', label: 'Product', type: 'text' },
      { key: 'category', label: 'Category', type: 'text' }, { key: 'quantity', label: 'Quantity', type: 'number', total: true },
      { key: 'reorder_level', label: 'Reorder level', type: 'number' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'cost_value', label: 'Value at cost', type: 'money', total: true, cost: true }, { key: 'retail_value', label: 'Value at selling price', type: 'money', total: true },
    ],
    sql: `select b.name as branch, p.sku, p.name as product, c.name as category, bi.quantity, bi.reorder_level,
                 case when bi.quantity = 0 then 'out_of_stock' when bi.quantity <= bi.reorder_level then 'low_stock' else 'in_stock' end as status,
                 bi.quantity * p.cost_price as cost_value, bi.quantity * p.selling_price as retail_value
            from branch_inventory bi join products p on p.id = bi.product_id join branches b on b.id = bi.branch_id
            left join product_categories c on c.id = p.category_id
           where ($1::uuid[] is null or bi.branch_id = any($1)) and (bi.is_active or bi.quantity > 0)`,
  },
  purchases: {
    title: 'Purchases', group: 'Purchasing', permissions: ['reports.view', 'purchases.view'], orderBy: 'purchase_date desc',
    columns: [
      { key: 'purchase_number', label: 'PO number', type: 'text' }, { key: 'purchase_date', label: 'Date', type: 'date' },
      { key: 'branch', label: 'Branch', type: 'text' }, { key: 'supplier', label: 'Supplier', type: 'text' },
      { key: 'supplier_invoice', label: 'Supplier invoice', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'total_amount', label: 'Total', type: 'money', total: true }, { key: 'paid_amount', label: 'Paid', type: 'money', total: true },
      { key: 'balance', label: 'Balance', type: 'money', total: true }, { key: 'payment_status', label: 'Payment', type: 'status' },
    ],
    sql: `select p.purchase_number, p.purchase_date, b.name as branch, s.name as supplier, p.supplier_invoice, p.status,
                 p.total_amount, p.paid_amount, greatest(p.total_amount - p.paid_amount, 0) as balance, p.payment_status
            from purchases p join branches b on b.id = p.branch_id join suppliers s on s.id = p.supplier_id
           where ($1::uuid[] is null or p.branch_id = any($1)) and p.purchase_date between $2 and $3 and p.status <> 'draft'`,
  },
  suppliers: {
    title: 'Suppliers', group: 'Purchasing', permissions: ['reports.view', 'suppliers.view'], orderBy: 'outstanding desc',
    columns: [
      { key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'scope', label: 'Branch', type: 'text' }, { key: 'gstin', label: 'GSTIN', type: 'text' },
      { key: 'purchases_in_period', label: 'Purchases (period)', type: 'money', total: true },
      { key: 'paid_in_period', label: 'Paid (period)', type: 'money', total: true },
      { key: 'outstanding', label: 'Outstanding balance', type: 'money', total: true }, { key: 'status', label: 'Status', type: 'status' },
    ],
    sql: `select s.name as supplier, coalesce(b.name, 'All branches') as scope, s.tax_number as gstin,
                 coalesce((select sum(total_amount) from purchases p where p.supplier_id = s.id and p.status not in ('draft', 'cancelled')
                            and ($1::uuid[] is null or p.branch_id = any($1)) and p.purchase_date between $2 and $3), 0) as purchases_in_period,
                 coalesce((select sum(case when direction = 'out' then amount else -amount end) from payments p where p.supplier_id = s.id and p.status = 'completed'
                            and ($1::uuid[] is null or p.branch_id = any($1)) and p.payment_date >= $2::date and p.payment_date < $3::date + 1), 0) as paid_in_period,
                 s.opening_balance
                   + coalesce((select sum(${receivedValueSql('p')}) from purchases p where p.supplier_id = s.id and p.status not in ('draft', 'cancelled') and ($1::uuid[] is null or p.branch_id = any($1))), 0)
                   - coalesce((select sum(case when direction = 'out' then amount else -amount end) from payments p where p.supplier_id = s.id and p.status = 'completed' and ($1::uuid[] is null or p.branch_id = any($1))), 0) as outstanding,
                 s.status
            from suppliers s left join branches b on b.id = s.branch_id
           where ($1::uuid[] is null or s.branch_id is null or s.branch_id = any($1))`,
  },
  employees: {
    title: 'Employees', group: 'People', permissions: ['reports.view', 'employees.view'], orderBy: 'net_sales desc, name',
    columns: [
      { key: 'employee_code', label: 'Code', type: 'text' }, { key: 'name', label: 'Name', type: 'text' }, { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'designation', label: 'Designation', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'monthly_salary', label: 'Monthly salary', type: 'money', total: true }, { key: 'bills', label: 'Bills', type: 'number', total: true },
      { key: 'net_sales', label: 'Net sales', type: 'money', total: true }, { key: 'days_present', label: 'Days present', type: 'number', total: true },
      { key: 'commission', label: 'Commission', type: 'money', total: true },
    ],
    sql: `select e.employee_code, e.full_name as name, b.name as branch, e.designation, e.status, e.monthly_salary,
                 coalesce(sl.bills, 0)::int as bills, coalesce(sl.net_sales, 0) as net_sales,
                 (select count(*)::int from attendance a where a.employee_id = e.id and a.status in ('present', 'half_day') and a.attendance_date between $2 and $3) as days_present,
                 coalesce((select sum(commission_amount) from commission_records c where c.employee_id = e.id and c.status <> 'cancelled' and c.period_start >= $2 and c.period_end <= $3), 0) as commission
            from employees e join branches b on b.id = e.branch_id
            left join lateral (select count(*) as bills, sum(${SALES_NET}) as net_sales from sales s
                                where s.cashier_user_id = e.user_id and s.status <> 'void' and s.sale_date >= $2::date and s.sale_date < $3::date + 1) sl on e.user_id is not null
           where ($1::uuid[] is null or e.branch_id = any($1))`,
  },
  attendance: {
    title: 'Attendance', group: 'People', permissions: ['reports.view', 'attendance.update', 'employees.view'], orderBy: 'branch, name',
    columns: [
      { key: 'employee_code', label: 'Code', type: 'text' }, { key: 'name', label: 'Name', type: 'text' }, { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'present', label: 'Present', type: 'number', total: true }, { key: 'half_day', label: 'Half days', type: 'number', total: true },
      { key: 'absent', label: 'Absent', type: 'number', total: true }, { key: 'leave', label: 'Leave', type: 'number', total: true },
      { key: 'holiday', label: 'Holiday', type: 'number', total: true }, { key: 'hours', label: 'Hours worked', type: 'number', total: true },
    ],
    sql: `select e.employee_code, e.full_name as name, b.name as branch,
                 count(a.id) filter (where a.status = 'present')::int as present, count(a.id) filter (where a.status = 'half_day')::int as half_day,
                 count(a.id) filter (where a.status = 'absent')::int as absent, count(a.id) filter (where a.status = 'leave')::int as leave,
                 count(a.id) filter (where a.status = 'holiday')::int as holiday,
                 coalesce(round(sum(extract(epoch from (a.check_out - a.check_in)) / 3600.0)::numeric, 2), 0) as hours
            from employees e join branches b on b.id = e.branch_id
            left join attendance a on a.employee_id = e.id and a.attendance_date between $2 and $3
           where ($1::uuid[] is null or e.branch_id = any($1)) and (e.status in ('active', 'on_leave') or a.id is not null)
           group by e.id, b.name`,
  },
  finance: {
    title: 'Finance (daily)', group: 'Finance', permissions: ['reports.view', 'finance.view'], orderBy: 'day desc',
    columns: [
      { key: 'day', label: 'Date', type: 'date' }, { key: 'revenue', label: 'Sales revenue (ex tax)', type: 'money', total: true },
      { key: 'other_income', label: 'Other income', type: 'money', total: true }, { key: 'cogs', label: 'Cost of goods', type: 'money', total: true },
      { key: 'expenses', label: 'Expenses', type: 'money', total: true }, { key: 'net_profit', label: 'Net profit', type: 'money', total: true },
      { key: 'cash_in', label: 'Money received', type: 'money', total: true }, { key: 'cash_out', label: 'Money paid', type: 'money', total: true },
    ],
    sql: `select to_char(d, 'YYYY-MM-DD') as day, coalesce(s.revenue, 0) as revenue, coalesce(o.amount, 0) as other_income, coalesce(s.cogs, 0) as cogs,
                 coalesce(e.amount, 0) as expenses, coalesce(s.revenue, 0) - coalesce(s.cogs, 0) + coalesce(o.amount, 0) - coalesce(e.amount, 0) as net_profit,
                 coalesce(p.cash_in, 0) as cash_in, coalesce(p.cash_out, 0) as cash_out
            from generate_series($2::date, $3::date, '1 day') d
            left join lateral (select sum(${SALES_REVENUE}) as revenue, sum(s.cost_amount) as cogs from sales s
                                where s.status <> 'void' and ($1::uuid[] is null or s.branch_id = any($1)) and s.sale_date >= d and s.sale_date < d + interval '1 day') s on true
            left join lateral (select sum(amount) as amount from other_income where status = 'recorded' and ($1::uuid[] is null or branch_id = any($1)) and income_date = d::date) o on true
            left join lateral (select sum(amount) as amount from expenses where status in ('approved', 'paid') and ($1::uuid[] is null or branch_id = any($1)) and expense_date = d::date) e on true
            left join lateral (select sum(amount) filter (where direction = 'in') as cash_in, sum(amount) filter (where direction = 'out') as cash_out from payments
                                where status = 'completed' and ($1::uuid[] is null or branch_id = any($1)) and payment_date >= d and payment_date < d + interval '1 day') p on true`,
  },
  expenses: {
    title: 'Expenses', group: 'Finance', permissions: ['reports.view', 'expenses.view'], orderBy: 'expense_date desc',
    columns: [
      { key: 'expense_date', label: 'Date', type: 'date' }, { key: 'branch', label: 'Branch', type: 'text' }, { key: 'category', label: 'Category', type: 'status' },
      { key: 'description', label: 'Description', type: 'text' }, { key: 'vendor', label: 'Vendor', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money', total: true }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'payment_method', label: 'Method', type: 'status' }, { key: 'reference', label: 'Reference', type: 'text' },
    ],
    sql: `select e.expense_date, b.name as branch, e.category, e.description, e.vendor, e.amount, e.status, e.payment_method, e.reference
            from expenses e join branches b on b.id = e.branch_id
           where ($1::uuid[] is null or e.branch_id = any($1)) and e.expense_date between $2 and $3`,
  },
  profit_loss: {
    title: 'Profit & loss by branch', group: 'Finance', permissions: ['reports.view', 'profit_loss.view'], orderBy: 'branch',
    columns: [
      { key: 'branch', label: 'Branch', type: 'text' }, { key: 'gross_sales', label: 'Gross sales', type: 'money', total: true },
      { key: 'returns', label: 'Returns', type: 'money', total: true }, { key: 'tax', label: 'Tax', type: 'money', total: true },
      { key: 'net_revenue', label: 'Net revenue', type: 'money', total: true }, { key: 'cogs', label: 'Cost of goods', type: 'money', total: true },
      { key: 'gross_profit', label: 'Gross profit', type: 'money', total: true }, { key: 'other_income', label: 'Other income', type: 'money', total: true },
      { key: 'expenses', label: 'Expenses', type: 'money', total: true }, { key: 'net_profit', label: 'Net profit', type: 'money', total: true },
    ],
    sql: `select b.name as branch, coalesce(s.gross, 0) as gross_sales, coalesce(s.returns, 0) as returns, coalesce(s.tax, 0) as tax,
                 coalesce(s.revenue, 0) as net_revenue, coalesce(s.cogs, 0) as cogs, coalesce(s.revenue, 0) - coalesce(s.cogs, 0) as gross_profit,
                 coalesce(o.amount, 0) as other_income, coalesce(e.amount, 0) as expenses,
                 coalesce(s.revenue, 0) - coalesce(s.cogs, 0) + coalesce(o.amount, 0) - coalesce(e.amount, 0) as net_profit
            from branches b
            left join lateral (select sum(s.total_amount) as gross, sum(s.refunded_amount) as returns, sum(s.tax_amount - s.refunded_tax) as tax,
                                      sum(${SALES_REVENUE}) as revenue, sum(s.cost_amount) as cogs
                                 from sales s where s.branch_id = b.id and s.status <> 'void' and s.sale_date >= $2::date and s.sale_date < $3::date + 1) s on true
            left join lateral (select sum(amount) as amount from other_income where branch_id = b.id and status = 'recorded' and income_date between $2 and $3) o on true
            left join lateral (select sum(amount) as amount from expenses where branch_id = b.id and status in ('approved', 'paid') and expense_date between $2 and $3) e on true
           where ($1::uuid[] is null or b.id = any($1))`,
  },
  cheques: {
    title: 'Cheques', group: 'Finance', permissions: ['reports.view', 'cheques.view'], orderBy: 'cheque_date desc',
    columns: [
      { key: 'cheque_number', label: 'Cheque no.', type: 'text' }, { key: 'bank_name', label: 'Bank', type: 'text' },
      { key: 'cheque_date', label: 'Cheque date', type: 'date' }, { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'direction', label: 'Direction', type: 'status' }, { key: 'party_name', label: 'Party', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money', total: true }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'cleared_date', label: 'Cleared on', type: 'date' }, { key: 'bounce_reason', label: 'Bounce reason', type: 'text' },
    ],
    sql: `select c.cheque_number, c.bank_name, c.cheque_date, b.name as branch, c.direction, c.party_name, c.amount, c.status, c.cleared_date, c.bounce_reason
            from cheques c join branches b on b.id = c.branch_id
           where ($1::uuid[] is null or c.branch_id = any($1)) and c.cheque_date between $2 and $3`,
  },
  vehicles: {
    title: 'Vehicles', group: 'Fleet', permissions: ['reports.view', 'vehicles.view'], orderBy: 'registration_number',
    columns: [
      { key: 'registration_number', label: 'Registration', type: 'text' }, { key: 'vehicle_type', label: 'Type', type: 'status' },
      { key: 'branch', label: 'Branch', type: 'text' }, { key: 'driver', label: 'Driver', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'trips', label: 'Trips', type: 'number', total: true }, { key: 'distance_km', label: 'Distance (km)', type: 'number', total: true },
      { key: 'fuel_litres', label: 'Fuel (L)', type: 'number', total: true }, { key: 'fuel_cost', label: 'Fuel cost', type: 'money', total: true },
      { key: 'maintenance_cost', label: 'Maintenance', type: 'money', total: true }, { key: 'next_service_due', label: 'Next service', type: 'date' },
      { key: 'insurance_expiry', label: 'Insurance expiry', type: 'date' },
    ],
    sql: `select v.registration_number, v.vehicle_type, b.name as branch, u.full_name as driver, v.status,
                 (select count(*)::int from vehicle_trips t where t.vehicle_id = v.id and t.status = 'completed' and t.end_time >= $2::date and t.end_time < $3::date + 1) as trips,
                 coalesce((select sum(distance_km) from vehicle_trips t where t.vehicle_id = v.id and t.status = 'completed' and t.end_time >= $2::date and t.end_time < $3::date + 1), 0) as distance_km,
                 coalesce((select sum(litres) from vehicle_fuel_logs f where f.vehicle_id = v.id and f.fill_date between $2 and $3), 0) as fuel_litres,
                 coalesce((select sum(amount) from vehicle_fuel_logs f where f.vehicle_id = v.id and f.fill_date between $2 and $3), 0) as fuel_cost,
                 coalesce((select sum(cost) from vehicle_maintenance m where m.vehicle_id = v.id and m.status = 'completed' and m.service_date between $2 and $3), 0) as maintenance_cost,
                 v.next_service_due, v.insurance_expiry
            from vehicles v join branches b on b.id = v.branch_id left join users u on u.id = v.driver_user_id
           where ($1::uuid[] is null or v.branch_id = any($1))`,
  },
  excel_imports: {
    title: 'Excel imports', group: 'System', permissions: ['reports.view', 'excel.view'], orderBy: 'created_at desc',
    columns: [
      { key: 'created_at', label: 'Uploaded', type: 'datetime' }, { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'import_type', label: 'Data type', type: 'status' }, { key: 'file_name', label: 'File', type: 'text' },
      { key: 'total_rows', label: 'Rows', type: 'number', total: true }, { key: 'success_rows', label: 'Imported', type: 'number', total: true },
      { key: 'failed_rows', label: 'Failed', type: 'number', total: true }, { key: 'skipped_rows', label: 'Skipped', type: 'number', total: true },
      { key: 'status', label: 'Status', type: 'status' }, { key: 'imported_by', label: 'Uploaded by', type: 'text' },
    ],
    sql: `select i.created_at, coalesce(b.name, 'Company-wide') as branch, i.import_type, i.file_name, i.total_rows, i.success_rows, i.failed_rows,
                 i.skipped_rows, i.status, u.full_name as imported_by
            from excel_imports i left join branches b on b.id = i.branch_id left join users u on u.id = i.imported_by
           where ($1::uuid[] is null or i.branch_id = any($1)) and i.created_at >= $2::date and i.created_at < $3::date + 1`,
  },
};

/**
 * A report needs `reports.view` (access to the Reports module) AND access to the data it shows
 * (e.g. profit_loss.view for P&L). Previously reports.view alone opened every report, so a Stock
 * user could read profit, expense and employee reports.
 */
const allowed = (auth: ReturnType<typeof getAuth>, def: ReportDef) => {
  if (!hasPermission(auth, 'reports.view')) return false;
  const dataPermissions = def.permissions.filter((permission) => permission !== 'reports.view');
  return dataPermissions.length === 0 || dataPermissions.some((permission) => hasPermission(auth, permission));
};

router.get('/', requirePermission('reports.view'), (req, res) => {
  const auth = getAuth(req);
  res.json({
    data: Object.entries(REPORTS).filter(([, def]) => allowed(auth, def)).map(([type, def]) => ({
      type, title: def.title, group: def.group, uses_dates: def.usesDates !== false,
    })),
  });
});

const reportQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  search: z.string().trim().max(100).optional(),
  /** Export returns every row (capped) instead of a page. */
  export: z.enum(['true', 'false']).optional(),
});

router.get('/:type', requirePermission('reports.view'), async (req, res) => {
  const auth = getAuth(req);
  const type = parse(z.enum(Object.keys(REPORTS) as [string, ...string[]]), req.params.type);
  const def = REPORTS[type]!;
  if (!allowed(auth, def)) throw forbidden();
  const filters = parse(reportQuery, req.query);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const exporting = filters.export === 'true';

  if (type === 'profit_loss') {
    // Statement totals come from the shared finance service so they always match the Finance page.
    const statement = await profitAndLoss(branchIds, range.from, range.to);
    res.locals.statement = statement;
  }

  const seesCost = canSeeCost(auth);
  const columns = def.columns.filter((column) => seesCost || !column.cost);
  // Search and output cover only the columns this user may see (hidden cost figures cannot be probed by searching).
  const searchable = columns.map((column) => `r.${column.key}::text`).join(`, `);
  const base = `from (${def.sql}) r where ($4::text is null or concat_ws(' ', ${searchable}) ilike '%' || $4 || '%') and $2::date <= $3::date`;
  const params = [branchIds, range.from, range.to, filters.search || null];
  const limit = exporting ? 10_000 : filters.pageSize;
  const offset = exporting ? 0 : (filters.page - 1) * filters.pageSize;
  const totalColumns = columns.filter((column) => column.total);
  const [rows, count, totals] = await Promise.all([
    query(`select ${columns.map((column) => `r.${column.key}`).join(', ')} ${base} order by ${def.orderBy} limit ${limit} offset ${offset}`, params),
    queryOne<{ total: number }>(`select count(*)::int as total ${base}`, params),
    totalColumns.length
      ? queryOne(`select ${totalColumns.map((column) => `coalesce(sum(r.${column.key}), 0) as ${column.key}`).join(', ')} ${base}`, params)
      : Promise.resolve(null),
  ]);
  if (exporting) {
    await logActivity(req, { userId: auth.user.id, action: 'report.exported', entityType: 'report', entityId: type, details: { from: range.from, to: range.to, rows: rows.length } });
  }
  res.json({
    data: {
      type, title: def.title, columns: columns.map(({ cost: _cost, ...column }) => column), rows, totals, range, uses_dates: def.usesDates !== false,
      statement: res.locals.statement ?? null, truncated: exporting && (count?.total ?? 0) > rows.length,
    },
    pagination: { page: exporting ? 1 : filters.page, pageSize: limit, total: count?.total ?? 0 },
  });
});

export default router;
