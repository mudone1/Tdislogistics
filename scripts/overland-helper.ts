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
  const { bookOverlandOnHold, OverlandSignedOutError, readOverlandFlights } = await import("../src/modules/travel-assistant/booking/overland/OverlandBookOnHold");
  const { bookingFromJob } = await import("../src/modules/travel-assistant/booking/overland/overlandJob");
  const state = await import("../src/modules/travel-assistant/booking/overland/overlandHelperState");

  const { answerOneQuote, QuoteStopped } = await import("../src/modules/travel-assistant/booking/overland/overlandQuote");
  const { offShiftUsers } = await import("../src/modules/travel-assistant/booking/offShift");

  const verify = await import("../src/modules/travel-assistant/booking/overland/overlandVerification");
  type JobState = import("../src/modules/travel-assistant/booking/overland/overlandHelperState").OverlandJobState;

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
    // A booking cut off before anything was held keeps its log and starts again.
    const s: JobState = { ...(await state.readJobState(job.id)), status: "processing", confirmed: null };
    s.log = [...s.log];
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
        checkOpened: async (kind: Parameters<typeof verify.openVerification>[1], where: string) => { await verify.openVerification(job.id, kind, where, os.hostname()); },
        checkClosed: async (outcome: Parameters<typeof verify.closeVerification>[1]) => { if (outcome === "completed") { s.status = "verification_completed"; await save(); } await verify.closeVerification(job.id, outcome); },
        resumed: async (where: string) => { s.status = "resuming"; await log(`booking resumed at ${where}`); },
        confirmed: async (step: string) => { s.confirmed = step; s.status = "processing"; await save(); },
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
          // Only when asked for (OVERLAND_DEBUG_DIR): the page it stopped at, on this computer.
          const dir = process.env.OVERLAND_DEBUG_DIR;
          const page = context.pages().at(-1);
          if (dir && page) {
            const { writeFile } = await import("node:fs/promises");
            await page.screenshot({ path: `${dir}/${job.id}.png`, fullPage: true, timeout: 10_000 }).catch(() => {});
            await page.content().then((html) => writeFile(`${dir}/${job.id}.html`, html)).catch(() => {});
          }
          if (!(err instanceof OverlandSignedOutError) || s.holdPressed || attempt >= 2) throw err;
          await log("signed out by Overland before anything was held: signing in again");
        } finally {
          await context.close().catch(() => {});
        }
      }
    } catch (err) {
      // A check still open belongs to no booking any more.
      await verify.closeVerification(job.id, err instanceof BookingCancelledError ? "cancelled" : "failed").catch((e) => say(`verification not closed: ${e}`));
      if (err instanceof BookingCancelledError) { await log(`stopped: ${err.message}`); return; }
      let reason = err instanceof Error ? err.message : String(err);
      // The browser's own error text means nothing to staff; the log keeps it.
      if (/Call log:|Timeout \d+ms exceeded/.test(reason)) {
        await log(`technical: ${reason.slice(0, 600)}`);
        reason = `The bot got stuck on Overland's website after "${s.confirmed ?? "starting"}"${s.holdPressed ? "" : ". Nothing was held; send it again or book by hand"}`;
      }
      // Whatever went wrong after the hold was sent, a second try could book twice.
      if (s.holdPressed && s.log.some((l) => l.step === "hold sent") && !/so it was blocked/.test(reason) && !reason.startsWith(state.HOLD_UNCLEAR)) reason = `${state.HOLD_UNCLEAR}: ${reason}. The hold had been sent: check "Your bookings" on Overland before trying again`;
      await log(`FAILED: ${reason.slice(0, 300)}`);
      await failed(reason);
    } finally {
      await browser?.close().catch(() => {});
    }
  }

  /** Fares for a quote, on a free login: staff who signed out first, then the newest saved. */
  async function quoteFlights(q: { origin: string; destination: string; date: string }) {
    const started = Date.now();
    const off = await offShiftUsers();
    const creds = (await UserCredentialRepository.listByAirline("OVERLAND" as never))
      .filter((c) => c.encryptedUsername && c.encryptedPassword)
      .sort((a, b) => Number(off.has(b.userId)) - Number(off.has(a.userId)) || +b.updatedAt - +a.updatedAt);
    if (!creds.length) throw new Error("no Overland login is saved");
    const browser = await chromium.launch({ channel: "msedge", headless: false });
    const closeLate = setTimeout(() => void browser.close().catch(() => {}), 75_000); // a booking may be next
    try {
      for (let i = 0; ; i++) {
        const context = await browser.newContext({ viewport: { width: 1400, height: 900 } }); // clean every time, like a booking's
        await context.addInitScript({ content: "globalThis.__name ??= (f) => f;" });
        try {
          const login = { username: decryptSecret(creds[i]!.encryptedUsername!), password: decryptSecret(creds[i]!.encryptedPassword!) };
          const flights = await readOverlandFlights(context, login, q, async (step) => say(`quote ${q.origin}-${q.destination}: ${step}`));
          say(`quote ${q.origin}-${q.destination} ${q.date}: ${flights.length} flight(s) in ${Date.now() - started}ms`);
          return flights;
        } catch (err) {
          say(`quote ${q.origin}-${q.destination} failed: ${err instanceof Error ? err.message.slice(0, 200) : err}`);
          // Only a sign-in that didn't work is worth another login, once.
          if (err instanceof QuoteStopped || i >= 1 || i + 1 >= creds.length || !(err instanceof Error && /agent sign-in/.test(err.message))) throw err;
        } finally {
          await context.close().catch(() => {});
        }
      }
    } finally {
      clearTimeout(closeLate);
      await browser.close().catch(() => {});
    }
  }

  // --- One helper at a time ---
  // The last sign of life may be this computer's own helper that just crashed.
  const last = await state.lastHelper();
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const gone = last.computer === os.hostname() && !!last.pid && !alive(last.pid);
  if ((await state.helperSilentFor()) < 45_000 && !gone && !process.argv.includes("--take-over")) {
    say("another Overland helper is already running; this one stops");
    process.exit(0);
  }
  const beat = () => state.helperBeat(os.hostname(), process.pid).catch((e) => say(`heartbeat failed: ${e instanceof Error ? e.message.slice(0, 120) : e}`));
  await beat();
  setInterval(beat, 20_000);

  // Bookings cut off when the computer last stopped.
  for (const job of await prisma.bookingJob.findMany({ where: { airline: "OVERLAND", status: "RUNNING" }, select: { id: true, createdAt: true } })) {
    const before = await state.readJobState(job.id);
    await verify.closeVerification(job.id, "failed").catch(() => {});
    // Nothing was sent to Overland as a hold, and the bot still waits: it starts again from its saved details.
    if (!before.holdPressed && Date.now() - job.createdAt.getTime() < TOO_OLD_MS) {
      await prisma.bookingJob.updateMany({ where: { id: job.id, status: "RUNNING" }, data: { status: "PENDING", startedAt: null, stage: null } });
      say(`job=${job.id} was cut off before anything was held: back in the queue`);
      continue;
    }
    const reason = state.lostHelperReason(before);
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
      } else if (await answerOneQuote(quoteFlights)) continue; // bookings always first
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
