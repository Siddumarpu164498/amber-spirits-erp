-- AP STOCK WORKING uses the same invoice register columns as Conti / SSPL
-- (DATE, inv.no, PARTY NAME, Brand, Qty, Rate, Value, Transporter).
-- Legacy stock-statement columns are copied into `extra` for optional display.

alter table finance_ap_stock_working_records
  add column if not exists entry_date date,
  add column if not exists invoice_no text,
  add column if not exists party_name text,
  add column if not exists qty numeric(18, 3),
  add column if not exists value numeric(18, 2),
  add column if not exists transporter text;

update finance_ap_stock_working_records
set
  entry_date = coalesce(entry_date, statement_date),
  value = coalesce(value, stock_value),
  qty = coalesce(qty, closing_stock, total_qty, receipts, opening_balance),
  extra = extra || jsonb_strip_nulls(jsonb_build_object(
    'Statement', sheet_name,
    'Size', size,
    'Item Description', item_description,
    'UOM', uom,
    'Opening Balance', opening_balance,
    'Receipts', receipts,
    'Total', total_qty,
    'Production in Cases', production_cases,
    'Consumption', consumption,
    'B Transfer', b_transfer,
    'Wastage', wastage,
    'Wastage %', wastage_pct,
    'Closing Stock', closing_stock,
    'Stock Value', stock_value,
    'Basic', basic_rate,
    'GST', gst_rate,
    'Freight', freight_rate,
    'G.Total', gross_rate
  ))
where deleted_at is null
  and (item_description is not null or sheet_name is not null or opening_balance is not null);

create index if not exists idx_ap_sw_entry_date on finance_ap_stock_working_records (entry_date) where deleted_at is null;
create index if not exists idx_ap_sw_party on finance_ap_stock_working_records (lower(party_name)) where deleted_at is null;