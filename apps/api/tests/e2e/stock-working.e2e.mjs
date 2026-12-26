/**
 * End-to-end checks of the three Finance registers (Conti, SSPL, AP STOCK WORKING) against a running API.
 * Creates records: run it against a disposable database, never a real one.
 *
 *   E2E_API_BASE_URL=http://localhost:4100/api E2E_FINANCE_USER=… E2E_FINANCE_PASSWORD=… \
 *   [AP_WORKBOOK="C:/path/AP STOCK WORKING.xlsx"] node tests/e2e/stock-working.e2e.mjs
 */
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';

const API = process.env.E2E_API_BASE_URL;
const { E2E_FINANCE_USER, E2E_FINANCE_PASSWORD, AP_WORKBOOK } = process.env;
if (!API || !E2E_FINANCE_USER || !E2E_FINANCE_PASSWORD) {
  console.error('Set E2E_API_BASE_URL, E2E_FINANCE_USER and E2E_FINANCE_PASSWORD.');
  process.exit(1);
}
let cookie = '';

async function call(method, path, body, { form, raw } = {}) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest', Cookie: cookie };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(API + path, { method, headers, body: payload });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (raw) return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

function upload(slug, buffer, filename) {
  const form = new FormData();
  form.append('file', new Blob([buffer]), filename);
  return call('POST', `/finance/stock-working/${slug}/imports/preview`, undefined, { form });
}

const selectionsOf = (preview) =>
  preview.sheets.filter((s) => s.recognised).map((s) => ({ index: s.index, headerRow: s.headerRow, mapping: s.mapping, sheetDate: s.sheetDate }));

// ---------------------------------------------------------------------------
const login = await call('POST', '/auth/login', { identifier: E2E_FINANCE_USER, password: E2E_FINANCE_PASSWORD, portal: 'accountant' });
check('login as accountant', login.status === 200, `status ${login.status} ${login.status !== 200 ? JSON.stringify(login.json) : ''}`);
if (login.status !== 200) process.exit(1);

for (const slug of ['conti', 'sspl', 'ap-stock-working']) {
  const r = await call('GET', `/finance/stock-working/${slug}/records?page=1&pageSize=50`);
  check(`${slug}: records endpoint`, r.status === 200 && Array.isArray(r.json.data), `total=${r.json.pagination?.total}`);
  const f = await call('GET', `/finance/stock-working/${slug}/facets`);
  check(`${slug}: facets endpoint`, f.status === 200 && Array.isArray(f.json.data.brands));
}

// ---- Conti: varied headers, title rows, totals, 6000 rows --------------------------------
const contiRows = [['CONTI RAW & PACKING MATERIAL RECEIPTS'], ['For the year 2026-27'], ['Sl No', 'Invoice Date', 'INVOICE NO', 'SUPPLIER NAME', 'ITEM', 'QUANTITY', 'UNIT RATE', 'AMOUNT', 'TRANSPORT NAME', 'Remarks']];
const parties = ['Sri Balaji Glass Works', 'Hindustan Closures', 'Ganesh Cartons', 'AGI Glaspac'];
const items = ['750ML Bottle', '180ML Bottle', 'Cap 28mm', 'Carton 12x750'];
const start = Date.UTC(2026, 3, 1);
const N = 6000;
for (let i = 0; i < N; i++) {
  const day = new Date(start + (i % 180) * 86400000);
  const date = `${String(day.getUTCDate()).padStart(2, '0')}.${String(day.getUTCMonth() + 1).padStart(2, '0')}.${day.getUTCFullYear()}`;
  const qty = 100 + (i % 50);
  const rate = 2.5 + (i % 7);
  contiRows.push([i + 1, date, `INV-${10000 + i}`, parties[i % 4], items[i % 4], qty, rate, Math.round(qty * rate * 100) / 100, i % 3 ? 'VRL Logistics' : 'Self', i % 10 === 0 ? 'urgent' : null]);
}
contiRows.push([null, null, null, 'TOTAL', null, null, null, 12345, null]);
const contiBook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(contiBook, XLSX.utils.aoa_to_sheet(contiRows), 'Receipts');
const contiBuffer = XLSX.write(contiBook, { type: 'buffer', bookType: 'xlsx' });

