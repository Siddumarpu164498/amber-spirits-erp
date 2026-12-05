# Deployment guide

## Recommended — Render (Blueprint)

`render.yaml` sets up two resources:
- **`amber-spirits-db`**: PostgreSQL 16, which holds both data and uploaded files.
- **`amber-spirits-erp`**: one Node service that serves the API and the built web app on the same domain.

1. Render dashboard → **New → Blueprint** → choose this repository → **Apply**.
2. When prompted, fill in:
   - `CLIENT_ORIGIN`: the service URL, e.g. `https://amber-spirits-erp.onrender.com`, or your custom domain
   - `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`: Gmail sending details (use an App Password)
3. Render generates `PUBLIC_SIGNING_SECRET`, wires `DATABASE_URL` to the database, builds both apps, runs migrations (pre-deploy) and starts the service. Every push to `main` deploys again.

**Moving existing data into Render** (one time, from a Windows terminal):
1. Render → `amber-spirits-db` → **Networking**: add your public IP to the allow list. Then copy the **External Database URL**.
2. Export the local database:
   ```
   "C:\Program Files\PostgreSQL\15\bin\pg_dump.exe" -Fc --no-owner -d "postgres://amber_app:<pw>@localhost:5432/amber_spirits" -f amber.dump
   ```
3. Load it into Render:
   ```
   "C:\Program Files\PostgreSQL\15\bin\pg_restore.exe" --clean --if-exists --no-owner -d "<External Database URL>" amber.dump
   ```
4. Remove your IP from the allow list again, and delete `amber.dump`.

**pgAdmin.** Register a new server with the External Database URL's host, port, user and password, and set *SSL mode* to `require`. Your IP must be on the allow list while you're connected.

**Free plans** (demo only): change both plans to `free`. Free services don't support `preDeployCommand`, so move migrations into the start command, as described in the comments of `render.yaml`. Free databases are deleted after about 30 days.

## Option A — Docker Compose (single server)

```bash
cp .env.example .env        # set POSTGRES_PASSWORD, PUBLIC_SIGNING_SECRET, CLIENT_ORIGIN …
npm run docker:up           # builds images, runs migrations, starts db + api + web
```

| Service | Purpose |
|---|---|
| `db` | PostgreSQL 16, persistent volume `pgdata` |
| `migrate` | one-shot job: `node dist/scripts/migrate.js` (the API starts only after it succeeds) |
| `api` | Express API, non-root, health-checked, uploads on volume `uploads` |
| `web` | nginx serving the SPA and proxying `/api` (same origin, so session cookies work) |

Provision users inside the API container. Keep the users file outside the repo, and delete it afterwards:

```bash
docker compose -f infra/docker/docker-compose.yml --env-file .env run --rm \
  -v /secure/users.json:/tmp/users.json:ro api node dist/scripts/provision-users.js /tmp/users.json
```

Put TLS in front of `web`, using Caddy, Traefik, a cloud load balancer or Cloudflare. Set `CLIENT_ORIGIN` to the public `https://` URL, and set `TRUST_PROXY_HOPS` to match the number of proxies.

## Option B — Managed services

- **Database.** Managed PostgreSQL (RDS, Cloud SQL, Supabase, Neon …). Set `DATABASE_URL`, plus `DATABASE_SSL=true` if the provider requires TLS.
- **API.** Any Node 22 host or container platform.
  1. Build with `npm ci && npm run build`.
  2. Release step: `npm run db:migrate:prod`.
  3. Start with `node dist/server.js`.
  4. Health checks: `GET /api/health` (liveness) and `GET /api/ready` (readiness).
- **Web.** Build with `npm --prefix apps/web run build` and serve `apps/web/dist` from a static host or CDN. Route `/api/*` to the API on the **same domain**, for example with the nginx config in `infra/nginx/`.
- **Files.** Uploaded images and documents are stored in PostgreSQL (`stored_files`), so they are covered by database backups and need no extra service.

## Production checklist

- [ ] `NODE_ENV=production`, `DATABASE_URL`, `PUBLIC_SIGNING_SECRET` (32+ chars), `CLIENT_ORIGIN` (https)
- [ ] SMTP configured, so password-reset e-mails are delivered
- [ ] `GPS_INGEST_API_KEY` set if GPS devices are used
- [ ] Database backups scheduled (for example a daily `pg_dump`) and a restore tested
- [ ] Users provisioned from a file kept outside the repository; initial passwords rotated or `mustChangePassword: true`
- [ ] Default accounts from earlier environments deactivated (`"deactivateOthers": true`)
- [ ] Logs shipped from stdout (the JSON access log) to your log platform
- [ ] `npm audit` reviewed for both apps
