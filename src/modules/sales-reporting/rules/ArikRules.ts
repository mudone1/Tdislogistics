import type { ClassifiedTransaction, RawTransactionRow } from "../core/types";
import { buildRtCancellationMatcher, classifiedRow, isPTDebit, statusForIgnored } from "./shared";

// ARIK — the simplest rule set of all: PT Debit only, everything else ignored.
//
// A PT refunded by a matching RT is excluded (CANCELLED_BY_RT); the RT row
// itself stays ignored (see buildRtCancellationMatcher in shared.ts).
export function classifyArik(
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
