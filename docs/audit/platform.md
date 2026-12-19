# Platform audit (Super Admin / Admin, security, shared platform)

## 1. Scope covered
- API: app.ts, db/pool.ts, config/env.ts, middleware (auth, csrf, error, upload), services (access, storage, mail, website, notification), modules auth, users, roles, settings, branches, audit, documents, search, notifications, dashboard, public, website, reports; package.json `test:unit`.
- Web: AppLayout shell, Modal, DataTable usage in Settings, auth pages, dashboard, settings tabs, reports, notifications, branches, website, public `/site`, sw.js.
- Roles tested: super_admin, admin, branch_manager (branch A), accountant, stock_manager (A), cashier (A), cashier (B), driver (A).

## 2. Issues found
| ID | Sev | Description | File | Status |
|---|---|---|---|---|
| PLT-01 | High | DB sessions ran in UTC: `$1::date` boundaries, `date_trunc('day', …)`, `current_date` used the UTC day, so sales 00:00–05:30 IST were counted in the previous day (dashboard, reports, branch today/month sales, public announcements). | db/pool.ts | Fixed (session TimeZone = BUSINESS_TIMEZONE for pg pool, migration client, PGlite) |
| PLT-02 | High | Dashboard leaked cost/expense/profit to sales-only roles (cashier): `series` (cogs, expenses, profit), `branch_comparison` (expenses, net profit), `sales.cogs`, stock value at cost. | dashboard.routes.ts | Fixed |
| PLT-03 | High | Reports leaked cost columns to sales roles: daily/monthly sales cogs & gross profit, product sales cost/profit/margin, stock value at cost; whole-row search could probe hidden values. | reports.routes.ts | Fixed (column-level `cost` gating; search only over visible columns) |
| PLT-04 | Medium | No per-user session limit. | auth.routes.ts, env.ts | Fixed (`MAX_SESSIONS_PER_USER`, default 5; oldest least-recently-used session revoked) |
| PLT-05 | Medium | Upload type checks trusted the browser Content-Type only. | storage.service.ts | Fixed (magic-byte check for JPG/PNG/GIF/WEBP/PDF) |
| PLT-06 | Medium | Express client errors (malformed URL escape, 413) returned 500; `/api/files/public` double-decoded the path. | error.ts, app.ts | Fixed (4xx passthrough, no double decode) |
| PLT-07 | Medium | Esc in a confirm dialog over a form closed both dialogs (data loss); modals had no focus management. | components/ui/Modal.tsx | Fixed (dialog stack, initial focus, focus restore, Tab trap, aria-labelledby) |
| PLT-08 | Medium | Admin could not re-save a role that already held a permission the admin lacks (every grant re-checked). | roles.routes.ts | Fixed (only newly added permissions checked; audit log records added/removed) |
| PLT-09 | Low | Users, login-history and "my sign-ins" tables scrolled sideways on phones (raw tables with min-width). | UsersTab, AuditTabs, SecurityTab | Fixed (DataTable with mobile cards) |
| PLT-10 | Low | Activity log filter hardcoded 4 entity types; other modules' types unfilterable. | AuditTabs.tsx, audit.routes.ts | Fixed (`GET /audit/entity-types`) |
| PLT-11 | Low | Login page hardcoded "15 minutes after 5 failed attempts"; reset e-mail hardcoded 30 minutes. | LoginPage, PasswordRecoveryPages, mail.service | Fixed (`GET /auth/policy` from env; minutes passed to mail) |
| PLT-12 | Low | Service worker cached any navigation response (incl. error pages) as the offline shell; icons cache-first though not hashed. | public/sw.js | Fixed (only ok HTML cached; cache v2) |
| PLT-13 | Low | `test:unit` used a shell glob (fails on Windows/cmd). | package.json | Fixed (`scripts/run-unit-tests.mjs`) |
| PLT-14 | Low | Duplicate `businessToday` helper. | website.service.ts | Fixed (re-exports lib/dates) |
| PLT-15 | Low | Dashboard card titled "Sales & profit trend" plots revenue only. | DashboardPage.tsx | Fixed ("Sales trend") |

