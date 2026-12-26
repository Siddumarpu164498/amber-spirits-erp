import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  businessKey,
  cleanSectionHeading,
  convertSheet,
  normaliseHeader,
  parseDateValue,
  parseNumberValue,
  previewSheet,
  readWorkbook,
  recordFingerprint,
} from '../../src/modules/finance/stock-working/stock-working.parser.js';
import { REPORTS } from '../../src/modules/finance/stock-working/stock-working.reports.js';

const conti = REPORTS.conti;
const ap = REPORTS.ap;

function workbookBuffer(sheets: { name: string; rows: unknown[][]; merges?: XLSX.Range[] }[], bookType: XLSX.BookType = 'xlsx') {
  const book = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(sheet.rows, { cellDates: true });
    if (sheet.merges) ws['!merges'] = sheet.merges;
    XLSX.utils.book_append_sheet(book, ws, sheet.name);
  }
  return XLSX.write(book, { type: 'buffer', bookType }) as Buffer;
}

test('header names are normalised ignoring case, spaces, dots and underscores', () => {
  assert.equal(normaliseHeader(' INV. NO '), 'invno');
  assert.equal(normaliseHeader('Inv_No'), 'invno');
  assert.equal(normaliseHeader('inv.no'), 'invno');
  assert.equal(normaliseHeader('Wastage %'), 'wastagepct');
  assert.equal(normaliseHeader('Closing Stock as on 19.10.2023'), 'closingstockason');
  assert.equal(normaliseHeader('OB 01.10.2023'), 'ob');
});

test('dates and numbers in Indian spreadsheet formats', () => {
  assert.equal(parseDateValue('12.10.2026'), '2026-10-12');
  assert.equal(parseDateValue('12/10/26'), '2026-10-12');
  assert.equal(parseDateValue('12-Oct-2026'), '2026-10-12');
  assert.equal(parseDateValue('2026-10-12'), '2026-10-12');
  assert.equal(parseDateValue('31.02.2026'), null);
  assert.equal(parseDateValue(46307), '2026-10-12');
  assert.equal(parseNumberValue(' 1,23,456.50 '), 123456.5);
  assert.equal(parseNumberValue('(1,200)'), -1200);
  assert.equal(parseNumberValue('₹ 450'), 450);
  assert.equal(parseNumberValue(' -   '), 0);
  assert.equal(parseNumberValue('12 EX'), 'invalid');
});

test('register sheet: title rows skipped, varied headers matched, totals and blanks skipped', () => {
  const buffer = workbookBuffer([{
    name: 'Oct',
    rows: [
      ['M/s. Amber Spirits Pvt Ltd — Raw & packing material receipts'],
      [],
      ['Sl No', 'Invoice Date', 'INVOICE NO', 'Supplier Name', 'ITEM', 'Quantity', 'Unit Rate', 'Amount', 'Transport Name', 'Remarks'],
      [1, '01.10.2026', 'INV-101', 'Hindustan Glass', '750ML Bottles', '1,000', 9.05, '9,050', 'VRL Logistics', 'urgent'],
      [2, '', '', '', '750ML Labels', 2000, 0.35, '', '', ''],
      [3, '02/10/2026', 'INV-102', 'Sri Caps', '30MM Caps', 500, 1.35, 675, 'Self', ''],
      [],
      ['', '', '', 'Total', '', 3500, '', 10425, '', ''],
    ],
  }]);
  const workbook = readWorkbook(buffer);
  const preview = previewSheet(conti, workbook.sheets[0]!);
  assert.equal(preview.headerRow, 3);
  assert.equal(preview.recognised, true);
  assert.deepEqual(preview.mapping, {
    s_no: 0, entry_date: 1, invoice_no: 2, party_name: 3, brand: 4, qty: 5, rate: 6, value: 7, transporter: 8,
  });
  const result = convertSheet(conti, workbook.sheets[0]!, { index: 0, headerRow: preview.headerRow!, mapping: preview.mapping });
  assert.equal(result.records.length, 3);
  assert.equal(result.summaryRows, 1);
  assert.equal(result.invalid.length, 0);
  const [first, continuation, third] = result.records;
  assert.deepEqual(first!.values, {
    s_no: 1, entry_date: '2026-10-01', invoice_no: 'INV-101', party_name: 'Hindustan Glass', brand: '750ML Bottles',
    qty: 1000, rate: 9.05, value: 9050, transporter: 'VRL Logistics',
  });
  assert.deepEqual(first!.extra, { Remarks: 'urgent' }, 'unmatched columns are kept, not discarded');
  assert.equal(continuation!.values.invoice_no, 'INV-101', 'continuation line inherits the invoice above');
  assert.equal(continuation!.values.entry_date, '2026-10-01');
  assert.equal(continuation!.values.value, 700, 'Value = Qty × Rate when blank');
  assert.equal(third!.values.entry_date, '2026-10-02');
});