let t = Date.now();
const contiPreview = await upload('conti', contiBuffer, 'Conti receipts 2026.xlsx');
check('conti: preview upload', contiPreview.status === 201, `${Date.now() - t} ms`);
const cp = contiPreview.json.data;
const cs = cp.sheets[0];
check('conti: header row detected below title rows', cs.headerRow === 3, `headerRow=${cs.headerRow}`);
const expected = { s_no: 0, entry_date: 1, invoice_no: 2, party_name: 3, brand: 4, qty: 5, rate: 6, value: 7, transporter: 8 };
check('conti: all 9 columns auto-matched (INVOICE NO, SUPPLIER NAME, ITEM, QUANTITY, UNIT RATE, AMOUNT, TRANSPORT NAME)', Object.entries(expected).every(([k, v]) => cs.mapping[k] === v), JSON.stringify(cs.mapping));

t = Date.now();
const ca = await call('POST', `/finance/stock-working/conti/imports/${cp.importId}/analyse`, { sheets: selectionsOf(cp) });
check('conti: analyse', ca.status === 200 && ca.json.data.totals.records === N, `records=${ca.json.data?.totals.records} invalid=${ca.json.data?.totals.invalid} summary=${ca.json.data?.totals.summaryRows} ${Date.now() - t} ms`);
check('conti: unmatched "Remarks" kept as extra', ca.json.data.sheets[0].sample[0]._extra.Remarks === 'urgent');

t = Date.now();
const cc = await call('POST', `/finance/stock-working/conti/imports/${cp.importId}/commit`, { sheets: selectionsOf(cp), mode: 'append' });
check('conti: commit 6000 rows', cc.status === 200 && cc.json.data.inserted === N, `${JSON.stringify(cc.json.data ?? cc.json)} ${Date.now() - t} ms`);

const again = await upload('conti', contiBuffer, 'Conti receipts 2026 (copy).xlsx');
check('conti: same file flagged as duplicate', again.json.data.duplicateOf?.original_filename === 'Conti receipts 2026.xlsx');
const dupCommit = await call('POST', `/finance/stock-working/conti/imports/${again.json.data.importId}/commit`, { sheets: selectionsOf(again.json.data), mode: 'append' });
check('conti: duplicate file needs confirmation (409)', dupCommit.status === 409 && dupCommit.json.error.code === 'DUPLICATE_FILE');
const dupAnalyse = await call('POST', `/finance/stock-working/conti/imports/${again.json.data.importId}/analyse`, { sheets: selectionsOf(again.json.data) });
check('conti: re-upload rows detected as already saved', dupAnalyse.json.data.totals.duplicates === N);
const confirmed = await call('POST', `/finance/stock-working/conti/imports/${again.json.data.importId}/commit`, { sheets: selectionsOf(again.json.data), mode: 'append', confirmDuplicateFile: true });
check('conti: confirmed re-import skips identical rows (no duplicates created)', confirmed.json.data?.inserted === 0 && confirmed.json.data?.duplicates === N);
const overwrite = await upload('conti', contiBuffer, 'again.xlsx');
const ow = await call('POST', `/finance/stock-working/conti/imports/${overwrite.json.data.importId}/commit`, { sheets: selectionsOf(overwrite.json.data), mode: 'replace', confirmDuplicateFile: true });
check('conti: replace needs overwrite confirmation (409)', ow.status === 409 && ow.json.error.code === 'CONFIRM_OVERWRITE');
await call('DELETE', `/finance/stock-working/conti/imports/${overwrite.json.data.importId}`);

