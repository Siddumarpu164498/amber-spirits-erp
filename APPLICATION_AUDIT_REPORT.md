# Application Audit Report: Amber Spirits ERP

**Date:** 19–20 December 2026
**Scope:** Whole application (API, web app, database migrations), in four areas reviewed in parallel. Each area was tested end to end on a local copy with its own database and users per role.
**Live app:** https://amber-spirits-web.onrender.com

Detailed per-area reports (every issue, file references, test scripts):
- [docs/audit/platform.md](docs/audit/platform.md): Super Admin / Admin, security, dashboard, reports, shared UI
- [docs/audit/sales.md](docs/audit/sales.md): POS, sales, customers, payments, cheques, commissions, targets, government, depot outlets
- [docs/audit/stock.md](docs/audit/stock.md): products, inventory, purchases, suppliers, Stocks module, batches, units, depot supply, Excel import
- [docs/audit/finance.md](docs/audit/finance.md): P&L, expenses, other income, cost sheets, materials, compliance, HR, fleet

---

## 1. Summary

| Area | Issues found | Fixed | Left open (decision / new feature) |
|---|---|---|---|
| Platform, security & Admin | 15 | 15 | 0 |
| Sales | 21 | 17 | 2 open + 2 already correct |
| Stock & supply | 23 | 22 | 0 (1 already correct) |
| Finance, HR & fleet | 26 | 24 | 2 kept by design |
| **Total** | **85** | **78** | |

No issue that could lose or corrupt existing production data was left open. The only database change is migration `028_sales_fixes.sql`, which adds a nullable column and two indexes.

---

## 2. Most important issues fixed

### Security and access
- **Cost and profit exposed to Sales users (High).** The dashboard and the daily/monthly/product sales and stock reports showed cost of goods, gross profit, margin and stock value at cost to cashiers. These are now shown only to finance, P&L or purchasing roles. Report search no longer matches hidden columns.
- **Stored XSS in P&L print (High).** The other-income category and branch name were written unescaped into the print window. They are now escaped, and category input is restricted.
- **File uploads trusted the browser's file type.** Uploads are now checked against the file's actual first bytes, in every module. The finance Excel preview accepted 512 MB uploads in memory; it now uses the shared 15 MB limit.
- **No limit on signed-in devices per user.** New `MAX_SESSIONS_PER_USER` setting (default 5).
- **Cross-branch linking.** Sales, payments and cheques could be attached to another branch's customer; depot dispatches could use another branch's vehicle. Both blocked.
- **Fleet permissions.** Drivers can no longer plan trips naming another driver. Driver-only screens hide actions the API refuses.
- **Bad requests returned 500.** Malformed URLs and oversized bodies now return proper 4xx errors.

### Money and calculations
- **Timezone (High).** The database used UTC days, so sales made between 00:00 and 05:30 IST were counted on the previous day in the dashboard, reports and branch cards. Sessions now use `BUSINESS_TIMEZONE` (Asia/Kolkata).
- **MRP cap bypass.** A tax-exclusive price plus GST could exceed MRP. Now blocked in the POS preview and at billing (unit-tested).
- **Customer payments.** Payments without an invoice never reduced what the customer owed, and any amount was accepted. They are now applied to open invoices oldest-first, with overpayment refused.
- **Bounced cheques.** A cleared cheque couldn't be marked bounced. Bouncing now voids the payment and reopens the invoice. Cheque amounts are capped at what's owed, and duplicate cheque numbers are matched case- and space-insensitively.
- **Double billing.** A double tap or network retry could bill twice. The POS now sends one id per cart, and a repeat returns the existing sale.
- **Closing-stock rule.** The with/without-transfer modes were selectable but never calculated. Now calculated in `finance.calc.ts`, with unit tests.
- **Cost-sheet grid.** Typing into the next cell within 600 ms dropped the previous cell's save. Each cell now saves independently. Qty × Rate is computed, approval is limited to draft/review sheets, and negatives are rejected.
- **Expenses and other income.** Amounts with more than 2 decimals and future dates are now rejected; they used to be silently rounded or accepted.
- **Sales list totals** now follow the filters and match the export. Voided sales show a balance of 0.
- **Commission leaderboard** showed no target and ₹0 for the current month. Fixed.

