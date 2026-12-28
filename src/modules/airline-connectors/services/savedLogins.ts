import type { AirlineKey } from "@prisma/client";
import { AirlineWalletRepository } from "../storage/AirlineWalletRepository";
import { prisma } from "../storage/prismaClient";
import { decryptSecret, encryptSecret } from "./CredentialService";

// One airline login can be saved by several staff, and once more as the
// office's backup login (TDIS, 2026-12-28: a password changed by one person
// must not leave the others' copies on the old one). Never logged.

export interface PlainLogin {
  username: string;
  password: string;
}

/** The same portal, so the same account: United's normal and USF logins. */
export function samePortal(airline: string): AirlineKey[] {
  return (airline === "UNITED" || airline === "UNITED_USF" ? ["UNITED", "UNITED_USF"] : [airline]) as AirlineKey[];
}

export const sameUsername = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

function open(row: { encryptedUsername: string | null; encryptedPassword: string | null }): PlainLogin | null {
  if (!row.encryptedUsername || !row.encryptedPassword) return null;
  try {
    return { username: decryptSecret(row.encryptedUsername), password: decryptSecret(row.encryptedPassword) };
  } catch {
    return null;
  }
}

/** Every staff copy of this login. */
export async function copiesOf(airline: string, username: string) {
  const rows = await prisma.userAirlineCredential.findMany({ where: { airline: { in: samePortal(airline) } } });
  return rows.flatMap((row) => {
    const login = open(row);
    return login && sameUsername(login.username, username) ? [{ row, login }] : [];
  });
}

/**
 * Whether anyone's saved copy still has this password. A sign-in begun with
 * the old one can be refused after the new one was saved: that refusal must
 * not block the new password.
 */
export async function passwordStillSaved(airline: string, login: PlainLogin): Promise<boolean> {
  return (await copiesOf(airline, login.username)).some((c) => c.login.password === login.password);
}

/**
 * The airline accepted this login: every other copy of it gets the password,
 * the office's backup login included. A copy saved after `savedAt` is newer
 * and is left alone. Returns how many were updated.
 */
export async function updateCopies(airline: string, login: PlainLogin, savedAt: Date): Promise<number> {
  let updated = 0;
  for (const { row, login: copy } of await copiesOf(airline, login.username)) {
    if (copy.password === login.password || row.updatedAt > savedAt) continue;
    const { count } = await prisma.userAirlineCredential.updateMany({
      where: { id: row.id, encryptedPassword: row.encryptedPassword }, // not if it was saved again meanwhile
      data: { encryptedPassword: encryptSecret(login.password), connectionStatus: "ACCEPTED", lastTestedAt: new Date(), lastTestError: null },
    });
    updated += count;
  }
  for (const key of samePortal(airline)) {
    const settings = await AirlineWalletRepository.getSettings(key);
    const office = settings && open(settings);
    if (!office || !sameUsername(office.username, login.username) || office.password === login.password) continue;
    if (settings.passwordUpdatedAt && settings.passwordUpdatedAt > savedAt) continue;
    await AirlineWalletRepository.upsertSettings(key, {
      encryptedPassword: encryptSecret(login.password),
      passwordUpdatedAt: new Date(),
      authFailureCount: 0,
      authFailureSince: null,
      authCooldownUntil: null,
    });
    updated++;
  }
  return updated;
}
