# Sales area audit

Local-only audit (embedded PGlite at `apps/api/.data/audit-sales`, API :4312, web :5312). Production was not contacted.

## 1. Scope covered

- **API modules:** `sales` (POS, quote, list, detail, void, returns, `sales.calc.ts`), `customers`, `payments`, `cheques` + `receipts`, `commissions` (performance, rules, targets, calculate, records/decisions), `sales-targets` (depot targets, achievement, beat-plan visits), `government` (sheets, brands), `depot-outlet` (rows, search, import, spreadsheet filters).
- **Shared services read:** `ledger.service` (recordPayment / recomputeSale / receipts), `stock.service`, `sequence.service`, `finance.service#salesMetrics` (dashboard figures). None of them needed changes.
- **Web pages:** Sales (POS panel, history, sale detail drawer, payment / return / void modals, receipt print), Customers, Payments (+ form), Cheques & Receipts, Commissions, Sales Targets, Depot Wise Outlet, Government.
- **Roles tested:** super_admin, admin, accountant (Finance, company scope), branch_manager (branch A), stock_manager (branch A), cashier A (branch A), cashier B (branch B).

## 2. Issues found

| ID | Sev | Description | Where | Status |
|----|-----|-------------|-------|--------|
| SAL-01 | High | **MRP cap not enforced at billing.** Products only check `selling_price ≤ mrp`. For a tax-exclusive product (₹100 + 18% GST, MRP ₹110) the POS charged ₹118, above the MRP. | `sales.service.ts` createSale, `sales.routes.ts` /quote | Fixed |
| SAL-02 | High | **Payments with no invoice never reduced the customer's balance.** A customer payment without `sale_id` was stored but outstanding (computed from invoices) stayed the same, and there was no overpayment limit (₹99,999 accepted). | `payments.routes.ts` POST / | Fixed: FIFO allocation + overpayment check |
| SAL-03 | High | **A cleared cheque could never bounce.** `cleared → []` meant a cheque the bank returned after clearing kept its payment, so the invoice stayed "paid". Payment void is blocked for cheque payments, so there was no way to fix it. | `cheques.routes.ts` TRANSITIONS / status | Fixed: cleared → bounced voids the payment and reopens the balance |
| SAL-04 | High | **No double-submit protection on POS.** A double tap or network retry could bill twice and deduct stock twice. There was no server idempotency. | `PosPanel.tsx`, `sales.routes.ts` | Fixed: per-cart `client_request_id` (unique per branch) + submit ref guard |
| SAL-05 | Medium | A sale could be billed (including on credit) to a **customer of another branch**. | `sales.service.ts` | Fixed (POS; Excel imports unchanged) |
| SAL-06 | Medium | Payments and cheques accepted a `customer_id` from another branch. | `payments.routes.ts`, `cheques.routes.ts` | Fixed |
| SAL-07 | Medium | **Duplicate cheque numbers** were only blocked by an exact `(branch, bank_name, number)` constraint, so "SBI" / "sbi " slipped through. | cheques create/edit, POS cheque sale | Fixed (case/space-insensitive check; cancelled cheques may be reused) |
| SAL-08 | Medium | Editing a received cheque linked to an invoice could set **any amount** (e.g. ₹99,999 on a ₹500 invoice) and change its customer. The edit was not transactional. | `cheques.routes.ts` PUT | Fixed |
| SAL-09 | Medium | Sales list **summary cards ignored the filters** (status, payment status, method, search…). The cards described a different set from the rows shown and exported. | `sales.routes.ts` GET / | Fixed |
| SAL-10 | Medium | **Void sales showed a "Balance due"** (e.g. ₹500) in the list and detail. | `SALE_SELECT` | Fixed (0 for void) |
| SAL-11 | Medium | Commission leaderboard for the **month in progress** showed "No target" and ₹0 earned. Targets and commission periods were only counted when they *ended* inside the window, and "this month" ends today. | `commissions.routes.ts` /performance | Fixed |
| SAL-12 | Medium | POS quantity field: clearing it to retype **removed the cart line** (0 → filtered out). Typing "1.5" sent a decimal. | `PosPanel.tsx` | Fixed (`QuantityInput` with draft text, integers ≥ 1) |
| SAL-13 | Low | Government page opened on a **hard-coded 1 April 2026**. The year field also reloaded the sheet on every keystroke (typing "20" requested year 20) and fell back to a hard-coded 2026. | `GovernmentPage.tsx` | Fixed (opens on today; draft year text) |
| SAL-14 | Low | Government sheet save: duplicate depot/brand rows or an unknown depot/brand returned generic "record already exists" / "linked to other records" errors. The API's default period used server-local time, not the business timezone. | `government.routes.ts` | Fixed |
| SAL-15 | Low | Depot-outlet search and spreadsheet filters were case-sensitive (`like`), so "kingfisher" did not find "KINGFISHER". | `depot-outlet.routes.ts`, `spreadsheet.service.ts` | Fixed (`ilike`) |
| SAL-16 | Low | POS did not show the customer's outstanding / available credit. A credit sale over the limit failed only after submit. Quote errors (e.g. MRP) were silently swallowed. "Totals from server quote" was technical wording. | `PosPanel.tsx` | Fixed |
| SAL-17 | Low | Cheque number / account-last-4 inputs on POS accepted letters (the server rejected them later). | `PosPanel.tsx` | Fixed (`kind="number"`) |
| SAL-18 | Low | "All payment statuses" filter label was truncated. | `SalesPage.tsx` | Fixed |
| SAL-19 | Low | Receipt print falls back to a hard-coded company name when the company profile is empty. | `pages/sales/receipt.ts` | Not fixed: harmless fallback; set Company profile in Settings |
| SAL-20 | Info | No split / mixed tender in POS (schema allows `mixed`). Workaround: credit sale, then record several payments against the invoice. | POS | Not fixed: new feature (see recommendations) |
| SAL-21 | Info | A partial return on a sale paid by a still-pending cheque leaves the cheque at the full amount. Clearing it is then refused ("linked invoice no longer has this much outstanding"), and the user must edit the amount (possible only before deposit). | cheques/returns | Not fixed: needs a business decision (refund vs. adjust cheque) |

