import type { ClassifiedTransaction, RawTransactionRow, RuleEngineResult, StaffTotal, TransactionStatus } from "../core/types";

export function isPTDebit(row: RawTransactionRow): boolean {
  return row.kind === "PT" && row.drCr === "DEBIT";
}

export function isCLDebit(row: RawTransactionRow): boolean {
  return row.kind === "CL" && row.drCr === "DEBIT";
}

// Status for a row that isn't included — used by every airline's rule
// module for the "everything else" branch. PM covers deposits, top-ups,
// and commission paybacks (real exports don't have separate Payment
// Types for those — they're all PM rows with descriptive text in the
// MCO Definition column, not a distinct kind). A Credit-direction row
// (a refund not routed through a distinct RT row) gets its own reason
// since it's a meaningfully different case from a wrong-kind row.
export function statusForIgnored(row: RawTransactionRow): TransactionStatus {
  if (row.kind === "PM") return "IGNORED_PM";
  if (row.kind === "RT") return "IGNORED_RT";
  if (row.drCr === "CREDIT") return "IGNORED_CREDIT";
  return "IGNORED_OTHER";
}

export function classifiedRow(
  row: RawTransactionRow,
  staffName: string,
  isSystem: boolean,
  included: boolean,
  status: TransactionStatus
): ClassifiedTransaction {
  return { ...row, staffName, isSystem, included, status };
}

// Shared by every airline once classification is done — builds per-staff
// totals (SYSTEM always last, matching the report format's convention),
// the grand total, and the ticket count (only PT-kind transactions count
// as tickets, per spec — CL/SYSTEM entries are sales-adjacent but never
// counted as a ticket issued).
export function summarize(transactions: ClassifiedTransaction[]): RuleEngineResult {
  const included = transactions.filter((t) => t.included);

  const order: string[] = [];
  const totals = new Map<string, { amount: number; count: number }>();
  for (const t of included) {
    if (!totals.has(t.staffName)) {
      totals.set(t.staffName, { amount: 0, count: 0 });
      order.push(t.staffName);
    }
    const cur = totals.get(t.staffName)!;
    cur.amount += t.amount;
    cur.count += 1;
  }

  order.sort((a, b) => (a === "SYSTEM" ? 1 : b === "SYSTEM" ? -1 : 0));

  const staffTotals: StaffTotal[] = order.map((staffName) => ({
    staffName,
    amount: totals.get(staffName)!.amount,
    transactionCount: totals.get(staffName)!.count,
  }));

  const grandTotal = staffTotals.reduce((sum, s) => sum + s.amount, 0);
  const ticketCount = included.filter((t) => t.kind === "PT").length;

  return { transactions, staffTotals, grandTotal, ticketCount };
}

// RT (refund) -> PT (sale) pairing, shared by airlines whose exports carry
// RT rows (Ibom, Aero, Arik). Same matching rules AirPeaceRules.ts already
// uses, extracted so those airlines don't each re-implement it:
//   - 1:1 pairing — one RT cancels exactly ONE PT, never every PT that
//     happens to share an MCO reference.
//   - PNR + MCO reference preferred when the RT carries a PNR; MCO
//     reference alone is the fallback when the RT has no PNR.
//   - Pairing is by exact MCO reference, never by PNR alone: a PNR can
//     carry several PTs after a reissue (the original PT and its
//     replacement), and only the refunded one may be cancelled.
//   - An RT with no matching PT in this batch (refund of an earlier day's
//     sale) cancels nothing and stays IGNORED_RT.
//
// Build the matcher from ALL rows first (exports list newest-first, so an
// RT can appear before the PT it refunds), then call it once per PT, in
// row order. It is stateful: each successful match consumes one RT.
export function buildRtCancellationMatcher(rows: RawTransactionRow[]): (pt: RawTransactionRow) => boolean {
  const remainingByPnr = new Map<string, number>(); // key: `${mcoRef}::${pnr}`
  const remainingByMcoOnly = new Map<string, number>(); // RT rows with no PNR

  for (const r of rows) {
    if (r.kind !== "RT" || !r.mcoReference) continue;
    if (r.pnr) {
      const key = `${r.mcoReference}::${r.pnr}`;
      remainingByPnr.set(key, (remainingByPnr.get(key) ?? 0) + 1);
    } else {
      remainingByMcoOnly.set(r.mcoReference, (remainingByMcoOnly.get(r.mcoReference) ?? 0) + 1);
    }
  }

  return (pt: RawTransactionRow): boolean => {
    if (pt.mcoReference == null) return false;

    if (pt.pnr) {
      const key = `${pt.mcoReference}::${pt.pnr}`;
      const remaining = remainingByPnr.get(key) ?? 0;
      if (remaining > 0) {
        remainingByPnr.set(key, remaining - 1);
        return true;
      }
    }

    const remaining = remainingByMcoOnly.get(pt.mcoReference) ?? 0;
    if (remaining > 0) {
      remainingByMcoOnly.set(pt.mcoReference, remaining - 1);
      return true;
    }
    return false;
  };
}
