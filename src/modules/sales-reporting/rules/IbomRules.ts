import type { ClassifiedTransaction, RawTransactionRow } from "../core/types";
import { buildRtCancellationMatcher, classifiedRow, isCLDebit, isPTDebit, statusForIgnored } from "./shared";

// IBOM — PT Debit and CL Debit both count; PM, RT, and Credits are
// ignored. SYSTEM contains only CL Debit, never anything else.
//
// A PT refunded by a matching RT is excluded (CANCELLED_BY_RT); the RT row
// itself stays ignored (see buildRtCancellationMatcher in shared.ts).
export function classifyIbom(
  rows: RawTransactionRow[],
  resolveStaffName: (user: string) => string
): ClassifiedTransaction[] {
  const cancelledByRt = buildRtCancellationMatcher(rows);

  return rows.map((row) => {
    if (isPTDebit(row)) {
      const staffName = resolveStaffName(row.user);
      return cancelledByRt(row)
        ? classifiedRow(row, staffName, false, false, "CANCELLED_BY_RT")
        : classifiedRow(row, staffName, false, true, "INCLUDED");
    }
    if (isCLDebit(row)) {
      return classifiedRow(row, "SYSTEM", true, true, "SYSTEM_CL_DEBIT");
    }
    return classifiedRow(row, resolveStaffName(row.user), false, false, statusForIgnored(row));
  });
}
