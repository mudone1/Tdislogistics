// What a check of a newly saved login came to, and what the Airline Connector
// page says about it (TDIS, 2026-12-28).

export type LoginCheck = { outcome: "accepted" } | { outcome: "refused" | "expired" | "unclear"; words: string | null };

/** connectionStatus on a saved login. ERROR: the airline refused it. */
export type LoginStatus = "CONFIGURED" | "CHECKING" | "ACCEPTED" | "ERROR";

const REFUSAL = /invalid|incorrect|wrong|locked|blocked|disabled|expired|not (?:found|valid|recogni[sz]ed|authori[sz]ed)|authenticat|credentials|denied/i;

/** From a failed sign-in's error. Only the airline's own words count: ours mention passwords too. */
export function readSignInFailure(err: unknown): LoginCheck {
  if (err instanceof Error && err.name === "PasswordExpired") return { outcome: "expired", words: null };
  const message = err instanceof Error ? err.message : String(err);
  const words = (/The page says: "([\s\S]*?)"(?:\.|\s|$)/.exec(message)?.[1] ?? /^ValueJet login didn't go through: ([\s\S]+)$/.exec(message)?.[1] ?? "").trim() || null;
  const refused = (err instanceof Error && err.name === "PasswordRefused") || (!!words && REFUSAL.test(words));
  return { outcome: refused ? "refused" : "unclear", words };
}

export function checkMessage(airlineName: string, check: LoginCheck): string | null {
  if (check.outcome === "accepted") return null;
  if (check.outcome === "refused") {
    return `${airlineName} refused this username or password${check.words ? `. It said: "${check.words.slice(0, 160)}"` : ""}. Sign in on ${airlineName}'s own site to be sure of it, then save it here again.`;
  }
  if (check.outcome === "expired") return `${airlineName} wants a new password for this login. Sign in on ${airlineName}'s own site, change the password there, then save the new one here.`;
  return `Saved, but I couldn't check it with ${airlineName}. Save it again later to check it.`;
}

/** A check that never answered (the connector restarted) isn't shown as running for ever. */
export const CHECK_LIMIT_MS = 10 * 60_000;

export function shownStatus(row: { connectionStatus: string; lastTestError: string | null; updatedAt: Date }, airlineName: string, now = Date.now()): { status: string; note: string | null } {
  if (row.connectionStatus === "CHECKING" && now - row.updatedAt.getTime() > CHECK_LIMIT_MS) {
    return { status: "CONFIGURED", note: checkMessage(airlineName, { outcome: "unclear", words: null }) };
  }
  return { status: row.connectionStatus, note: row.lastTestError };
}
