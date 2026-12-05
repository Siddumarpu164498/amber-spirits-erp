import type { PoolClient } from '../db/pool.js'
import { queryOne } from '../db/pool.js';
import { businessToday } from '../lib/dates.js';
import { AppError } from '../lib/errors.js';
import { notifyAdminsAndBranch } from './notification.service.js';

export type MovementType =
  | 'opening' | 'purchase' | 'sale' | 'sale_return' | 'sale_void' | 'purchase_return' | 'adjustment'
  | 'damage' | 'expiry' | 'transfer_in' | 'transfer_out' | 'import';

export interface StockChange {
  branchId: string;
  productId: string;
  /** Signed, non-zero quantity. */
  change: number;
  type: MovementType;
  userId: string | null;
  referenceType?: string;
  referenceId?: string | null;
  notes?: string | null;
  unitCost?: number | null;
}

export interface StockResult {
  branchId: string;
  productId: string;
  productName: string;
  before: number;
  after: number;
  reorderLevel: number;
  movementId: number;
}

/**
 * Applies one stock change inside the caller's transaction: locks the inventory row, rejects
 * negative stock, updates the balance and appends an immutable `stock_movements` entry.
 */
export async function applyStockChange(client: PoolClient, change: StockChange): Promise<StockResult> {
  if (!Number.isInteger(change.change) || change.change === 0) {
    throw new AppError(422, 'Stock quantity must be a non-zero whole number', 'INVALID_QUANTITY');
  }
  if (change.change > 0) {
    await client.query(
      `insert into branch_inventory (branch_id, product_id) values ($1, $2) on conflict (branch_id, product_id) do nothing`,
      [change.branchId, change.productId],
    );
  }
  const row = await queryOne<{ id: string; quantity: number; reorder_level: number; name: string }>(
    `select bi.id, bi.quantity, bi.reorder_level, p.name
       from branch_inventory bi join products p on p.id = bi.product_id
      where bi.branch_id = $1 and bi.product_id = $2
      for update of bi`,
    [change.branchId, change.productId],
    client,
  );
  if (!row) {
    const product = await queryOne<{ name: string }>(`select name from products where id = $1`, [change.productId], client);
    throw new AppError(409, `${product?.name ?? 'This product'} is not stocked at this branch`, 'INSUFFICIENT_STOCK', {
      product_id: change.productId, available: 0,
    });
  }
  const after = row.quantity + change.change;
  if (after < 0) {
    throw new AppError(409, `Insufficient stock for ${row.name}: only ${row.quantity} available`, 'INSUFFICIENT_STOCK', {
      product_id: change.productId, available: row.quantity,
    });
  }

  await client.query(`update branch_inventory set quantity = $2 where id = $1`, [row.id, after]);
  const movement = await queryOne<{ id: string }>(
    `insert into stock_movements (branch_id, product_id, movement_type, quantity_change, balance_after,
                                  reference_type, reference_id, notes, created_by, unit_cost)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
    [
      change.branchId, change.productId, change.type, change.change, after, change.referenceType ?? null,
      change.referenceId ?? null, change.notes ?? null, change.userId, change.unitCost ?? null,
    ],
    client,
  );
  if (!movement) throw new Error('Stock movement insert failed');

  return {
    branchId: change.branchId, productId: change.productId, productName: row.name,
    before: row.quantity, after, reorderLevel: row.reorder_level, movementId: Number(movement.id),
  };
}

/** Applies several changes in a deterministic order (avoids deadlocks between concurrent transactions). */
export async function applyStockChanges(client: PoolClient, changes: StockChange[]): Promise<StockResult[]> {
  const ordered = [...changes].sort((a, b) =>
    a.branchId === b.branchId ? a.productId.localeCompare(b.productId) : a.branchId.localeCompare(b.branchId),
  );
  const results: StockResult[] = [];
  for (const change of ordered) results.push(await applyStockChange(client, change));
  await alertOnLowStock(client, results);
  return results;
}

async function upsertStockAlert(
  client: PoolClient,
  result: StockResult,
  alertType: 'low_stock' | 'out_of_stock',
) {
  const dedupeKey = `${alertType}:${result.branchId}:${result.productId}`;
  await client.query(
    `insert into stock_alerts (branch_id, product_id, alert_type, quantity, reorder_level, status, dedupe_key)
     values ($1, $2, $3, $4, $5, 'open', $6)
     on conflict (dedupe_key) do update set
       quantity = excluded.quantity,
       reorder_level = excluded.reorder_level,
       status = 'open',
       resolved_at = null,
       acknowledged_by = null,
       created_at = case when stock_alerts.status = 'open' then stock_alerts.created_at else now() end`,
    [result.branchId, result.productId, alertType, result.after, result.reorderLevel, dedupeKey],
  );
}

async function resolveStockAlerts(client: PoolClient, branchId: string, productId: string, alertTypes?: string[]) {
  await client.query(
    `update stock_alerts
        set status = 'resolved', resolved_at = now()
      where branch_id = $1 and product_id = $2
        and status in ('open', 'acknowledged')
        and ($3::text[] is null or alert_type = any($3))`,
    [branchId, productId, alertTypes ?? null],
  );
}

/** Sends low-stock / out-of-stock alerts when a change crosses the reorder threshold. */
export async function alertOnLowStock(client: PoolClient, results: StockResult[]) {
  const today = businessToday();
  for (const result of results) {
    if (result.after === 0) {
      await upsertStockAlert(client, result, 'out_of_stock');
      await resolveStockAlerts(client, result.branchId, result.productId, ['low_stock']);
      if (result.after < result.before) {
        const branch = await queryOne<{ name: string }>(`select name from branches where id = $1`, [result.branchId], client);
        await notifyAdminsAndBranch({
          type: 'error',
          title: 'Out of stock',
          message: `${result.productName} is out of stock at ${branch?.name ?? 'a branch'}.`,
          link: `/inventory?product=${result.productId}`,
          branchId: result.branchId,
          dedupeKey: `out_of_stock:${result.branchId}:${result.productId}:${today}`,
        }, { roles: ['stock_manager'] }, client);
      }
      continue;
    }

    if (result.reorderLevel > 0 && result.after <= result.reorderLevel) {
      await upsertStockAlert(client, result, 'low_stock');
      await resolveStockAlerts(client, result.branchId, result.productId, ['out_of_stock']);
      if (result.after < result.before && result.before > result.reorderLevel) {
        const branch = await queryOne<{ name: string }>(`select name from branches where id = $1`, [result.branchId], client);
        await notifyAdminsAndBranch({
          type: 'warning',
          title: 'Low stock',
          message: `${result.productName} at ${branch?.name ?? 'a branch'} is down to ${result.after} (reorder level ${result.reorderLevel}).`,
          link: `/inventory?product=${result.productId}`,
          branchId: result.branchId,
          dedupeKey: `low_stock:${result.branchId}:${result.productId}:${today}`,
        }, { roles: ['stock_manager'] }, client);
      }
      continue;
    }

    // Stock recovered above reorder (or out-of-stock cleared when reorder is 0).
    if (result.after > result.reorderLevel) {
      await resolveStockAlerts(client, result.branchId, result.productId);
    }
  }
}
