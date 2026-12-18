import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Login pool (TDIS, 2026-12-17). Staff post "sign in" / "sign out" in one
// WhatsApp group (set with "set login group"). While someone is signed out
// (off work), the airline logins they saved are free for the bot; signing in
// takes them back. A booking uses any free login without asking the control
// room, and waits when there is none.
//
// The bot knows who wrote by their WhatsApp number, from a staff list sent
// in the control room:
//   staff
//   08031234567 Akib
//   08123456789 Musa

export interface PoolState {
  group: string | null;
  staff: Record<string, string>; // number (234...) -> name as on the staff account ("Akib")
  out: string[]; // numbers of staff signed out
}

export interface PoolStore {
  load(): PoolState;
  save(state: PoolState): void;
}

export function filePoolStore(): PoolStore {
  const file = join(process.env.AUTH_DIR || "auth_info", "booking-login-pool.json");
  return {
    load() {
      try {
        if (existsSync(file)) {
          const s = JSON.parse(readFileSync(file, "utf8")) as Partial<PoolState>;
          return { group: s.group ?? null, staff: s.staff ?? {}, out: s.out ?? [] };
        }
      } catch (err) {
        console.error("[login-pool] couldn't read the saved pool:", err);
      }
      return { group: null, staff: {}, out: [] };
    },
    save(state) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(state, null, 2));
    },
  };
}

export function memoryPoolStore(initial?: Partial<PoolState>): PoolStore {
  let state: PoolState = { group: null, staff: {}, out: [], ...initial };
  return {
    load: () => ({ ...state, staff: { ...state.staff }, out: [...state.out] }),
    save: (s) => void (state = s),
  };
}

/** "08031234567", "+234 803 123 4567", "2348031234567@s.whatsapp.net" -> "2348031234567". */
export function normalizeNumber(raw: string): string | null {
  const digits = raw.split(/[:@]/)[0].replace(/\D/g, "");
  if (/^0\d{10}$/.test(digits)) return `234${digits.slice(1)}`;
  if (/^234\d{10}$/.test(digits)) return digits;
  if (/^\d{10,15}$/.test(digits)) return digits;
  return null;
}

/** The phone numbers WhatsApp gives for a sender. */
export function senderNumbers(senderIds: (string | null | undefined)[]): string[] {
  return senderIds
    .filter((id): id is string => !!id && /@s\.whatsapp\.net$/.test(id))
    .map((id) => normalizeNumber(id))
    .filter((n): n is string => !!n);
}

export const isSignOut = (text: string) => /^\s*sign(?:ed|ing)?\s*-?\s*out\b/i.test(text);
export const isSignIn = (text: string) => /^\s*sign(?:ed|ing)?\s*-?\s*in\b/i.test(text);

/** Lines of "number name" after a "staff" line. */
export function parseStaffList(text: string): { number: string; name: string }[] | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  if (!/^staff(?:\s+list)?:?$/i.test(lines[0] ?? "") && !/^staff\s+[+\d]/i.test(lines[0] ?? "")) return null;
  const body = /^staff(?:\s+list)?:?$/i.test(lines[0]) ? lines.slice(1) : [lines[0].replace(/^staff\s+/i, ""), ...lines.slice(1)];
  const out: { number: string; name: string }[] = [];
  for (const line of body) {
    const m = /^([+\d][\d\s-]{8,})\s+(.+)$/.exec(line);
    const number = m ? normalizeNumber(m[1]) : null;
    if (m && number) out.push({ number, name: m[2].trim() });
  }
  return out.length > 0 ? out : null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0].replace(/\.$/, "").toLowerCase();

// Who besides the admin number may send "set login group" (TDIS, 2026-12-18).
// LOGIN_GROUP_SETTERS (comma-separated) replaces this list when set.
const LOGIN_GROUP_SETTERS = (process.env.LOGIN_GROUP_SETTERS ?? "+2348022954809")
  .split(",")
  .map((n) => n.trim())
  .filter(Boolean);

export class LoginPool {
  constructor(
    private readonly store: PoolStore,
    private readonly adminNumber: () => string | null
  ) {}

  /** On once a login group is set. */
  isOn(): boolean {
    return !!this.store.load().group;
  }

  group(): string | null {
    return this.store.load().group;
  }

  /** "set login group" from the admin number, or a number allowed to set it. */
  setGroup(chatId: string, senderIds: (string | null | undefined)[]): boolean {
    const admin = this.adminNumber();
    const allowed = [admin, ...LOGIN_GROUP_SETTERS].filter((n): n is string => !!n).map((n) => normalizeNumber(n) ?? n);
    if (!senderNumbers(senderIds).some((n) => allowed.includes(n))) return false;
    const s = this.store.load();
    this.store.save({ ...s, group: chatId });
    console.log(`[login-pool] login group set to ${chatId}`);
    return true;
  }

  addStaff(list: { number: string; name: string }[]): void {
    const s = this.store.load();
    for (const { number, name } of list) s.staff[number] = name;
    this.store.save(s);
  }

  staffName(senderIds: (string | null | undefined)[]): { number: string; name: string } | null {
    const s = this.store.load();
    for (const n of senderNumbers(senderIds)) if (s.staff[n]) return { number: n, name: s.staff[n] };
    return null;
  }

  /** Signs this staff member out (their logins free) or in (taken back). */
  mark(number: string, signedOut: boolean): void {
    const s = this.store.load();
    const out = new Set(s.out);
    if (signedOut) out.add(number);
    else out.delete(number);
    this.store.save({ ...s, out: [...out] });
  }

  signedOutNames(): string[] {
    const s = this.store.load();
    return s.out.map((n) => s.staff[n]).filter((n): n is string => !!n);
  }

  /** The logins of staff who are signed out. */
  free<T extends { name: string }>(logins: T[]): T[] {
    const names = new Set(this.signedOutNames().map(firstName));
    return logins.filter((l) => names.has(firstName(l.name)));
  }
}
