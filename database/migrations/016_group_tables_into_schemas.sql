-- Group the application tables into module schemas so the database is navigable
-- (pgAdmin shows 9 folders instead of one flat list). No data, columns or constraints change:
-- ALTER TABLE ... SET SCHEMA moves each table together with its indexes, constraints,
-- triggers and owned sequences.
--
-- Table names stay unique across schemas, and the search_path below lists every schema,
-- so all existing unqualified SQL keeps working. `public` stays first, which means any
-- future CREATE TABLE without a schema still lands in public. Always schema-qualify new tables.

create schema if not exists auth;
create schema if not exists sales;
create schema if not exists stock;
create schema if not exists finance;
create schema if not exists hr;
create schema if not exists fleet;
create schema if not exists government;
create schema if not exists website;
create schema if not exists system;

do $$
declare
  layout constant jsonb := '{
    "auth":       ["users", "roles", "permissions", "role_permissions", "user_permission_overrides",
                   "user_branches", "sessions", "password_reset_tokens", "login_history"],
    "sales":      ["customers", "sales", "sale_items", "sale_returns", "sale_return_items",
                   "sales_targets", "commission_records", "commission_rules"],
    "stock":      ["product_categories", "products", "branch_inventory", "stock_movements",
                   "stock_adjustments", "stock_alerts", "stock_audits", "stock_audit_items",
                   "stock_transfers", "stock_transfer_items", "suppliers", "supplier_products",
                   "purchases", "purchase_items", "purchase_receipts", "purchase_receipt_items"],
    "finance":    ["payments", "cheques", "receipts", "expenses", "other_income",
                   "finance_business_rules", "finance_cost_sheets", "finance_cost_sheet_lines",
                   "finance_cost_sheet_rate_impacts", "finance_cost_sheet_sizes",
                   "finance_cost_sheet_versions", "finance_material_categories",
                   "finance_material_stock_lines", "finance_material_stock_periods"],
    "hr":         ["employees", "employee_leaves", "attendance", "shifts"],
    "fleet":      ["vehicles", "vehicle_trips", "vehicle_fuel_logs", "vehicle_maintenance",
                   "vehicle_locations"],
    "government": ["government_brands", "government_depots", "government_regions",
                   "government_reports", "government_report_entries", "depot_outlet_rows",
                   "depot_outlet_import_jobs", "depot_outlet_import_errors", "spreadsheets",
                   "spreadsheet_columns", "spreadsheet_rows", "spreadsheet_index_values",
                   "units_branches", "units_brands", "units_sizes", "units_reports",
                   "units_report_entries"],
    "website":    ["website_announcements", "website_branches", "website_enquiries",
                   "website_pages", "website_products", "website_publications",
                   "website_settings", "age_verifications"],
    "system":     ["branches", "activity_logs", "notifications", "documents",
                   "document_sequences", "excel_imports", "excel_import_rows"]
  }';
  target text;
  tbl text;
begin
  for target, tbl in
    select s.key, t.value
      from jsonb_each(layout) s, jsonb_array_elements_text(s.value) t
  loop
    if to_regclass(format('public.%I', tbl)) is not null then
      execute format('alter table public.%I set schema %I', tbl, target);
    end if;
  end loop;

  -- Every session (app, psql, pgAdmin) resolves unqualified names across all module schemas.
  execute format(
    'alter database %I set search_path = public, auth, sales, stock, finance, hr, fleet, government, website, system',
    current_database()
  );
end $$;

-- Apply to the current session too, so any later migration in this same run resolves names.
set search_path = public, auth, sales, stock, finance, hr, fleet, government, website, system;
