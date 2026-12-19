# Stock & Supply audit (area: stock)

## 1. Scope covered
API: products, categories, inventory (stock, adjustments, transfers, audits, alerts, barcodes, movements), purchases (+ service), suppliers, stocks (packaging, raw components, POs, production, auto-PO agent, stocks.calc), batches, units, depot-supply, excel (routes, importers incl. products/stock/purchases/suppliers), services/stock.service (reviewed, unchanged).
Web: products, categories, inventory tabs, purchases, suppliers, stocks, batches, units, depot-supply, excel pages; stocks/inventory services and types.

## 2. Issues found
| ID | Sev | Description | Location | Status |
|---|---|---|---|---|
| STK-01 | High | Destination branch could "confirm" a *pending* transfer (legacy path), pulling stock from the source without source approval/dispatch | inventory.routes.ts `/transfers/:id/confirm` | Fixed: receive only `dispatched` transfers |
| STK-02 | High | Dispatched transfers could never be cancelled; lost in-transit stock stuck forever | inventory.routes.ts `/transfers/:id/cancel` | Fixed: source branch can cancel in transit, stock booked back (`transfer_in`, note "returned to source") |
| STK-03 | Medium | Transfer UI showed Approve/Dispatch/Receive to the wrong branch and a "Receive (legacy)" button | TransfersTab.tsx | Fixed: branch-aware actions |
| STK-04 | Medium | Barcode PATCH accepted any string and let branch staff rebarcode products shared with other branches | inventory.routes.ts `/barcodes/:productId` | Fixed: same regex as product form + shared-product rule |
| STK-05 | Low | Audit items with unknown product gave a generic FK error; no way to cancel an audit | inventory.routes.ts | Fixed: 400 message; new `POST /audits/:id/cancel` + UI button |
| STK-06 | Medium | Cost > selling price accepted (brief: cost ≤ selling ≤ MRP) on product form and Excel import | products.routes.ts, products.importer.ts | Fixed |
| STK-07 | Low | Purely numeric names accepted (products, categories, suppliers, stocks masters) | several | Fixed: must contain a letter |
| STK-08 | Low | Branch staff could change images of products shared with other branches | products.routes.ts image routes | Fixed |
| STK-09 | Low | Category parent loops (A→B→A) allowed | categories.routes.ts | Fixed (recursive check) |
| STK-10 | Medium | Duplicate GSTIN allowed across suppliers in the same scope | suppliers.routes.ts | Fixed (409 with field error) |
| STK-11 | Medium | Purchases accepted inactive products and future purchase/delivery dates | purchases.routes/service | Fixed |
| STK-12 | Medium | Receipt reject was an unconditional update: could overwrite a concurrently verified GRN (stock added but receipt "rejected") | purchases.routes.ts reject | Fixed (conditional update) |
| STK-13 | High | Auto-PO agent issued POs directly with *indicative* hard-coded rates; fell back to the alphabetically first supplier when the preferred one was missing; included inactive units/brands; no lock against concurrent runs | stocks.routes.ts agent | Fixed: creates **Draft** POs, advisory xact lock, active only, reports `skipped_no_supplier` (UI toast) |
| STK-14 | High | No way to edit a Draft PO (needed to confirm agent rates) | stocks | Fixed: `PUT /stocks/purchase-orders/:id` (Draft only) + Edit/Save-as-draft/Issue in UI; app confirm dialog instead of `window.confirm` |
| STK-15 | Medium | Packaging PATCH/POST/import and raw-component PUT could make closing stock negative | stocks.routes.ts | Fixed |
| STK-16 | Low | Future production dates; invalid GSTIN on stock units/suppliers; POs to inactive supplier/unit | stocks.routes.ts | Fixed |
| STK-17 | Medium | Units sheet silently clamped dispatches to OB+production; duplicate brand/size rows → raw DB error; future dates accepted | units.routes.ts | Fixed: rejected with field errors (client-side Excel upload still caps and reports) |
| STK-18 | Medium | Bottling batch kept QC "passed" after production quantities were edited | batches.routes.ts | Fixed: QC reset to pending |
| STK-19 | Low | Depot dispatch accepted any vehicle id (other branches' fleet) | depot-supply.routes.ts | Fixed |
| STK-20 | Medium | Excel import double-submit could run twice (status checked outside the transaction) | excel.routes.ts | Fixed (row lock) |
| STK-21 | Medium | Excel stock/purchase/sales imports accepted inactive products | excel.importers.ts `resolveProducts` | Fixed (also affects the sales importer) |
| STK-22 | Low | Unhelpful "expected int" messages on quantities | inventory/products | Fixed |
| STK-23 | Info | Formula injection in exports: XLSX writers (server buildWorkbook, web exportToExcel) store `=`/`+`/`-`/`@` strings as text cells (verified: no `<f>` written); no CSV exports exist in this area | excel.parse.ts, lib/export.ts | Verified safe, not changed |

Verified OK (no change): negative-stock prevention and row locks (12 parallel adjustments → exactly correct balance, 1×409), ledger `stock_movements` sum == `branch_inventory.quantity` for every product/branch after all flows, RBAC (cashier/accountant cannot adjust stock, create POs or verify GRNs), branch IDOR on products/suppliers/ledger/purchases/audits/transfers/dispatches/imports (403), PO/GRN partial receipt maths and supplier ledger, batch numbering/wastage, depot status flow, upload type checks.

## 3. Files changed
API: modules/inventory/inventory.routes.ts, products/products.routes.ts, categories/categories.routes.ts, suppliers/suppliers.routes.ts, purchases/purchases.routes.ts, purchases/purchases.service.ts, stocks/stocks.routes.ts, stocks/stocks.calc.ts, units/units.routes.ts, batches/batches.routes.ts, depot-supply/depot-supply.routes.ts, excel/excel.routes.ts, excel/excel.importers.ts, excel/importers/products.importer.ts, tests/unit/stocks.calc.test.ts.
Web: pages/inventory/tabs/TransfersTab.tsx, pages/inventory/tabs/AuditsTab.tsx, pages/stocks/StocksPage.tsx, pages/stocks/PurchaseOrdersTab.tsx, services/inventory.service.ts, services/stocks.service.ts, types/stocks.ts.

## 4. Tests
- API flows (scripts in C:\Users\siddu\AppData\Local\Temp\audit-stock): products, adjustments, concurrency, transfers, audits, purchases/GRN/verify race, suppliers, stocks agent (concurrent runs → no duplicates), draft PO edit, production, units, batches, depot supply, Excel preview/validate/import/double-submit/error report — all fixes re-verified after restart.
- UI: amber-browser-test/audit-stock-ui.mjs, 14 pages × stock_manager/admin/super_admin × desktop 1440 + phone 390, plus cashier; screenshots in amber-browser-test/audit-stock-shots (spot-checked, layout fine).
- API typecheck clean; web `tsc -b` clean for my files; web lint 0 errors (178 warnings); unit tests 27/27 (2 new).

## 5. Edits outside my area
None. Note: `swagger-ui-dist` (in package.json/lockfile) was missing from apps/api/node_modules; installed with `--no-save`. puppeteer-core was installed with `--no-save` but npm resolved to the stray C:\Users\siddu\package.json, so it landed in C:\Users\siddu\node_modules (npm also re-installed that folder's tailwind deps).

## 6. Migrations
None.

## 7. Remaining concerns / recommendations
- Supplier balance / purchases "outstanding" count ordered-but-unreceived POs as owed; consider basing payables on received value (finance decision).
- Agent thresholds, reorder quantities, indicative rates and 18% GST are constants in stocks.calc.ts; move to settings.
- Production consumption uses fixed per-case sizes, not each line's `bottles_per_case`; no way to void a production entry.
- Partially received purchases cannot be short-closed; bill discount is applied after GST.
- `/stocks?tab=po` deep link does not select the tab.
- UI matrix run was cut short (results not captured beyond screenshots); console-error check not completed for every page.

## 8. Post-audit fixes (Dec 2026)
- **Cost price hidden from non-purchasing roles.** One rule, `canSeeCost(auth)` in `services/access.service.ts` (finance.view, profit_loss.view or purchases.view), now used by the dashboard, reports, products and inventory; `redactCost()` blanks `cost_price`, `cost_value`, movement `unit_cost` and by-supplier `received_value` in `/products`, `/products/:id`, `/products/lookup`, `/inventory`, `/inventory/summary`, `/inventory/movements` and `/inventory/by-supplier`. A user without cost access cannot change a product's cost (the stored value is kept). Web: `useCanSeeCost()` hides the cost column, export column, KPI tile, chart bar, drawer metric and form field.
- **Supplier balances count received goods only.** `receivedValueSql()` in `services/ledger.service.ts` gives the value of verified GRNs (purchase total pro-rated by received line value, so bill discounts apply proportionally and a fully received PO equals its total). Used by the supplier list/detail (`received_total`, `balance`), the supplier ledger (one debit per verified GRN, with cumulative rounding so it adds up exactly), purchase `balance_due` / `received_value`, the purchases summary `outstanding`, finance payables / supplier balances (Finance page + dashboard), and the Suppliers report. `purchaseBalance()` uses it too, so a payment or cheque against a PO above the received value is refused ("Only X is outstanding"); money paid ahead of delivery is an on-account supplier payment and shows as **Advance paid** (negative balance). Checked: PO 10 × ₹100 ordered → balance 0, paying ₹500 refused; GRN 4 verified → 400; pay 300 → 100; on-account 250 → −150; ledger, list, report all −150; 3 partial GRNs on a ₹89.99 discounted PO → 30 + 29.99 + 30 = 89.99.
- **Auto-PO settings editable.** Thresholds, reorder quantities, indicative rates and GST live in `website_settings` key `stock_auto_po` (the existing settings store; defaults = the old constants, so no migration). `GET /stocks/settings` (stocks.view), `PUT /stocks/settings` (stocks.update, logged). `stocks.calc.ts` stays pure: `isLowStock`, `reorderQuantity` and `planLine` take the settings. Card "Auto-PO agent settings" on the Purchase orders tab for stocks.update holders. `/stocks?tab=po` (and the other tabs) now open from the URL.
- **Attendance register restricted.** Only attendance.update or employees.view holders (Admin, Branch Manager) see the branch register; others (Sales, Driver) get only the employee linked to their login in `/attendance/daily`, `/records`, `/monthly` and `/leaves`. The Attendance report now needs attendance.update or employees.view as well.
- Tests: unit 51/51 (stocks settings + rates added), typecheck clean, web lint 0 errors.
- Still open: the "open bills" picker in `payments.routes.ts` (`/payments/open-documents`) still lists ordered-but-unreceived POs; choosing one is refused by `purchaseBalance()`, but the list should filter on received value (payments module, not changed here).
