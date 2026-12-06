import type { PoolClient } from '../../../db/pool.js';
import { query, queryOne } from '../../../db/pool.js';
import { conflict } from '../../../lib/errors.js';
import { round2 } from '../../../lib/paging.js';
import { fail, markDuplicate, notInFuture, num, str, usable, type Importer, type WorkRow } from '../excel.importer-kit.js';

/**
 * Bottling batches (bottling_batches). Mirrors POST /batches: unit / brand / size must exist and be active,
 * bottling date not in the future, bottles per case defaults from the pack size, wastage % is computed,
 * and an empty batch number is auto-numbered like the route (BT-<unit>-<YYMM>-0001). New batches start
 * in progress with QC pending. Existing batches are never overwritten (duplicates are skipped).
 */

const BATCH_NUMBER = /^[A-Z0-9][A-Z0-9/_.-]*$/;

/** Same as DEFAULT_BOTTLES_PER_CASE_SQL in batches.routes.ts (Q ×12, P ×24, N ×48, D ×96). */
function defaultBottlesPerCase(code: string, volumeMl: number) {
  switch (code) {
    case 'Q': return 12;
    case 'P': return 24;
    case 'N': return 48;
    case 'D': return 96;
    default: return volumeMl > 0 ? Math.max(1, Math.round(9000 / volumeMl)) : 1;
  }
}

/** Same as wastagePercent() in batches.routes.ts. */
function wastagePercent(casesProduced: number, bottlesPerCase: number, looseBottles: number, rejectedBottles: number) {
  const total = casesProduced * bottlesPerCase + looseBottles + rejectedBottles;
  if (total <= 0) return 0;
  return round2((rejectedBottles / total) * 100);
}

