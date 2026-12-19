-- Sales audit fixes (additive only; safe on existing data).
--
-- POS double-submit protection: the POS sends one request id per cart. A double-clicked or
-- network-retried "Complete sale" with the same id returns the sale already recorded instead of
-- billing (and deducting stock) twice. Existing sales keep a null id and are unaffected.
alter table sales add column if not exists client_request_id uuid;
create unique index if not exists uq_sales_client_request
  on sales (branch_id, client_request_id) where client_request_id is not null;

-- Duplicate cheque detection compares cheque number + bank name case-insensitively ("SBI" = "sbi ").
create index if not exists idx_cheques_number_lookup
  on cheques (branch_id, cheque_number, lower(btrim(bank_name)));
