-- =====================================================================
-- System roles, permission catalogue and default role grants.
-- Role grants can be changed later from Settings > Roles & Permissions.
-- =====================================================================

insert into roles (code, name, description, scope, level) values
  ('super_admin',    'Super Admin',      'Company owner with unrestricted access to every branch and setting.', 'company', 100),
  ('admin',          'Admin',            'Company administrator managing branches, users and operations.',     'company', 90),
  ('branch_manager', 'Branch Manager',   'Runs day-to-day operations for assigned branches.',                  'branch',  70),
  ('accountant',     'Finance',          'Manages finance, payments, cheques, expenses and reports.',           'branch',  60),
  ('stock_manager',  'Stock',            'Manages products, inventory, purchases and suppliers.',               'branch',  60),
  ('cashier',        'Sales',            'Processes sales and serves customers at the counter.',               'branch',  40),
  ('driver',         'Driver',           'Handles deliveries and vehicle trip updates.',                        'branch',  30);

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values
  ('dashboard', 'dashboard'),
  ('branches', 'branches'),
  ('sales', 'sales'),
  ('products', 'products'),
  ('categories', 'categories'),
  ('inventory', 'inventory'),
  ('purchases', 'purchases'),
  ('suppliers', 'suppliers'),
  ('finance', 'finance'),
  ('payments', 'payments'),
  ('cheques', 'cheques & receipts'),
  ('expenses', 'expenses'),
  ('profit_loss', 'profit & loss'),
  ('employees', 'employees'),
  ('attendance', 'attendance'),
  ('vehicles', 'vehicle tracking'),
  ('excel', 'excel management'),
  ('commissions', 'commission tracking'),
  ('customers', 'customers'),
  ('reports', 'reports'),
  ('website', 'website management'),
  ('notifications', 'notifications'),
  ('settings', 'settings'),
  ('users', 'users'),
  ('roles', 'roles & permissions'),
  ('audit', 'audit logs')
) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action);

-- Super Admin and Admin: everything
insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
where r.code in ('super_admin', 'admin');

-- Helper: grant module/action combinations to a role
create or replace function pg_temp.grant_perms(p_role text, p_modules text[], p_actions text[])
returns void language sql as $$
  insert into role_permissions (role_id, permission_id)
  select r.id, p.id from roles r join permissions p
    on p.module = any(p_modules) and p.action = any(p_actions)
  where r.code = p_role
  on conflict do nothing;
$$;

-- Branch Manager
select pg_temp.grant_perms('branch_manager',
  array['dashboard','branches','sales','products','categories','inventory','purchases','suppliers','finance','payments',
        'cheques','expenses','profit_loss','employees','attendance','vehicles','excel','commissions','customers','reports',
        'notifications','users','audit'],
  array['view']);
select pg_temp.grant_perms('branch_manager',
  array['sales','inventory','purchases','suppliers','payments','cheques','expenses','employees','attendance','vehicles',
        'excel','commissions','customers'],
  array['create','update']);
select pg_temp.grant_perms('branch_manager', array['branches'], array['update']);

-- Accountant
select pg_temp.grant_perms('accountant',
  array['dashboard','branches','sales','purchases','suppliers','finance','payments','cheques','expenses','profit_loss',
        'customers','reports','notifications','commissions','excel'],
  array['view']);
select pg_temp.grant_perms('accountant',
  array['finance','payments','cheques','expenses','commissions','excel'],
  array['create','update']);

-- Stock Manager
select pg_temp.grant_perms('stock_manager',
  array['dashboard','branches','products','categories','inventory','purchases','suppliers','reports','notifications','excel'],
  array['view']);
select pg_temp.grant_perms('stock_manager',
  array['products','categories','inventory','purchases','suppliers','excel'],
  array['create','update']);

-- Employee / Cashier
select pg_temp.grant_perms('cashier',
  array['dashboard','sales','products','inventory','customers','attendance','notifications'],
  array['view']);
select pg_temp.grant_perms('cashier', array['sales','customers'], array['create']);
select pg_temp.grant_perms('cashier', array['customers'], array['update']);

-- Driver
select pg_temp.grant_perms('driver', array['dashboard','vehicles','attendance','notifications'], array['view']);
select pg_temp.grant_perms('driver', array['vehicles'], array['update']);

insert into website_settings (setting_key, value) values
  ('company_profile', '{}'::jsonb);
