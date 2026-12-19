# Audit – Finance, HR & Fleet

## 1. Scope
API: `finance` (P&L, summary, other income, materials, cost sheets, finance rules, imports), `expenses`, `compliance`, `employees`, `attendance` (shifts, leave), `vehicles` (trips, fuel, maintenance, locations, GPS ingest, geo proxy).
Web: Finance (all tabs), Cost Sheet, Materials, Expenses, Profit & Loss, Compliance, Employees, Attendance, Vehicles (all tabs).

## 2. Issues found

| ID | Sev | Description | Where | Status |
|---|---|---|---|---|
| FIN-01 | High | Stored XSS: the other-income category (free text) and branch name were written unescaped into the P&L print window, which runs on the app's origin | `web/pages/profit-loss/ProfitLossPage.tsx` printStatement | Fixed (escaped). The API also now limits the category characters |
| FIN-02 | Medium | Expense and other-income amounts with more than 2 decimals were silently rounded by the DB | `expenses.routes.ts`, `finance.routes.ts` | Fixed (API rejects; forms validate) |
| FIN-03 | Medium | Expenses and other income could be dated in the future (e.g. 2099), which distorts future P&L periods | same | Fixed (API + form `max`) |
| FIN-04 | Medium | The closing-stock rule modes `with_transfer`/`without_transfer` could be selected (enabled = true) but were never calculated | `materials.routes.ts`, `finance-rules.service.ts` | Fixed: `finance.calc.ts` `closingStock`, applied on create/patch |
| FIN-05 | Medium | Cost sheet Qty × Rate was never computed (`value_computed` was always null), and the warning said it could never be confirmed | `cost-sheets.routes.ts` | Fixed: value_computed = qty × rate. The typed value is never overwritten; the grid shows the computed value as a placeholder |
| FIN-06 | Medium | Cost sheet and material grids shared one debounce timer, so editing the next cell within 600 ms cancelled the previous cell's save (data loss) | `CostSheetGridBlock.tsx`, `MaterialStockStatement.tsx` | Fixed (one timer per cell) |
| FIN-07 | Medium | Hard-coded demo data in the app: "Load MRP-130 Excel demo" created cost sheets from transcribed values and auto-opened them; the material template seeded one month's production-case figures into every period and silently auto-seeded empty periods | `costSheetMrp130Demo.ts`, `ahwStockTemplate.ts`, `ahwStockSeed.ts`, `MaterialStockStatement.tsx` | Fixed: demo removed; the template now gives layout only; auto-seed removed (the manual "Insert AHW template" button stays) |
| FIN-08 | Medium | No approve button for cost sheets in the UI (approval was API-only); the API approved from any status | `CostSheetPanel.tsx`, `cost-sheets.routes.ts` | Fixed (Approve + confirm for `cost_sheets.approve`; only draft/review sheets can be approved) |
| FIN-09 | Medium | No UI to change the finance rules, even though `PATCH /rules/:key` exists | new `FinanceRulesCard.tsx` | Fixed (shown to `settings.update` holders) |
| FIN-10 | Low | Status filter enums did not match the DB: periods used `final` (DB has `reviewed`); cost sheets used `pending_approval`/`superseded` (DB has `review`/`archived`); the editable check tested a non-existent `locked` status | materials/cost-sheets routes | Fixed |
| FIN-11 | Low | Negative quantities, rates and GST % > 100 accepted on material and cost sheet lines; period end could fall before its start | same | Fixed |
| FIN-12 | Low | Material and cost sheet searches were case-sensitive (`like`) | same | Fixed (`ilike`) |
| FIN-13 | Medium | The finance Excel preview accepted 512 MB uploads held in memory, checked by extension only | `finance-import.routes.ts` | Fixed (shared `spreadsheetUpload`: 15 MB, type and extension checks) |
| FIN-14 | Low | Hard-coded Oct-2026 period defaults and a magic "5" in the materials panel | `MaterialsPanel.tsx` | Fixed (defaults to the current month) |
| EXP-01 | Low | Deleting an expense or compliance record left its attachment files orphaned in `stored_files` | expenses/compliance routes | Fixed |
| HR-01 | Medium | Bulk attendance marking accepted the same employee twice, check-in/out times on another day, and future times; check-out vs check-in was compared as strings across timezone offsets | `attendance.routes.ts` `/mark` | Fixed |
| CMP-01 | Low | An archived (renewed) licence could still be edited or restored, giving two "current" versions | `compliance.routes.ts` | Fixed |
| FLT-01 | Medium | A driver could plan a trip naming another driver | `vehicles.routes.ts` POST /trips | Fixed (403) |
| FLT-02 | Medium | A trip started without an odometer reading could not be ended with an end reading, and the end reading was not checked against the vehicle's last reading | startTrip / end | Fixed (the start reading defaults to the vehicle's odometer; end ≥ last reading) |
| FLT-03 | Low | A completed service could be dated in the future | maintenance routes | Fixed |
| FLT-04 | Low | Expenses raised automatically from fuel/maintenance did not notify approvers | vehicles routes | Fixed (notified after commit) |
| FLT-05 | Low | The UI showed fuel-delete, maintenance and vehicle-status actions to drivers, but the API requires `vehicles.create` + `vehicles.update` (the actions 403'd) | `FuelTab`, `MaintenanceTab`, `VehiclesTab` | Fixed |
| FIN-15 | Info | The accountant cannot void other income (`finance.delete` is not granted). The UI hides the button consistently | role grants | Not changed – role design |
| FLT-06 | Info | A back-dated fuel entry may carry an odometer below the current reading. The vehicle odometer never decreases (`greatest`) | fuel | Not changed – deliberate |

Verified OK (no change needed):
- Expense approve → pay flow; self-approval is blocked except for super admin.
- Branch IDOR on expense, employee, vehicle, trip, maintenance, leave and attendance routes.
- Salaries are hidden from accountant, cashier, driver and stock roles.
- GPS ingest key check is timing-safe.
- Geo proxy takes provider URLs from env only; inputs are validated, with an 8 s timeout and a cache.
- Compliance status maths.

## 3. Files changed
- API: `modules/finance/{finance.calc.ts (new), finance-rules.service.ts, finance.routes.ts, materials.routes.ts, cost-sheets.routes.ts, finance-import.routes.ts}`, `modules/expenses/expenses.routes.ts`, `modules/compliance/compliance.routes.ts`, `modules/attendance/attendance.routes.ts`, `modules/vehicles/vehicles.routes.ts`, `tests/unit/finance.calc.test.ts` (new).
- Web: `pages/profit-loss/ProfitLossPage.tsx`, `pages/expenses/ExpenseFormModal.tsx`, `pages/finance/IncomeFormModal.tsx`, `pages/finance/cost-sheet/{CostSheetGridBlock,CostSheetPanel,CostSheetWorkbook}.tsx`, `costSheetMrp130Demo.ts` (deleted), `pages/finance/materials/{MaterialsPanel,MaterialStockStatement,FinanceRulesCard (new)}.tsx`, `ahwStockTemplate.ts`, `ahwStockSeed.ts`, `pages/vehicles/{FuelTab,MaintenanceTab,VehiclesTab}.tsx`, `services/finance-materials.service.ts`.
- Edits outside my area: none.

## 4. Migrations
None.

## 5. Tests
- API flow scripts (`audit-finance-api1..4.mjs`, in the browser-test temp folder), all passing after the fixes:
  - roles: super admin, admin, 2 accountants, branch managers on 2 branches, cashier, stock, 2 drivers.
  - expenses (RBAC, IDOR, approve/reject/pay, validation); other income (create/void).
  - **P&L vs records**: gross sales, net revenue, COGS, expenses, other income and net profit match the source records company-wide, per branch and for the branch-scoped manager. The branch breakdown and series sum to net profit. Cross-checked by a direct PGlite query (e.g. FAN 946 / 801.69 / 401.48; COGS from sale_items 602.22).
  - employees (code uniqueness, salary validation, IDOR, salary exposure); attendance; leaves; shifts; compliance.
  - fleet: trips lifecycle, odometer, fuel → expense, maintenance → expense, location sharing, GPS key, geo validation.
  - materials: rules, wastage %, auto closing stock; cost sheets: qty × rate, approve and lock; import upload limits.
- Unit tests: 37/37 pass (new `finance.calc.test.ts` plus the existing sales/stocks tests).
- Typecheck: API clean. Web clean except `pages/auth/LoginPage.tsx`, which is the platform agent's in-progress file.
- Lint: 0 errors, 178 warnings (baseline 183).
- UI sweep (puppeteer): 82 page/tab views (super admin and admin at desktop + phone, accountant at desktop) with no horizontal scroll and no console or page errors. The sweep was stopped early on the wrap-up request, so accountant on phone and driver/branch-manager views were not browser-tested (those roles were covered by the API tests).

## 6. Remaining concerns
- Material stock periods cannot be reviewed, approved or locked. The statuses and `assertPeriodEditable` exist, but there is no endpoint or UI to change them.
- Editing an expense raised from a fuel or maintenance entry does not update that entry.
- The cost-sheet subtotal and margin rows are still entered by hand; formulas need business confirmation.
- The daily attendance register (check-in times) is visible to every `attendance.view` holder in the branch, including drivers and cashiers.
- `/api/gps/ingest` is mounted before the API rate limiter. The key is 32+ characters, so brute force is not practical, but a limiter would be cheap.
- The geocoder queue has no depth cap: many queued searches wait about 1.1 s each.
- `costSheetMrp130Demo` sheets created earlier on production (if any) remain as ordinary drafts; delete them by hand if unwanted.
