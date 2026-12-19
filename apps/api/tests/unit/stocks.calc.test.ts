import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GSTIN_PATTERN, closingBalance, consumption, financialYear, isLowStock, perCaseFor, planLine, purchaseOrderTotals, reorderQuantity,
} from '../../src/modules/stocks/stocks.calc.js';

describe('financialYear', () => {
  it('starts on 1 April', () => {
    assert.equal(financialYear('2026-04-01'), '2026-27');
    assert.equal(financialYear('2027-03-31'), '2026-27');
    assert.equal(financialYear('2027-04-01'), '2027-28');
    assert.equal(financialYear('2026-01-15'), '2025-26');
  });
  it('rolls the two-digit suffix over the century', () => {
    assert.equal(financialYear('2099-06-01'), '2099-00');
  });
});

describe('purchaseOrderTotals', () => {
  it('matches the supplied PO ASPL/PO/2026-27/069', () => {
    const t = purchaseOrderTotals([{ quantity: 60000, rate: 0.57 }, { quantity: 500000, rate: 0.2 }], 18);
    assert.deepEqual(t.lines, [34200, 100000]);
    assert.equal(t.subtotal, 134200);
    assert.equal(t.gst, 24156);
    assert.equal(t.net, 158356);
  });
  it('rounds every figure to paise', () => {
    const t = purchaseOrderTotals([{ quantity: 3, rate: 0.335 }, { quantity: 7, rate: 1.005 }], 18);
    assert.equal(t.lines[0], 1.01);
    assert.equal(t.lines[1], 7.04);
    assert.equal(t.subtotal, 8.05);
    assert.equal(t.gst, 1.45);
    assert.equal(t.net, 9.5);
  });
  it('handles a zero GST rate and no tax', () => {
    const t = purchaseOrderTotals([{ quantity: 10, rate: 2.5 }], 0);
    assert.equal(t.gst, 0);
    assert.equal(t.net, 25);
  });
  it('net always equals taxable value plus GST', () => {
    for (const [q, r, g] of [[1234, 0.987, 18], [99999, 3.215, 12], [5, 18.5, 5]] as const) {
      const t = purchaseOrderTotals([{ quantity: q, rate: r }], g);
      assert.equal(t.net, Math.round((t.subtotal + t.gst) * 100) / 100);
    }
  });
});

describe('stock ledger', () => {
  it('closing = opening + receipts − utilised − wastage', () => {
    assert.equal(closingBalance({ opening_balance: 1206902, receipts: 0, utilised: 31392, wastage: 1067 }), 1174443);
  });
  it('does not accumulate floating point noise', () => {
    assert.equal(closingBalance({ opening_balance: 0.1, receipts: 0.2, utilised: 0, wastage: 0 }), 0.3);
  });
});

describe('production consumption', () => {
  it('uses bottles for bottles/caps/labels and cases for cartons', () => {
    assert.equal(consumption('Bottles', 'N', 100), 4800);
    assert.equal(consumption('Caps', 'Q', 10), 120);
    assert.equal(consumption('CC Boxes', 'N', 100), 100);
    assert.equal(consumption('Monocartons', 'P', 5), 120);
  });
  it('bottles per case follow the size', () => {
    assert.equal(perCaseFor('Bottles', 'D'), 96);
    assert.equal(perCaseFor('CC Boxes', 'D'), 1);
  });
});

describe('low stock', () => {
  it('uses separate thresholds for cartons and other materials', () => {
    assert.equal(isLowStock('Caps', 24999), true);
    assert.equal(isLowStock('Caps', 25000), false);
    assert.equal(isLowStock('CC Boxes', 1999), true);
    assert.equal(isLowStock('CC Boxes', 2000), false);
    assert.equal(reorderQuantity('CC Boxes'), 3000);
    assert.equal(reorderQuantity('Labels'), 50000);
  });
});

describe('planLine', () => {
  const sup = (id: string) => ({ id, hsn_code: null, payment_terms: '30days' });
  const byCode = new Map([['Silver Prints', sup('sp')], ['Alutop', sup('al')], ['HSIL', sup('hs')]]);
  it('routes labels, caps and glass bottles to their suppliers', () => {
    assert.equal(planLine({ material_type: 'Front Labels', container_type: 'PET', size_ml: 750 }, byCode, undefined).supplier?.id, 'sp');
    assert.equal(planLine({ material_type: 'Caps', container_type: 'PET', size_ml: 180 }, byCode, undefined).supplier?.id, 'al');
    assert.equal(planLine({ material_type: 'Bottles', container_type: 'GLASS', size_ml: 750 }, byCode, undefined).supplier?.id, 'hs');
  });
  it('falls back when the preferred supplier is missing', () => {
    const r = planLine({ material_type: 'CC Boxes', container_type: 'PET', size_ml: 180 }, byCode, sup('fb'));
    assert.equal(r.supplier?.id, 'fb');
  });
});

describe('round2', async () => {
  const { round2 } = await import('../../src/lib/money.js');
  it('rounds half away from zero without float noise', () => {
    assert.equal(round2(1.005), 1.01);
    assert.equal(round2(7 * 1.005), 7.04);
    assert.equal(round2(0.1 + 0.2), 0.3);
    assert.equal(round2(-1.005), -1.01);
    assert.equal(round2(2.675), 2.68);
    assert.equal(round2(1234567.895), 1234567.9);
    assert.equal(round2(0), 0);
  });
  it('is stable for already-rounded amounts', () => {
    for (const v of [0.01, 99.99, 158356, 24156.0, 1e7 + 0.05]) assert.equal(round2(v), v);
  });
});

describe('GSTIN_PATTERN', () => {
  it('accepts real GSTINs and rejects malformed ones', () => {
    for (const g of ['37AAQCA0950J1ZF', '36AAQCA0950J1ZH', '29ADXPV1904E1Z2']) assert.ok(GSTIN_PATTERN.test(g), g);
    for (const g of ['NOTAGSTIN', '37AAQCA0950J1Z', '37aaqca0950j1zf', '37AAQCA0950J1XF', '']) assert.ok(!GSTIN_PATTERN.test(g), g);
  });
});

describe('closingBalance guard', () => {
  it('goes negative when usage exceeds stock (rejected by the API)', () => {
    assert.ok(closingBalance({ opening_balance: 10, receipts: 5, utilised: 14, wastage: 2 }) < 0);
    assert.equal(closingBalance({ opening_balance: 10, receipts: 5, utilised: 14, wastage: 1 }), 0);
  });
});
