import { prisma } from "../../airline-connectors/storage/prismaClient";

// Staff who signed out in the login group (TDIS, 2026-12-23): until the shift
// ends, or they sign in again, their airline logins are the first ones the bot
// uses for signed-in quotes and the balance update, so nobody at work is thrown off a
// portal. Only the staff account ids are kept, never a login.
const WHERE = { module: "booking-desk", key: "off-shift" };

export interface OffShift {
  userId: string;
  until: number; // epoch ms
}

/** The list after someone signs out (until) or in again (null); expired entries are dropped. */
export function withOffShift(list: OffShift[], userId: string, until: number | null, now = Date.now()): OffShift[] {
  const others = list.filter((o) => o.userId !== userId && o.until > now);
  return until !== null && until > now ? [...others, { userId, until }] : others;
}

async function load(): Promise<OffShift[]> {
  const row = await prisma.appConfig.findUnique({ where: { module_key: WHERE } });
  return row?.value ? (JSON.parse(row.value) as OffShift[]) : [];
}

// One change at a time: two people often sign out together.
let saving: Promise<void> = Promise.resolve();
export function setOffShift(userId: string, until: number | null): Promise<void> {
  const mine = saving.then(async () => {
    const value = JSON.stringify(withOffShift(await load(), userId, until));
    await prisma.appConfig.upsert({ where: { module_key: WHERE }, create: { ...WHERE, value }, update: { value } });
  });
  saving = mine.catch(() => {});
  return mine;
}

/** Staff signed out right now; nobody when it can't be read. */
export async function offShiftUsers(now = Date.now()): Promise<Set<string>> {
  try {
    return new Set((await load()).filter((o) => o.until > now).map((o) => o.userId));
  } catch (err) {
    console.warn(`[off-shift] couldn't read who signed out: ${err instanceof Error ? err.message : err}`);
    return new Set();
  }
}