test('rows missing required fields are reported with their Excel row number', () => {
  const buffer = workbookBuffer([{
    name: 'Sheet1',
    rows: [
      ['DATE', 'inv.no', 'PARTY NAME', 'Brand', 'Qty', 'Rate', 'Value', 'Transporter'],
      ['not a date', 'A1', 'Party', 'B', 'x', 1, 1, ''],
    ],
  }]);
  const sheet = readWorkbook(buffer).sheets[0]!;
  const preview = previewSheet(conti, sheet);
  const result = convertSheet(conti, sheet, { index: 0, headerRow: preview.headerRow!, mapping: preview.mapping });
  assert.equal(result.records.length, 0);
  assert.equal(result.invalid[0]!.row, 2);
  assert.ok(result.invalid[0]!.messages.some((message) => message.includes('DATE')));
  assert.ok(result.invalid[0]!.messages.some((message) => message.includes('Qty')));
});

test('vertically merged party/date cells fill every row they span', () => {
  const buffer = workbookBuffer([{
    name: 'Sheet1',
    rows: [
      ['S.No', 'DATE', 'inv.no', 'PARTY NAME', 'Brand', 'Qty', 'Rate', 'Value', 'Transporter'],
      [1, '05.11.2026', 'X-9', 'Merged Party', 'Bottles', 10, 2, 20, 'T1'],
      [2, null, 'X-10', null, 'Labels', 5, 1, 5, 'T1'],
    ],
    merges: [{ s: { r: 1, c: 3 }, e: { r: 2, c: 3 } }, { s: { r: 1, c: 1 }, e: { r: 2, c: 1 } }],
  }]);
  const sheet = readWorkbook(buffer).sheets[0]!;
  const preview = previewSheet(conti, sheet);
  const result = convertSheet(conti, sheet, { index: 0, headerRow: preview.headerRow!, mapping: preview.mapping });
  assert.equal(result.records[1]!.values.party_name, 'Merged Party');
  assert.equal(result.records[1]!.values.entry_date, '2026-11-05');
});

test('.xls workbooks are read too', () => {
  const buffer = workbookBuffer([{ name: 'S', rows: [['DATE', 'PARTY NAME', 'Value'], ['01.01.2026', 'P', 5]] }], 'biff8');
  const sheet = readWorkbook(buffer).sheets[0]!;
  const preview = previewSheet(conti, sheet);
  assert.equal(preview.mapping.party_name, 1);
  assert.equal(convertSheet(conti, sheet, { index: 0, headerRow: 1, mapping: preview.mapping }).records.length, 1);
});

test('fingerprint ignores S.No and letter case; business key needs every key column', () => {
  const a = { s_no: 1, entry_date: '2026-10-01', invoice_no: 'INV-1', party_name: 'ABC', brand: 'Caps', qty: 1, rate: 2, value: 2, transporter: null };
  const b = { ...a, s_no: 9, party_name: 'abc ' };
  assert.equal(recordFingerprint(conti, a), recordFingerprint(conti, b));
  assert.notEqual(recordFingerprint(conti, a), recordFingerprint(conti, { ...a, qty: 3 }));
  assert.equal(businessKey(conti, a), '2026-10-01|inv-1|abc|caps');
  assert.equal(businessKey(conti, { ...a, invoice_no: null }), null);
});

test('AP statement section headings become brands', () => {
  assert.equal(cleanSectionHeading(' Hyd Blue Superior Whisky Stocks '), 'Hyd Blue Superior Whisky');
  assert.equal(cleanSectionHeading('Amber Horse Wisky Stock 01.04.2026 To 30.04.2026'), 'Amber Horse Wisky');
});

