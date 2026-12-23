import type { RescheduleRequest } from "../../booking-desk/rescheduleRequest";

// A free change waiting for the control room's Y (TDIS, 2026-12-23: "make
// paying for free change after Y fast"). The browser stays open on the page
// that showed nothing to pay, so a Y only has to press the last button.
//
// A portal keeps one session per login and its current search in it, so the
// page is only good while nobody else uses that login: every sign-in or reuse
// of a session calls releaseLogin first, which closes the page (or waits for
// one being finished). Then, or after HOLD_MS, a Y runs the whole change again.

export const HOLD_MS = 4 * 60_000;
const MAX_HELD = 3; // each is an open browser

/** What pressing the last button came to; "gone": the page was no longer good, so the whole change is run again. */
export type Finish<T> = { kind: "done"; result: T } | { kind: "gone"; why: string; pressed: boolean };

interface Held {
  login: string;
  finish: () => Promise<Finish<unknown>>;
  close: () => Promise<void>;
  timer: ReturnType<typeof setTimeout>;
}

const held = new Map<string, Held>();
const finishing = new Map<string, Promise<unknown>>(); // by login

export const loginKey = (portal: string, username: string) => `${portal}:${username.trim().toUpperCase()}`;

/** One change: the same portal, ticket and request. */
export function changeId(portal: string, pnr: string, r: RescheduleRequest): string {
  return JSON.stringify([portal, pnr.trim().toUpperCase(), r.origin ?? null, r.destination ?? null, r.date, r.time ?? null, !!r.sameTime, r.leg ?? null]);
}

async function drop(id: string): Promise<void> {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  clearTimeout(h.timer);
  await h.close().catch(() => {});
}

export async function holdChange<T>(id: string, login: string, finish: () => Promise<Finish<T>>, close: () => Promise<void>, holdMs = HOLD_MS): Promise<void> {
  await drop(id);
  while (held.size >= MAX_HELD) await drop(held.keys().next().value!);
  const timer = setTimeout(() => void drop(id), holdMs);
  timer.unref?.();
  held.set(id, { login, finish, close, timer });
}

// A quote ("Q crane") borrows a login nobody is using. A booking or reschedule
// that needs that login takes it at once: the quote's page is closed, and the
// quote moves to another login.
export interface Borrower {
  close: () => Promise<void>;
  taken: boolean;
}
const borrowed = new Map<string, Borrower>();

export async function whileBorrowed<T>(login: string, borrower: Borrower, work: () => Promise<T>): Promise<T> {
  borrowed.set(login, borrower);
  try {
    return await work();
  } finally {
    if (borrowed.get(login) === borrower) borrowed.delete(login);
  }
}

/** The login is about to be used: its waiting pages are closed. `login` ending in ":" means every login of that portal. `by`: the borrower itself signing in. */
export async function releaseLogin(login: string, by?: Borrower): Promise<void> {
  const mine = (l: string) => (login.endsWith(":") ? l.startsWith(login) : l === login);
  for (const [l, run] of Array.from(finishing)) if (mine(l)) await run.catch(() => {});
  for (const [id, h] of Array.from(held)) if (mine(h.login)) await drop(id);
  for (const [l, b] of Array.from(borrowed)) {
    if (!mine(l) || b === by) continue;
    borrowed.delete(l);
    b.taken = true;
    await b.close().catch(() => {});
  }
}

/** After the Y: finishes the waiting page, or null when there is none. An error is final: it is not run again. */
export async function finishHeldChange<T>(id: string): Promise<Finish<T> | null> {
  const h = held.get(id);
  if (!h) return null;
  held.delete(id);
  clearTimeout(h.timer);
  // Closed behind the answer: the picture needn't wait for the browser to shut.
  const run = h.finish().finally(() => void h.close().catch(() => {}));
  finishing.set(h.login, run);
  try {
    return (await run) as Finish<T>;
  } finally {
    if (finishing.get(h.login) === run) finishing.delete(h.login);
  }
}
