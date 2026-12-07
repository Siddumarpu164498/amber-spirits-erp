import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import express, { type Express, type Router } from 'express';

export interface DocsMount {
  /** Full path prefix, e.g. `/api/branches`. */
  prefix: string;
  router: Router;
  /** Needs the session cookie. */
  secured: boolean;
  /** Authenticated by the `x-gps-key` header instead (GPS devices). */
  apiKey?: boolean;
}

interface LayerLike {
  rawPath?: string | string[];
  route?: { path: string | string[]; methods: Record<string, boolean>; stack: unknown[] };
  handle?: { stack?: LayerLike[] };
  slash?: boolean;
}

/** Request body JSON schemas from the Zod validators — regenerate with `npm run docs:bodies`. */
const requestBodies: Record<string, unknown> = JSON.parse(
  readFileSync(new URL('./request-bodies.generated.json', import.meta.url), 'utf8'),
);

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** `/:id` → `/{id}`; optional/wildcard segments are kept readable. */
function toOpenApiPath(path: string): { path: string; params: string[] } {
  const params: string[] = [];
  const out = path
    .replace(/\{\/:(\w+)\}/g, (_m, name: string) => { params.push(name); return `/{${name}}`; })
    .replace(/:(\w+)/g, (_m, name: string) => { params.push(name); return `{${name}}`; })
    .replace(/\*(\w+)/g, (_m, name: string) => { params.push(name); return `{${name}}`; });
  return { path: out.replace(/\/+$/, '') || '/', params };
}

const first = (p: string | string[] | undefined) => (Array.isArray(p) ? p[0] : p) ?? '';

/** Walks a router's layer stack (recursing into nested routers) and yields every route. */
function* walk(router: Router, prefix: string): Generator<{ path: string; method: string }> {
  const stack = (router as unknown as { stack: LayerLike[] }).stack;
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        for (const method of METHODS) {
          if (layer.route.methods[method]) yield { path: prefix + (p === '/' ? '' : p), method };
        }
      }
    } else if (layer.handle?.stack) {
      // `router.use('/x', child)` → rawPath '/x'; `router.use(child)` → no prefix.
      const mount = layer.slash ? '' : first(layer.rawPath);
      yield* walk(layer.handle as unknown as Router, prefix + (mount === '/' ? '' : mount));
    }
  }
}

const titleCase = (s: string) => s.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function buildOpenApiSpec(mounts: DocsMount[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  const tags = new Map<string, string>();

  for (const mount of mounts) {
    const tag = titleCase(mount.prefix.split('/')[2] ?? 'api');
    tags.set(tag, tag);
    for (const route of walk(mount.router, mount.prefix)) {
      const { path, params } = toOpenApiPath(route.path);
      const hasBody = route.method !== 'get' && route.method !== 'delete';
      const operation: Record<string, unknown> = {
        tags: [tag],
        summary: `${route.method.toUpperCase()} ${path}`,
        parameters: params.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
        responses: {
          200: { description: 'Success — body is `{ "data": ... }`' },
          400: { description: 'Validation error — `{ "error": { code, message } }`' },
          ...(mount.secured || mount.apiKey ? { 401: { description: 'Not signed in / invalid key' }, 403: { description: 'Missing permission' } } : {}),
        },
      };
      if (hasBody) {
        operation.requestBody = { content: { 'application/json': { schema: requestBodies[`${route.method.toUpperCase()} ${path}`] ?? { type: 'object', additionalProperties: true } } } };
      }
      if (mount.secured) operation.security = [{ serviceKey: [] }, { sessionCookie: [] }];
      else if (mount.apiKey) operation.security = [{ gpsKey: [] }];
      else operation.security = [];
      (paths[path] ??= {})[route.method] = operation;
    }
  }

  return {
    openapi: '3.0.3',
    info: {
      title: 'Amber Spirits ERP API',
      version: '1.0.0',
      description:
        'Generated from the live Express routers (paths and methods). Click **Authorize** and enter the service key (`X-API-Key`), or sign in via `POST /api/auth/login` in the same browser ' +
        'tab first — the session is an httpOnly cookie, so "Try it out" then works. Unsafe methods send `X-Requested-With: XMLHttpRequest` automatically.',
    },
    servers: [{ url: '/' }],
    tags: [...tags.values()].sort().map((name) => ({ name })),
    components: {
      securitySchemes: {
        serviceKey: { type: 'apiKey', in: 'header', name: 'X-API-Key', description: 'Service key (SERVICE_API_KEY). Acts as the configured service user.' },
        sessionCookie: { type: 'apiKey', in: 'cookie', name: 'wsm_session', description: 'Set by POST /api/auth/login (httpOnly).' },
        gpsKey: { type: 'apiKey', in: 'header', name: 'x-gps-key' },
      },
    },
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
  };
}

/** Serves Swagger UI at /api/docs and the raw spec at /api/openapi.json. */
export function mountApiDocs(app: Express, mounts: DocsMount[]) {
  const require = createRequire(import.meta.url);
  const uiDir: string = require('swagger-ui-dist').getAbsoluteFSPath();
  let spec: ReturnType<typeof buildOpenApiSpec> | undefined;
  const getSpec = () => (spec ??= buildOpenApiSpec(mounts));

  app.get('/api/openapi.json', (_req, res) => res.json(getSpec()));
  // Scripts must come from 'self' (strict CSP), so the bootstrap is a file, not inline.
  app.get('/api/docs/init.js', (_req, res) => {
    res.type('application/javascript').send(
      `window.ui = SwaggerUIBundle({ url: '/api/openapi.json', dom_id: '#swagger-ui', deepLinking: true, persistAuthorization: true,
        requestInterceptor: (r) => { if (!/^(GET|HEAD|OPTIONS)$/i.test(r.method)) r.headers['X-Requested-With'] = 'XMLHttpRequest'; r.credentials = 'include'; return r; } });`,
    );
  });
  app.get(['/api/docs', '/api/docs/'], (_req, res) => {
    res.type('html').send(
      `<!doctype html><html><head><meta charset="utf-8"><title>Amber Spirits ERP API</title>
<link rel="stylesheet" href="/api/docs/assets/swagger-ui.css"></head>
<body><div id="swagger-ui"></div>
<script src="/api/docs/assets/swagger-ui-bundle.js"></script><script src="/api/docs/init.js"></script></body></html>`,
    );
  });
  app.use('/api/docs/assets', express.static(uiDir, { index: false }));
}
