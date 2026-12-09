import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateSale, type PricedProduct } from '../../src/modules/sales/sales.calc.js';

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
