import { prisma } from "../../../airline-connectors/storage/prismaClient";
import { CRANE_PORTALS, type CraneAirline } from "../crane/cranePortals";

// The login the bot itself uses first on a Crane airline, for quotes and
// balance reads, while other staff's logins there are being fixed (TDIS,
// 2026-12-28). The staff account's id, in app_config; no row: the usual order.
// A booking still uses the login of the person picked for it.
export const DEFAULT_LOGIN_KEY = "default-login";

export async function defaultLoginUser(airline: CraneAirline): Promise<string | null> {
  const row = await prisma.appConfig.findUnique({ where: { module_key: { module: CRANE_PORTALS[airline].configModule, key: DEFAULT_LOGIN_KEY } } }).catch(() => null);
  return row?.value?.trim() || null;
}

/** The default's first, the rest in the order they were. */
export function defaultFirst<T extends { userId: string }>(logins: T[], userId: string | null): T[] {
  return userId ? [...logins.filter((l) => l.userId === userId), ...logins.filter((l) => l.userId !== userId)] : logins;
}

/** For a quote: only the default while it is usable (in use: the quote takes its turn on the bot's session), else any free one. */
export function forQuotes<T extends { userId: string; free: boolean }>(logins: T[], userId: string | null): T[] {
  const chosen = logins.filter((l) => l.userId === userId);
  return (chosen.length ? chosen : logins).filter((l) => l.free);
}
