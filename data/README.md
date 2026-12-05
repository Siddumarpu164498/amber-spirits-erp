# data/

Local-only folder for client source files (Excel workbooks, analyses, samples).
Everything here except this README is git-ignored: business data must not be committed.

- `source-excel/` — client workbooks used by `apps/api/scripts/analysis` and as e2e import fixtures
- `samples/` — sample reports

Point scripts elsewhere with `DATA_DIR=/path/to/data`.