### Stock integrity
- **Stock transfers.** A pending transfer could be "received", pulling stock from the source without approval or dispatch. Only dispatched transfers can be received now. Dispatched transfers can be cancelled, returning stock to the source.
- **Auto purchase-order agent.** It issued real orders using guessed rates and the alphabetically first supplier, included inactive units, and could run twice at once. It now creates drafts only, with locking. Drafts can be edited (new `PUT /stocks/purchase-orders/:id`), then issued.
- **Goods receipts.** Rejecting a receipt could overwrite one that had just been verified, leaving stock added but the receipt marked rejected. Fixed.
- **Product pricing rules.** Cost ≤ selling ≤ MRP is enforced in the form and in Excel import. Inactive products can't be purchased or imported. Negative closing stock is blocked in the Stocks module. Unit sheets reject over-dispatch.
- **Excel import.** A double-submitted import could run twice; it is now locked.

### Usability and code quality
- **Mobile POS:** clearing the quantity field no longer deletes the line. The customer's balance and credit are shown, and errors appear before submit.
- **Dialogs:** Esc closes only the top dialog, so a confirm box no longer discards the form under it. Focus is trapped correctly.
- **Phone layouts:** the users, login-history and sign-in tables show as cards on phones.
- **Hard-coded and demo data removed:** the "Load MRP-130 Excel demo" button, a material template that seeded one month's figures into every period, the Government page opening on a fixed 1 April 2026, and fixed Oct-2026 period defaults. Login lockout text now comes from config.
- **New finance rules card** for admins. These rules could previously only be changed through the API.
- **Other fixes:**
  - "Saved in MySQL" wording corrected earlier.
  - A duplicate date helper removed.
  - `test:unit` now works on Windows.
  - The service worker caches only successful pages.
  - Repo line endings pinned with `.gitattributes`.

### Verified correct (no change needed)
- **Admin limits:** an Admin cannot create, edit, deactivate or sign out a Super Admin or another Admin, and cannot change their own role or permissions.
- **Sign-in and passwords:** wrong-portal login is refused and lockout applies after 5 attempts. Forgot-password doesn't reveal whether an account exists, and reset links are single-use.
- **Request security:** the CSRF header is required, and cookie flags, helmet and CORS are configured correctly.
- **No SQL built from user input** anywhere in the API.
- **Branch isolation:** by-id routes for another branch's records return 403 across sales, inventory, purchases, expenses, employees, vehicles and trips.
- **Stock consistency:** the stock movement ledger matches branch inventory. 12 concurrent stock adjustments gave the exact expected balance.
- **Figures agree:**
  - P&L matches the underlying records, company-wide and per branch.
  - The dashboard sales total matches the sales list.
- **Sensitive data:**
  - Salaries are hidden from accountant, cashier, driver and stock roles.
  - The public website exposes no stock quantities, costs or user data.
- **Spreadsheet exports** store cells starting with `=`, `+`, `-` or `@` as text, not formulas.

---

## 3. Testing performed

| Check | Result |
|---|---|
| API + web typecheck (combined, all fixes together) | ✅ Pass |
| Web lint | ✅ 0 errors (warnings down from 183 to 178) |
| Unit tests | ✅ 43 / 43 pass (21 before the audit; new tests for MRP, finance rules, stocks) |
| Full production build (API + web) | ✅ Pass |
| All 28 migrations on a brand-new database | ✅ Pass |
| Migrations on an existing database (027 + 028 pending) | ✅ Pass |
| Area API flow scripts (sales 100+ checks, stock, finance ×4, platform) | ✅ Pass |
| Combined smoke: 5 roles × 14 key API endpoints | ✅ No server errors; access allowed/refused as each role should be |
| Browser: 14 pages as Super Admin (desktop) and Cashier (phone), after combining | ✅ 0 console errors, 0 horizontal overflow |
| Area browser sweeps | Sales: 72 page loads (4 roles × desktop/phone). Platform: all 7 roles × desktop/phone. Finance: 82 views. Stock: screenshots taken, sweep cut short |

Testing was shortened at the end of this round to reduce cost. The gaps are listed in section 5.

---

## 4. Database changes (production-safe)

- `028_sales_fixes.sql`: adds the nullable column `sales.client_request_id` with a partial unique index (used to block double billing), plus one lookup index for cheques. It only adds; no existing data is changed.
- The timezone setting is applied per database session, not stored. No data changes.

Existing production data (branches, users, products, vehicles and the seeded `[TEST DATA]`) is not modified by this release.

---

## 5. Remaining concerns and recommendations

