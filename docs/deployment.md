# Deployment guide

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
- **Files.** Configure Supabase Storage (`SUPABASE_*`). If you use local disk instead, mount a persistent volume at `UPLOADS_DIR`.

## Production checklist

- [ ] `NODE_ENV=production`, `DATABASE_URL`, `PUBLIC_SIGNING_SECRET` (32+ chars), `CLIENT_ORIGIN` (https)
- [ ] SMTP configured, so password-reset e-mails are delivered
- [ ] `GPS_INGEST_API_KEY` set if GPS devices are used
- [ ] Database backups scheduled (for example a daily `pg_dump`) and a restore tested
- [ ] Users provisioned from a file kept outside the repository; initial passwords rotated or `mustChangePassword: true`
- [ ] Default accounts from earlier environments deactivated (`"deactivateOthers": true`)
- [ ] Logs shipped from stdout (the JSON access log) to your log platform
- [ ] `npm audit` reviewed for both apps
