# Development guide

## Setup

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
npm run setup            # npm ci in both apps + migrations
cp ops/users.example.json ops/users.local.json && npm run users:provision
npm run dev
```

- API: http://localhost:4000 (`PORT`)
- Web: http://localhost:5173 (`WEB_DEV_PORT`). It proxies `/api` to `API_PROXY_TARGET`.

> **WSL users.** If Node is only installed on Windows, run the commands from a Windows terminal, or install Node inside WSL (`nvm install 22`). Windows and WSL `node_modules` are not interchangeable.

## Database

- **Embedded (default).** Leave `DATABASE_URL` empty. Data is stored in `apps/api/.data/pgdata`; delete that folder to reset.
- **Real PostgreSQL.** Set `DATABASE_URL=postgres://user:pass@localhost:5432/amber_spirits`, then run `npm run db:migrate`.
- **New migration.** Add `database/migrations/0NN_description.sql` and make it idempotent where you can (`if not exists`).
- **Testing against a throw-away database.** Use `DATABASE_URL=none PGLITE_DATA_DIR=.data/scratch`. An empty `DATABASE_URL=` is filled back in from `.env`.
- **Fresh databases have no branches.** Sign in as Super Admin and create branches before you provision branch-scoped users.

## Quality gates

`npm run check` runs the same steps as CI: typecheck (API, its scripts and tests, and web), oxlint, and production builds.

## Tests

| Suite | Command | Needs |
|---|---|---|
| RBAC portals | `node apps/api/tests/e2e/rbac-portals.e2e.mjs ops/users.local.json` | running API |
| File storage (uploads in PostgreSQL) | `node apps/api/tests/e2e/file-storage.e2e.mjs ops/users.local.json` | running API with at least one product and vehicle |
| Full API e2e | `npm --prefix apps/api run test:e2e` | running API + `E2E_*` vars |
| Finance e2e | `npm --prefix apps/api run test:e2e:finance` | running API + `E2E_*` vars + `data/` fixtures |
| Excel smoke | `npm --prefix apps/api run test:smoke` | running API + `ADMIN_*` vars |

Test variables are documented in `apps/api/.env.test.example`. Run the e2e suites only against a disposable database, because they write data.

## One-off scripts (`apps/api/scripts`)

| Folder | Contents |
|---|---|
| `seed/` | government brand catalogues (`npm --prefix apps/api run seed:brands`) and the depot-to-spreadsheet data migration |
| `maintenance/` | duplicate checks, sheet counts, clearing the competitors sheet |
| `analysis/` | inspecting client Excel files under `data/` |

## Conventions

- Read configuration only through `src/config/env.ts`. Never read `process.env` anywhere else.
- No hardcoded credentials, hosts or business data. Business data belongs in the database; settings belong in env.
- Every new route needs `requirePermission(...)` and, if it reads branch data, `resolveBranchFilter` / `assertBranchAccess`.
- Validate all input with Zod (`src/lib/validation.ts`).
- Frontend rules are in [frontend-conventions.md](frontend-conventions.md).
