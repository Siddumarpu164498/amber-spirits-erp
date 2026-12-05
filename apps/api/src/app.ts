import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import { clientOrigins, env, isProduction } from './config/env.js';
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
import supplierRoutes from './modules/suppliers/suppliers.routes.js';
import unitsRoutes from './modules/units/units.routes.js';
import userRoutes from './modules/users/users.routes.js';
import vehicleRoutes, { gpsIngestRouter } from './modules/vehicles/vehicles.routes.js';
import websiteRoutes from './modules/website/website.routes.js';
import { readLocalPublicFile, usesLocalStorage } from './services/storage.service.js';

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
  app.use(helmet());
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

  // Development-only stand-in for Supabase public storage (product images, avatars).
  if (usesLocalStorage()) {
    app.get(/^\/api\/files\/public\/(.+)$/, async (req, res) => {
      const objectPath = decodeURIComponent((req.params as unknown as string[])[0] ?? '');
      const type = CONTENT_TYPES[path.extname(objectPath).toLowerCase()];
      if (!type) {
        res.status(404).end();
        return;
      }
      const file = await readLocalPublicFile(objectPath).catch(() => null);
      if (!file) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', type);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(file);
    });
  }

  // GPS devices / provider webhooks authenticate with an API key, not a browser session.
  app.use('/api/gps', gpsIngestRouter);

  const api = Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: env.API_RATE_LIMIT_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (req) => req.path === '/public/events',
      message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } },
    }),
  );
  api.use(requireCsrfHeader);
  api.use('/auth', authRoutes);
  api.use('/public', publicRoutes);

  const secured = Router();
  secured.use(authenticate());
  secured.use('/branches', branchRoutes);
  secured.use('/users', userRoutes);
  secured.use('/roles', roleRoutes);
  secured.use('/dashboard', dashboardRoutes);
  secured.use('/notifications', notificationRoutes);
  secured.use('/audit', auditRoutes);
  secured.use('/search', searchRoutes);
  secured.use('/settings', settingsRoutes);
  secured.use('/documents', documentRoutes);
  secured.use('/categories', categoryRoutes);
  secured.use('/products', productRoutes);
  secured.use('/inventory', inventoryRoutes);
  secured.use('/customers', customerRoutes);
  secured.use('/sales', saleRoutes);
  secured.use('/purchases', purchaseRoutes);
  secured.use('/suppliers', supplierRoutes);
  secured.use('/payments', paymentRoutes);
  secured.use('/cheques', chequeRoutes);
  secured.use('/receipts', receiptsRouter);
  secured.use('/expenses', expenseRoutes);
  secured.use('/finance', financeRoutes);
  secured.use('/government', governmentRoutes);
  secured.use('/depot-outlet', depotOutletRoutes);
  secured.use('/units', unitsRoutes);
  secured.use('/employees', employeeRoutes);
  secured.use('/attendance', attendanceRoutes);
  secured.use('/commissions', commissionRoutes);
  secured.use('/vehicles', vehicleRoutes);
  secured.use('/excel', excelRoutes);
  secured.use('/reports', reportRoutes);
  secured.use('/website', websiteRoutes);
  api.use(secured);

  app.use('/api', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
