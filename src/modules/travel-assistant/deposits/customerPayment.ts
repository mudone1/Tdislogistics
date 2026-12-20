import { matchAirlineFromReceipt } from "./depositAirlineAliases";
import type { PaymentReceiptParseResult } from "./PaymentReceiptParser";

// The two accounts customers pay into (TDIS, 2026-12-20). Only the last four
// digits are kept here: the full numbers don't belong in the code.
const ACCOUNTS = [
  { bank: "Zenith Bank", shown: /zenith/i, lastDigits: "0017" },
  { bank: "First Bank", shown: /first\s*bank|\bfbn\b/i, lastDigits: "8888" },
];

/** The names those accounts are in. */
function isOurName(name: string | null): boolean {
  return !!name && (/\btdis\b/i.test(name) || (/\badewale\b/i.test(name) && /\bthomas\b/i.test(name)));
}

/**
 * Is the money paid into one of TDIS's accounts? The name says so, or the
 * account number at that bank does: a bank alone doesn't, since anyone can
 * have an account there. `bank` is null when the slip doesn't show it.
 */
export function receivingAccount(slip: PaymentReceiptParseResult): { bank: string | null } | null {
  const digits = (slip.beneficiaryAccount ?? "").replace(/[^\d*xX]/g, "");
  const numbered = ACCOUNTS.find((a) => digits.length >= 8 && digits.endsWith(a.lastDigits));
  const named = ACCOUNTS.find((a) => a.shown.test(slip.beneficiaryBank ?? ""));
  if (isOurName(slip.beneficiary)) return { bank: numbered?.bank ?? named?.bank ?? slip.beneficiaryBank };
  return numbered && numbered === named ? { bank: numbered.bank } : null;
}

/**
 * Is this slip a customer paying TDIS, so it gets the thank-you and goes to
 * the payment confirmation group? Only money into TDIS's own accounts (TDIS,
 * 2026-12-20): not a refund, a tip to someone, TDIS's own transfer, or a
 * top-up of an airline's account. Anything else stays unanswered.
 */
export function isCustomerPayment(slip: PaymentReceiptParseResult): boolean {
  if (!slip.isPaymentReceipt || !slip.readable || slip.refund) return false;
  if (isOurName(slip.sender)) return false;
  return !matchAirlineFromReceipt(null, slip.beneficiary) && receivingAccount(slip) !== null;
}
