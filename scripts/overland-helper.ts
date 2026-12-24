// The Overland booking helper (TDIS, 2026-12-24). Runs on a TDIS office
// computer: takes Overland bookings the bot has put in the queue and makes them
// in a visible Edge window, one at a time. When Overland shows its security
// check, a person completes it in that window and the booking carries on.
//
//   node --env-file=<.env> connector-service/node_modules/tsx/dist/cli.mjs scripts/overland-helper.ts
//
// Needs DATABASE_URL and CONNECTOR_ENCRYPTION_KEY. Logins are never printed.

// The transaction pooler: the helper stays connected all day on one connection.
const dbUrl = process.env.DATABASE_URL ?? "";
if (dbUrl.includes(":5432/")) process.env.DATABASE_URL = dbUrl.replace(":5432/", ":6543/") + (dbUrl.includes("?") ? "&" : "?") + "pgbouncer=true&connection_limit=2";

async function main() {
  const { chromium } = await import("playwright");
  const os = await import("node:os");
  const { prisma } = await import("../src/modules/airline-connectors/storage/prismaClient");
  const { UserCredentialRepository } = await import("../src/modules/airline-connectors/storage/UserCredentialRepository");
  const { decryptSecret } = await import("../src/modules/airline-connectors/services/CredentialService");
  const { BookingJobRepository } = await import("../src/modules/travel-assistant/storage/BookingJobRepository");
  const { BookingCancelledError } = await import("../src/modules/travel-assistant/booking/BookingCancelledError");
  const { categorizeBookingError } = await import("../src/modules/travel-assistant/booking/categorizeBookingError");
  const { bookOverlandOnHold, OverlandSignedOutError } = await import("../src/modules/travel-assistant/booking/overland/OverlandBookOnHold");
  const { bookingFromJob } = await import("../src/modules/travel-assistant/booking/overland/overlandJob");
  const state = await import("../src/modules/travel-assistant/booking/overland/overlandHelperState");

  const say = (text: string) => console.log(`${new Date().toISOString()} ${text}`);
  const TOO_OLD_MS = 30 * 60_000; // the bot has stopped waiting by then

  type Job = NonNullable<Awaited<ReturnType<typeof BookingJobRepository.findById>>>;

  /** The same people on the same flight, held (or perhaps held) in the last 3 hours. */
  async function alreadyBooked(job: Job): Promise<string | null> {
    const earlier = await prisma.bookingJob.findMany({
      where: {
        airline: "OVERLAND", id: { not: job.id }, origin: job.origin, destination: job.destination, departureDate: job.departureDate, returnDate: job.returnDate,
        lastName: { equals: job.lastName, mode: "insensitive" }, firstName: { equals: job.firstName, mode: "insensitive" }, createdAt: { gt: new Date(Date.now() - 3 * 3_600_000) },
      },
      orderBy: { createdAt: "desc" },
      select: { status: true, pnr: true, errorMessage: true },
    });
    const held = earlier.find((e) => e.pnr);
    if (held) return `${job.firstName} ${job.lastName} is already on hold for this trip: ${held.pnr}. Nothing new was booked`;
    if (earlier.some((e) => e.errorMessage?.startsWith(state.HOLD_UNCLEAR))) return `An earlier try for ${job.firstName} ${job.lastName} may already be on hold. Check "Your bookings" on Overland; if it isn't there, book this one by hand`;
    return null;
  }

  async function run(job: Job): Promise<void> {
    const started = Date.now();
    const s = { check: null as { since: string; where: string } | null, holdPressed: false, log: [] as { at: string; step: string }[] };
    const save = () => state.writeJobState(job.id, s);
    const log = async (step: string) => { s.log.push({ at: new Date().toISOString(), step }); say(`job=${job.id} ${step}`); await save().catch((e) => say(`log not saved: ${e}`)); };
    const failed = (reason: string) =>
      prisma.bookingJob.updateMany({ where: { id: job.id, status: "RUNNING" }, data: { status: "FAILED", errorCategory: categorizeBookingError(reason), errorMessage: reason, durationMs: Date.now() - started, finishedAt: new Date() } });
    await log(`started on ${os.hostname()} (${os.userInfo().username})`);
    let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
    try {
      const twice = await alreadyBooked(job);
      if (twice) throw new Error(twice);
      const booking = bookingFromJob(job);
      const cred = job.userId ? await UserCredentialRepository.findByUserAndAirline(job.userId, "OVERLAND") : null;
      if (!cred?.encryptedUsername || !cred.encryptedPassword) throw new Error("no credentials configured: no Overland login is saved for that staff member");
      const login = { username: decryptSecret(cred.encryptedUsername), password: decryptSecret(cred.encryptedPassword) };
      browser = await chromium.launch({ channel: "msedge", headless: false });
      const hooks = {
        log,
        stage: async (stage: Parameters<typeof BookingJobRepository.updateStage>[1]) => { await BookingJobRepository.updateStage(job.id, stage); },
        check: async (where: string | null) => { s.check = where ? { since: new Date().toISOString(), where } : null; await save(); },
        stillWanted: async () => { const live = await BookingJobRepository.findById(job.id); if (live?.status !== "RUNNING") throw new BookingCancelledError(`job is ${live?.status ?? "gone"}`); },
        holdPressed: async () => { s.holdPressed = true; await save(); },
      };
      for (let attempt = 1; ; attempt++) {
        // A clean window every time: no cookie or pass from an earlier booking.
        const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
        await context.addInitScript({ content: "globalThis.__name ??= (f) => f;" }); // tsx's helper, inside the page
        try {
          const held = (await bookOverlandOnHold(context, login, booking, hooks))!;
          const result = { pnr: held.pnr, holdExpiresAt: held.holdExpiresAt, totalPayable: held.totalPayable, currency: "NGN", screenshot: held.flights, durationMs: Date.now() - started };
          await state.saveSecondPicture(job.id, held.travellers).catch((e) => say(`second picture not saved: ${e}`));
          const live = await BookingJobRepository.findById(job.id);
          if (live?.status === "RUNNING") await BookingJobRepository.markSuccess(job.id, result);
          else if (live?.status === "CANCELLED") await BookingJobRepository.recordCancelledButCompleted(job.id, result);
          else await prisma.bookingJob.update({ where: { id: job.id }, data: { pnr: held.pnr } }); // told as unclear already: the reference is kept
          say(`job=${job.id} SUCCESS pnr=${held.pnr}`);
          return;
        } catch (err) {
          if (!(err instanceof OverlandSignedOutError) || s.holdPressed || attempt >= 2) throw err;
          await log("signed out by Overland before anything was held: signing in again");
        } finally {
          await context.close().catch(() => {});
        }
      }
    } catch (err) {
      if (err instanceof BookingCancelledError) { await log(`stopped: ${err.message}`); return; }
      let reason = err instanceof Error ? err.message : String(err);
      // Whatever went wrong after the hold was sent, a second try could book twice.
      if (s.holdPressed && s.log.some((l) => l.step === "hold sent") && !reason.startsWith(state.HOLD_UNCLEAR)) reason = `${state.HOLD_UNCLEAR}: ${reason}. The hold had been sent: check "Your bookings" on Overland before trying again`;
      s.check = null;
      await log(`FAILED: ${reason.slice(0, 300)}`);
      await failed(reason);
    } finally {
      await browser?.close().catch(() => {});
    }
  }

  // --- One helper at a time ---
  if ((await state.helperSilentFor()) < 45_000 && !process.argv.includes("--take-over")) {
    say("another Overland helper is already running; this one stops");
    process.exit(0);
  }
  const beat = () => state.helperBeat(os.hostname()).catch((e) => say(`heartbeat failed: ${e instanceof Error ? e.message.slice(0, 120) : e}`));
  await beat();
  setInterval(beat, 20_000);

  // Bookings cut off when the computer last stopped.
  for (const job of await prisma.bookingJob.findMany({ where: { airline: "OVERLAND", status: "RUNNING" }, select: { id: true } })) {
    const reason = state.lostHelperReason(await state.readJobState(job.id));
    await prisma.bookingJob.updateMany({ where: { id: job.id, status: "RUNNING" }, data: { status: "FAILED", errorCategory: "UNKNOWN", errorMessage: reason, finishedAt: new Date() } });
    say(`job=${job.id} was cut off earlier: ${reason}`);
  }
  await state.clearOldPictures().catch(() => {});
  say(`ready on ${os.hostname()}`);
  if (process.argv.includes("--check")) process.exit(0);

  for (;;) {
    try {
      const next = await prisma.bookingJob.findFirst({ where: { airline: "OVERLAND", status: "PENDING" }, orderBy: { createdAt: "asc" } });
      if (next && Date.now() - next.createdAt.getTime() > TOO_OLD_MS) {
        await prisma.bookingJob.updateMany({ where: { id: next.id, status: "PENDING" }, data: { status: "FAILED", errorCategory: "UNKNOWN", errorMessage: "This Overland request waited too long and was not booked. Send it again", finishedAt: new Date() } });
      } else if (next) {
        // Claimed only if still waiting, so no booking is ever taken twice.
        const claimed = await prisma.bookingJob.updateMany({ where: { id: next.id, status: "PENDING" }, data: { status: "RUNNING", startedAt: new Date(), stage: null, queuePosition: null } });
        if (claimed.count === 1) await run(next);
        continue;
      }
    } catch (err) {
      say(`queue: ${err instanceof Error ? err.message.slice(0, 200) : err}`);
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