// ---- Conti: listing, filters, sorting ------------------------------------------------------
let r = await call('GET', '/finance/stock-working/conti/records?page=1&pageSize=100');
check('conti: list total + total value', r.json.pagination.total === N && r.json.summary.total_value > 0, `total=${r.json.pagination.total} value=${r.json.summary.total_value}`);
check('conti: rows in file order', r.json.data[0].s_no === 1 && r.json.data[0].invoice_no === 'INV-10000');
r = await call('GET', '/finance/stock-working/conti/records?page=1&pageSize=10&search=INV-10042');
check('conti: search by invoice', r.json.pagination.total === 1 && r.json.data[0].invoice_no === 'INV-10042');
r = await call('GET', `/finance/stock-working/conti/records?page=1&pageSize=10&party=${encodeURIComponent('hindustan closures')}`);
check('conti: party filter (case-insensitive)', r.json.pagination.total === N / 4);
r = await call('GET', `/finance/stock-working/conti/records?page=1&pageSize=10&brand=${encodeURIComponent('Cap 28mm')}&from=2026-04-01&to=2026-04-30`);
check('conti: brand + date filter', r.json.pagination.total > 0 && r.json.data.every((x) => x.brand === 'Cap 28mm' && x.entry_date <= '2026-04-30'), `total=${r.json.pagination.total}`);
r = await call('GET', '/finance/stock-working/conti/records?page=1&pageSize=5&sort=value&dir=desc');
check('conti: sort by Value desc', r.json.data[0].value >= r.json.data[4].value, r.json.data.map((x) => x.value).join(','));

// ---- Conti: save edits / manual rows / delete / conflicts / validation ---------------------
r = await call('GET', '/finance/stock-working/conti/records?page=1&pageSize=3');
const [first, second] = r.json.data;
const valuesOf = (rec, patch) => Object.fromEntries(Object.keys(expected).map((k) => [k, patch[k] ?? rec[k]]));
const save = await call('PUT', '/finance/stock-working/conti/records', {
  upserts: [
    { key: first.id, id: first.id, updated_at: first.updated_at, values: valuesOf(first, { qty: 999, value: 4995 }) },
    { key: 'new-1', values: { s_no: null, entry_date: '15-11-2026', invoice_no: 'MAN-1', party_name: 'Manual Party', brand: 'Labels', qty: 10, rate: 2, value: null, transporter: 'Hand' } },
  ],
  deletes: [{ id: second.id, updated_at: second.updated_at }],
});
check('conti: save edit + manual row + delete', save.status === 200 && save.json.data.created === 1 && save.json.data.updated === 1 && save.json.data.deleted === 1, JSON.stringify(save.json));
r = await call('GET', '/finance/stock-working/conti/records?page=1&pageSize=5&search=MAN-1');
check('conti: manual row saved, Value = Qty × Rate, next S.No', r.json.data[0]?.value === 20 && r.json.data[0]?.s_no === N + 1 && r.json.data[0]?.source === 'manual', JSON.stringify(r.json.data[0] && { value: r.json.data[0].value, s_no: r.json.data[0].s_no }));
const stale = await call('PUT', '/finance/stock-working/conti/records', { upserts: [{ key: first.id, id: first.id, updated_at: first.updated_at, values: valuesOf(first, { qty: 1 }) }], deletes: [] });
check('conti: stale edit rejected (409), no silent overwrite', stale.status === 409);
const invalid = await call('PUT', '/finance/stock-working/conti/records', { upserts: [{ key: 'new-2', values: { entry_date: '31-02-2026', party_name: '', qty: 'abc' } }], deletes: [] });
check('conti: validation 422 with cell keys', invalid.status === 422 && invalid.json.error.details['new-2.party_name'] && invalid.json.error.details['new-2.entry_date'] && invalid.json.error.details['new-2.qty'], JSON.stringify(invalid.json.error?.details));
r = await call('GET', '/finance/stock-working/conti/records?page=1&pageSize=1');
check('conti: deleted row hidden; total updated', r.json.pagination.total === N, `total=${r.json.pagination.total}`);

