import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import { parseContiWorkbook, parseSheetPeriod } from '../../src/modules/finance/packing-conti/packing-conti-parser.js';

test('parseSheetPeriod detects month formats', () => {
  assert.deepEqual(parseSheetPeriod("Aug'26"), { year: 2026, month: 8 });
  assert.deepEqual(parseSheetPeriod('APRIL'), { year: 2026, month: 4 });
  assert.deepEqual(parseSheetPeriod('MAY'), { year: 2026, month: 5 });
  assert.equal(parseSheetPeriod('Sheet1'), null);
});

test('parseContiWorkbook reads Conti file when present', async () => {
  const path = 'C:/Users/vasanth/Downloads/Raw & Packing Material Report (Conti).xlsx';
  if (!existsSync(path)) {
    console.log('skip: Conti xlsx not on disk');
    return;
  }
  const preview = await parseContiWorkbook(readFileSync(path), 'Conti.xlsx');
  assert.ok(preview.worksheetCount >= 5);
  assert.ok(preview.validSheets.length >= 4);
  assert.ok(preview.totalRecords > 50);
  const april = preview.validSheets.find((s) => s.sheetName === 'APRIL');
  assert.ok(april);
  assert.equal(april!.reportingMonth, 4);
  assert.ok(april!.lines.some((l) => l.itemName.toLowerCase().includes('bottle')));

  const october = preview.validSheets.find((s) => s.sheetName === 'Sheet1');
  assert.ok(october, 'Sheet1 (October) sheet');
  assert.equal(october!.reportingMonth, 10);
  assert.equal(october!.reportingYear, 2026);
  assert.ok(october!.productionLines.length >= 1, 'production/dispatch section');
  const withStock = october!.lines.find((l) => l.stock_in_cases != null);
  assert.ok(withStock, 'stock in cases parsed for October rows');
});