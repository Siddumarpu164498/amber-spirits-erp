-- Remove tables that no application code reads or writes (verified 2026-12-05):
--   * finance_materials      — never populated; stock lines store material_name directly.
--                              finance_material_stock_lines.material_id pointed here and was always NULL.
--   * cheque_status_history  — never written; cheque changes are already recorded in activity_logs.
-- Guarded so it refuses to run if either table unexpectedly holds data.
do $$
begin
  if exists (select 1 from finance_material_stock_lines where material_id is not null) then
    raise exception 'finance_material_stock_lines.material_id has values — aborting drop';
  end if;
  if exists (select 1 from finance_materials) then
    raise exception 'finance_materials is not empty — aborting drop';
  end if;
  if exists (select 1 from cheque_status_history) then
    raise exception 'cheque_status_history is not empty — aborting drop';
  end if;
end $$;

alter table finance_material_stock_lines drop column if exists material_id;
drop table if exists finance_materials;
drop table if exists cheque_status_history;