## 3. Fixes implemented

- **MRP cap (SAL-01):** `sales.calc.ts` gains `unitPriceWithTax()` and `mrpViolations()`. `assertWithinMrp()` (sales.service) runs on `/sales/quote` and on POS sales, so the POS shows the error before billing. `loadPricedProducts` now loads `mrp`. Excel imports keep the source-sheet price.
- **Customer payments (SAL-02, SAL-06):** a customer payment without an invoice is applied to that customer's open invoices at the branch, oldest first (rows locked `for update`). Each allocated part is its own payment with its own receipt and a note "Part of X received, applied to INV…". An amount above the total outstanding is rejected. A customer with nothing outstanding can still pay an advance. The customer must belong to the branch. The response keeps `data` (first payment) and adds `allocations`. The payment form shows "Outstanding ₹X · applied to open invoices, oldest first".
- **Cheques (SAL-03, 06, 07, 08):** new `cheques/cheques.service.ts#assertChequeNumberFree` is used by cheque create/edit and POS cheque sales. A cleared cheque can now be marked **bounced**: its payment is voided, the receipt is annotated, `recomputeSale`/`recomputePurchase` run, and the confirm dialog explains the effect. Cheque edit is transactional and capped at the linked invoice/bill balance; the party of a linked cheque is kept. Bank names are trimmed.
- **Double submit (SAL-04):** migration adds `sales.client_request_id` with unique `(branch_id, client_request_id)`. The POS sends one id per cart and regenerates it after each sale. The API returns the already-recorded sale (HTTP 200, `replayed: true`) on a repeat, including the concurrent-race case (unique-violation catch). A `useRef` guard stops a second submit before re-render. The POS toast says "Sale already recorded".
- **Branch checks (SAL-05):** createSale rejects customers of another branch.
- **Lists (SAL-09, 10):** the sales summary uses the same WHERE clause as the rows. `balance_due` is 0 for void sales.
- **Commissions (SAL-11):** leaderboard uses "period starts in window" for targets and commission records. `/calculate` keeps strict containment.
- **POS UX (SAL-12, 16, 17):** `QuantityInput`, credit info and client-side available-credit check, quote error banner (blocks "Complete sale"), digit-only cheque fields.
- **Government / depot outlet (SAL-13, 14, 15):** as described in the table.

