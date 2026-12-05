# Amber Spirits ERP

Multi-branch ERP for a spirits manufacturer and distributor: a role-based admin portal (Super Admin, Admin, Stock, Finance, Sales) and a public customer website, backed by a TypeScript REST API and PostgreSQL.

| | |
|---|---|
| **Web** | React 19 · Vite 8 · TypeScript · Tailwind 4 · React Router 7 · Recharts · Leaflet |
| **API** | Node.js · Express 5 · TypeScript · Zod · session auth with RBAC |
| **Database** | PostgreSQL 16 (embedded PGlite for zero-setup local development) |
| **Delivery** | Render Blueprint (`render.yaml`) · Docker (API + nginx web + Postgres) · GitHub Actions CI |

## Modules

Sales · Customers · Government depots · Depot-wise outlets (bulk import, million-row scale) · Units production · Products & categories · Stock / inventory · Purchases & suppliers · Finance, payments, cheques, expenses, P&L, cost sheets, materials · Employees & attendance · Vehicle tracking (live GPS) · Excel import engine · Reports · Website CMS · Notifications · Audit logs · Users, roles & permissions.

## Repository layout

```
amber-spirits-erp/
├── apps/
│   ├── api/                 REST API
│   │   ├── src/
│   │   │   ├── config/      env.ts (validated config) · paths.ts
│   │   │   ├── db/          connection pool (PostgreSQL / embedded)
│   │   │   ├── middleware/  auth & permissions, CSRF, errors, uploads
│   │   │   ├── modules/     one folder per business module (routes + services)
│   │   │   ├── services/    cross-cutting services (access, stock, ledger, alerts, mail, storage…)
│   │   │   ├── lib/         shared helpers (branch scoping, validation, dates…)
│   │   │   └── scripts/     migrate · provision-users · create-super-admin · import-worker
│   │   ├── scripts/         seed / maintenance / analysis one-offs
│   │   └── tests/           e2e · smoke · support
│   └── web/                 admin portal (src/pages, components, services…) + customer site (src/site)
├── database/migrations/     ordered, idempotent SQL migrations
├── infra/                   docker/ (Dockerfiles, compose) · nginx/
├── ops/                     users.example.json (provisioning template)
├── docs/                    architecture · RBAC · development · deployment
├── scripts/dev.mjs          runs API + web together
└── .github/workflows/       CI
```

## Quick start (local development)

Requirements: Node.js ≥ 20.19 (22 LTS recommended).

```bash
cp apps/api/.env.example apps/api/.env      # defaults work for local dev
cp apps/web/.env.example apps/web/.env
npm run setup                                # installs both apps + applies migrations

cp ops/users.example.json ops/users.local.json   # edit: real names, e-mails, passwords, branches
npm run users:provision

npm run dev                                  # API :4000 + web :5173
```

Open http://localhost:5173, choose your portal and sign in. With `DATABASE_URL` empty, the API uses an embedded PostgreSQL stored in `apps/api/.data/pgdata`.

## Common commands

| Command | What it does |
|---|---|
| `npm run dev` | API + web with hot reload |
| `npm run check` | typecheck + lint + production build (what CI runs) |
| `npm run db:migrate` | apply pending migrations |
| `npm run users:provision` | create/update users from `ops/users.local.json` |
| `npm run docker:up` | full production-like stack in Docker |
| `npm --prefix apps/api run test:e2e` | API e2e suite (needs a running API, see `apps/api/.env.test.example`) |

## Documentation

- [Architecture](docs/architecture.md)
- [Roles & permissions (RBAC)](docs/rbac.md)
- [Development guide](docs/development.md)
- [Deployment guide](docs/deployment.md)
- [Frontend conventions](docs/frontend-conventions.md)

## Security notes

- No credentials or secrets live in source code. Configuration is read from environment variables, validated at start-up; production refuses to boot without `DATABASE_URL`, `PUBLIC_SIGNING_SECRET` and an explicit `CLIENT_ORIGIN`.
- Users are provisioned from a git-ignored JSON file (`ops/users*.json`) or created interactively (`npm --prefix apps/api run users:create-super-admin`).
- Client data (`data/`), local databases and `.env` files are git-ignored.

Proprietary — all rights reserved.
