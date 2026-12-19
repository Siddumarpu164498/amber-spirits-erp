import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { closingStock, hasAtMostTwoDecimals, lineValue, round2, wastagePercent } from '../../src/modules/finance/finance.calc.js';

describe('round2', () => {
  it('rounds half-paise up, including binary edge cases', () => {
    assert.equal(round2(1.005), 1.01);
    assert.equal(round2(2.675), 2.68);
    assert.equal(round2(-1.234), -1.23);
  });
});

describe('hasAtMostTwoDecimals', () => {
  it('accepts whole rupees and paise', () => {
    for (const v of [0, 1, 10.5, 1500.25, 0.01, 99_999_999.99, 0.1 + 0.2]) assert.equal(hasAtMostTwoDecimals(v), true, String(v));
  });
  it('rejects fractions of a paisa and non-numbers', () => {
    for (const v of [10.555, 0.001, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(hasAtMostTwoDecimals(v), false, String(v));
  });
});

describe('wastagePercent', () => {
  it('divides wastage by consumption (confirmed rule)', () => {
    assert.equal(wastagePercent('consumption', { wastage_qty: 25, consumed_qty: 1000, production_qty: 5000 }), 2.5);
  });
  it('divides wastage by production when that rule is chosen', () => {
    assert.equal(wastagePercent('production', { wastage_qty: 25, consumed_qty: 1000, production_qty: 5000 }), 0.5);
  });
  it('rounds to two decimals', () => {
    assert.equal(wastagePercent('consumption', { wastage_qty: 1, consumed_qty: 3 }), 33.33);
  });
  it('is null without wastage or with a zero / missing denominator', () => {
    assert.equal(wastagePercent('consumption', { wastage_qty: null, consumed_qty: 100 }), null);
    assert.equal(wastagePercent('consumption', { wastage_qty: 5, consumed_qty: 0 }), null);
    assert.equal(wastagePercent('production', { wastage_qty: 5, consumed_qty: 100 }), null);
  });
  it('treats zero wastage as 0 %', () => {
    assert.equal(wastagePercent('consumption', { wastage_qty: 0, consumed_qty: 100 }), 0);
  });
});

describe('closingStock', () => {
  const line = { opening_stock: 1000, received_qty: 500, consumed_qty: 900, wastage_qty: 20, transfer_qty: 80 };
  it('total − consumption − wastage − transfer when transfer is outward', () => {
    assert.equal(closingStock('with_transfer', line), 500);
  });
  it('ignores transfer when the rule says so', () => {
    assert.equal(closingStock('without_transfer', line), 580);
  });
  it('uses the entered total quantity over opening + received', () => {
    assert.equal(closingStock('without_transfer', { ...line, total_qty: 1600 }), 680);
  });
  it('treats missing movements as zero but needs some stock figure', () => {
    assert.equal(closingStock('with_transfer', { opening_stock: 10 }), 10);
    assert.equal(closingStock('with_transfer', { consumed_qty: 5 }), null);
  });
  it('keeps fractional quantities to 4 decimals', () => {
    assert.equal(closingStock('without_transfer', { opening_stock: 10.12345, consumed_qty: 0.1 }), 10.0235);
  });
});

describe('lineValue', () => {
  it('multiplies quantity by rate', () => {
    assert.equal(lineValue(4, 67.7), 270.8);
    assert.equal(lineValue(0.75, 12.3456), 9.2592);
  });
  it('is null unless both quantity and rate are present', () => {
    assert.equal(lineValue(null, 10), null);
    assert.equal(lineValue(3, undefined), null);
  });
  it('allows a zero quantity or rate', () => {
    assert.equal(lineValue(0, 10), 0);
  });
});
