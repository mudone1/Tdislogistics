import { prisma } from "@/lib/prisma";
import { requireStaff, staffErrorResponse } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// The WhatsApp bot's numbers for the Bot Performance page, over the last
// 7, 30 or 90 days (Lagos days):
// - quotes: "Q" messages answered or failed (wa_message_events), and how
//   many came back with prices (flight_search_records, one per leg);
// - bookings: holds the booking desk started (booking_jobs);
// - issued: tickets staff posted in the groups, by the day they were issued;
// - voided: issued tickets whose picture was deleted, by the day it was;
// - reschedules and ticket openings: DESK_RESULT events (wa_ops_events),
//   recorded from 13 Dec 2026.

const DAY_OPTIONS = [7, 30, 90];

const lagosDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });

interface DayRow {
  date: string;
  quotes: number;
  quotesFailed: number;
  held: number;
  bookFailed: number;
  issued: number;
  reschedules: number;
  opens: number;
}

interface AirlineRow {
  airline: string;
  held: number;
  failed: number;
  issued: number;
  issuedValue: number;
  voided: number;
  reschedules: number;
}

export async function GET(req: Request) {
  try {
    await requireStaff(req);
    const asked = Number(new URL(req.url).searchParams.get("days"));
    const days = DAY_OPTIONS.includes(asked) ? asked : 30;
    // From the start of the first Lagos day in the window.
    const first = lagosDay(new Date(Date.now() - (days - 1) * 86_400_000));
    const since = new Date(`${first}T00:00:00+01:00`);

    const [quoteEvents, priced, jobs, issuedJobs, voids, deskEvents] = await Promise.all([
      prisma.waMessageEvent.findMany({
        where: { direction: "IN", workflow: "FLIGHT_SEARCH", outcome: { in: ["ANSWERED", "FAILED"] }, occurredAt: { gte: since } },
        select: { occurredAt: true, outcome: true, latencyMs: true },
      }),
      prisma.flightSearchRecord.findMany({
        where: { createdAt: { gte: since }, session: { sessionKey: { startsWith: "whatsapp:" } } },
        select: { origin: true, destination: true },
      }),
      prisma.bookingJob.findMany({
        where: { createdBy: { startsWith: "booking-desk:" }, createdAt: { gte: since } },
        select: { createdAt: true, status: true, airline: true, durationMs: true },
      }),
      prisma.bookingJob.findMany({
        where: { createdBy: { startsWith: "booking-desk:" }, ticketStatus: "ISSUED", issuedAt: { gte: since } },
        select: { issuedAt: true, airline: true, issuedAmount: true },
      }),
      prisma.deskTicketPicture.findMany({
        where: { voidedAt: { gte: since }, restoredAt: null },
        select: { airline: true, amount: true },
      }),
      prisma.waOpsEvent.findMany({
        where: { type: "DESK_RESULT", occurredAt: { gte: since } },
        select: { occurredAt: true, detail: true },
      }),
    ]);

    const byDay = new Map<string, DayRow>();
    for (let i = 0; i < days; i++) {
      const date = lagosDay(new Date(since.getTime() + i * 86_400_000 + 12 * 3_600_000));
      byDay.set(date, { date, quotes: 0, quotesFailed: 0, held: 0, bookFailed: 0, issued: 0, reschedules: 0, opens: 0 });
    }
    const day = (d: Date) => byDay.get(lagosDay(d));
    const byAirline = new Map<string, AirlineRow>();
    const airline = (a: string) => {
      if (!byAirline.has(a)) byAirline.set(a, { airline: a, held: 0, failed: 0, issued: 0, issuedValue: 0, voided: 0, reschedules: 0 });
      return byAirline.get(a)!;
    };

    let quotesFailed = 0;
    const latencies: number[] = [];
    for (const e of quoteEvents) {
      const row = day(e.occurredAt);
      if (row) row.quotes++;
      if (e.outcome === "FAILED") {
        quotesFailed++;
        if (row) row.quotesFailed++;
      }
      if (e.latencyMs != null && e.latencyMs > 0) latencies.push(e.latencyMs);
    }

    const routes = new Map<string, number>();
    for (const p of priced) routes.set(`${p.origin} → ${p.destination}`, (routes.get(`${p.origin} → ${p.destination}`) ?? 0) + 1);

    let held = 0;
    let bookFailed = 0;
    let cancelled = 0;
    const bookDurations: number[] = [];
    for (const j of jobs) {
      const row = day(j.createdAt);
      if (j.status === "SUCCESS") {
        held++;
        airline(j.airline).held++;
        if (row) row.held++;
        if (j.durationMs) bookDurations.push(j.durationMs);
      } else if (j.status === "FAILED") {
        bookFailed++;
        airline(j.airline).failed++;
        if (row) row.bookFailed++;
      } else if (j.status === "CANCELLED") cancelled++;
    }

    let issuedValue = 0;
    for (const j of issuedJobs) {
      const amount = j.issuedAmount != null ? Number(j.issuedAmount) : 0;
      issuedValue += amount;
      const a = airline(j.airline);
      a.issued++;
      a.issuedValue += amount;
      const row = j.issuedAt ? day(j.issuedAt) : undefined;
      if (row) row.issued++;
    }

    for (const v of voids) airline(v.airline).voided++;
    const voidedValue = voids.reduce((sum, v) => sum + Number(v.amount ?? 0), 0);

    const rescheduleResults: Record<string, number> = {};
    let opensDone = 0;
    let opensFailed = 0;
    for (const e of deskEvents) {
      const d = (e.detail ?? {}) as { kind?: string; airline?: string; result?: string };
      const row = day(e.occurredAt);
      if (d.kind === "reschedule") {
        rescheduleResults[d.result ?? "unknown"] = (rescheduleResults[d.result ?? "unknown"] ?? 0) + 1;
        if (d.airline) airline(d.airline).reschedules++;
        if (row) row.reschedules++;
      } else if (d.kind === "open") {
        if (d.result === "failed") opensFailed++;
        else opensDone++;
        if (row) row.opens++;
      }
    }

    const average = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length / 1000) : null);

    return Response.json({
      days,
      since: first,
      totals: {
        quotes: { answered: quoteEvents.length - quotesFailed, failed: quotesFailed, withPrices: priced.length, avgSeconds: average(latencies) },
        bookings: { held, failed: bookFailed, cancelled, avgSeconds: average(bookDurations) },
        issued: { count: issuedJobs.length, value: issuedValue },
        voided: { count: voids.length, value: voidedValue },
        reschedules: { total: Object.values(rescheduleResults).reduce((s, n) => s + n, 0), byResult: rescheduleResults },
        opens: { done: opensDone, failed: opensFailed },
      },
      byDay: Array.from(byDay.values()),
      byAirline: Array.from(byAirline.values()).sort((a, b) => b.held + b.issued - (a.held + a.issued)),
      topRoutes: Array.from(routes.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([route, count]) => ({ route, count })),
    });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
