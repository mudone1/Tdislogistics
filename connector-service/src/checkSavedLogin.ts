import { chromium } from "playwright";
import { prisma } from "../../src/modules/airline-connectors/storage/prismaClient";
import { UserCredentialRepository } from "../../src/modules/airline-connectors/storage/UserCredentialRepository";
import { decryptSecret } from "../../src/modules/airline-connectors/services/CredentialService";
import { checkMessage, readSignInFailure, type LoginCheck } from "../../src/modules/airline-connectors/services/loginCheck";
import { copiesOf, updateCopies, type PlainLogin } from "../../src/modules/airline-connectors/services/savedLogins";
import { STAFF_LOGIN_AIRLINE_NAMES, type StaffLoginAirline } from "../../src/modules/staff/airlineNames";
import { whileBusy } from "../../src/modules/travel-assistant/booking/airpeace/busyLogins";
import { clearRefusedLogin, storeSignIn } from "../../src/modules/travel-assistant/booking/airpeace/sessionStore";
import { craneBrowserChannel, isCraneAirline, type CraneAirline } from "../../src/modules/travel-assistant/booking/crane/cranePortals";
import { craneSignIn } from "../../src/modules/travel-assistant/booking/crane/craneSignIn";
import { login as valueJetLogin } from "../../src/modules/travel-assistant/booking/valuejet/ValueJetTerminalBookOnHold";
import { establishSession, forgetSessionsOf } from "../../src/modules/travel-assistant/booking/vars-platform/VarsBookOnHold";
import { VARS_PORTALS } from "../../src/modules/travel-assistant/booking/vars-platform/VarsReschedule";
import { inTurn } from "../../src/modules/travel-assistant/search/airpeace/AirPeaceAgentSearch";

// A staff member saved a login on the Airline Connector page: it is tried once
// with the airline, so a wrong password shows on the page at once, not on the
// next booking (TDIS, 2026-12-28). Only the sign-in: nothing is opened after it.

const VARS_FOR: Partial<Record<string, keyof typeof VARS_PORTALS>> = { UNITED: "UNITED", UNITED_USF: "UNITED", ENUGU: "ENUGU", XEJET: "XEJET", RANO: "RANO" };

/** Overland's login only works in the office computer's own window. */
export const canCheckLogin = (airline: string) => isCraneAirline(airline) || airline === "VALUEJET" || !!VARS_FOR[airline];

const WAIT_MS = 3 * 60_000; // behind the bookings and quotes already in line

async function tryCrane(airline: CraneAirline, login: PlainLogin): Promise<void> {
  await inTurn(
    () =>
      whileBusy(airline, login.username, async () => {
        const browser = await chromium.launch({ channel: craneBrowserChannel(), headless: true });
        try {
          await clearRefusedLogin(airline, login.username); // a refusal of the old password, noted since the save
          const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
          await craneSignIn(context, airline, login);
          await clearRefusedLogin(airline, login.username);
          await storeSignIn(await context.storageState(), airline, login.username); // the next quote needn't sign in again
        } finally {
          await browser.close().catch(() => {});
        }
      }),
    WAIT_MS,
    airline
  );
}

async function tryOther(airline: string, login: PlainLogin): Promise<void> {
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  try {
    if (airline === "VALUEJET") {
      await valueJetLogin(await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage(), login);
      return;
    }
    const portal = VARS_PORTALS[VARS_FOR[airline]!];
    forgetSessionsOf(login.username);
    await establishSession(browser, portal.loginUrl, portal.requirementsUrl, login, portal.logTag, true);
  } finally {
    await browser.close().catch(() => {});
  }
}

let last: Promise<unknown> = Promise.resolve(); // one check at a time

/**
 * `queues`: the staff logins' own booking queues ("<userId>:<airline>"). The
 * check waits for the bookings on every copy of this login, and later ones
 * wait for it: a portal keeps one session per login.
 */
export function checkSavedLogin(userId: string, airline: StaffLoginAirline, queues: Map<string, Promise<void>>): Promise<void> {
  const run = last.then(() => check(userId, airline, queues)).catch((err) => console.error(`[login-check] ${airline} failed:`, err instanceof Error ? err.message : err));
  last = run;
  return run;
}

async function check(userId: string, airline: StaffLoginAirline, queues: Map<string, Promise<void>>): Promise<void> {
  const row = await UserCredentialRepository.findByUserAndAirline(userId, airline);
  if (!row) return;
  const login = { username: decryptSecret(row.encryptedUsername), password: decryptSecret(row.encryptedPassword) };

  let result: LoginCheck = { outcome: "unclear", words: null };
  const attempt = async () => {
    try {
      if (isCraneAirline(airline)) await tryCrane(airline, login);
      else await tryOther(airline, login);
      result = { outcome: "accepted" };
    } catch (err) {
      result = readSignInFailure(err);
      if (result.outcome === "unclear") console.warn(`[login-check] ${airline}: ${err instanceof Error ? err.message.slice(0, 300) : String(err)}`);
    }
  };
  if (isCraneAirline(airline)) {
    await attempt(); // has its own line, shared with the bookings
  } else {
    const keys = (await copiesOf(airline, login.username)).map((c) => `${c.row.userId}:${c.row.airline}`);
    const before = Promise.all(keys.map((k) => queues.get(k)?.catch(() => {})));
    const run = before.then(attempt);
    for (const k of keys) queues.set(k, run);
    await run;
    for (const k of keys) if (queues.get(k) === run) queues.delete(k);
  }

  // Only for the password that was tried: it may have been saved again meanwhile.
  const { outcome } = result as LoginCheck;
  const { count } = await prisma.userAirlineCredential.updateMany({
    where: { id: row.id, encryptedPassword: row.encryptedPassword },
    data: {
      connectionStatus: outcome === "accepted" ? "ACCEPTED" : outcome === "refused" ? "ERROR" : "CONFIGURED",
      lastTestedAt: new Date(),
      lastTestError: checkMessage(STAFF_LOGIN_AIRLINE_NAMES[airline], result),
    },
  });
  const copies = count && outcome === "accepted" ? await updateCopies(airline, login, row.updatedAt) : 0;
  console.log(`[login-check] ${airline}: ${outcome}${count ? "" : " (saved again since)"}${copies ? `, ${copies} other cop${copies === 1 ? "y" : "ies"} updated` : ""}`);
}
