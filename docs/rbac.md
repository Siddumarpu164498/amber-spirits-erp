# Roles & permissions (RBAC)

## Model

- **Role** (`roles`): `code`, display `name`, `scope` and `level`.
  - `company` scope: the user sees every branch.
  - `branch` scope: the user sees only branches linked in `user_branches`.
- **Permission** (`permissions`): `<module>.<action>`, actions `view | create | update | delete | import | approve`.
- **Grants**: `role_permissions` (per role) plus `user_permission_overrides` (per-user grant or revoke).
  Effective set = role grants ∪ user grants − user revocations (`apps/api/src/services/access.service.ts`).
- **Super Admin** bypasses every permission check.

## Enforcement

| Layer | Mechanism |
|---|---|
| Session | `authenticate()` on every secured router; httpOnly cookie → SHA-256 hashed token in `sessions` |
| Permission | `requirePermission(...)` / `requireAnyPermission(...)` on each route |
| Data | `resolveBranchFilter` / `assertBranchAccess` restrict queries to the user's branches |
| Portal | `/auth/login` requires the portal to match the user's role (`WRONG_PORTAL` otherwise) |
| UI | `RequirePermission` + sidebar filtering (convenience only; the API is the authority) |

Login hardening: account lock after `LOGIN_MAX_FAILED_ATTEMPTS` failures for `LOGIN_LOCK_MINUTES`; rate limit `LOGIN_RATE_LIMIT_PER_15_MIN`; every attempt recorded in `login_history`; CSRF header required on writes.

## Portals and default role grants

| Portal | Role code | Scope | Main access |
|---|---|---|---|
| Super Admin | `super_admin` | company | everything (bypass) |
| Admin | `admin` | company | all permissions incl. users, roles, settings |
| Stock | `stock_manager` | branch | products, categories, inventory, purchases, suppliers, units, Excel |
| Finance | `accountant` | branch | finance, payments, cheques, expenses, P&L, cost sheets, materials, commissions |
| Sales | `cashier` | branch | sales, customers, government sheets, depot-outlet, units |
| — | `branch_manager` | branch | branch operations (no sign-in card) |
| — | `driver` | branch | vehicles, attendance (no sign-in card) |

Role grants can be changed at runtime from **Settings → Roles & Permissions**.

## Managing users

Users are never created by migrations or seeded from source code.

```bash
cp ops/users.example.json ops/users.local.json   # git-ignored
npm run users:provision
```

Each entry: `role`, `fullName`, `email`, `username`, `password`, optional `phone`, `branches` (branch **codes**, required for branch-scoped roles), `mustChangePassword`.
The script is idempotent. It matches existing users by username or e-mail, resets their lock, replaces their branch links and revokes their open sessions.
Set `"deactivateOthers": true` to deactivate every account that is not in the file.

Verify against a running API:

```bash
E2E_USERS_FILE=../../ops/users.local.json npm --prefix apps/api exec -- node tests/e2e/rbac-portals.e2e.mjs
```
