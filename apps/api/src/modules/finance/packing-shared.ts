import { queryOne } from '../../db/pool.js';
import { conflict, notFound } from '../../lib/errors.js';

export async function assertPeriodEditable(periodId: string) {
  const p = await queryOne<{ status: string }>(`select status from finance_material_stock_periods where id = $1`, [periodId]);
  if (!p) throw notFound('Statement period not found');
  if (p.status === 'locked' || p.status === 'approved') {
    throw conflict('This statement is locked or approved and cannot be changed.');
  }
}