### Needs a business decision or is a new feature
1. **Split payments** on one bill (e.g. cash + UPI). Workaround: a credit sale, then several payments.
2. **Returns on cheque-paid sales** before the cheque clears: refund later, or adjust the cheque?
3. **Customer advances** paid when nothing is owed are not applied automatically to later invoices.
4. **Invoice print:** add per-line HSN code and GST rate. The company GSTIN setting is empty.
5. **Commission "paid"** doesn't post to finance or payroll.
6. **Material stock periods** can't be reviewed, approved or locked (the statuses exist but have no screen).
7. **Auto-PO thresholds, reorder quantities, guessed rates and the 18% GST** are fixed in `stocks.calc.ts`; they should be editable settings.
8. **Supplier balances** count ordered-but-not-received purchase orders as owed.
9. **Production entries** use fixed bottles-per-case figures and can't be undone. A partially received purchase can't be "closed short".
10. **Cost-sheet subtotal and margin formulas** should be confirmed by finance.

### Smaller technical items
- **Account lockout:** the "locked" response reveals that an account exists.
- **Cashier visibility:** cashiers can still see cost price on the Inventory and Products pages.
- **Attendance register:** everyone with `attendance.view` (including drivers and cashiers) sees the branch's daily register.
- **Fuel/maintenance expenses:** editing an expense raised from a fuel or maintenance entry doesn't update that entry.
- **Rate limits and caps:** `/api/gps/ingest` sits outside the rate limiter. The geocoder queue and public-website cache have no size caps.
- **Stocks link:** `/stocks?tab=po` doesn't open the Purchase Orders tab.
- **Users list:** Admin can't filter it by Admin or Super Admin.

### Not fully tested in this round (shortened to save cost)
- Stock-area browser sweep (desktop + phone).
- Accountant on phone; driver and branch-manager screens in the browser. These are covered by API tests.
- Website CMS editing flows, document access across branches in the browser, mobile app (Capacitor) config, colour contrast of all themes.

### Environment notes (developer machine only)
- The API's local `node_modules` was missing `swagger-ui-dist`. Run `npm ci` in `apps/api`. CI and Render install it correctly.
- A testing tool was installed into `C:\Users\siddu\node_modules` because of a stray `C:\Users\siddu\package.json`. It's outside the project; check that folder if you use it.

---

## 6. Deployment

Committed and pushed to `main`. GitHub Actions runs typecheck, lint, build and the PostgreSQL integration tests, then triggers both Render deploys. Migration 028 runs automatically when the API starts. The live verification result is recorded in the release notes for this commit.

---

## 7. Post-audit fixes before handover (20 Dec 2026)

The larger items from section 5, fixed and verified per role:

| Item | Fix |
|---|---|
| GST tax invoice | Printed invoice is now a **TAX INVOICE**: per-line HSN code and GST rate, CGST/SGST summary by rate, company legal name, address and **GSTIN from Settings → Business** (no hardcoded company data). **Fill in the GSTIN before go-live**; otherwise the invoice prints "GSTIN: not set". |
| Customer advances | Advances (payments made when nothing was owed) are applied automatically to the customer's next credit sale. POS shows "Advance available". Cheque-paid advances are not auto-applied, so a later bounce stays reversible. |
| Returns on cheque-paid sales | Refused with a clear message until the cheque clears or bounces. |
| Cashier seeing cost price | Cost price and cost-based values are removed from Products and Inventory API responses, exports and screens for roles without finance or purchasing access. One shared `canSeeCost` rule is used everywhere. |
| Supplier balances | Now count only **received and verified goods** minus payments, in supplier list/detail/ledger, purchases, finance payables, the dashboard, reports and the payment form. Payments above the received value are refused; payments made before delivery show as "Advance paid". |
| Auto-PO settings | Thresholds, reorder quantities, rates and GST moved from code to an editable settings card on Stocks → Purchase orders. `/stocks?tab=po` now opens that tab. |
| Attendance register | Only managers (`attendance.update` or `employees.view`) see the branch register and the attendance report. Other staff see only their own attendance. |

Checks: typecheck ✅, lint 0 errors ✅, unit tests **51/51** ✅, production build ✅, migrations ✅, per-role API smoke test (5 roles) ✅, browser pass ✅. No new database migration was needed.

**Still for later** (small items / new features): split payments, commission → payroll posting, material period approve/lock, production undo / close-short purchases, cost-sheet formula confirmation, lockout message detail, GPS ingest rate limit, cache caps.