// ---- Export ----------------------------------------------------------------------------------
let ex = await call('GET', `/finance/stock-working/conti/export.xlsx?scope=filtered&party=${encodeURIComponent('Ganesh Cartons')}`, undefined, { raw: true });
let book = XLSX.read(ex.buffer);
let sheetRows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 });
const headerIndex = sheetRows.findIndex((row) => row[0] === 'S.No');
check('export filtered: headers exact', JSON.stringify(sheetRows[headerIndex]?.slice(0, 9)) === JSON.stringify(['S.No', 'DATE', 'inv.no', 'PARTY NAME', 'Brand', 'Qty', 'Rate', 'Value', 'Transporter']), JSON.stringify(sheetRows[headerIndex]));
const dataRows = sheetRows.slice(headerIndex + 1).filter((row) => row[3] === 'Ganesh Cartons');
check('export filtered: only that party', dataRows.length === N / 4, `rows=${dataRows.length}`);
check('export: extra column "Remarks" included', sheetRows[headerIndex].includes('Remarks'));
ex = await call('GET', '/finance/stock-working/conti/export.xlsx?scope=all', undefined, { raw: true });
book = XLSX.read(ex.buffer);
sheetRows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 });
check('export all: every record + total row', sheetRows.filter((row) => typeof row[0] === 'number').length === N && sheetRows.some((row) => String(row[0] ?? row[1] ?? '').toLowerCase().startsWith('total')), `numbered rows=${sheetRows.filter((row) => typeof row[0] === 'number').length}`);

// ---- SSPL: .xls with different spellings, isolated from Conti -------------------------------
const ssplBook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(ssplBook, XLSX.utils.aoa_to_sheet([
  ['S.No.', 'Date', 'Inv. No', 'Party', 'Brand Name', 'Qty', 'Rate', 'Total Value', 'Transporter'],
  [1, new Date(Date.UTC(2026, 9, 12)), 'S-1', 'SSPL Supplier A', 'Shrink film', 50, 120, 6000, 'Road'],
  [2, '13/10/2026', 'S-2', 'SSPL Supplier B', 'Glue', '1,200', '3.50', null, ''],
  [null, null, null, null, 'Glue extra', 10, 3.5, 35, null],
]), 'SSPL');
const ssplBuffer = XLSX.write(ssplBook, { type: 'buffer', bookType: 'biff8' });
const sp = (await upload('sspl', ssplBuffer, 'sspl-oct.xls')).json.data;
check('sspl: .xls preview, all columns matched', sp.sheets[0].recognised && Object.values(sp.sheets[0].mapping).every((v) => v !== null), JSON.stringify(sp.sheets[0].mapping));
const sc = await call('POST', `/finance/stock-working/sspl/imports/${sp.importId}/commit`, { sheets: selectionsOf(sp), mode: 'append' });
check('sspl: commit (continuation line inherits invoice)', sc.json.data?.inserted === 3, JSON.stringify(sc.json.data ?? sc.json));
r = await call('GET', '/finance/stock-working/sspl/records?page=1&pageSize=10');
check('sspl: own table only (3 rows, not Conti data)', r.json.pagination.total === 3 && r.json.data[2].invoice_no === 'S-2' && r.json.data[1].value === 4200, JSON.stringify(r.json.data.map((x) => [x.entry_date, x.invoice_no, x.party_name, x.value])));

// ---- Update mode: lines sharing a business key must not overwrite each other --------------------
const sheetOf = (rows) => {
  const updateBook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(updateBook, XLSX.utils.aoa_to_sheet([['DATE', 'inv.no', 'PARTY NAME', 'Brand', 'Qty', 'Rate', 'Value', 'Transporter'], ...rows]), 'S');
  return XLSX.write(updateBook, { type: 'buffer', bookType: 'xlsx' });
};
const importRows = async (rows, mode) => {
  const p = (await upload('sspl', sheetOf(rows), `${mode}.xlsx`)).json.data;
  const analysed = await call('POST', `/finance/stock-working/sspl/imports/${p.importId}/analyse`, { sheets: selectionsOf(p) });
  const done = await call('POST', `/finance/stock-working/sspl/imports/${p.importId}/commit`, { sheets: selectionsOf(p), mode, confirmOverwrite: true });
  return { matching: analysed.json.data.totals.matchingExisting, ...done.json.data };
};
const line = (qty, party = 'Key Party') => ['01.11.2026', 'K-1', party, 'Caps', qty, 1, qty, ''];
await importRows([line(10), line(20)], 'append');
const upd = await importRows([line(10), line(25), line(30), line(40, 'Other Party')], 'update');
r = await call('GET', '/finance/stock-working/sspl/records?page=1&pageSize=20&search=K-1');
check('update: identical kept, changed line updated, extra lines and other parties added',
  upd.duplicates === 1 && upd.updated === 1 && upd.matching === 1 && upd.inserted === 2
    && JSON.stringify(r.json.data.map((x) => x.qty).sort((a, b) => a - b)) === '[10,25,30,40]', JSON.stringify({ upd, qty: r.json.data.map((x) => x.qty) }));