Files changed (my area):
`apps/api/src/modules/sales/{sales.calc.ts,sales.service.ts,sales.routes.ts}`, `apps/api/src/modules/payments/payments.routes.ts`, `apps/api/src/modules/cheques/{cheques.routes.ts,cheques.service.ts (new)}`, `apps/api/src/modules/commissions/commissions.routes.ts`, `apps/api/src/modules/government/government.routes.ts`, `apps/api/src/modules/depot-outlet/{depot-outlet.routes.ts,spreadsheet.service.ts}`, `apps/api/tests/unit/sales.calc.test.ts`, `apps/web/src/pages/sales/{PosPanel.tsx,SalesPage.tsx}`, `apps/web/src/pages/payments/PaymentFormModal.tsx`, `apps/web/src/pages/cheques/ChequesPage.tsx`, `apps/web/src/pages/government/GovernmentPage.tsx`, `apps/web/src/types/sales.ts`, `database/migrations/028_sales_fixes.sql (new)`.

## 4. Tests performed and results

**API flow scripts** (`audit-sales-flows.mjs`, `audit-sales-flows2.mjs` in the browser-test folder): 100+ checks, **all passing** after the fixes. They cover:

- **POS pricing and validation:**
  - GST-inclusive extraction (2 × ₹500 → tax 152.54) and tax-exclusive pricing
  - odd prices + percent discount
  - discount over limit / over subtotal
  - tendered < total
  - quantity 0 / −1 / 1.5 / text
- **Stock:** insufficient stock; duplicate lines summed against stock; stock −n on sale, +n on return/void (verified by lookup reads).
- **Branch isolation (IDOR):** cashier B gets 403 on branch-A sale / customer read / customer edit / branch-A list; cashier cannot sell in another branch.
- **Role limits:** cashier cannot void, return or see payments/receipts/commissions. Accountant can view sales and payments but gets 403 on POS. Stock manager gets 403 on sales. Branch manager can return but cannot void.
- **Credit:** no-limit customer rejected; limit enforced (4000 + 1500 > 5000).
- **Payments and balances:** overpayment against an invoice rejected; partial payment reduces outstanding; on-account FIFO allocation; on-account overpayment rejected; payment void reopens the balance.
- **Returns:** partial and full return; over-return rejected; status `returned` / payment `refunded`; return on a credit sale reduces outstanding with no cash back; void after return blocked.
- **Voids:** restores stock and refunds; double void rejected.
- **Cheque lifecycle:** received → deposited → bounced → re-deposited → cleared → bounced-after-clear (balance reopens); duplicate number with case-variant bank rejected; edit over invoice balance rejected.
- **Totals agreement:** sales summary respects filters; summary net = sum of rows; **dashboard net sales = sales list net total** (super admin and accountant); a double submit with the same key gives one sale.
- **Commissions:**
  - rule RBAC (head-office only); % > 100 rejected
  - branch manager target in own branch only
  - calculation = 2% of net sales, which matches the sales list for that cashier
  - pending cannot be paid; approve; recalculation keeps the approved record
  - leaderboard shows the current-month target and earnings
- **Sales targets:** create (cashier denied); achievement actual = government sheet quantity (40/100 = 40%); beat-plan visit ownership enforced.
- **Government:** save as cashier; duplicate rows and unknown depot give clear 400s; invalid day rejected; stock manager denied.
- **Depot outlet:** case-insensitive search; cashier cannot bulk-delete.

**UI (puppeteer, `audit-sales-ui.mjs`):**

- **Page sweep:** 9 pages × 4 roles (super admin, admin, accountant, cashier) × desktop 1440×900 and phone 390×844. No horizontal overflow and no console errors on any page. Roles without permission get the guarded "no access" page, and the sidebar hides those links.
  - The depot-outlet failures in the first run were a shared Vite dep-cache clash between parallel dev servers ("504 Outdated Optimize Dep"). My dev server now uses a private `cacheDir`.
- **Phone POS sale as cashier:**
  - search, add, clear and retype quantity (line kept, qty 3), cash tendered with change hint, double-tap "Complete sale"
  - exactly **one** invoice was created (AUDA-INV-2612-0057) and the receipt modal appeared
- **Screenshots** (`audit-sales-shots/`): `<role>-<d|m>-<page>.png` and `pos-m-0…4-*.png`.

**Checks:**

- API `npm run typecheck`: clean.
- Unit tests: `sales.calc.test.ts` + `stocks.calc.test.ts` give **27 pass** (baseline 21; 4 new MRP tests, rest from other agents).
- Web `tsc -b`: clean.
- Web lint: **0 errors**, 178 warnings (baseline 183).

## 5. Edits outside my area

