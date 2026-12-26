import { existsSync } from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import { clientOrigins, env, isProduction } from './config/env.js';
import { apiRoot } from './config/paths.js';
import { pool } from './db/pool.js';
import { authenticate } from './middleware/auth.js';
import { requireCsrfHeader } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import attendanceRoutes from './modules/attendance/attendance.routes.js';
import auditRoutes from './modules/audit/audit.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import branchRoutes from './modules/branches/branches.routes.js';
import categoryRoutes from './modules/categories/categories.routes.js';
import chequeRoutes, { receiptsRouter } from './modules/cheques/cheques.routes.js';
import commissionRoutes from './modules/commissions/commissions.routes.js';
import customerRoutes from './modules/customers/customers.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import documentRoutes from './modules/documents/documents.routes.js';
import employeeRoutes from './modules/employees/employees.routes.js';
import excelRoutes from './modules/excel/excel.routes.js';
import expenseRoutes from './modules/expenses/expenses.routes.js';
import financeRoutes from './modules/finance/finance.routes.js';
import depotOutletRoutes from './modules/depot-outlet/depot-outlet.routes.js';
import governmentRoutes from './modules/government/government.routes.js';
import inventoryRoutes from './modules/inventory/inventory.routes.js';
import notificationRoutes from './modules/notifications/notifications.routes.js';
import paymentRoutes from './modules/payments/payments.routes.js';
import productRoutes from './modules/products/products.routes.js';
import publicRoutes from './modules/public/public.routes.js';
import purchaseRoutes from './modules/purchases/purchases.routes.js';
import reportRoutes from './modules/reports/reports.routes.js';
import roleRoutes from './modules/roles/roles.routes.js';
import saleRoutes from './modules/sales/sales.routes.js';
import searchRoutes from './modules/search/search.routes.js';
import settingsRoutes from './modules/settings/settings.routes.js';
import stocksRoutes from './modules/stocks/stocks.routes.js';
import supplierRoutes from './modules/suppliers/suppliers.routes.js';
import unitsRoutes from './modules/units/units.routes.js';
import batchesRoutes from './modules/batches/batches.routes.js';
import complianceRoutes from './modules/compliance/compliance.routes.js';
import depotSupplyRoutes from './modules/depot-supply/depot-supply.routes.js';
import salesTargetRoutes from './modules/sales-targets/sales-targets.routes.js';
import userRoutes from './modules/users/users.routes.js';
import vehicleRoutes, { gpsIngestRouter } from './modules/vehicles/vehicles.routes.js';
import websiteRoutes from './modules/website/website.routes.js';
import { mountApiDocs, type DocsMount } from './docs/openapi.js';
import { readPublicFile } from './services/storage.service.js';

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
};

/** HTTP access log. `json` emits one structured line per request for log aggregators. */
function requestLogger() {
  const format = env.LOG_FORMAT ?? (isProduction ? 'json' : 'dev');
  if (format !== 'json') return morgan(format);
  return morgan((tokens, req, res) =>
    JSON.stringify({
      time: tokens.date(req, res, 'iso'),
      level: 'info',
      msg: 'http',
      method: tokens.method(req, res),
      path: tokens.url(req, res),
      status: Number(tokens.status(req, res)),
      durationMs: Number(tokens['response-time'](req, res)),
      ip: tokens['remote-addr'](req, res),
      userAgent: tokens['user-agent'](req, res),
    }),
  );
}