Verified OK (no change needed): admin cannot create/edit/deactivate/reset/revoke super admins or admins, cannot escalate own role or edit own permissions, cannot edit Super Admin/Admin role, cannot change compliance; wrong-portal login; lockout after 5 failures (423, correct password rejected while locked); forgot-password returns the same message for unknown/inactive accounts; reset token single-use, revokes sessions; forced password change blocks the API until changed; CSRF header enforced; cookie HttpOnly, SameSite=Lax, Secure in production; helmet CSP/HSTS/nosniff; CORS from env; stack traces only outside production; branch isolation (branches, dashboard, users, search, audit, reports → 403 BRANCH_FORBIDDEN); notifications per-user; reports require reports.view + the data permission; public API exposes no stock quantities, costs or user info.

SQL safety (whole API): no request input interpolated into SQL found. Dynamic `SET` builders (cost-sheets.routes.ts, spreadsheet.routes.ts, depot-supply.routes.ts) use keys from Zod-parsed objects; spreadsheet sort uses a whitelisted direction and an escaped DB column key.

## 3. Files changed
API: src/db/pool.ts, src/config/env.ts, .env.example, src/app.ts, src/middleware/error.ts, src/services/storage.service.ts, src/services/mail.service.ts, src/services/website.service.ts, src/modules/auth/auth.routes.ts, src/modules/roles/roles.routes.ts, src/modules/dashboard/dashboard.routes.ts, src/modules/reports/reports.routes.ts, src/modules/audit/audit.routes.ts, package.json, scripts/run-unit-tests.mjs (new).
Web: src/components/ui/Modal.tsx, src/pages/settings/{UsersTab,AuditTabs,SecurityTab}.tsx, src/pages/auth/{LoginPage,PasswordRecoveryPages}.tsx, src/pages/dashboard/DashboardPage.tsx, src/types/dashboard.ts, src/services/{auth,system}.service.ts, public/sw.js.

## 4. Tests performed
- API (curl, local PGlite): role/privilege matrix above, lockout, session limit (limit 3: 4th login revoked the oldest), logout, reset-token flow, forced change, report column gating (cashier vs finance), dashboard field gating, fake-PNG upload rejected (400) and real PNG accepted, malformed file URL → 400, DB `TimeZone` = Asia/Kolkata.
- UI (puppeteer, desktop 1440×900 + phone 390×844): all 7 roles × dashboard, branches, reports, website, notifications, 7 settings tabs, 404; plus login/portal/forgot/reset pages and /site. 0 console/page errors (only expected 401 from /auth/me when signed out), 0 horizontal overflow.
- API typecheck: pass. Web `tsc -b`: pass. Web lint: 0 errors, 178 warnings (baseline 183). Unit tests (`npm run test:unit`): 41/41 pass.

## 5. Edits outside my area
- src/pages/dashboard/DashboardPage.tsx, src/types/dashboard.ts — dashboard is in my area; noted because the types are shared.
- src/services/storage.service.ts magic-byte check applies to every module's uploads.
- src/db/pool.ts timezone change affects every module's date handling (intended).

## 6. Migrations added
None.

## 7. Remaining concerns / recommendations
- `swagger-ui-dist` is in package.json but missing from local node_modules: the dev API crashes unless `ENABLE_API_DOCS=false` (run `npm install`).
- Lock status (423) reveals that an account exists; acceptable trade-off but noteworthy.
- Cashier still sees cost price on Inventory/Products pages (stock area) — consider the same cost gating there.
- Users tab role filter lists only assignable roles (admins cannot filter by Admin/Super Admin).
- Public website cache key includes free-text search (bounded by 60 s TTL and rate limits); consider a size cap.
- Not explored in depth: website CMS editing flows, documents IDOR by browser (code reviewed only), apps/mobile config, theme/accent contrast audit.
- puppeteer-core was not present in amber-browser-test; installed in C:\Users\siddu\AppData\Local\Temp\audit-platform instead.
