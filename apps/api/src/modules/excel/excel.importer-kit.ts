/**
 * Shared building blocks for Excel importers (types + row helpers).
 * Kept separate from excel.importers.ts so importers in their own files can use them
 * without a circular import.
 */
import type { PoolClient } from '../../db/pool.js';
import { businessToday } from '../../lib/dates.js';
import type { AuthContext } from '../../types/auth.js';
import type { FieldDef, MappedValues } from './excel.parse.js';

export interface ImportOptions {
  /** Sales: deduct branch stock for imported bills. */
  update_stock?: boolean;
  /** Purchases: record and verify the goods receipt so stock increases immediately. */
  receive_and_verify?: boolean;
  /** Expenses: import as pending (needs approval) or approved. */
  expense_status?: 'pending' | 'approved';
}

export interface ImportContext {
  branchId: string | null;
  userId: string;
  importId: string;
  options: ImportOptions;
  auth: AuthContext;
}

export interface WorkRow {
  rowNumber: number;
  values: MappedValues;
  errors: string[];
  status: 'valid' | 'invalid' | 'duplicate';
  /** Explains why a row is a duplicate and what importing it with "update" would change. */
  note?: string | null;
  meta: Record<string, unknown>;
}

export interface Importer {
  type: string;
  label: string;
  description: string;
  fields: FieldDef[];
  branchRequired: boolean;
  /** Whether duplicates can overwrite existing records (always behind explicit confirmation). */
  supportsUpdate: boolean;
  /** Rows sharing a key are validated and imported together (e.g. lines of one invoice). */
  groupKey?: (row: WorkRow) => string;
  check(ctx: ImportContext, rows: WorkRow[]): Promise<void>;
  run(client: PoolClient, ctx: ImportContext, rows: WorkRow[], mode: 'insert' | 'update'): Promise<{ entityId: string; status: 'imported' | 'updated' }>;
}

export const str = (row: WorkRow, key: string) => (row.values[key] == null ? null : String(row.values[key]));

export const num = (row: WorkRow, key: string) => (row.values[key] == null ? null : Number(row.values[key]));

export const usable = (row: WorkRow) => row.status === 'valid' && row.errors.length === 0;

export const fail = (row: WorkRow, message: string) => { row.errors.push(message); row.status = 'invalid'; };

export const markDuplicate = (row: WorkRow, note: string) => { if (usable(row)) { row.status = 'duplicate'; row.note = note; } };

export const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function notInFuture(row: WorkRow, key: string, label: string) {
  const value = str(row, key);
  if (value && value > businessToday()) fail(row, `${label} cannot be in the future`);
}

export const METHOD_OPTIONS: Record<string, string> = {
  cash: 'cash', card: 'card', credit_card: 'card', debit_card: 'card', upi: 'upi', gpay: 'upi', phonepe: 'upi', paytm: 'upi',
  bank_transfer: 'bank_transfer', neft: 'bank_transfer', rtgs: 'bank_transfer', imps: 'bank_transfer', bank: 'bank_transfer', other: 'other',
};
