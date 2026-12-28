// Instant payment (TDIS, 2026-12-28): a flight the airline won't hold is bought
// by invoice from the airline balance, once, after the control room said Y and
// typed the 4-digit number. The approved total travels on the job's first
// journey entry (no new column); without it nothing here can pay.

export const PAY_NOW_AIRLINES = new Set(["UNITED", "ENUGU", "XEJET", "RANO"]);

export interface PayNow {
  /** What the control room approved: any other total on the page stops it. */
  total: number;
  /** Set just before the one press of Next: from then on it may have been paid. */
  submitted?: boolean;
}

/** The approval saved on a job, or nothing. */
export function payNowOf(legs: unknown): PayNow | null {
  const p = Array.isArray(legs) ? (legs[0] as { payNow?: { total?: unknown } } | null)?.payNow : null;
  return p && typeof p.total === "number" && Number.isFinite(p.total) && p.total >= 1000 ? { total: p.total } : null;
}

/** The first journey entry with the approval on it. */
export function withPayNow<T extends object>(legs: T[], total: number): (T & { payNow?: { total: number } })[] {
  return legs.map((l, i) => (i === 0 ? { ...l, payNow: { total } } : l));
}

export const totalMark = (total: number | null) => (total == null ? "" : ` [total=${total}]`);

/** "Total Payable: 126,000.00 NGN": what Next would charge. */
export function readTotalPayable(text: string): number | null {
  const m = /total payable\s*:?\s*([\d,]+(?:\.\d{1,2})?)\s*NGN/i.exec(text);
  const n = m ? parseFloat(m[1]!.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) && n >= 1000 ? n : null;
}

/** The agent's page of a paid ticket: "Payment Summary, Invoice, 28DEC26, 116301 NGN". A hold has no invoice, and says "Pay Now" and "No Ticket". */
export function shownAsPaid(text: string): boolean {
  const at = text.search(/payment summary/i);
  if (at < 0 || /\b(?:pay now|no ticket|is held until)\b/i.test(text)) return false;
  return /\binvoice\b[\s\S]{0,60}?\b\d[\d,]{3,}(?:\.\d+)?\s*NGN/i.test(text.slice(at));
}

/**
 * How a failed purchase is recorded. Before the press nothing was bought; after
 * it nobody can say, so staff look at the portal and it is never tried again.
 */
export function payFailure(message: string, pay: PayNow): string {
  if (/^PAY_/.test(message)) return message;
  return `${pay.submitted ? "PAY_UNCLEAR" : "PAY_NOT_DONE"}: ${message}`;
}
