import { matchAirlineFromReceipt } from "./depositAirlineAliases";
import type { PaymentReceiptParseResult } from "./PaymentReceiptParser";

// The two accounts customers pay into (TDIS, 2026-12-20). Only the last four
// digits are kept here: the full numbers don't belong in the code.
const ACCOUNTS = [
  { bank: "Zenith Bank", shown: /zenith/i, lastDigits: "0017", name: /\badewale\b.*\bthomas\b|\bthomas\b.*\badewale\b/i },
  { bank: "First Bank", shown: /first\s*bank|\bfbn\b/i, lastDigits: "8888", name: /\btdis\b/i },
];

/** The account in this name, if it is one of ours. */
const accountNamed = (name: string | null) => (name ? ACCOUNTS.find((a) => a.name.test(name)) : undefined);

/**
 * Who a description says was paid: "TRF TO MR ADE BELLO/Payment_123". A bank's
 * debit alert shows the receiver nowhere else. Only the name itself, so "TRF TO
 * SOME AIRLINE//TDIS DEPOSIT" isn't a payment to TDIS.
 */
function paidToInNarration(narration: string | null): string | null {
  return narration?.match(/\b(?:trf|tfr|transfer|nip|pmt|payment|sent)\b[^/|]*?\bto\b[\s:]+([^/|]+)/i)?.[1].trim() || null;
}

/**
 * Is the money paid into one of TDIS's accounts? The name says so, or the
 * account number at that bank does: a bank alone doesn't, since anyone can
 * have an account there. A slip that shows no bank gets the one that name is at.
 */
export function receivingAccount(slip: PaymentReceiptParseResult): { bank: string | null } | null {
  const digits = (slip.beneficiaryAccount ?? "").replace(/[^\d*xX]/g, "");
  const numbered = ACCOUNTS.find((a) => digits.length >= 8 && digits.endsWith(a.lastDigits));
  const named = ACCOUNTS.find((a) => a.shown.test(slip.beneficiaryBank ?? ""));
  const ours = accountNamed(slip.beneficiary) ?? accountNamed(paidToInNarration(slip.narration));
  if (ours) return { bank: numbered?.bank ?? named?.bank ?? slip.beneficiaryBank ?? ours.bank };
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
  if (accountNamed(slip.sender)) return false;
  if (matchAirlineFromReceipt(null, slip.beneficiary) || matchAirlineFromReceipt(null, paidToInNarration(slip.narration))) return false;
  return receivingAccount(slip) !== null;
}
