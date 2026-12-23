// Which staff logins are in use on a Crane portal right now (TDIS,
// 2026-12-23), so the balance read can sign in with a free one and never
// throw a staff member's booking or reschedule off the portal.

const busy = new Map<string, number>();
const key = (airline: string, username: string) => `${airline}:${username.trim().toUpperCase()}`;

/** Runs work with this login marked busy. */
export async function whileBusy<T>(airline: string, username: string | undefined, work: () => Promise<T>): Promise<T> {
  if (!username) return work();
  const k = key(airline, username);
  busy.set(k, (busy.get(k) ?? 0) + 1);
  try {
    return await work();
  } finally {
    const n = (busy.get(k) ?? 1) - 1;
    if (n > 0) busy.set(k, n);
    else busy.delete(k);
  }
}

export function isLoginBusy(airline: string, username: string): boolean {
  return busy.has(key(airline, username));
}