export function createApp() {
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(
    helmet({
      // Allows exactly what the web app loads: Google Fonts and OpenStreetMap tiles. Images may also
      // be any https URL, because website content can reference external pictures.
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          connectSrc: ["'self'"],
          workerSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
    }),
  );
  app.use(cors({ origin: clientOrigins, credentials: true }));
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(cookieParser());
  app.use(requestLogger());

  // Liveness: the process is up. Readiness: the database answers. Used by Docker / load balancers.
  app.get('/api/health', (_req, res) => {
    res.json({ data: { status: 'ok', uptimeSeconds: Math.round(process.uptime()), time: new Date().toISOString() } });
  });
  app.get('/api/ready', async (_req, res) => {
    try {
      await pool.query('select 1');
      res.json({ data: { status: 'ready', database: 'ok' } });
    } catch {
      res.status(503).json({ error: { code: 'NOT_READY', message: 'Database unavailable' } });
    }
  });

  // Public images (products, website, avatars) stored in PostgreSQL (stored_files).
  // Only image types are ever served here, so an uploaded file can never be rendered as HTML/script.
  app.get(/^\/api\/files\/public\/(.+)$/, async (req, res) => {
    // Express already URL-decodes route parameters (a malformed escape is rejected with 400 before this runs).
    const objectPath = (req.params as unknown as string[])[0] ?? '';
    const type = CONTENT_TYPES[path.extname(objectPath).toLowerCase()];
    const file = type ? await readPublicFile(objectPath) : null;
    if (!file) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', type!);
    // File names are random UUIDs and never overwritten, so browsers may cache them indefinitely.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(file.buffer);
  });

  // GPS devices / provider webhooks authenticate with an API key, not a browser session.
  app.use('/api/gps', gpsIngestRouter);

  const api = Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: env.API_RATE_LIMIT_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      // Local dev (Vite HMR + list hooks) can burst; production keeps the limit.
      skip: (req) => !isProduction || req.path === '/public/events',
      message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } },
    }),
  );
  api.use(requireCsrfHeader);
  const docsMounts: DocsMount[] = [
    { prefix: '/api/auth', router: authRoutes, secured: false },
    { prefix: '/api/public', router: publicRoutes, secured: false },
    { prefix: '/api/gps', router: gpsIngestRouter, secured: false, apiKey: true },
  ];
  api.use('/auth', authRoutes);
  api.use('/public', publicRoutes);

  const secured = Router();
  secured.use(authenticate());
  const mountSecured = (prefix: string, router: Router) => {
    secured.use(prefix, router);
    docsMounts.push({ prefix: `/api${prefix}`, router, secured: true });
  };
  mountSecured('/branches', branchRoutes);
  mountSecured('/users', userRoutes);
  mountSecured('/roles', roleRoutes);
  mountSecured('/dashboard', dashboardRoutes);
  mountSecured('/notifications', notificationRoutes);
  mountSecured('/audit', auditRoutes);
  mountSecured('/search', searchRoutes);
  mountSecured('/settings', settingsRoutes);
  mountSecured('/documents', documentRoutes);
  mountSecured('/categories', categoryRoutes);
  mountSecured('/products', productRoutes);
  mountSecured('/inventory', inventoryRoutes);
  mountSecured('/customers', customerRoutes);
  mountSecured('/sales', saleRoutes);
  mountSecured('/purchases', purchaseRoutes);
  mountSecured('/suppliers', supplierRoutes);
  mountSecured('/payments', paymentRoutes);
  mountSecured('/cheques', chequeRoutes);
  mountSecured('/receipts', receiptsRouter);
  mountSecured('/expenses', expenseRoutes);
  mountSecured('/finance', financeRoutes);
  mountSecured('/government', governmentRoutes);
  mountSecured('/depot-outlet', depotOutletRoutes);
  mountSecured('/units', unitsRoutes);
  mountSecured('/batches', batchesRoutes);
  mountSecured('/depot-supply', depotSupplyRoutes);
  mountSecured('/sales-targets', salesTargetRoutes);
  mountSecured('/stocks', stocksRoutes);
  mountSecured('/compliance', complianceRoutes);
  mountSecured('/employees', employeeRoutes);
  mountSecured('/attendance', attendanceRoutes);
  mountSecured('/commissions', commissionRoutes);
  mountSecured('/vehicles', vehicleRoutes);
  mountSecured('/excel', excelRoutes);
  mountSecured('/reports', reportRoutes);
  mountSecured('/website', websiteRoutes);
  api.use(secured);

  // Interactive API reference (Swagger UI). Built from the live routers, so it never drifts.
  if (env.ENABLE_API_DOCS ?? !isProduction) mountApiDocs(app, docsMounts);

  app.use('/api', api);
  if (env.WEB_DIST_DIR) serveWebApp(app, path.resolve(apiRoot, env.WEB_DIST_DIR));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/**
 * Serves the built React app (admin portal at /, customer site at /site) from the same origin
 * as the API, so the httpOnly session cookie needs no cross-site configuration.
 */
function serveWebApp(app: express.Express, webDist: string) {
  const indexHtml = path.join(webDist, 'index.html');
  if (!existsSync(indexHtml)) {
    console.error(`WEB_DIST_DIR is set but ${indexHtml} does not exist — build apps/web first.`);
    return;
  }
  console.info('Serving web app from', webDist);

  // Hashed bundles never change, so browsers may cache them for a year.
  app.use('/assets', express.static(path.join(webDist, 'assets'), { immutable: true, maxAge: '1y' }));
  // A missing bundle must 404, never fall through to index.html (that would break with a MIME error).
  app.use('/assets', (_req, res) => {
    res.status(404).end();
  });
  app.use(express.static(webDist, { index: false, maxAge: '1h' }));

  // Client-side routes: any other GET that is not an API call gets the SPA shell.
  app.get(/^(?!\/api(\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
}
