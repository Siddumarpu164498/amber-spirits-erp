import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { resolveBranchFilter } from '../../lib/branchScope.js';
import { addDays, businessToday, daysBetween, previousWindow, resolveDateRange } from '../../lib/dates.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { hasPermission } from '../../services/access.service.js';
import {
  branchPerformance, financeSeries, financeTotals, outstandingBalances, salesMetrics,
} from '../../services/finance.service.js';

const router = Router();

const scoped = (column: string) => `($1::uuid[] is null or ${column} = any($1))`;

/**
 * Company / branch dashboard. Every figure is computed from database records for the selected
 * window (`range`, or `from`/`to`) and branch filter; sections the user may not see are null.
 */
router.get('/summary', requirePermission('dashboard.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const previous = previousWindow(range);
  const can = (permission: string) => hasPermission(auth, permission);
  const today = businessToday();
  const params = [branchIds];
  const windowParams = [branchIds, range.from, range.to];
  const bucket = daysBetween(range.from, range.to) > 92 ? 'month' : 'day';
  const seeSales = can('sales.view');
  const seeFinance = can('finance.view') || can('profit_loss.view');

  const [
    branches, sales, revenue, finance, previousFinance, series, comparison, outstanding, topProducts, paymentMethods,
    recentSales, recentPayments, inventory, lowStock, products, employees, vehicles, activities, purchases,
  ] = await Promise.all([
    queryOne<{ total: number; active: number }>(
      `select count(*)::int as total, count(*) filter (where status = 'active')::int as active from branches b where ${scoped('b.id')}`, params,
    ),
    seeSales ? salesMetrics(branchIds, range.from, range.to) : null,
    seeSales
      ? Promise.all([
        salesMetrics(branchIds, today, today),
        salesMetrics(branchIds, addDays(today, -6), today),
        salesMetrics(branchIds, `${today.slice(0, 7)}-01`, today),
        salesMetrics(branchIds, `${today.slice(0, 4)}-01-01`, today),
      ])
      : null,
    seeFinance ? financeTotals(branchIds, range.from, range.to) : null,
    seeFinance ? financeTotals(branchIds, previous.from, previous.to) : seeSales ? salesMetrics(branchIds, previous.from, previous.to).then((s) => ({ sales: s })) : null,
    seeFinance || seeSales ? financeSeries(branchIds, range.from, range.to, bucket) : null,
    seeSales ? branchPerformance(branchIds, range.from, range.to) : null,
    seeFinance || can('payments.view') || can('cheques.view') ? outstandingBalances(branchIds) : null,
    seeSales
      ? query(
        `select p.id, p.name, p.brand, p.volume_ml, sum(si.quantity - si.returned_quantity)::int as quantity,
                sum(si.line_total * (si.quantity - si.returned_quantity) / si.quantity) as revenue
           from sale_items si join sales s on s.id = si.sale_id join products p on p.id = si.product_id
          where s.status <> 'void' and ${scoped('s.branch_id')} and s.sale_date >= $2::date and s.sale_date < $3::date + 1
          group by p.id having sum(si.quantity - si.returned_quantity) > 0 order by revenue desc limit 8`,
        windowParams,
      )
      : null,
    seeSales
      ? query(
        `select coalesce(s.payment_method, 'other') as method, sum(s.total_amount - s.refunded_amount) as total, count(*)::int as count
           from sales s where s.status <> 'void' and ${scoped('s.branch_id')} and s.sale_date >= $2::date and s.sale_date < $3::date + 1
          group by 1 order by total desc`,
        windowParams,
      )
      : null,
    seeSales
      ? query(
        `select s.id, s.invoice_number, s.sale_date, s.total_amount, s.refunded_amount, s.status, s.payment_status, s.payment_method,
                b.name as branch_name, c.full_name as customer_name, u.full_name as cashier_name
           from sales s join branches b on b.id = s.branch_id left join customers c on c.id = s.customer_id left join users u on u.id = s.cashier_user_id
          where ${scoped('s.branch_id')} order by s.sale_date desc limit 8`,
        params,
      )
      : null,
    can('payments.view') || can('finance.view')
      ? query(
        `select p.id, p.direction, p.amount, p.method, p.payment_date, p.status, p.party_type, b.name as branch_name,
                coalesce(c.full_name, s.name, e.full_name) as party_name, r.receipt_number
           from payments p join branches b on b.id = p.branch_id left join customers c on c.id = p.customer_id
           left join suppliers s on s.id = p.supplier_id left join employees e on e.id = p.employee_id left join receipts r on r.payment_id = p.id
          where ${scoped('p.branch_id')} order by p.created_at desc limit 8`,
        params,
      )
      : null,
    can('inventory.view')
      ? queryOne(
        `select coalesce(sum(bi.quantity), 0)::int as total_units, coalesce(sum(bi.quantity * p.cost_price), 0) as stock_value,
                coalesce(sum(bi.quantity * p.selling_price), 0) as retail_value,
                count(*) filter (where bi.quantity = 0 and bi.is_active)::int as out_of_stock_count,
                count(*) filter (where bi.quantity > 0 and bi.quantity <= bi.reorder_level)::int as low_stock_count,
                count(distinct bi.product_id) filter (where bi.quantity > 0)::int as products_in_stock
           from branch_inventory bi join products p on p.id = bi.product_id where ${scoped('bi.branch_id')}`,
        params,
      )
      : null,
    can('inventory.view')
      ? query(
        `select bi.id, bi.product_id, p.name as product_name, p.sku, p.volume_ml, b.name as branch_name, bi.quantity, bi.reorder_level
           from branch_inventory bi join products p on p.id = bi.product_id join branches b on b.id = bi.branch_id
          where bi.is_active and p.is_active and bi.quantity <= bi.reorder_level and ${scoped('bi.branch_id')}
          order by bi.quantity asc, p.name limit 8`,
        params,
      )
      : null,
    can('products.view')
      ? queryOne(
        `select count(*)::int as total, count(*) filter (where p.is_active)::int as active from products p
          where $1::uuid[] is null or exists (select 1 from branch_inventory bi where bi.product_id = p.id and bi.branch_id = any($1))`,
        params,
      )
      : null,
    can('employees.view')
      ? queryOne(
        `select count(*) filter (where e.status = 'active')::int as active, count(*) filter (where e.status = 'on_leave')::int as on_leave,
                count(*) filter (where e.status in ('active', 'on_leave'))::int as total,
                (select count(*)::int from attendance a where a.attendance_date = $2 and a.status in ('present', 'half_day') and ${scoped('a.branch_id')}) as present_today,
                (select count(*)::int from employee_leaves l where l.status = 'pending' and ${scoped('l.branch_id')}) as pending_leaves
           from employees e where ${scoped('e.branch_id')}`,
        [branchIds, today],
      )
      : null,
    can('vehicles.view')
      ? query(
        `select v.status, count(*)::int as count from vehicles v where ${scoped('v.branch_id')} group by 1`, params,
      )
      : null,
    query(
      `select a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at, u.full_name as user_name, b.name as branch_name
         from activity_logs a left join users u on u.id = a.user_id left join branches b on b.id = a.branch_id
        where ($2::boolean or a.user_id = $3) and ($1::uuid[] is null or a.branch_id = any($1))
          and a.action not like 'auth.%'
        order by a.created_at desc limit 10`,
      [branchIds, can('audit.view'), auth.user.id],
    ),
    can('purchases.view')
      ? queryOne(
        `select coalesce(sum(total_amount) filter (where purchase_date between $2 and $3 and status not in ('draft', 'cancelled')), 0) as total,
                count(*) filter (where purchase_date between $2 and $3 and status not in ('draft', 'cancelled'))::int as count,
                count(*) filter (where status in ('ordered', 'partially_received'))::int as open_orders,
                (select count(*)::int from purchase_receipts pr where pr.status = 'pending' and ${scoped('pr.branch_id')}) as awaiting_verification
           from purchases p where ${scoped('p.branch_id')}`,
        windowParams,
      )
      : null,
  ]);

  const priorNet = previousFinance?.sales.net_sales ?? null;
  // Sales-only roles (e.g. Sales/cashier) see revenue and bill counts, never cost, expenses or profit.
  const salesOnlySeries = series && !seeFinance
    ? series.map(({ period, revenue, bills }) => ({ period, revenue, bills }))
    : series;
  const salesOnlyComparison = comparison && !seeFinance
    ? (comparison as Array<Record<string, unknown>>).map(({ id, name, code, status, net_sales, revenue, bills }) => ({ id, name, code, status, net_sales, revenue, bills }))
    : comparison;
  res.json({
    data: {
      scope: branchIds === null ? 'all' : branchIds.length === 1 ? branchIds[0] : 'assigned',
      generated_at: new Date().toISOString(),
      range, previous, bucket,
      branches,
      sales: sales && {
        ...sales,
        cogs: seeFinance ? sales.cogs : null,
        avg_bill: sales.bills ? Math.round((sales.net_sales / sales.bills) * 100) / 100 : 0,
        previous_net_sales: priorNet,
        revenue: revenue && { today: revenue[0].net_sales, week: revenue[1].net_sales, month: revenue[2].net_sales, year: revenue[3].net_sales },
      },
      finance: finance && {
        ...finance,
        previous: seeFinance && previousFinance ? (() => {
          const prior = previousFinance as Awaited<ReturnType<typeof financeTotals>>;
          return { net_profit: prior.net_profit, total_expenses: prior.total_expenses, gross_profit: prior.gross_profit };
        })() : null,
      },
      outstanding,
      purchases,
      series: salesOnlySeries,
      branch_comparison: salesOnlyComparison,
      top_products: topProducts,
      payment_methods: paymentMethods,
      recent_sales: recentSales,
      recent_payments: recentPayments,
      // Stock at cost is purchase-price data: only finance and purchasing roles see it.
      inventory: inventory && {
        ...inventory,
        stock_value: seeFinance || can('purchases.view') ? (inventory as { stock_value: number }).stock_value : null,
        low_stock_items: lowStock,
      },
      products,
      employees,
      vehicles: vehicles && {
        total: vehicles.reduce((sum, row) => sum + (row as { count: number }).count, 0),
        by_status: Object.fromEntries(vehicles.map((row) => [(row as { status: string }).status, (row as { count: number }).count])),
      },
      activities,
    },
  });
});

export default router;
