-- AP STOCK WORKING is a monthly stock statement again (see 032); the invoice columns added in 033 are kept but unused.
-- Carry anything entered in the invoice layout over to the statement columns, so no record goes blank.
update finance_ap_stock_working_records
set
  statement_date = coalesce(statement_date, entry_date),
  stock_value = coalesce(stock_value, value),
  closing_stock = coalesce(closing_stock, qty),
  item_description = coalesce(item_description, brand, party_name, invoice_no),
  extra = extra || jsonb_strip_nulls(jsonb_build_object(
    'inv.no', invoice_no, 'PARTY NAME', party_name, 'Transporter', transporter))
where item_description is null
  and (entry_date is not null or party_name is not null or invoice_no is not null);

-- 033 copied the statement columns into `extra`; drop those copies where the column itself holds the value.
update finance_ap_stock_working_records
set extra = extra - array[
  'Statement', 'Size', 'Item Description', 'UOM', 'Opening Balance', 'Receipts', 'Total', 'Production in Cases',
  'Consumption', 'B Transfer', 'Wastage', 'Wastage %', 'Closing Stock', 'Stock Value', 'Basic', 'GST', 'Freight', 'G.Total']
where extra ? 'Item Description' and extra ->> 'Item Description' = item_description;