test('AP STOCK WORKING statement: headings, sizes, statement date and blank values', () => {
  const buffer = workbookBuffer([{
    name: "SSPL Oct'26",
    rows: [
      ['AMBER STOCK STATEMNT 01.10.2026 To 31.10.2026 (S/L SSPL)'],
      ['Hyd Blue Superior Whisky Stocks', null, null, null, null, null, null, null, null, null, null, null, null, 'Basic', 'GST', 'Freight', 'G.Total'],
      ['S.N', 'Item Description', 'UOM', 'OB 01.10.2026', ' Receipts', 'Total', 'Production in cases', 'Consumption', 'Wastage', 'Wastage %', 'Closing Stock as on 31.10.2026', 'Rate', 'Stock Value'],
      ['750ML', 'BOTTLES', 'Nos', 100, 50, 150, 10, 120, 1, 0.8, 29, 2, 58, 1.7, 0.3, 0, 2],
      [null, 'LABELS', 'Nos', 10, 0, 10, null, 0, 0, 0, 10, 0.5, null, 0.4, 0.1, null, 0.5],
      ['AMBER HORSE Whisky Stock 01.10.2026 To 31.10.2026'],
      ['180ML', 'CAPS', 'Nos', 5, 0, 5, null, 0, 0, 0, 5, 1, 5, 1, 0, 0, 1],
    ],
  }]);
  const sheet = readWorkbook(buffer).sheets[0]!;
  const preview = previewSheet(ap, sheet);
  assert.equal(preview.recognised, true);
  assert.equal(preview.sheetDate, '2026-10-31');
  const { records, invalid } = convertSheet(ap, sheet, {
    index: 0, headerRow: preview.headerRow!, mapping: preview.mapping, sheetDate: preview.sheetDate,
  });
  assert.equal(invalid.length, 0);
  assert.equal(records.length, 3);
  assert.equal(records[0]!.values.brand, 'Hyd Blue Superior Whisky');
  assert.equal(records[0]!.values.gross_rate, 2);
  assert.equal(records[1]!.values.size, '750ML');
  assert.equal(records[1]!.values.stock_value, null, 'a blank Stock Value stays blank so totals match the workbook');
  assert.equal(records[2]!.values.brand, 'AMBER HORSE Whisky');
  assert.equal(records[2]!.values.sheet_name, "SSPL Oct'26");
});

test('columns sharing a heading are both kept; a dated party called "Total …" is a record', () => {
  const buffer = workbookBuffer([{
    name: 'Sheet1',
    rows: [
      ['DATE', 'PARTY NAME', 'Value', 'Remarks', 'Remarks'],
      ['01.10.2026', 'Total Packaging Ltd', 5, 'first', 'second'],
      [null, 'Total', 5],
    ],
  }]);
  const sheet = readWorkbook(buffer).sheets[0]!;
  const result = convertSheet(conti, sheet, { index: 0, headerRow: 1, mapping: previewSheet(conti, sheet).mapping });
  assert.equal(result.records.length, 1);
  assert.equal(result.summaryRows, 1);
  assert.deepEqual(result.records[0]!.extra, { Remarks: 'first', 'Remarks (E)': 'second' });
});

test('a repeated header line inside a register sheet is skipped', () => {
  const buffer = workbookBuffer([{
    name: 'Sheet1',
    rows: [
      ['S.No', 'DATE', 'inv.no', 'PARTY NAME', 'Brand', 'Qty', 'Rate', 'Value', 'Transporter'],
      [1, '01.09.2026', 'A', 'P1', 'B1', 1, 1, 1, ''],
      ['S.No', 'DATE', 'inv.no', 'PARTY NAME', 'Brand', 'Qty', 'Rate', 'Value', 'Transporter'],
      [2, '01.10.2026', 'B', 'P2', 'B2', 2, 2, 4, ''],
      ['', '', '', '', '', 3, '', 5, ''],
    ],
  }]);
  const sheet = readWorkbook(buffer).sheets[0]!;
  const result = convertSheet(conti, sheet, { index: 0, headerRow: 1, mapping: previewSheet(conti, sheet).mapping });
  assert.equal(result.records.length, 2);
  assert.equal(result.invalid.length, 0);
  assert.equal(result.headingRows, 1);
  assert.equal(result.summaryRows, 1, 'an unlabelled totals line is a summary row');
});
