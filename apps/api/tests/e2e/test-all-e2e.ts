import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { API_BASE, DATA_DIR, credentials } from '../support/config.js';

interface TestResult {
  suite: string;
  test: string;
  status: 'PASSED' | 'FAILED';
  details?: string;
  durationMs: number;
}

const results: TestResult[] = [];

async function httpRequest(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
  } = {},
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: options.method || 'GET',
        headers: options.headers || {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function runTest(suite: string, testName: string, fn: () => Promise<void>) {
  const start = Date.now();
  try {
    await fn();
    results.push({
      suite,
      test: testName,
      status: 'PASSED',
      durationMs: Date.now() - start,
    });
    console.log(`  ✓ [${suite}] ${testName} (${Date.now() - start}ms)`);
  } catch (err: any) {
    results.push({
      suite,
      test: testName,
      status: 'FAILED',
      details: err?.message || String(err),
      durationMs: Date.now() - start,
    });
    console.error(`  ✗ [${suite}] ${testName} FAILED:`, err?.message || err);
  }
}

async function main() {
  console.log('\n========================================');
  console.log(' RUNNING ERP COMPREHENSIVE TEST SUITE');
  console.log('========================================\n');

  let superAdminCookie = '';
  let accountantCookie = '';

  // 1. AUTHENTICATION & RBAC
  await runTest('Auth', 'Super Admin Login & Session Cookie', async () => {
    const payload = JSON.stringify({
      identifier: credentials.superAdmin.identifier,
      password: credentials.superAdmin.password,
      portal: 'super_admin',
    });
    const res = await httpRequest(API_BASE + '/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: payload,
    });
    if (res.statusCode !== 200) throw new Error(`Expected 200, got ${res.statusCode}: ${res.body}`);
    const cookie = res.headers['set-cookie']?.[0];
    if (!cookie) throw new Error('Missing session cookie');
    superAdminCookie = cookie;
  });

  await runTest('Auth', 'Accountant / Finance Login', async () => {
    const payload = JSON.stringify({
      identifier: credentials.finance.identifier,
      password: credentials.finance.password,
      portal: 'accountant',
    });
    const res = await httpRequest(API_BASE + '/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: payload,
    });
    if (res.statusCode !== 200) throw new Error(`Expected 200, got ${res.statusCode}: ${res.body}`);
    const cookie = res.headers['set-cookie']?.[0];
    if (!cookie) throw new Error('Missing session cookie');
    accountantCookie = cookie;
  });

  await runTest('Auth', 'Reject Invalid Portal Access', async () => {
    const payload = JSON.stringify({
      identifier: credentials.finance.identifier,
      password: credentials.finance.password,
      portal: 'super_admin', // Accountant cannot sign into super admin portal
    });
    const res = await httpRequest(API_BASE + '/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: payload,
    });
    if (res.statusCode === 200) throw new Error('Expected rejection for unauthorized portal, got 200');
  });

  // 2. GOVERNMENT DEPOT OFFTAKE MODULE
  await runTest('Government', 'Fetch Meta Data (Regions, Depots, Brands)', async () => {
    const res = await httpRequest(API_BASE + '/government/meta', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    const data = JSON.parse(res.body).data;
    if (!data.regions || data.regions.length < 2) throw new Error('Regions count < 2');
    if (!data.depots || data.depots.length < 30) throw new Error(`Depots count ${data.depots?.length} < 30`);
    if (!data.brands || data.brands.length < 10) throw new Error(`Brands count ${data.brands?.length} < 10`);
  });

  await runTest('Government', 'Fetch Sheet Data (1 Apr 2026)', async () => {
    const res = await httpRequest(API_BASE + '/government/sheet?year=2026&month=4&day=1', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    const data = JSON.parse(res.body).data;
    if (data.year !== 2026 || data.month !== 4 || data.day !== 1) {
      throw new Error(`Date mismatch: ${JSON.stringify(data)}`);
    }
    if (!Array.isArray(data.entries)) throw new Error('Entries is not array');
  });

  await runTest('Government', 'Save & Update Sheet Entry', async () => {
    const metaRes = await httpRequest(API_BASE + '/government/meta', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    const meta = JSON.parse(metaRes.body).data;
    const depotId = meta.depots[0].id;
    const brandId = meta.brands[0].id;

    const payload = JSON.stringify({
      year: 2026,
      month: 4,
      day: 1,
      notes: 'Automated E2E Test Entry',
      entries: [
        {
          depot_id: depotId,
          brand_id: brandId,
          quantity: 250,
          market_share_pct: 18.5,
        },
      ],
    });

    const res = await httpRequest(API_BASE + '/government/sheet', {
      method: 'PUT',
      headers: {
        Cookie: superAdminCookie,
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: payload,
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);

    // Verify sheet now contains saved entry
    const checkRes = await httpRequest(API_BASE + '/government/sheet?year=2026&month=4&day=1', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    const checkData = JSON.parse(checkRes.body).data;
    if (!checkData.entries || checkData.entries.length === 0) {
      throw new Error('Saved entry not found in sheet');
    }
  });

  // 3. DEPOT WISE OUTLET SPREADSHEET WORKBENCH
  await runTest('Depot-Outlet', 'List Spreadsheets', async () => {
    const res = await httpRequest(API_BASE + '/depot-outlet/sheets', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    const data = JSON.parse(res.body).data;
    if (!Array.isArray(data)) throw new Error('Expected array of sheets');
  });

  await runTest('Depot-Outlet', 'Excel File Bulk Upload Parsing', async () => {
    const sampleFilePath = path.join(DATA_DIR, 'source-excel/AP-STOCK-WORKING-1.xlsx');
    if (!fs.existsSync(sampleFilePath)) {
      console.log('    (Skipping sample file not found on disk)');
      return;
    }
    const fileBuf = fs.readFileSync(sampleFilePath);
    const boundary = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
    let body = `--${boundary}\r\n`;
    body += `Content-Disposition: form-data; name="file"; filename="AP-STOCK-WORKING-1.xlsx"\r\n`;
    body += `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`;
    const headerBuf = Buffer.from(body, 'utf8');
    const footerBuf = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const fullBody = Buffer.concat([headerBuf, fileBuf, footerBuf]);

    const res = await httpRequest(API_BASE + '/depot-outlet/bulk/upload', {
      method: 'POST',
      headers: {
        Cookie: superAdminCookie,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(fullBody.length),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: fullBody,
    });
    if (res.statusCode !== 201) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    const data = JSON.parse(res.body).data;
    if (!data.sheet_names || data.sheet_names.length === 0) {
      throw new Error('No sheets detected in Excel upload');
    }
  });

  // 4. FLEET GPS TRACKING & LIVE LOCATIONS
  await runTest('Fleet-GPS', 'Fetch Active Fleet Live Locations', async () => {
    const res = await httpRequest(API_BASE + '/vehicles/live', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    const list = JSON.parse(res.body).data;
    if (!Array.isArray(list) || list.length === 0) throw new Error('No vehicles returned');
    const vehicleWithGps = list.find((v: any) => v.latitude != null && v.longitude != null);
    if (!vehicleWithGps) throw new Error('No vehicle with active GPS coordinates found');
  });

  await runTest('Fleet-GPS', 'Fetch Vehicle Route Waypoints Breadcrumb', async () => {
    const res = await httpRequest(API_BASE + '/vehicles/live', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    const list = JSON.parse(res.body).data;
    const target = list[0];
    const locRes = await httpRequest(`${API_BASE}/vehicles/${target.id}/locations?limit=20`, {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (locRes.statusCode !== 200) throw new Error(`Status ${locRes.statusCode}: ${locRes.body}`);
    const waypoints = JSON.parse(locRes.body).data;
    if (!Array.isArray(waypoints)) throw new Error('Waypoints is not an array');
  });

  await runTest('Fleet-GPS', 'Ingest Live Telemetry Ping', async () => {
    const res = await httpRequest(API_BASE + '/vehicles/live', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    const target = JSON.parse(res.body).data[0];
    const pingPayload = JSON.stringify({
      latitude: 17.4580,
      longitude: 78.5320,
      speed_kmh: 38,
      heading_deg: 90,
      recorded_at: new Date().toISOString(),
    });
    const pingRes = await httpRequest(`${API_BASE}/vehicles/${target.id}/locations`, {
      method: 'POST',
      headers: {
        Cookie: superAdminCookie,
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(pingPayload)),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: pingPayload,
    });
    if (pingRes.statusCode !== 201) throw new Error(`Status ${pingRes.statusCode}: ${pingRes.body}`);
  });

  // 5. INVENTORY & PRODUCTS
  await runTest('Inventory', 'List Branches', async () => {
    const res = await httpRequest(API_BASE + '/branches', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    const branches = JSON.parse(res.body).data;
    if (!Array.isArray(branches) || branches.length === 0) throw new Error('Branches list empty');
  });

  await runTest('Inventory', 'List Products & Brands', async () => {
    const res = await httpRequest(API_BASE + '/products', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    const products = JSON.parse(res.body).data;
    if (!Array.isArray(products) || products.length === 0) throw new Error('Products list empty');
  });

  await runTest('Inventory', 'Query Warehouse Stock Inventory', async () => {
    const res = await httpRequest(API_BASE + '/inventory', {
      headers: { Cookie: superAdminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
  });

  // 6. FINANCE & CHEQUES
  await runTest('Finance', 'Materials Dashboard & Categories (AHW, HBSW, Bottles, Caps, Labels)', async () => {
    const dashRes = await httpRequest(API_BASE + '/finance/materials/dashboard', {
      headers: { Cookie: accountantCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (dashRes.statusCode !== 200) throw new Error(`Status ${dashRes.statusCode}: ${dashRes.body}`);
    const dashData = JSON.parse(dashRes.body).data;
    if (dashData.periods == null || dashData.line_count == null) {
      throw new Error('Dashboard missing required metrics');
    }

    const catRes = await httpRequest(API_BASE + '/finance/materials/categories', {
      headers: { Cookie: accountantCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (catRes.statusCode !== 200) throw new Error(`Status ${catRes.statusCode}: ${catRes.body}`);
    const categories = JSON.parse(catRes.body).data;
    if (!Array.isArray(categories) || categories.length === 0) {
      throw new Error('Categories list empty');
    }
  });

  await runTest('Finance', 'Cost Sheet Engine & Rate Pickup', async () => {
    const res = await httpRequest(API_BASE + '/finance/cost-sheets', {
      headers: { Cookie: accountantCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
  });

  await runTest('Finance', 'Bank Cheques Reconciliation Register', async () => {
    const res = await httpRequest(API_BASE + '/cheques', {
      headers: { Cookie: accountantCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
  });

  // SUMMARY
  console.log('\n========================================');
  console.log(' TEST SUITE EXECUTION SUMMARY');
  console.log('========================================');
  const passed = results.filter((r) => r.status === 'PASSED').length;
  const failed = results.filter((r) => r.status === 'FAILED').length;
  console.log(`Total: ${results.length} | Passed: ${passed} | Failed: ${failed}\n`);

  if (failed > 0) {
    console.error('Failed Tests:');
    results.filter((r) => r.status === 'FAILED').forEach((r) => console.error(` - [${r.suite}] ${r.test}: ${r.details}`));
    process.exit(1);
  } else {
    console.log('All tests passed successfully! 🚀');
  }
}

main().catch((e) => {
  console.error('Fatal test runner error:', e);
  process.exit(1);
});
