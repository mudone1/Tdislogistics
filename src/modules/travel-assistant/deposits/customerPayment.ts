import { matchAirlineFromReceipt } from "./depositAirlineAliases";
import type { PaymentReceiptParseResult } from "./PaymentReceiptParser";

/**
 * Is this slip a customer paying TDIS, so it gets the thank-you (TDIS,
 * 2026-12-19)? Not a refund, not TDIS's own transfer out, and not a top-up
 * of an airline's account.
 */
export function isCustomerPayment(slip: PaymentReceiptParseResult): boolean {
  if (!slip.isPaymentReceipt || !slip.readable || slip.refund) return false;
  if (/\btdis\b/i.test(slip.sender ?? "")) return false;
  return !matchAirlineFromReceipt(null, slip.beneficiary);
}
