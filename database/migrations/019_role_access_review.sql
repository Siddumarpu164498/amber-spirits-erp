-- Role access review for a spirits manufacturer (Dec 2026). Changes apply to the existing roles only.
--
-- Finance (accountant)
--   * Company-wide: head-office finance reconciles every unit, depot and branch.
--   * + inventory.view, products.view: stock valuation / cost of goods need stock and product cost data.
--   * - depot_outlet.delete: deleting depot offtake data is reserved for Admin.
-- Stock (stock_manager)
--   * + materials.create/update/import: stores maintain the packaging material stock statement.
--   * + government.view, vehicles.view: plan and track dispatches to corporation depots.
--   * - products.delete: master data is deactivated, not deleted, by Stock; deletion is Admin-only.
-- Sales (cashier)
--   * + reports.view: sales and stock reports only (reports now also require each report's own module
--     permission, so Sales cannot open finance, payroll or profit reports).
--   * - depot_outlet.delete: bulk deletion of depot offtake data is reserved for Admin.

update roles set scope = 'company' where code = 'accountant';

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  join permissions p on (r.code, p.code) in (
    ('accountant',    'inventory.view'),
    ('accountant',    'products.view'),
    ('stock_manager', 'materials.create'),
    ('stock_manager', 'materials.update'),
    ('stock_manager', 'materials.import'),
    ('stock_manager', 'government.view'),
    ('stock_manager', 'vehicles.view'),
    ('cashier',       'reports.view')
  )
on conflict do nothing;

delete from role_permissions rp
 using roles r, permissions p
 where rp.role_id = r.id
   and rp.permission_id = p.id
   and (r.code, p.code) in (
     ('accountant',    'depot_outlet.delete'),
     ('stock_manager', 'products.delete'),
     ('cashier',       'depot_outlet.delete')
   );
