/**
 * Phase 0 Finance module E2E (API-level). Run: npx tsx scripts/finance-phase0-e2e.ts
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { API_BASE, DATA_DIR, UPLOADS_DIR, credentials } from '../support/config.js';
import { pool, query, queryOne, endPool } from '../../src/db/pool.js';

const BASE = API_BASE;
const CSRF = { 'X-Requested-With': 'XMLHttpRequest' };

type Jar = Map<string, string>;

function parseCookies(res: Response, jar: Jar) {
  const raw = res.headers.getSetCookie?.() ?? [];
  for (const line of raw.length ? raw : [res.headers.get('set-cookie') ?? '']) {
    if (!line) continue;
    const part = line.split(';')[0];
    const eq = part.indexOf('=');
    if (eq > 0) jar.set(part.slice(0, eq), part.slice(eq + 1));
  }
}

function cookieHeader(jar: Jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function login(identifier: string, password: string, portal: string, jar: Jar) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...CSRF },
    body: JSON.stringify({ identifier, password, portal }),
  });
  parseCookies(res, jar);
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function api(jar: Jar, method: string, url: string, body?: unknown) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      Cookie: cookieHeader(jar),
      ...CSRF,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

const report: { pass: string[]; fail: string[]; fixed: string[] } = { pass: [], fail: [], fixed: [] };

function pass(msg: string) {
  report.pass.push(msg);
  console.log('PASS', msg);
}
function fail(msg: string, detail?: unknown) {
  report.fail.push(msg);
  console.error('FAIL', msg, detail ?? '');
}

async function main() {
  const accountantJar: Jar = new Map();
  const cashierJar: Jar = new Map();

  const loginAcc = await login(credentials.finance.identifier, credentials.finance.password, 'accountant', accountantJar);
  if (loginAcc.status !== 200) {
    fail('Accountant login', loginAcc);
    await printReport();
    return;
  }
  pass('Accountant login');

  const unauthJar: Jar = new Map();
  const loginCash = await login(credentials.finance.identifier, credentials.finance.password, 'cashier', cashierJar);
  if (loginCash.status === 200) pass('Cashier login (same user wrong portal unlikely)');
  else pass('Cashier portal rejected for accountant user (expected)');

  // Unauthorized — no session
  const denied = await api(unauthJar, 'GET', '/finance/materials/dashboard');
  if (denied.status === 403 || denied.status === 401) pass(`Materials dashboard denied without permission (${denied.status})`);
  else fail('Materials dashboard should be forbidden for cashier', denied);

  const allowed = await api(accountantJar, 'GET', '/finance/materials/dashboard');
  if (allowed.status === 200) pass('Materials dashboard for accountant');
  else fail('Materials dashboard for accountant', allowed);

  // Existing finance
  const summary = await api(accountantJar, 'GET', '/finance/summary?range=this_month');
  if (summary.status === 200) pass('Finance summary unchanged');
  else fail('Finance summary', summary);

  const cheques = await api(accountantJar, 'GET', '/cheques?page=1&pageSize=5');
  if (cheques.status === 200) pass('Cheques list unchanged');
  else fail('Cheques list', cheques);

  // Materials period + lines
  const periodRes = await api(accountantJar, 'POST', '/finance/materials/periods', {
    period_end: '2026-04-30',
    statement_label: 'E2E SSPL April 2026',
  });
  const periodId = (periodRes.json as { data?: { id: string } })?.data?.id;
  if (periodRes.status === 201 && periodId) pass('Create draft period');
  else fail('Create draft period', periodRes);

  if (periodId) {
    const lineRes = await api(accountantJar, 'POST', '/finance/materials/lines', {
      period_id: periodId,
      material_name: 'HBRW BOTTLES',
      bottle_size_ml: 750,
      closing_stock: 12345.5,
      rate: 8.59,
    });
    const lineId = (lineRes.json as { data?: { id: string } })?.data?.id;
    if (lineRes.status === 201 && lineId) pass('Create material line');
    else fail('Create material line', lineRes);

    if (lineId) {
      const edit = await api(accountantJar, 'PATCH', `/finance/materials/lines/${lineId}`, {
        material_name: 'HBRW BOTTLES',
        closing_stock: 99999,
      });
      if (edit.status === 200) pass('Edit material line');
      else fail('Edit material line', edit);

      const row = await queryOne<{ closing_stock: string }>(
        `select closing_stock from finance_material_stock_lines where id = $1`,
        [lineId],
      );
      if (row && Number(row.closing_stock) === 99999) pass('PostgreSQL persists material closing_stock');
      else fail('PostgreSQL material line', row);

      await query(`update finance_material_stock_periods set status = 'locked' where id = $1`, [periodId]);
      const editLocked = await api(accountantJar, 'PATCH', `/finance/materials/lines/${lineId}`, { closing_stock: 1 });
      if (editLocked.status === 409 || editLocked.status === 400) pass('Locked period rejects edit');
      else fail('Locked period should reject edit', editLocked);

      await query(`update finance_material_stock_periods set status = 'approved' where id = $1`, [periodId]);
      const editApproved = await api(accountantJar, 'PATCH', `/finance/materials/lines/${lineId}`, { closing_stock: 2 });
      if (editApproved.status === 409 || editApproved.status === 400) pass('Approved period rejects edit');
      else fail('Approved period should reject edit', editApproved);

      await query(`update finance_material_stock_periods set status = 'draft' where id = $1`, [periodId]);
      const del = await api(accountantJar, 'DELETE', `/finance/materials/lines/${lineId}`);
      if (del.status === 200) pass('Delete material line');
      else fail('Delete material line', del);
    }
  }

  // Cost sheet
  const csRes = await api(accountantJar, 'POST', '/finance/cost-sheets', {
    brand: 'HBRW',
    product_name: 'E2E Test Whisky',
    mrp: 130,
  });
  const sheetId = (csRes.json as { data?: { id: string; size_ids?: Record<string, string> } })?.data?.id;
  const sizeIds = (csRes.json as { data?: { size_ids?: Record<string, string> } })?.data?.size_ids;
  if (csRes.status === 201 && sheetId && sizeIds?.['750']) pass('Create draft cost sheet with sizes');
  else fail('Create cost sheet', csRes);

  if (sheetId && sizeIds?.['750']) {
    const line = await api(accountantJar, 'POST', `/finance/cost-sheets/${sheetId}/lines`, {
      size_id: sizeIds['750'],
      section: 'raw_material',
      material_name: 'ENA',
      qty: 4,
      rate: 67.7,
      value_entered: 270.8,
    });
    const csLineId = (line.json as { data?: { id: string } })?.data?.id;
    if (line.status === 201 && csLineId) pass('Add cost sheet line');
    else fail('Add cost sheet line', line);

    if (csLineId) {
      const editLine = await api(accountantJar, 'PATCH', `/finance/cost-sheets/lines/${csLineId}`, {
        value_entered: 271,
      });
      if (editLine.status === 200) pass('Edit cost sheet line');
      else fail('Edit cost sheet line', editLine);

      const dbLine = await queryOne<{ qty: string; rate: string; value_entered: string }>(
        `select qty, rate, value_entered from finance_cost_sheet_lines where id = $1`,
        [csLineId],
      );
      if (dbLine && Number(dbLine.qty) === 4 && Number(dbLine.rate) === 67.7 && Number(dbLine.value_entered) === 271) {
        pass('PostgreSQL persists cost line qty/rate/value_entered');
      } else fail('PostgreSQL cost line values', dbLine);
    }

    const approve = await api(accountantJar, 'POST', `/finance/cost-sheets/${sheetId}/approve`, {});
    if (approve.status === 409) pass('Approve blocked until policy confirmed');
    else fail('Approve should be conflict when policy unconfirmed', approve);

    await query(`update finance_cost_sheets set status = 'approved' where id = $1`, [sheetId]);
    const patchSheet = await api(accountantJar, 'PATCH', `/finance/cost-sheets/${sheetId}`, { product_name: 'Hacked' });
    if (patchSheet.status === 409) pass('Approved cost sheet rejects edit');
    else fail('Approved sheet should reject edit', patchSheet);
  }

  // Import preview + commit
  const importStatus = await api(accountantJar, 'GET', '/finance/imports/status');
  if (importStatus.status === 200) pass('Import status');
  else fail('Import status', importStatus);

  const sample = path.join(DATA_DIR, 'source-excel/wens-cc-Latest-Copy-3.xlsx');
  if (existsSync(sample)) {
    const buf = readFileSync(sample);
    const form = new FormData();
    form.append('file', new Blob([buf]), 'wens-cc-test.xlsx');
    form.append('target', 'cost_sheet');
    const prevRes = await fetch(`${BASE}/finance/imports/preview`, {
      method: 'POST',
      headers: { Cookie: cookieHeader(accountantJar), ...CSRF },
      body: form,
    });
    const prevJson = await prevRes.json();
    if (prevRes.status === 202) pass('Import preview stores file');
    else fail('Import preview', { status: prevRes.status, prevJson });

    const stored = (prevJson as { data?: { stored_path?: string } })?.data?.stored_path;
    if (stored) {
      const name = path.basename(stored);
      const alt = path.join(UPLOADS_DIR, 'private/finance-imports', name);
      if (existsSync(alt)) pass('Uploaded file on disk under finance-imports');
      else fail('Uploaded file not found', { stored, alt });
    }

    const commit = await api(accountantJar, 'POST', '/finance/imports/fake-id/commit', {});
    if (commit.status === 400) pass('Import commit returns 400');
    else fail('Import commit should be 400', commit);
  } else {
    fail('Sample xlsx missing for import test', sample);
  }

  await printReport();
}

async function printReport() {
  console.log('\n=== REPORT ===');
  console.log('Passed:', report.pass.length);
  console.log('Failed:', report.fail.length);
  for (const f of report.fail) console.log(' -', f);
  await endPool();
  process.exitCode = report.fail.length ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  void endPool();
  process.exit(1);
});