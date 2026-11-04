import type { ClassifiedTransaction, RawTransactionRow } from "../core/types";
import { buildRtCancellationMatcher, classifiedRow, isPTDebit, statusForIgnored } from "./shared";

// AERO — simplest of the non-Arik airlines: only PT Debit counts as a
// sale. PM, Credits, and Deposits are all operational records, not sales.
// No SYSTEM concept for this airline.
//
// A PT refunded by a matching RT is excluded (CANCELLED_BY_RT); the RT row
// itself stays ignored (see buildRtCancellationMatcher in shared.ts).
export function classifyAero(
  rows: RawTransactionRow[],
  resolveStaffName: (user: string) => string
): ClassifiedTransaction[] {
  const cancelledByRt = buildRtCancellationMatcher(rows);

  return rows.map((row) => {
    const staffName = resolveStaffName(row.user);
    if (isPTDebit(row)) {
      return cancelledByRt(row)
        ? classifiedRow(row, staffName, false, false, "CANCELLED_BY_RT")
        : classifiedRow(row, staffName, false, true, "INCLUDED");
    }
    return classifiedRow(row, staffName, false, false, statusForIgnored(row));
  });
}
