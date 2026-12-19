import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateSale, gstSummary, mrpViolations, planAdvanceUse, unitPriceWithTax, type PricedProduct } from '../../src/modules/sales/sales.calc.js';

const product = (id: string, price: number, tax: number, inclusive: boolean, cost = 0): PricedProduct => ({
  id, name: id, selling_price: price, cost_price: cost, tax_rate: tax, tax_inclusive: inclusive,
});

describe('calculateSale', () => {
  it('adds tax on top of tax-exclusive prices', () => {
    const t = calculateSale([{ productId: 'a', quantity: 3 }], new Map([['a', product('a', 100, 18, false)]]), 0);
    assert.equal(t.subtotal, 300);
    assert.equal(t.tax, 54);
    assert.equal(t.total, 354);
  });

  it('extracts tax from tax-inclusive prices (total stays the shelf price)', () => {
    const t = calculateSale([{ productId: 'a', quantity: 2 }], new Map([['a', product('a', 590, 18, true)]]), 0);
    assert.equal(t.total, 1180);
    assert.equal(t.tax, 180);
  });

  it('spreads a bill discount across lines and the parts add up exactly', () => {
    const products = new Map([['a', product('a', 333.33, 5, false)], ['b', product('b', 100, 18, false)], ['c', product('c', 49.99, 12, true)]]);
    const t = calculateSale([{ productId: 'a', quantity: 3 }, { productId: 'b', quantity: 7 }, { productId: 'c', quantity: 11 }], products, 123.45);
    assert.equal(t.discount, 123.45);
    const shared = t.lines.reduce((s, l) => s + l.discount, 0);
    assert.equal(Math.round(shared * 100) / 100, 123.45);
    const sumLines = Math.round(t.lines.reduce((s, l) => s + l.lineTotal, 0) * 100) / 100;
    assert.equal(t.total, sumLines);
  });

  it('never discounts more than the bill value', () => {
    const t = calculateSale([{ productId: 'a', quantity: 1 }], new Map([['a', product('a', 100, 18, false)]]), 500);
    assert.equal(t.discount, 100);
    assert.equal(t.total, 0);
  });

  it('records cost for margin reporting', () => {
    const t = calculateSale([{ productId: 'a', quantity: 4 }], new Map([['a', product('a', 100, 0, false, 62.5)]]), 0);
    assert.equal(t.cost, 250);
  });

  it('rejects an unknown product', () => {
    assert.throws(() => calculateSale([{ productId: 'x', quantity: 1 }], new Map(), 0), /Unknown product/);
  });
});

describe('MRP cap', () => {
  const withMrp = (price: number, tax: number, inclusive: boolean, mrp: number | null): PricedProduct => ({
    ...product('m', price, tax, inclusive), mrp,
  });

  it('adds GST to tax-exclusive prices before comparing with the MRP', () => {
    assert.equal(unitPriceWithTax(withMrp(100, 18, false, 110)), 118);
    assert.deepEqual(mrpViolations([withMrp(100, 18, false, 110)]).map((v) => [v.price, v.mrp]), [[118, 110]]);
  });

  it('accepts a tax-inclusive price at exactly the MRP', () => {
    assert.equal(mrpViolations([withMrp(520, 18, true, 520)]).length, 0);
  });

  it('accepts a tax-exclusive price whose GST-inclusive value is within the MRP (paise rounding)', () => {
    // 84.75 + 18% = 100.005 → 100.01 at paise precision, so an MRP of 100.01 is respected and 100.00 is not.
    assert.equal(mrpViolations([withMrp(84.75, 18, false, 100.01)]).length, 0);
    assert.equal(mrpViolations([withMrp(84.75, 18, false, 100)]).length, 1);
  });

  it('ignores products without an MRP', () => {
    assert.equal(mrpViolations([withMrp(999, 28, false, null), withMrp(999, 28, false, 0)]).length, 0);
  });
});

describe('planAdvanceUse', () => {
  const receipts = [{ id: 'a', amount: 300 }, { id: 'b', amount: 500 }];

  it('uses advances oldest first and splits the last one', () => {
    assert.deepEqual(planAdvanceUse(receipts, 800, 450), [
      { id: 'a', amount: 300, whole: true },
      { id: 'b', amount: 150, whole: false },
    ]);
  });

  it('never uses more than the net advance or the amount due', () => {
    assert.deepEqual(planAdvanceUse(receipts, 200, 450), [{ id: 'a', amount: 200, whole: false }]);
    assert.deepEqual(planAdvanceUse(receipts, 800, 100.555).map((p) => p.amount), [100.56]);
    assert.deepEqual(planAdvanceUse(receipts, 0, 450), []);
    assert.deepEqual(planAdvanceUse(receipts, 800, 0), []);
  });

  it('consumes every receipt whole when the invoice exceeds the advance', () => {
    assert.deepEqual(planAdvanceUse(receipts, 800, 1000).map((p) => p.whole), [true, true]);
  });
});

describe('gstSummary', () => {
  it('groups by rate and splits tax into equal CGST and SGST halves', () => {
    const s = gstSummary([
      { tax_rate: 18, tax_amount: 54, line_total: 354 },
      { tax_rate: 18, tax_amount: 18, line_total: 118 },
      { tax_rate: 5, tax_amount: 5, line_total: 105 },
    ]);
    assert.deepEqual(s.rows, [
      { rate: 5, taxable: 100, cgst: 2.5, sgst: 2.5, tax: 5, total: 105 },
      { rate: 18, taxable: 400, cgst: 36, sgst: 36, tax: 72, total: 472 },
    ]);
    assert.equal(s.taxable, 500);
    assert.equal(s.tax, 77);
    assert.equal(s.total, 577);
  });

  it('keeps the halves summing to the charged tax when it has an odd paisa', () => {
    const [row] = gstSummary([{ tax_rate: 28, tax_amount: 10.01, line_total: 45.76 }]).rows;
    assert.equal(row!.cgst, 5);
    assert.equal(row!.sgst, 5.01);
    assert.equal(row!.taxable, 35.75);
  });

  it('handles zero-rated lines', () => {
    const s = gstSummary([{ tax_rate: 0, tax_amount: 0, line_total: 250 }]);
    assert.deepEqual(s.rows, [{ rate: 0, taxable: 250, cgst: 0, sgst: 0, tax: 0, total: 250 }]);
  });
});
