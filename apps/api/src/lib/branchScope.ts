import { z } from 'zod';
import type { AuthContext } from '../types/auth.js';
import { forbidden } from './errors.js';
import { parse } from './validation.js';

const branchQuerySchema = z.preprocess(
  (value) => (value === '' || value === 'all' ? undefined : value),
  z.guid('Invalid branch').optional(),
);

export function canAccessBranch(auth: AuthContext, branchId: string) {
  return auth.isCompanyWide || auth.branches.some((branch) => branch.id === branchId);
}

export function assertBranchAccess(auth: AuthContext, branchId: string) {
  if (!canAccessBranch(auth, branchId)) {
    throw forbidden('You do not have access to this branch', 'BRANCH_FORBIDDEN');
  }
}

/**
 * Resolves the `branch_id` query parameter into the list of branch ids a query
 * must be restricted to.
 *  - `null` means "no restriction" (company-wide user viewing All Branches).
 *  - An array (possibly empty) means "only these branches".
 */
export function resolveBranchFilter(auth: AuthContext, requested: unknown): string[] | null {
  const branchId = parse(branchQuerySchema, requested);
  if (branchId) {
    assertBranchAccess(auth, branchId);
    return [branchId];
  }
  if (auth.isCompanyWide) return null;
  return auth.branches.map((branch) => branch.id);
}
