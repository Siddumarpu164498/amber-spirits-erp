/**
 * Regenerates src/docs/request-bodies.generated.json: the JSON body schema of every route that
 * validates `req.body` with Zod. Run after changing request schemas:  npm run docs:bodies
 *
 * How: each *.routes.ts is scanned for route registrations and `parse(<expr>, req.body)` calls; a temporary
 * copy of the file (next to it, so imports resolve) exports those expressions, which are converted with
 * z.toJSONSchema. Mount prefixes are resolved from the `use(...)` calls in app.ts and parent route files.
 */
import { readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

const srcDir = path.resolve(import.meta.dirname, '../src');
const read = (f: string) => readFileSync(f, 'utf8');

function walkFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walkFiles(p) : [p];
  });
}

/** import { a, b as c } / default → local name → { file, exportName } */
function imports(file: string, text: string) {
  const out = new Map<string, { file: string; exp: string }>();
  for (const m of text.matchAll(/^import\s+(?:(\w+))?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*'(\.[^']+)'/gm)) {
    const target = path.resolve(path.dirname(file), m[3]!.replace(/\.js$/, '.ts'));
    if (m[1]) out.set(m[1], { file: target, exp: 'default' });
    for (const part of (m[2] ?? '').split(',')) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (orig) out.set(alias ?? orig, { file: target, exp: orig });
    }
  }
  return out;
}

interface Route { method: string; relPath: string; receiver: string; exprs: string[] }

/** Finds `parse(<expr>, req.body ...)` calls, balancing brackets so commas inside <expr> are fine. */
function parseCalls(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\bparse\(/g)) {
    let depth = 0;
    let quote = '';
    const start = m.index! + m[0].length;
    for (let i = start; i < body.length; i++) {
      const c = body[i]!;
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
      if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (depth === 0) break; depth--; }
      else if (c === ',' && depth === 0) {
        if (/^\s*req\.body\b/.test(body.slice(i + 1, i + 40))) out.push(body.slice(start, i).trim());
        break;
      }
    }
  }
  return out;
}

function scanRoutes(text: string): Route[] {
  const re = /^(\w+)\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]*)\3/gm;
  const hits = [...text.matchAll(re)];
  return hits.map((m, i) => {
    const body = text.slice(m.index!, hits[i + 1]?.index ?? text.length);
    const exprs = [...parseCalls(body), ...[...body.matchAll(/\b([\w.]+(?:\([^()]*\))?)\.(?:safeParse|parse)\(\s*req\.body\s*\)/g)].map((x) => x[1]!)];
    return { method: m[2]!, relPath: m[4]!, receiver: m[1]!, exprs: [...new Set(exprs)] };
  });
}

/** exported-router-variable name for (file, exportName) */
function routerVar(text: string, exp: string) {
  if (exp === 'default') return /^export default (\w+)/m.exec(text)?.[1] ?? 'router';
  return exp;
}

type Out = Record<string, unknown>;
const result: Out = {};
const seen = new Set<string>();

async function processRouter(file: string, receiver: string, prefix: string) {
  const key = `${file}#${receiver}#${prefix}`;
  if (seen.has(key)) return;
  seen.add(key);
  const text = read(file);
  const routes = scanRoutes(text).filter((r) => r.receiver === receiver);
  const wanted = routes.filter((r) => r.exprs.length > 0);

  let schemas: Array<() => unknown> = [];
  if (wanted.length) {
    const all = [...new Set(wanted.flatMap((r) => r.exprs))];
    const tmp = file.replace(/\.ts$/, `.__docs${process.pid}_${seen.size}.ts`);
    writeFileSync(tmp, `${text}\nexport const __docsExprs = [${all.map((e) => `() => (${e})`).join(',')}];\n`);
    try {
      const mod = (await import(pathToFileURL(tmp).href)) as { __docsExprs: Array<() => unknown> };
      schemas = all.map((_e, i) => mod.__docsExprs[i]!);
      const byExpr = new Map(all.map((e, i) => [e, schemas[i]!]));
      for (const r of wanted) {
        const expr = r.exprs[0]!;
        try {
          const json = z.toJSONSchema(byExpr.get(expr)!() as z.ZodType, { io: 'input', unrepresentable: 'any', reused: 'inline' }) as Out;
          delete json.$schema;
          const full = (prefix + (r.relPath === '/' ? '' : r.relPath)).replace(/:(\w+)/g, '{$1}');
          result[`${r.method.toUpperCase()} ${full}`] = json;
        } catch (e) {
          console.warn(`skip ${r.method} ${r.relPath} in ${path.basename(file)}: ${(e as Error).message}`);
        }
      }
    } finally {
      unlinkSync(tmp);
    }
  }

  // nested mounts: receiver.use('/x', child)  /  receiver.use(child)
  const imp = imports(file, text);
  for (const m of text.matchAll(new RegExp(`^${receiver}\\.use\\(\\s*(?:(['"\`])([^'"\`]*)\\1\\s*,\\s*)?(\\w+)\\s*\\)`, 'gm'))) {
    const target = imp.get(m[3]!);
    if (!target) continue;
    await processRouter(target.file, routerVar(read(target.file), target.exp), prefix + (m[2] ?? ''));
  }
}

// Mount points from app.ts
const appFile = path.join(srcDir, 'app.ts');
const appText = read(appFile);
const appImports = imports(appFile, appText);
const mounts: Array<[string, string]> = [];
for (const m of appText.matchAll(/(?:mountSecured|api\.use|app\.use)\(\s*'(\/[\w/-]+)'\s*,\s*(\w+)\s*\)/g)) mounts.push([m[1]!, m[2]!]);
for (const [prefix, name] of mounts) {
  const target = appImports.get(name);
  if (!target) continue;
  const base = prefix.startsWith('/api') ? prefix : `/api${prefix}`;
  await processRouter(target.file, routerVar(read(target.file), target.exp), base);
}

void walkFiles; // (kept for ad-hoc debugging)
const sorted = Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(path.join(srcDir, 'docs/request-bodies.generated.json'), JSON.stringify(sorted, null, 1) + '\n');
console.log(`Wrote ${Object.keys(sorted).length} request body schemas`);
process.exit(0);
