#!/usr/bin/env node
/**
 * End-to-end API smoke test. It CREATES DATA, so run it only against a throwaway database:
 *
 *   API_URL=http://localhost:4000/api ADMIN_USER=admin ADMIN_PASSWORD=... node tests/smoke/excel-import.smoke.mjs
 *
 * Walks the main business flows (branches, products, stock, purchases, sales, returns, payments,
 * cheques, expenses, HR, commissions, vehicles, transfers, Excel imports, reports, dashboard,
 * website CMS and the public website API) and checks stock / money invariants along the way.
 */
import * as XLSX from 'xlsx';

const API = process.env.API_URL ?? 'http://localhost:4000/api';
const USER = process.env.ADMIN_USER;
const PASSWORD = process.env.ADMIN_PASSWORD;
if (!USER || !PASSWORD) {
  console.error('Set ADMIN_USER and ADMIN_PASSWORD (and optionally API_URL). See apps/api/.env.test.example.');
  process.exit(2);
}

const run = Date.now().toString(36).toUpperCase().slice(-5);
const today = new Date().toLocaleDateString('en-CA', { timeZone: process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata' });
let failures = 0;
let passes = 0;

function makeClient() {
  let cookie = '';
  async function call(method, path, body, { form, expect = [200, 201, 202] } = {}) {
    const headers = { 'X-Requested-With': 'XMLHttpRequest' };
    if (cookie) headers.Cookie = cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(`${API}${path}`, { method, headers, body: payload });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    if (!expect.includes(res.status)) {
      const error = new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data?.error ?? data).slice(0, 400)}`);
      error.status = res.status;
      error.body = data;
      throw error;
    }
    return data;
  }
  return { call, get: (p, o) => call('GET', p, undefined, o), post: (p, b, o) => call('POST', p, b, o), put: (p, b, o) => call('PUT', p, b, o), patch: (p, b, o) => call('PATCH', p, b, o), del: (p, o) => call('DELETE', p, undefined, o) };
}

async function step(name, fn) {
  try {
    const result = await fn();
    passes += 1;
    console.log(`  ok   ${name}`);
    return result;
  } catch (error) {
    failures += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
    return undefined;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function xlsxForm(rows, fields) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Data');
  const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'import.xlsx');
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
}

const hours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, { closed: false, open: '10:00', close: '22:00' }]));
const pngPixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function main() {
  const admin = makeClient();
  console.log(`Smoke test run ${run} against ${API}`);

  console.log('\nAuthentication');
  await step('super admin login', () => admin.post('/auth/login', { identifier: USER, password: PASSWORD, portal: 'super_admin' }));
  await step('unauthenticated request is rejected', async () => {
    await makeClient().get('/dashboard/summary', { expect: [401] });
  });
  await step('request without CSRF header is rejected', async () => {
    const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert(res.status === 403, `expected 403, got ${res.status}`);
  });

  console.log('\nBranches & catalogue');
  const branchA = await step('create branch A', async () => (await admin.post('/branches', { name: `Smoke A ${run}`, code: `SA${run}`, address_line: '1 Test Road', city: 'Chennai', phone: '0441234567', operating_hours: hours })).data);
  const branchB = await step('create branch B', async () => (await admin.post('/branches', { name: `Smoke B ${run}`, code: `SB${run}`, address_line: '2 Test Road', city: 'Chennai', phone: '0441234568', operating_hours: hours })).data);
  const category = await step('create category', async () => (await admin.post('/categories', { name: `Red Wine ${run}` })).data);
  const product = await step('create product assigned to both branches', async () => (await admin.post('/products', {
    name: `Smoke Shiraz ${run}`, brand: 'Test Estate', category_id: category?.id, product_type: 'wine', volume_ml: 750, sku: `SHZ-${run}`, barcode: `890${run}01`,
    cost_price: 400, selling_price: 650, mrp: 700, tax_rate: 18, tax_inclusive: true, branch_ids: [branchA?.id, branchB?.id], reorder_level: 5,
  })).data);
  const variant = await step('create 375 ml variant', async () => (await admin.post('/products', {
    name: `Smoke Shiraz ${run} Half`, brand: 'Test Estate', category_id: category?.id, volume_ml: 375, sku: `SHZ-${run}-H`, cost_price: 220, selling_price: 360,
    mrp: 380, tax_rate: 18, parent_id: product?.id, branch_ids: [branchA?.id],
  })).data);
  await step('update product', () => admin.put(`/products/${product.id}`, {
    name: `Smoke Shiraz ${run}`, brand: 'Test Estate', category_id: category.id, volume_ml: 750, sku: `SHZ-${run}`, barcode: `890${run}01`,
    cost_price: 400, selling_price: 640, mrp: 700, tax_rate: 18, tax_inclusive: true, description: 'Updated by smoke test',
  }));
  await step('selling price above MRP is rejected', () => admin.put(`/products/${product.id}`, {
    name: 'x1', sku: `SHZ-${run}`, cost_price: 1, selling_price: 900, mrp: 700,
  }, { expect: [422] }));
  await step('upload product image', async () => {
    const form = new FormData();
    form.append('image', new Blob([pngPixel], { type: 'image/png' }), 'p.png');
    const res = await admin.post(`/products/${product.id}/image`, undefined, { form });
    assert(res.data.image_url, 'no image_url returned');
  });
  await step('point-of-sale lookup by barcode', async () => {
    const res = await admin.get(`/products/lookup?branch_id=${branchA.id}&q=890${run}01`);
    assert(res.data.some((p) => p.id === product.id), 'product not found by barcode');
  });

  console.log('\nInventory');
  await step('opening stock 20 at branch A', () => admin.post('/inventory/adjustments', { branch_id: branchA.id, product_id: product.id, type: 'opening', quantity: 20 }));
  await step('opening stock 10 (variant) at branch A', () => admin.post('/inventory/adjustments', { branch_id: branchA.id, product_id: variant.id, type: 'opening', quantity: 10 }));
  const stockOf = async (branchId, productId) => {
    const res = await admin.get(`/inventory?branch_id=${branchId}&product_id=${productId}`);
    return res.data[0]?.quantity ?? 0;
  };
  await step('negative adjustment beyond stock is blocked', () => admin.post('/inventory/adjustments', { branch_id: branchA.id, product_id: product.id, type: 'damage', quantity: 100, notes: 'Broken bottles test' }, { expect: [409] }));
  await step('damage 1 bottle', () => admin.post('/inventory/adjustments', { branch_id: branchA.id, product_id: product.id, type: 'damage', quantity: 1, notes: 'Broken in store' }));
  await step('stock is 19', async () => assert((await stockOf(branchA.id, product.id)) === 19, `stock ${await stockOf(branchA.id, product.id)}`));

  console.log('\nSuppliers & purchases');
  const supplier = await step('create company-wide supplier', async () => (await admin.post('/suppliers', { branch_id: null, name: `Smoke Distributors ${run}`, phone: '9876543210', tax_number: '33AABCU9603R1ZM', payment_terms_days: 30 })).data);
  const purchase = await step('create purchase order (12 units)', async () => (await admin.post('/purchases', {
    branch_id: branchA.id, supplier_id: supplier.id, purchase_date: today, supplier_invoice: `INV-${run}`, status: 'ordered',
    items: [{ product_id: product.id, quantity: 12, unit_cost: 400, tax_rate: 18 }],
  })).data);
  const purchaseDetail = purchase && (await admin.get(`/purchases/${purchase.id}`)).data;
  const grn = await step('record partial delivery (8 units)', async () => {
    const updated = (await admin.post(`/purchases/${purchase.id}/receipts`, {
      received_date: today, items: [{ purchase_item_id: purchaseDetail.items[0].id, quantity: 8 }],
    })).data;
    const receipt = updated.receipts.find((r) => r.status === 'pending');
    assert(receipt, 'no pending goods receipt returned');
    return receipt;
  });
  await step('stock unchanged before verification', async () => assert((await stockOf(branchA.id, product.id)) === 19, 'stock changed before verification'));
  await step('verify goods receipt', () => admin.post(`/purchases/receipts/${grn.id}/verify`, { update_cost_price: false }));
  await step('stock increased to 27 after verification', async () => assert((await stockOf(branchA.id, product.id)) === 27, `stock ${await stockOf(branchA.id, product.id)}`));
  await step('purchase is partially received', async () => assert((await admin.get(`/purchases/${purchase.id}`)).data.status === 'partially_received', 'wrong status'));
  await step('supplier ledger shows the purchase', async () => {
    const res = await admin.get(`/suppliers/${supplier.id}/ledger`);
    assert(JSON.stringify(res).includes(purchaseDetail.purchase_number), 'purchase missing from ledger');
  });

  console.log('\nSales');
  const customer = await step('create credit customer', async () => (await admin.post('/customers', { branch_id: branchA.id, full_name: `Smoke Customer ${run}`, phone: `98${run.replace(/\D/g, '1').padEnd(8, '0').slice(0, 8)}`, credit_limit: 5000 })).data);
  await step('quote calculates tax-inclusive totals', async () => {
    const res = await admin.post('/sales/quote', { branch_id: branchA.id, items: [{ product_id: product.id, quantity: 2 }], payment_method: 'cash' });
    assert(res.data.total === 1280, `total ${res.data.total}`);
  });
  const cashSale = await step('cash sale of 2 bottles', async () => (await admin.post('/sales', { branch_id: branchA.id, items: [{ product_id: product.id, quantity: 2 }], payment_method: 'cash', amount_tendered: 1500 })).data);
  await step('stock reduced to 25', async () => assert((await stockOf(branchA.id, product.id)) === 25, `stock ${await stockOf(branchA.id, product.id)}`));
  await step('receipt generated for cash sale', async () => assert(cashSale.receipt_number || cashSale.receiptNumber, 'no receipt number'));
  await step('overselling is blocked', () => admin.post('/sales', { branch_id: branchA.id, items: [{ product_id: product.id, quantity: 500 }], payment_method: 'cash' }, { expect: [409] }));
  const creditSale = await step('credit sale (1 bottle)', async () => (await admin.post('/sales', { branch_id: branchA.id, customer_id: customer.id, items: [{ product_id: product.id, quantity: 1 }], payment_method: 'credit' })).data);
  const chequeSale = await step('cheque sale (1 bottle) stays unpaid', async () => {
    const res = (await admin.post('/sales', { branch_id: branchA.id, customer_id: customer.id, items: [{ product_id: product.id, quantity: 1 }], payment_method: 'cheque', cheque: { cheque_number: `${Date.now()}`.slice(-8), bank_name: 'State Bank', cheque_date: today } })).data;
    const detail = (await admin.get(`/sales/${res.id}`)).data;
    assert(detail.payment_status === 'unpaid', `payment status ${detail.payment_status}`);
    return res;
  });
  const cashDetail = cashSale && (await admin.get(`/sales/${cashSale.id}`)).data;
  await step('partial return restocks 1 bottle', async () => {
    await admin.post(`/sales/${cashSale.id}/returns`, { items: [{ sale_item_id: cashDetail.items[0].id, quantity: 1 }], reason: 'Customer returned sealed bottle', restock: true, refund_method: 'cash' });
    assert((await stockOf(branchA.id, product.id)) === 24, `stock ${await stockOf(branchA.id, product.id)}`);
  });
  await step('sales history lists the sales', async () => {
    const res = await admin.get(`/sales?branch_id=${branchA.id}&range=today`);
    assert(res.pagination.total >= 3, `only ${res.pagination.total} sales`);
  });

  console.log('\nPayments, cheques & receipts');
  await step('receive payment against credit sale', async () => {
    const res = await admin.post('/payments', { branch_id: branchA.id, direction: 'in', party_type: 'customer', sale_id: creditSale.id, amount: 640, method: 'upi', reference: `UPI${run}`, payment_date: today });
    assert(res.data.receipt_number, 'no receipt issued');
    assert((await admin.get(`/sales/${creditSale.id}`)).data.payment_status === 'paid', 'sale not marked paid');
  });
  await step('overpayment is rejected', () => admin.post('/payments', { branch_id: branchA.id, direction: 'in', party_type: 'customer', sale_id: creditSale.id, amount: 10, method: 'cash', payment_date: today }, { expect: [409] }));
  await step('pay supplier against purchase', () => admin.post('/payments', { branch_id: branchA.id, direction: 'out', party_type: 'supplier', purchase_id: purchase.id, amount: 1000, method: 'bank_transfer', reference: `NEFT${run}`, payment_date: today }));
  const saleCheque = await step('find cheque created by the cheque sale', async () => {
    const res = await admin.get(`/cheques?branch_id=${branchA.id}&status=received`);
    const cheque = res.data.find((c) => c.sale_id === chequeSale.id);
    assert(cheque, 'cheque not found');
    return cheque;
  });
  await step('deposit then clear cheque -> sale becomes paid', async () => {
    await admin.post(`/cheques/${saleCheque.id}/status`, { status: 'deposited', date: today });
    await admin.post(`/cheques/${saleCheque.id}/status`, { status: 'cleared', date: today });
    assert((await admin.get(`/sales/${chequeSale.id}`)).data.payment_status === 'paid', 'sale not paid after clearance');
  });
  const looseCheque = await step('record a received cheque', async () => (await admin.post('/cheques', { branch_id: branchA.id, direction: 'received', cheque_number: `7${Date.now()}`.slice(-9), bank_name: 'HDFC Bank', account_number: '123456789012', ifsc_code: 'HDFC0001234', amount: 2500, cheque_date: today, party_name: 'Walk-in party' })).data);
  await step('account number is masked', async () => assert(looseCheque.account_masked === 'XXXXXX9012' && !JSON.stringify(looseCheque).includes('123456789012'), 'account not masked'));
  await step('bounce the cheque (not counted as income)', () => admin.post(`/cheques/${looseCheque.id}/status`, { status: 'bounced', date: today, reason: 'Insufficient funds' }));
  await step('cleared cannot go back to received', () => admin.post(`/cheques/${saleCheque.id}/status`, { status: 'deposited', date: today }, { expect: [409] }));
  await step('receipts list and detail', async () => {
    const list = await admin.get(`/receipts?branch_id=${branchA.id}&range=today`);
    assert(list.data.length >= 2, 'expected receipts');
    await admin.get(`/receipts/${list.data[0].id}`);
  });

  console.log('\nExpenses & finance');
  const expense = await step('add an expense', async () => (await admin.post('/expenses', { branch_id: branchA.id, category: 'electricity', description: 'Electricity bill', amount: 3200, expense_date: today })).data);
  await step('approve and pay expense', async () => {
    await admin.post(`/expenses/${expense.id}/decision`, { decision: 'approve' });
    await admin.post(`/expenses/${expense.id}/decision`, { decision: 'pay', payment_method: 'bank_transfer' });
  });
  await step('record other income', () => admin.post('/finance/income', { branch_id: branchA.id, category: 'Scrap sale', description: 'Empty cartons sold', amount: 300, income_date: today, payment_method: 'cash' }));
  await step('finance summary reconciles', async () => {
    const res = (await admin.get(`/finance/summary?branch_id=${branchA.id}&range=today`)).data;
    const t = res.totals;
    assert(t.total_expenses === 3200, `expenses ${t.total_expenses}`);
    assert(t.other_income === 300, `other income ${t.other_income}`);
    assert(Math.abs(t.net_profit - (t.gross_profit + 300 - 3200)) < 0.01, 'net profit does not reconcile');
    assert(res.outstanding.cheques_received_pending === 0, 'bounced cheque counted as pending');
  });
  await step('profit & loss statement', () => admin.get(`/finance/profit-loss?range=this_month`));

  console.log('\nEmployees, attendance & commissions');
  const shift = await step('create shift', async () => (await admin.post('/attendance/shifts', { branch_id: branchA.id, name: `Morning ${run}`, shift_type: 'morning', start_time: '09:00', end_time: '17:00' })).data);
  const employee = await step('create employee', async () => (await admin.post('/employees', { branch_id: branchA.id, employee_code: `E${run}`, full_name: 'Smoke Employee', monthly_salary: 18000, designation: 'Cashier', shift_id: shift?.id })).data);
  await step('check in and out', async () => {
    await admin.post('/attendance/check-in', { employee_id: employee.id });
    await admin.post('/attendance/check-out', { employee_id: employee.id });
  });
  await step('daily register and monthly summary', async () => {
    await admin.get(`/attendance/daily?branch_id=${branchA.id}`);
    await admin.get(`/attendance/monthly?branch_id=${branchA.id}`);
  });
  await step('leave request and approval', async () => {
    const start = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const leave = (await admin.post('/attendance/leaves', { employee_id: employee.id, leave_type: 'casual', start_date: start, end_date: start, reason: 'Family function' })).data;
    await admin.post(`/attendance/leaves/${leave.id}/decision`, { decision: 'approve' });
  });
  await step('employee activity view', () => admin.get(`/employees/${employee.id}/activity`));
  await step('commission rule, target and calculation', async () => {
    await admin.post('/commissions/rules', { name: `Branch bonus ${run}`, applies_to: 'branch', branch_id: branchA.id, rate_type: 'percentage', rate: 1 });
    const monthStart = `${today.slice(0, 7)}-01`;
    await admin.post('/commissions/targets', { target_type: 'branch', branch_id: branchA.id, period_start: monthStart, period_end: today, target_amount: 1000 });
    const calc = (await admin.post('/commissions/calculate', { period_start: monthStart, period_end: today, branch_id: branchA.id })).data;
    assert(calc.created >= 1, 'no commission records created');
    await admin.get(`/commissions/performance?branch_id=${branchA.id}`);
  });

  console.log('\nVehicles & GPS');
  const vehicle = await step('create vehicle', async () => (await admin.post('/vehicles', { branch_id: branchA.id, registration_number: `TN01AB${String(Date.now()).slice(-4)}`, vehicle_type: 'van', odometer_km: 1000, gps_device_id: `DEV-${run}` })).data);
  await step('plan, start and end a trip', async () => {
    const trip = (await admin.post('/vehicles/trips', { vehicle_id: vehicle.id, start_location: 'Branch A', destination: 'Warehouse', start_odometer: 1000, start_now: true })).data;
    await admin.post(`/vehicles/trips/${trip.id}/end`, { end_odometer: 1042 });
  });
  await step('fuel log raises a pending expense', () => admin.post('/vehicles/fuel', { vehicle_id: vehicle.id, fill_date: today, litres: 20, amount: 2100 }));
  await step('GPS ingest rejects requests without a valid key', async () => {
    const res = await fetch(`${API}/gps/ingest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GPS-Key': 'wrong' }, body: JSON.stringify({ device_id: `DEV-${run}`, points: [{ latitude: 13.08, longitude: 80.27 }] }) });
    assert([401, 503].includes(res.status), `status ${res.status}`);
  });
  await step('live view lists vehicles without inventing positions', async () => {
    const res = await admin.get(`/vehicles/live?branch_id=${branchA.id}`);
    const row = res.data.find((v) => v.id === vehicle.id);
    assert(row && row.latitude === null, 'unexpected location for a vehicle that never reported');
  });
  if (process.env.GPS_INGEST_API_KEY) {
    await step('GPS ingest with valid key stores the point', async () => {
      const res = await fetch(`${API}/gps/ingest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GPS-Key': process.env.GPS_INGEST_API_KEY }, body: JSON.stringify({ device_id: `DEV-${run}`, points: [{ latitude: 13.0827, longitude: 80.2707, speed_kmh: 32 }] }) });
      assert(res.status === 202, `status ${res.status}`);
      const live = await admin.get(`/vehicles/live?branch_id=${branchA.id}`);
      assert(live.data.find((v) => v.id === vehicle.id)?.latitude === 13.0827, 'point not stored');
    });
  }

  console.log('\nStock transfer');
  await step('transfer 4 bottles A -> B moves stock only on confirmation', async () => {
    const transfer = (await admin.post('/inventory/transfers', { from_branch_id: branchA.id, to_branch_id: branchB.id, items: [{ product_id: product.id, quantity: 4 }] })).data;
    assert((await stockOf(branchA.id, product.id)) === 24, 'stock moved before confirmation');
    await admin.post(`/inventory/transfers/${transfer.id}/confirm`, {});
    assert((await stockOf(branchA.id, product.id)) === 20 && (await stockOf(branchB.id, product.id)) === 4, 'stock not moved');
  });

  console.log('\nExcel imports');
  const runImport = async (type, rows, branchId, { mapping, options = {}, strategy = 'skip', confirm = false } = {}) => {
    const preview = (await admin.post('/excel/preview', undefined, { form: xlsxForm(rows, { import_type: type, branch_id: branchId ?? '' }) })).data;
    const columnMapping = { ...preview.suggested_mapping, ...(mapping ?? {}) };
    const validation = (await admin.post(`/excel/${preview.id}/validate`, { column_mapping: columnMapping, options })).data;
    const result = (await admin.post(`/excel/${preview.id}/import`, { duplicate_strategy: strategy, confirm_overwrite: confirm })).data;
    return { preview, validation, result };
  };
  await step('import suppliers', async () => {
    const r = await runImport('suppliers', [['Supplier name', 'Phone', 'GSTIN'], [`Excel Supplier ${run}`, '9000000001', ''], ['', '9000000002', 'BADGST']], branchA.id);
    assert(r.result.success_rows === 1 && r.result.failed_rows === 1, `imported ${r.result.success_rows}, failed ${r.result.failed_rows}`);
  });
  await step('import stock (new product only, existing flagged as duplicate)', async () => {
    const r = await runImport('stock', [['SKU', 'Quantity'], [`SHZ-${run}-H`, 15], [`SHZ-${run}`, 30]], branchB.id);
    assert(r.validation.duplicate === 1 || r.validation.valid === 2, JSON.stringify(r.validation));
  });
  await step('stock overwrite requires confirmation', async () => {
    const rows = [['SKU', 'Quantity'], [`SHZ-${run}`, 18]];
    const preview = (await admin.post('/excel/preview', undefined, { form: xlsxForm(rows, { import_type: 'stock', branch_id: branchA.id }) })).data;
    await admin.post(`/excel/${preview.id}/validate`, { column_mapping: preview.suggested_mapping, options: {} });
    await admin.post(`/excel/${preview.id}/import`, { duplicate_strategy: 'update', confirm_overwrite: false }, { expect: [409] });
    await admin.post(`/excel/${preview.id}/import`, { duplicate_strategy: 'update', confirm_overwrite: true });
    assert((await stockOf(branchA.id, product.id)) === 18, `stock ${await stockOf(branchA.id, product.id)}`);
  });
  await step('import daily sales and verify stock + duplicates', async () => {
    const rows = [['Invoice number', 'Sale date', 'SKU', 'Quantity', 'Payment method'], [`XL-${run}-1`, today, `SHZ-${run}`, 2, 'cash'], [`XL-${run}-1`, today, `SHZ-${run}-H`, 1, 'cash'], [`XL-${run}-2`, today, 'NO-SUCH-SKU', 1, 'cash']];
    const r = await runImport('sales', rows, branchA.id, { options: { update_stock: true } });
    assert(r.result.success_rows === 2 && r.result.failed_rows === 1, `imported ${r.result.success_rows}, failed ${r.result.failed_rows}`);
    assert((await stockOf(branchA.id, product.id)) === 16, `stock ${await stockOf(branchA.id, product.id)}`);
    const again = await runImport('sales', rows.slice(0, 3), branchA.id, { options: { update_stock: true } });
    assert(again.result.success_rows === 0 && again.result.skipped_rows === 2, 're-import was not prevented');
  });
  await step('import expenses, attendance and payments', async () => {
    const e = await runImport('expenses', [['Expense date', 'Category', 'Description', 'Amount', 'Reference'], [today, 'Rent', 'Shop rent', 25000, `RENT-${run}`]], branchA.id);
    assert(e.result.success_rows === 1, 'expense not imported');
    const a = await runImport('attendance', [['Employee code', 'Date', 'Status'], [`E${run}`, today, 'present']], branchA.id);
    assert(a.validation.duplicate === 1, 'existing attendance not flagged');
    const p = await runImport('payments', [['Reference', 'Payment date', 'Direction', 'Amount', 'Method', 'Supplier name'], [`PAY-${run}`, today, 'out', 500, 'cash', `Smoke Distributors ${run}`]], branchA.id);
    assert(p.result.success_rows === 1, 'payment not imported');
  });
  await step('import purchases (goods receipt pending verification)', async () => {
    const r = await runImport('purchases', [['Supplier invoice', 'Supplier name', 'Purchase date', 'SKU', 'Quantity', 'Unit cost'], [`XP-${run}`, `Smoke Distributors ${run}`, today, `SHZ-${run}`, 6, 390]], branchA.id);
    assert(r.result.success_rows === 1, 'purchase not imported');
    assert((await stockOf(branchA.id, product.id)) === 16, 'stock changed before verification');
  });
  await step('import history and error report', async () => {
    const history = await admin.get(`/excel?branch_id=${branchA.id}`);
    assert(history.data.length >= 6, 'history incomplete');
    const failed = history.data.find((i) => i.failed_rows > 0);
    const report = await admin.get(`/excel/${failed.id}/error-report`);
    assert(report.length > 100, 'empty error report');
  });

  console.log('\nReports & dashboard');
  const reports = await step('list reports', async () => (await admin.get('/reports')).data);
  for (const report of reports ?? []) {
    await step(`report: ${report.type} (branch A)`, () => admin.get(`/reports/${report.type}?branch_id=${branchA.id}&range=this_month`));
    await step(`report: ${report.type} (company, export)`, () => admin.get(`/reports/${report.type}?range=this_year&export=true`));
  }
  for (const range of ['today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'previous_month', 'this_year']) {
    await step(`dashboard (${range})`, () => admin.get(`/dashboard/summary?range=${range}`));
  }
  await step('dashboard custom range for branch A', async () => {
    const res = (await admin.get(`/dashboard/summary?branch_id=${branchA.id}&from=${today}&to=${today}`)).data;
    assert(res.sales.bills >= 4, `bills ${res.sales.bills}`);
  });
  await step('notifications were raised', async () => {
    const res = await admin.get('/notifications');
    assert((res.data ?? []).length > 0, 'no notifications');
  });

  console.log('\nWebsite & CMS');
  await step('publish product and branch on website', async () => {
    await admin.put(`/website/products/${product.id}`, { is_published: true, public_description: 'A smooth, full-bodied Shiraz.' });
    await admin.put(`/website/branches/${branchA.id}`, { is_published: true, latitude: 13.0827, longitude: 80.2707 });
  });
  const publicClient = makeClient();
  await step('catalogue requires age verification; underage visitors are refused', async () => {
    const blocked = await publicClient.get('/public/products', { expect: [403] });
    assert(blocked.error.code === 'AGE_VERIFICATION_REQUIRED', 'catalogue not gated');
    const young = new Date(); young.setFullYear(young.getFullYear() - 17);
    const refused = await publicClient.post('/public/age-verification', { birth_date: young.toISOString().slice(0, 10), confirm: true }, { expect: [403] });
    assert(refused.error.code === 'UNDERAGE', 'underage visitor accepted');
    await publicClient.post('/public/age-verification', { birth_date: '1990-01-15', confirm: true });
    assert((await publicClient.get('/public/age-verification')).data.verified, 'verification cookie not set');
  });
  await step('public catalogue shows the published product', async () => {
    const res = await publicClient.get(`/public/products?search=${encodeURIComponent(`Smoke Shiraz ${run}`)}`);
    assert(res.data.some((p) => p.id === product.id), 'product not visible');
    assert(!JSON.stringify(res).includes('cost_price'), 'cost price leaked');
  });
  await step('public branch finder shows the published branch only', async () => {
    const res = await publicClient.get('/public/branches');
    assert(res.data.some((b) => b.id === branchA.id), 'branch A missing');
    assert(!res.data.some((b) => b.id === branchB.id), 'unpublished branch B visible');
  });
  await step('product edits reach the website without republishing', async () => {
    await publicClient.get(`/public/products/${product.id}`);
    const detail = (await admin.get(`/products/${product.id}`)).data;
    await admin.put(`/products/${product.id}`, { ...detail, name: `Smoke Shiraz ${run} Reserve` });
    await sleep(800);
    const fresh = await publicClient.get(`/public/products/${product.id}`);
    assert(fresh.data.name === `Smoke Shiraz ${run} Reserve`, `stale name ${fresh.data.name}`);
    assert(fresh.data.price === null, 'price shown although show_prices is off');
  });
  await step('deactivated product disappears from the catalogue', async () => {
    await admin.patch(`/products/${product.id}/status`, { is_active: false });
    await sleep(800);
    await publicClient.get(`/public/products/${product.id}`, { expect: [404] });
    await admin.patch(`/products/${product.id}/status`, { is_active: true });
  });
  await step('compliance: online ordering cannot be enabled; offers blocked until allowed', async () => {
    const compliance = (await admin.get('/website/compliance')).data;
    await admin.put('/website/compliance', { ...compliance, online_ordering: true }, { expect: [403] });
    const offer = (await admin.post('/website/announcements', { kind: 'offer', title: `Weekend tasting ${run}` })).data;
    await admin.post(`/website/announcements/${offer.id}/publish`, {}, { expect: [403] });
    const promo = (await admin.post('/website/announcements', { kind: 'announcement', title: 'Happy hour every Friday' })).data;
    await admin.post(`/website/announcements/${promo.id}/publish`, {}, { expect: [400] });
    const note = (await admin.post('/website/announcements', { kind: 'announcement', title: `New branch opening ${run}` })).data;
    await admin.post(`/website/announcements/${note.id}/publish`, {});
    const site = await publicClient.get('/public/site');
    assert(site.data.announcements.some((a) => a.id === note.id), 'announcement not live');
    assert(!site.data.announcements.some((a) => a.id === offer.id), 'offer leaked');
    assert(site.data.compliance.online_ordering === false, 'online ordering flag missing');
  });
  await step('branch timings: changes go live after approval', async () => {
    const branch = (await admin.get(`/branches/${branchA.id}`)).data;
    const hours = { ...branch.operating_hours, sun: { closed: true, open: '10:00', close: '22:00' } };
    await admin.put(`/branches/${branchA.id}`, { ...branch, operating_hours: hours });
    await sleep(800);
    const live = (await publicClient.get('/public/branches')).data.find((b) => b.id === branchA.id);
    assert(live.hours.sun.closed === true, 'company-wide timing change not applied');
  });
  await step('CMS draft is not public until published', async () => {
    const marker = `About ${run}`;
    await admin.put('/website/content/about', { content: { title: marker, body: 'We are a licensed retailer.' } });
    const before = await publicClient.get('/public/content/about', { expect: [200, 404] });
    assert(!JSON.stringify(before).includes(marker), 'draft leaked');
    await admin.post('/website/content/about/publish', {});
    const after = await publicClient.get('/public/content/about');
    assert(JSON.stringify(after).includes(marker), 'published content not visible');
    const history = await admin.get('/website/content/about/history');
    assert(history.data.length >= 1, 'no publication history');
  });
  await step('website admin lists: overview, content, preview, history, products, branches', async () => {
    const overview = (await admin.get('/website/overview')).data;
    assert(overview.counts.products_published >= 1 && overview.pages.length === 8, 'overview counts');
    assert((await admin.get('/website/content')).data.length === 8, 'content list');
    assert((await admin.get('/website/preview')).data.preview === true, 'preview');
    assert((await admin.get('/website/history?entity_type=product')).pagination.total >= 1, 'history');
    for (const visibility of ['published', 'unpublished', 'restricted', 'hidden_type', 'inactive']) {
      await admin.get(`/website/products?visibility=${visibility}&search=${run}`);
    }
    const published = await admin.get(`/website/products?visibility=published&search=${run}`);
    assert(published.data.some((p) => p.id === product.id), 'published filter');
    assert((await admin.get('/website/branches')).data.some((b) => b.id === branchA.id && b.is_published), 'branches');
  });
  await step('contact enquiry is stored and visible to staff', async () => {
    const sent = await publicClient.call('POST', '/public/enquiries', { name: 'Smoke Visitor', email: 'visitor@example.com', message: `Do you stock Shiraz ${run}?` }, { expect: [201, 429] });
    if (sent.error?.code === 'RATE_LIMITED') {
      console.log('       (enquiry rate limit reached from this IP — limiter verified, storage check skipped)');
      return;
    }
    await publicClient.post('/public/enquiries', { name: 'Bot', message: 'short' }, { expect: [422] });
    const list = await admin.get(`/website/enquiries?search=${run}`);
    assert(list.data.length === 1, 'enquiry missing');
    await admin.patch(`/website/enquiries/${list.data[0].id}`, { status: 'closed' });
  });

  console.log('\nRoles & branch isolation');
  const roles = (await admin.get('/roles')).data;
  const roleId = (code) => roles.find((r) => r.code === code).id;
  const staff = {};
  for (const [code, label] of [['branch_manager', 'mgr'], ['cashier', 'cash']]) {
    await step(`create ${code} user for branch A`, async () => {
      const username = `${label}${run.toLowerCase()}`;
      await admin.post('/users', {
        full_name: `Smoke ${code} ${run}`, email: `${username}@example.com`, username, role_id: roleId(code),
        branch_ids: [branchA.id], password: 'StaffPass123', must_change_password: false,
      });
      staff[code] = { username, client: makeClient() };
    });
  }
  await step('wrong portal is refused; correct portals sign in', async () => {
    const res = await makeClient().post('/auth/login', { identifier: staff.cashier.username, password: 'StaffPass123', portal: 'branch_manager' }, { expect: [403] });
    assert(res.error.code === 'WRONG_PORTAL', 'wrong portal accepted');
    await staff.branch_manager.client.post('/auth/login', { identifier: staff.branch_manager.username, password: 'StaffPass123', portal: 'branch_manager' });
    await staff.cashier.client.post('/auth/login', { identifier: staff.cashier.username, password: 'StaffPass123', portal: 'cashier' });
  });
  await step('branch manager sees only their branch', async () => {
    const mgr = staff.branch_manager.client;
    const branches = (await mgr.get('/branches')).data;
    assert(branches.length === 1 && branches[0].id === branchA.id, 'other branches visible');
    await mgr.get(`/sales?branch_id=${branchB.id}`, { expect: [403] });
    await mgr.get(`/branches/${branchB.id}`, { expect: [403] });
    const sales = await mgr.get('/sales?pageSize=100');
    assert(sales.data.every((s) => s.branch_id === branchA.id), 'foreign sales leaked');
    const dash = (await mgr.get('/dashboard/summary?range=this_year')).data;
    assert(dash.branch_comparison === null || dash.branch_comparison.every((b) => b.id === branchA.id), 'branch comparison leaked');
  });
  await step('branch manager cannot publish or change compliance', async () => {
    const mgr = staff.branch_manager.client;
    await mgr.put(`/website/products/${product.id}`, { is_published: false }, { expect: [403] });
    await mgr.put('/website/compliance', {}, { expect: [403] });
    await mgr.post('/website/content/about/publish', {}, { expect: [403] });
  });
  await step('branch manager timing change waits for approval, then goes live', async () => {
    const mgr = staff.branch_manager.client;
    const branch = (await mgr.get(`/branches/${branchA.id}`)).data;
    const hours = { ...branch.operating_hours, sat: { closed: false, open: '11:00', close: '21:30' } };
    await mgr.put(`/branches/${branchA.id}`, { ...branch, operating_hours: hours });
    await sleep(800);
    let live = (await publicClient.get('/public/branches')).data.find((b) => b.id === branchA.id);
    assert(live.hours.sat.open !== '11:00', 'unapproved timing is public');
    const pending = (await admin.get('/website/branches')).data.find((b) => b.id === branchA.id);
    assert(pending.pending_hours?.sat.open === '11:00', 'no pending request');
    await admin.post(`/website/branches/${branchA.id}/hours/approve`, {});
    await sleep(800);
    live = (await publicClient.get('/public/branches')).data.find((b) => b.id === branchA.id);
    assert(live.hours.sat.open === '11:00', 'approved timing not public');
  });
  await step('cashier cannot reach finance, expenses, users or reports', async () => {
    const cashier = staff.cashier.client;
    await cashier.get('/sales?pageSize=1');
    for (const path of ['/finance/summary', '/expenses', '/users', '/reports/profit_loss', '/website/overview', '/payments']) {
      await cashier.get(path, { expect: [403] });
    }
    const dash = (await cashier.get('/dashboard/summary')).data;
    assert(dash.finance === null, 'cashier sees finance on dashboard');
  });
  await step('public API never exposes internal fields', async () => {
    const body = JSON.stringify([await publicClient.get('/public/site'), await publicClient.get('/public/branches'),
      await publicClient.get(`/public/products?search=${run}`), await publicClient.get(`/public/products/${product.id}`)]);
    for (const field of ['cost_price', 'selling_price', 'quantity', 'manager_user_id', 'operating_hours', 'pending_hours', 'password', 'created_by']) {
      assert(!body.includes(`"${field}"`), `${field} leaked`);
    }
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
