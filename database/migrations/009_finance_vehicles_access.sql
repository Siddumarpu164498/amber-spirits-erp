-- Finance portal (accountant) can view vehicle tracking maps and trips.
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'accountant'
   and p.code = 'vehicles.view'
on conflict do nothing;
