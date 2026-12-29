/**
 * The AI accounts are out of credit: every picture fails the same way until
 * someone pays, so the control room isn't told about each one (TDIS,
 * 2026-12-29). Any other failure is still reported. Kept in the logs.
 */
export function isOutOfCredit(reason: string): boolean {
  return /every ai provider failed/i.test(reason) && /HTTP 402|credits are depleted/i.test(reason);
}
