-- Excel import: allow the master-data and fleet/finance import types added for "Import where Export is".
alter table excel_imports drop constraint if exists excel_imports_import_type_check;
alter table excel_imports add constraint excel_imports_import_type_check
  check (import_type in (
    'sales', 'stock', 'purchases', 'expenses', 'attendance', 'payments', 'suppliers',
    'products', 'customers', 'employees', 'cheques', 'vehicles', 'fuel_logs', 'maintenance',
    'batches', 'sales_targets'
  ));