- `apps/web/src/types/finance.ts`:
  - `CHEQUE_TRANSITIONS.cleared = ['bounced']`, so the Cheques page offers the new transition.
  - `CustomerOption.outstanding: number`, so the payment form can show the balance (the field is already returned by `GET /customers`).

  Both are one-line, additive changes.
- No changes to shared services (`ledger.service`, `stock.service`, etc.).

## 6. Migrations added

`database/migrations/028_sales_fixes.sql`. It is additive and idempotent:

- `alter table sales add column if not exists client_request_id uuid` (nullable; existing rows stay null).
- A partial unique index `uq_sales_client_request (branch_id, client_request_id) where client_request_id is not null`. It cannot conflict with existing data because every existing value is null.
- A non-unique lookup index `idx_cheques_number_lookup (branch_id, cheque_number, lower(btrim(bank_name)))`. Duplicates are enforced in the app, not by a unique index, so any historic duplicates in production cannot make the migration fail.

The runner (`scripts/migrate.ts`) sorts file names and records each name in `schema_migrations`, so several `028_*` files from different agents are fine.

## 7. Remaining concerns / recommendations

1. **Split tender** in POS (cash + UPI on one bill), using the existing `mixed` method: recommended as a follow-up feature.
2. **Customer advances / credit notes:** advances paid when nothing is outstanding are recorded but not auto-applied to later invoices. A customer ledger (advance balance) would close this.
3. **Return on a sale paid by a pending cheque** (SAL-21): decide whether to refund after clearance or adjust the cheque, then automate it.
4. **Receipt / tax invoice:** the printed receipt lacks per-line HSN and GST rate. Add them if receipts are used as GST tax invoices. Set GSTIN in the Company profile (it is currently empty in seed data).
5. **Commission payout** marks records "paid" but posts nothing to finance/payroll. Consider linking it to an expense or payroll entry.
6. **Web POS rounding** (`pages/sales/calc.ts`) uses an epsilon round, while the server uses `lib/money.round2`. The server quote always overrides the estimate, so only the transient estimate can differ by a paisa.
7. **Tooling:**
   - `swagger-ui-dist` is declared in `apps/api/package.json` but missing from the local `node_modules`, so the dev API crashes at start unless `ENABLE_API_DOCS=false`. Run `npm ci` in `apps/api`.
   - Parallel Vite servers on one checkout share `node_modules/.vite` and break each other.

## Post-audit fixes (sales)

1. **GST tax invoice.** The sale print (`apps/web/src/pages/sales/receipt.ts`) is now a "Tax invoice": each line shows HSN code and GST rate, and the header shows trade name, legal name, address, phone/e-mail and GSTIN from Settings → Business → Company profile (already editable with `settings.update`, stored in `website_settings.company_profile`; no migration needed). The hardcoded company-name fallback was removed. `GET /sales/:id` returns `tax_summary` (by rate: taxable value, CGST, SGST, total), computed by `gstSummary()` in `sales.calc.ts` (intra-state: tax split in halves, SGST takes the odd paisa).
2. **Customer advances.** A customer's advance is the sum of completed, unallocated (no sale, purchase or cheque) incoming payments less unallocated refunds (`customerAdvance()` in `ledger.service.ts`). A POS credit sale for that customer now locks the customer row and applies the advance to the new invoice, oldest receipt first (`applyCustomerAdvance()`, planned by the unit-tested `planAdvanceUse()`): a fully used advance payment is re-linked to the sale (its receipt follows), a partly used one is split and the used part becomes a payment on the sale. The credit-limit check counts the advance, so a customer with no credit limit can still buy on "credit" when the advance covers the bill. `GET /sales/customer-advance/:customerId` feeds "Advance available: ₹X" in the POS customer panel. Cheque-funded advances are not auto-applied, because a bounce voids that exact payment.
3. **Returns on cheque-paid sales.** `POST /sales/:id/returns` now returns 409 "Wait until cheque #… clears or bounces before returning items" while a linked cheque is `received`/`deposited`. The sale drawer disables "Return items" and shows the same message. Returns after clearing or bouncing work as before.

Verified against a fresh PGLite database: a GST summary matches the invoice totals, a ₹300 advance settled a ₹118 credit sale and part-paid a ₹236 one (customer outstanding ₹54, advance ₹0), and a cheque sale return was refused until the cheque cleared, then accepted. Typecheck clean, web lint 0 errors, 49/49 unit tests pass (6 new).