/** Same algorithm as nextBatchNumber() in batches.routes.ts. */
async function nextBatchNumber(client: PoolClient, unitCode: string, bottlingDate: string) {
  const code = unitCode.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'UNT';
  const prefix = `BT-${code}-${bottlingDate.slice(2, 4)}${bottlingDate.slice(5, 7)}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const row = await queryOne<{ last_value: number }>(
      `insert into bottling_batch_sequences (prefix, last_value) values ($1, 1)
       on conflict (prefix) do update set last_value = bottling_batch_sequences.last_value + 1
       returning last_value`,
      [prefix],
      client,
    );
    const candidate = `${prefix}-${String(row?.last_value ?? 1).padStart(4, '0')}`;
    const taken = await queryOne(`select 1 from bottling_batches where upper(batch_number) = $1`, [candidate], client);
    if (!taken) return candidate;
  }
  throw conflict('Could not allocate a batch number — enter one manually');
}

const SHIFT_OPTIONS: Record<string, string> = {
  morning: 'morning', m: 'morning', first: 'morning', afternoon: 'afternoon', a: 'afternoon', second: 'afternoon', night: 'night', n: 'night', third: 'night',
};

/** Fingerprint of an auto-numbered batch, used to detect re-imports of the same bottling run. */
const runKey = (row: WorkRow) => [row.meta.unitId, row.meta.brandId, row.meta.sizeCode, str(row, 'bottling_date'),
  (str(row, 'line_name') ?? '').toLowerCase(), str(row, 'shift') ?? '', num(row, 'cases_produced') ?? 0, num(row, 'loose_bottles') ?? 0,
  num(row, 'rejected_bottles') ?? 0].join('|');

export const batchesImporter: Importer = {
  type: 'batches',
  label: 'Bottling batches',
  description: 'Bottling runs per production unit. Empty batch numbers are generated automatically; batches start in progress with QC pending. Batch numbers that already exist are skipped.',
  branchRequired: false,
  supportsUpdate: false,
  fields: [
    { key: 'batch_number', label: 'Batch number', type: 'text', aliases: ['batch', 'batch no', 'lot', 'lot number'], maxLength: 40, help: 'Leave empty to number automatically' },
    { key: 'unit', label: 'Unit', type: 'text', required: true, aliases: ['production unit', 'plant', 'unit name', 'unit code'], maxLength: 100, help: 'Production unit name or code' },
    { key: 'brand', label: 'Brand', type: 'text', required: true, aliases: ['brand name', 'brand code'], maxLength: 100, help: 'Units brand name or short code' },
    { key: 'size', label: 'Pack size', type: 'text', required: true, aliases: ['size', 'size code', 'pack', 'ml', 'bottle size'], maxLength: 20, help: 'Q, P, N, D or the bottle size in ml (750, 375, 180, 90)' },
    { key: 'bottling_date', label: 'Bottling date', type: 'date', required: true, aliases: ['date', 'bottled on', 'production date'] },
    { key: 'line_name', label: 'Line', type: 'text', aliases: ['line', 'bottling line', 'line name'], maxLength: 60 },
    { key: 'shift', label: 'Shift', type: 'enum', options: SHIFT_OPTIONS, help: 'morning, afternoon or night' },
    { key: 'blend_reference', label: 'Blend reference', type: 'text', aliases: ['blend', 'blend ref', 'vat', 'tank'], maxLength: 100 },
    { key: 'strength_percent', label: 'Strength %', type: 'number', min: 0, max: 100, aliases: ['strength', 'abv', 'alcohol %'] },
    { key: 'planned_cases', label: 'Planned cases', type: 'integer', min: 0, max: 9_999_999, aliases: ['planned', 'plan cases'] },
    { key: 'bottles_per_case', label: 'Bottles per case', type: 'integer', min: 1, max: 1000, aliases: ['bottles/case', 'case size'], help: 'Defaults from the pack size (Q 12, P 24, N 48, D 96)' },
    { key: 'cases_produced', label: 'Cases produced', type: 'integer', min: 0, max: 9_999_999, aliases: ['cases', 'produced', 'good cases'], help: 'Defaults to 0' },
    { key: 'loose_bottles', label: 'Loose bottles', type: 'integer', min: 0, max: 9_999_999, aliases: ['loose'] },
    { key: 'rejected_bottles', label: 'Rejected bottles', type: 'integer', min: 0, max: 9_999_999, aliases: ['rejected', 'rejects', 'breakage'] },
    { key: 'notes', label: 'Notes', type: 'text', aliases: ['remarks'], maxLength: 2000 },
  ],
  async check(_ctx, rows) {
    const [units, brands, sizes] = await Promise.all([
      query<{ id: string; name: string; code: string; is_active: boolean }>(`select id, name, code, is_active from units_branches`),
      query<{ id: string; name: string; short_code: string; is_active: boolean }>(`select id, name, short_code, is_active from units_brands`),
      query<{ code: string; name: string; volume_ml: number }>(`select code, name, volume_ml from units_sizes`),
    ]);
    const numberSeen = new Map<string, number>();
    for (const row of rows) {
      notInFuture(row, 'bottling_date', 'Bottling date');
      const batchNumber = str(row, 'batch_number')?.toUpperCase() ?? null;
      row.values.batch_number = batchNumber;
      if (batchNumber) {
        if (batchNumber.length < 3) fail(row, 'Batch number must be at least 3 characters');
        else if (!BATCH_NUMBER.test(batchNumber)) fail(row, `Batch number "${batchNumber}" may only use letters, digits, - / _ or .`);
        if (numberSeen.has(batchNumber)) fail(row, `Same batch number as row ${numberSeen.get(batchNumber)}`);
        else numberSeen.set(batchNumber, row.rowNumber);
      }

      const unitValue = str(row, 'unit')?.toLowerCase();
      if (unitValue) {
        const unit = units.find((u) => u.code.toLowerCase() === unitValue) ?? units.find((u) => u.name.toLowerCase() === unitValue);
        if (!unit) fail(row, `No production unit with name or code "${str(row, 'unit')}"`);
        else if (!unit.is_active) fail(row, `Production unit "${unit.name}" is inactive`);
        else { row.meta.unitId = unit.id; row.meta.unitCode = unit.code; }
      }
      const brandValue = str(row, 'brand')?.toLowerCase();
      if (brandValue) {
        const brand = brands.find((b) => b.short_code.toLowerCase() === brandValue) ?? brands.find((b) => b.name.toLowerCase() === brandValue);
        if (!brand) fail(row, `No brand with name or short code "${str(row, 'brand')}"`);
        else if (!brand.is_active) fail(row, `Brand "${brand.name}" is inactive`);
        else row.meta.brandId = brand.id;
      }
      const sizeValue = str(row, 'size')?.trim().toLowerCase();
      if (sizeValue) {
        const ml = /^(\d+)\s*(ml)?$/.exec(sizeValue);
        const size = ml
          ? sizes.find((s) => s.volume_ml === Number(ml[1]))
          : sizes.find((s) => s.code.toLowerCase() === sizeValue) ?? sizes.find((s) => s.name.toLowerCase() === sizeValue);
        if (!size) fail(row, `Pack size "${str(row, 'size')}" is not valid (use ${sizes.map((s) => `${s.code} / ${s.volume_ml}`).join(', ')})`);
        else {
          row.meta.sizeCode = size.code;
          row.meta.bottlesPerCase = num(row, 'bottles_per_case') ?? defaultBottlesPerCase(size.code, size.volume_ml);
        }
      }
    }

    const numbers = [...numberSeen.keys()];
    const autoRows = rows.filter((r) => usable(r) && !str(r, 'batch_number'));
    const [taken, sameRuns] = await Promise.all([
      numbers.length
        ? query<{ number: string }>(`select upper(batch_number) as number from bottling_batches where upper(batch_number) = any($1)`, [numbers])
        : Promise.resolve([]),
      autoRows.length
        ? query<{ batch_number: string; unit_id: string; brand_id: string; size_code: string; bottling_date: string; line_name: string | null;
          shift: string | null; cases_produced: number; loose_bottles: number; rejected_bottles: number }>(
          `select batch_number, unit_id, brand_id, size_code, bottling_date, line_name, shift, cases_produced, loose_bottles, rejected_bottles
             from bottling_batches where status <> 'cancelled' and bottling_date = any($1::date[])`,
          [[...new Set(autoRows.map((r) => str(r, 'bottling_date')))]],
        )
        : Promise.resolve([]),
    ]);
    const takenSet = new Set(taken.map((t) => t.number));
    const runSeen = new Map<string, number>();
    for (const row of rows) {
      const batchNumber = str(row, 'batch_number');
      if (batchNumber) {
        if (takenSet.has(batchNumber)) markDuplicate(row, `Batch ${batchNumber} already exists; it will be skipped`);
        continue;
      }
      if (!usable(row)) continue;
      // Without a batch number, the same unit/brand/size/date/line/shift/quantities is treated as the same run.
      const key = runKey(row);
      if (runSeen.has(key)) { fail(row, `Same bottling run as row ${runSeen.get(key)}; give each batch a batch number`); continue; }
      runSeen.set(key, row.rowNumber);
      const match = sameRuns.find((b) => [b.unit_id, b.brand_id, b.size_code, b.bottling_date, (b.line_name ?? '').toLowerCase(), b.shift ?? '',
        b.cases_produced, b.loose_bottles, b.rejected_bottles].join('|') === key);
      if (match) markDuplicate(row, `Looks like batch ${match.batch_number} (same unit, brand, size, date, line, shift and quantities); it will be skipped`);
    }
  },
  async run(client, ctx, rows) {
    const row = rows[0]!;
    const casesProduced = num(row, 'cases_produced') ?? 0;
    const loose = num(row, 'loose_bottles') ?? 0;
    const rejected = num(row, 'rejected_bottles') ?? 0;
    const bottlesPerCase = row.meta.bottlesPerCase as number;
    const bottlingDate = str(row, 'bottling_date')!;
    let batchNumber = str(row, 'batch_number');
    if (batchNumber) {
      const taken = await queryOne(`select 1 from bottling_batches where upper(batch_number) = upper($1)`, [batchNumber], client);
      if (taken) throw conflict(`Batch number ${batchNumber} was used after validation; re-validate the file`);
    } else {
      batchNumber = await nextBatchNumber(client, row.meta.unitCode as string, bottlingDate);
    }
    try {
      const inserted = await queryOne<{ id: string }>(
        `insert into bottling_batches (batch_number, unit_id, brand_id, size_code, bottling_date, line_name, shift, blend_reference,
                strength_percent, planned_cases, bottles_per_case, cases_produced, loose_bottles, rejected_bottles, wastage_percent,
                notes, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
        [batchNumber, row.meta.unitId, row.meta.brandId, row.meta.sizeCode, bottlingDate, str(row, 'line_name'), str(row, 'shift'),
          str(row, 'blend_reference'), num(row, 'strength_percent'), num(row, 'planned_cases'), bottlesPerCase, casesProduced, loose, rejected,
          wastagePercent(casesProduced, bottlesPerCase, loose, rejected), str(row, 'notes'), ctx.userId],
        client,
      );
      return { entityId: inserted!.id, status: 'imported' };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw conflict(`Batch number ${batchNumber} is already used; re-validate the file`);
      throw error;
    }
  },
};
