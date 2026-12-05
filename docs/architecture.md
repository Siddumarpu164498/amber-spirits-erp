# Architecture

```
Browser ──► nginx (web container)
             ├── /            static SPA: admin portal (React)
             ├── /site        customer website (same bundle, or a site-only build)
             └── /api/*  ──►  API (Express, Node 22) ──► PostgreSQL 16
                                   │                      ▲
                                   ├── Supabase Storage   │ migrations (one-shot job)
                                   ├── SMTP               │
                                   └── background jobs: alert scanner, website cache sync
GPS devices ──► /api/gps/ingest (API-key auth)
```

## API (`apps/api`)

- **Config.** `src/config/env.ts` is the only place that reads `process.env`. It validates with Zod at boot and fails fast in production when a required value is missing.
- **Request pipeline:**
  1. helmet
  2. CORS (allow-list)
  3. JSON body limit
  4. cookie parser
  5. access log (structured JSON in production)
  6. rate limit
  7. CSRF header check
  8. `authenticate()`
  9. per-route `requirePermission`
  10. Zod validation
  11. handler
  12. central error handler
- **Modules.** `src/modules/<name>/` contains the routes and module services. Cross-cutting logic lives in `src/services/`:
  - `access`: RBAC
  - `stock`: stock movements
  - `ledger`, `finance`
  - `alerts`: scheduled scans
  - `notification`, `activity`: audit trail
  - `storage`, `mail`
- **Database.** `src/db/pool.ts` exposes `query`, `queryOne` and `withTransaction` over node-postgres. In development, when `DATABASE_URL` is empty, it uses embedded PGlite. Production requires real PostgreSQL.
- **Health.** `GET /api/health` (liveness) and `GET /api/ready` (database reachable).
- **Shutdown.** On SIGTERM the API stops background jobs, drains HTTP connections and closes the pool, with a forced exit after `SHUTDOWN_TIMEOUT_MS`.

## Web (`apps/web`)

- `src/pages/<module>`: screens.
- `src/services`: typed API clients built on one axios instance (`src/lib/api.ts`). It always sends cookies and the CSRF header.
- `src/config/navigation.ts`: sidebar entries and the permission each one needs.
- `src/context`: auth, branch, theme, toast.
- `src/site`: the public customer website. `VITE_APP_MODE=site` builds it on its own.
- Only `VITE_*` variables reach the browser. They must never contain secrets.

## Database (`database/migrations`)

- Migrations are ordered `NNN_name.sql` files. Each one is applied once, in its own transaction, and recorded in `public.schema_migrations`.
- To change the schema, add a new file. Never edit a migration that has already been applied.

### Schemas

The tables are grouped into module schemas (migration `016`), so pgAdmin shows folders instead of one long list:

| Schema | Tables | Contents |
|---|---|---|
| `auth` | 9 | users, roles, permissions, role grants, user branches, sessions, password resets, login history |
| `sales` | 8 | customers, sales and items, returns, sales targets, commissions |
| `stock` | 16 | categories, products, branch inventory, stock movements, adjustments, audits, transfers, suppliers, purchases and receipts |
| `finance` | 14 | payments, cheques, receipts, expenses, other income, business rules, cost sheets, material stock statements |
| `hr` | 4 | employees, leaves, attendance, shifts |
| `fleet` | 5 | vehicles, trips, fuel, maintenance, GPS locations |
| `government` | 17 | government depots, brands and reports, depot-outlet sheets and imports, spreadsheet engine, units production |
| `website` | 8 | CMS pages, products, branches, announcements, publications, settings, enquiries, age checks |
| `system` | 7 | branches, activity log, notifications, documents, document numbering, Excel imports |
| `public` | 1 | `schema_migrations` |

- Table names are unique across schemas. Every connection sets `search_path = public, auth, sales, …, system` (see `SCHEMA_SEARCH_PATH` in `src/db/pool.ts`, plus a database-level default), so SQL keeps using plain table names.
- **New tables must be schema-qualified**, for example `create table stock.price_lists (…)`. An unqualified `create table` lands in `public`.