// ---- AP STOCK WORKING: monthly statement layout ---------------------------------------------------
if (AP_WORKBOOK) {
  const apBuffer = readFileSync(AP_WORKBOOK);
  t = Date.now();
  const ap = (await upload('ap-stock-working', apBuffer, 'AP STOCK WORKING.xlsx')).json.data;
  const recognised = ap.sheets.filter((s) => s.recognised);
  check('ap: workbook preview', recognised.length >= 15, `${recognised.length}/${ap.sheets.length} sheets recognised, ${Date.now() - t} ms`);
  const aa = await call('POST', `/finance/stock-working/ap-stock-working/imports/${ap.importId}/analyse`, { sheets: selectionsOf(ap) });
  check('ap: analyse', aa.status === 200, `records=${aa.json.data?.totals.records} invalid=${aa.json.data?.totals.invalid}`);
  const ac = await call('POST', `/finance/stock-working/ap-stock-working/imports/${ap.importId}/commit`, { sheets: selectionsOf(ap), mode: 'append' });
  check('ap: commit', ac.json.data?.inserted === aa.json.data?.totals.records, JSON.stringify(ac.json.data ?? ac.json));
  r = await call('GET', `/finance/stock-working/ap-stock-working/records?page=1&pageSize=5&sheet=${encodeURIComponent('SSPL Oct23')}`);
  check('ap: statement filter, brand, size and date', r.json.data[0]?.brand === 'Hyd Blue Superior Whisky' && r.json.data[0]?.size === '750ML' && r.json.data[0]?.statement_date === '2023-10-19');
  const apf = await call('GET', '/finance/stock-working/ap-stock-working/facets');
  check('ap: facets list statements', apf.json.data.sheets.length >= 15, `${apf.json.data.sheets.length} statements`);
  const again2 = (await upload('ap-stock-working', apBuffer, 'copy.xlsx')).json.data;
  const redo = await call('POST', `/finance/stock-working/ap-stock-working/imports/${again2.importId}/commit`, { sheets: selectionsOf(again2), mode: 'append', confirmDuplicateFile: true });
  check('ap: re-import adds nothing', redo.json.data?.inserted === 0, JSON.stringify(redo.json.data));
  ex = await call('GET', `/finance/stock-working/ap-stock-working/export.xlsx?scope=all`, undefined, { raw: true });
  book = XLSX.read(ex.buffer);
  sheetRows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 });
  check('ap: export has headers and every record', ex.status === 200 && sheetRows.some((row) => row.includes('Item Description')) && sheetRows.length >= ac.json.data.inserted + 4, `${sheetRows.length} rows`);
} else console.log('SKIP  ap workbook checks (set AP_WORKBOOK)');

const history = await call('GET', '/finance/stock-working/conti/imports?page=1&pageSize=10');
check('history: committed imports listed with filename', history.json.data.length >= 2 && history.json.data.every((x) => x.original_filename), `${history.json.data.length} imports`);
const original = await call('GET', `/finance/stock-working/conti/imports/${history.json.data.at(-1).id}/file`, undefined, { raw: true });
check('history: original file downloadable', original.status === 200 && original.buffer.length === contiBuffer.length);

const bad = await upload('conti', Buffer.from('not,a,workbook\n1,2,3'), 'fake.xlsx');
check('upload: non-Excel rejected', bad.status === 400, bad.json.error?.message);

console.log(`\n${results.filter((x) => x.ok).length}/${results.length} passed`);
if (results.some((x) => !x.ok)) process.exit(1);
