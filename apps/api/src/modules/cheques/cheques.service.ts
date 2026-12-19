import type { Queryable } from '../../db/pool.js';
import { queryOne } from '../../db/pool.js';
import { conflict } from '../../lib/errors.js';

/**
 * Rejects a cheque number that is already on record for the same bank at the branch. Bank names are
 * compared case- and space-insensitively ("SBI" = "sbi "); cancelled cheques do not block reuse.
 */
export async function assertChequeNumberFree(
  client: Queryable,
  input: { branchId: string; chequeNumber: string; bankName: string; excludeId?: string | null },
) {
  const clash = await queryOne<{ status: string }>(
    `select status from cheques
      where branch_id = $1 and cheque_number = $2 and lower(btrim(bank_name)) = lower(btrim($3))
        and status <> 'cancelled' and ($4::uuid is null or id <> $4)
      limit 1`,
    [input.branchId, input.chequeNumber, input.bankName, input.excludeId ?? null],
    client,
  );
  if (clash) {
    throw conflict(`Cheque #${input.chequeNumber} from ${input.bankName.trim()} is already recorded (${clash.status})`);
  }
}
