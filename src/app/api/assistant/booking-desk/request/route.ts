import { callSearch, saysNoFlight, AIRLINE_TIMEOUT_MS } from "@/modules/travel-assistant/search/quoteSearch";
import { fillContactDefaults, fillLoneBirthDate, futureFareClass, matchFlightTime, mergeBookingRequest, missingDetails, readBookingRequest, to12h, type BookingRequest } from "@/modules/booking-desk/bookingRequest";
import { readCabinRequests } from "@/modules/booking-desk/cabinSplit";
import { readLegRequests } from "@/modules/booking-desk/legSplit";
import { fillNins, namesOverland, withoutNins } from "@/modules/booking-desk/nin";
import { ageGap } from "@/modules/booking-desk/childAge";
import { passengerGap } from "@/modules/booking-desk/passengerCheck";
import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { OVERLAND_AIRPORTS } from "@/modules/travel-assistant/search/overland/overlandSite";
import { firstFutureDay } from "@/modules/booking-desk/futureFareDays";
import { fareForCabin, type DeskCabin, type CabinOffer } from "@/modules/booking-desk/cabinFare";

// Air Peace, Aero, Ibom and Arik search their agent portals for a booking
// (both cabins, sometimes a sign-in first): up to about 2 minutes.
export const maxDuration = 180;
export const dynamic = "force-dynamic";

// POST { text } — reads a "B ..." booking message. Answers one of:
//   missing: details to ask the customer for
//   choose:  the asked time isn't there (or none given) — flights to pick from
//   ready:   everything is in place, with the matching flight
//   error:   the search itself failed
//   split:   passengers in different cabins (only when `split` is sent): one
//            complete request per booking, each searched by its own call
// price: the cheapest fare in the asked cabin ("₦95,000"), null when that
// cabin has no seats; offer: then the next cabin that has seats, with its fare.
type Flight = { departureTime: string; label: string; seatStatus?: string | null; price?: string | null; offer?: CabinOffer | null; soldOut?: boolean; seatsLeft?: number | null };

// Flights that can still be booked (TDIS, 2026-12-17: a sold-out flight is
// said so, and only what's available is listed, with prices).
const bookable = (flights: Flight[]) => flights.filter((f) => !f.soldOut);

// A booking in progress: Air Peace, Aero, Ibom and Arik search their agent
// portals, both cabins (quotes stay on FlyBro; TDIS, 2026-12-22).
const PORTAL_BOOKING = new Set(["AIRPEACE", "AERO", "IBOM", "ARIK"]);

async function flightsOn(airline: string, from: string, to: string, date: string, cabin: DeskCabin, onlyClass?: "Y" | "J" | null, watch = false, limitMs = Infinity): Promise<{ flights: Flight[]; error?: string }> {
  const portal = PORTAL_BOOKING.has(airline);
  // MB (watch): the portal only, never FlyBro's guess at seats (TDIS, 2026-12-22).
  // A booking isn't a quick quote: the other airlines get 90s and, when the
  // airline's site was slow or failed, one more try (TDIS, 2026-12-23: United
  // timed out twice at 45s while its site was slow; minutes later it was fine).
  // Future Fare: its own cabin only, and the portal only too: FlyBro can't see
  // class Y or J, and kept a request waiting 3 minutes on a day with no flight (2026-12-27).
  const cabins = !portal ? undefined : onlyClass ? [cabin === "ECONOMY" ? ("Economy" as const) : ("Business" as const)] : ["Economy" as const, "Business" as const];
  const began = Date.now();
  const search = (ms: number) => callSearch(airline as never, from, to, date, Math.min(ms, Math.max(5_000, limitMs - (Date.now() - began))), cabins, undefined, watch || (portal && onlyClass) ? "watch" : "booking");
  let result = await search(portal ? 150_000 : Math.max(90_000, AIRLINE_TIMEOUT_MS[airline] ?? 45000));
  if (!portal && limitMs - (Date.now() - began) > 20_000 && result.error && !(result.options ?? []).length && /time ?out|timed out|HTTP 5|gateway|ECONN|net::|navigat/i.test(result.error)) {
    console.warn(`[booking-desk] ${airline} search failed (${result.error}), trying once more`);
    result = await search(75_000);
  }
  // A failed search comes back with its reason and no options at all.
  const options = result.options ?? [];
  // The airline's own site doesn't sell the route: no flight, not a failure
  // ("none)" is its airport list not loading). Air Peace, Aero, Ibom and Arik
  // answer with no options when their portal and FlyBro agree (TDIS, 2026-12-30).
  if (!portal && !watch && from !== to && result.error && options.length === 0 && saysNoFlight(result.error) && !/: none\)/i.test(result.error)) return { flights: [] };
  if (result.error && options.length === 0) return { flights: [], error: result.error };
  const flights = options
    .filter((o) => o.departureTime)
    .sort((a, b) => a.departureTime.localeCompare(b.departureTime))
    .map((o) => ({ departureTime: o.departureTime, label: to12h(o.departureTime), seatStatus: o.seatStatus, ...fareForCabin(o, cabin, airline, onlyClass) }));
  // Same time listed twice: keep the one with a price in the asked cabin.
  const best = new Map<string, Flight>();
  for (const f of flights) {
    const seen = best.get(f.departureTime);
    if (!seen || (!seen.price && f.price)) best.set(f.departureTime, f);
  }
  return { flights: [...best.values()] };
}

// POST { text, departureTime?, contactDefaults? } — departureTime: the outbound
// flight already picked, so only the return (round trips) is left to resolve.
// contactDefaults: the WhatsApp group's description, whose phone/email fill
// in what the request left out (what's sent with the request always wins).
/** The changes of a request replied to more than once, separated by a "---" line. */
function changeList(changes: string): string[] {
  return changes.split(/\n-{3}\n/).map((c) => c.trim()).filter(Boolean);
}

export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  // Any crash is answered with its reason, so the control room sees why
  // rather than a bare "HTTP 500" (TDIS, 2026-12-18).
  try {
    return await readRequest(req);
  } catch (err) {
    console.error("[booking-desk] reading the request failed:", err);
    const why = err instanceof Error ? err.message : String(err);
    return Response.json({ error: `the reader crashed (${why.slice(0, 200)})` }, { status: 500 });
  }
}

async function readRequest(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as {
    text?: string;
    departureTime?: string;
    contactDefaults?: string;
    changes?: string; // a reply's new details: they replace the earlier request's
    request?: BookingRequest; // monitor & book: a request read before, only searched again
    soldOutTimes?: string[]; // outbound times found sold out while booking ("07:10")
    watch?: boolean; // MB's seat check (TDIS, 2026-12-22)
    // The message names two cabins: the request as first sent, and what the
    // group answered since, apart (TDIS, 2026-12-20).
    split?: { text: string; changes?: string; answers?: string };
  };
  const { departureTime, contactDefaults, soldOutTimes, request: given } = body;
  // NINs are taken out before anything reads the message, and given to their passengers after.
  const written = [body.text, body.changes].filter((t): t is string => typeof t === "string").join("\n");
  const writtenApart = [body.split?.text, body.split?.changes, body.split?.answers].filter((t): t is string => typeof t === "string").join("\n");
  const overland = namesOverland(written);
  const clean = <T,>(t: T) => (typeof t === "string" ? withoutNins(t, overland) : t);
  const text = clean(body.text);
  const changes = clean(body.changes);
  const split = body.split && typeof body.split === "object" ? { text: clean(body.split.text), changes: clean(body.split.changes), answers: clean(body.split.answers) } : undefined;
  const gone = new Set(Array.isArray(soldOutTimes) ? soldOutTimes : []);
  const watch = body.watch === true;
  const again = given && typeof given === "object" && Array.isArray(given.passengers) ? given : null;
  if (!again && !text?.trim()) return Response.json({ error: "text is required" }, { status: 400 });

  if (!again && split && typeof split.text === "string") {
    // A multi-city request: a one-way booking per journey (TDIS, 2026-12-21); otherwise a booking per cabin.
    const asked = { text: split.text, answers: split.answers, changes: changeList(split.changes ?? "") };
    const parts = (await readLegRequests(asked)) ?? (await readCabinRequests(asked));
    if (parts) {
      const requests = parts.map((p) => fillNins(fillContactDefaults(p, typeof contactDefaults === "string" ? contactDefaults : null), writtenApart));
      const missing = [...new Set(requests.flatMap((r) => missingDetails(r)))];
      // Each person once: a journey's passengers are on every journey.
      const everyone = [...new Map(requests.flatMap((r) => r.passengers).map((p) => [`${p.firstName} ${p.lastName}`.toLowerCase(), p])).values()];
      const words = [split.text, split.changes, split.answers].filter(Boolean).join("\n");
      const gap = passengerGap(words, everyone) ?? ageGap(words, everyone);
      if (gap) missing.push(gap);
      if (missing.length > 0) return Response.json({ status: "missing", missing, request: { ...requests[0], passengers: requests.flatMap((r) => r.passengers) } });
      return Response.json({ status: "split", requests });
    }
  }

  // The words the passengers were read from: a reply that names people replaces the earlier ones.
  let namesFrom = again ? null : text!;
  const read = again
    ? again
    : typeof changes === "string" && changes.trim()
      ? await Promise.all([readBookingRequest(text!), ...changeList(changes).map((c) => readBookingRequest(c))]).then(([base, ...chs]) => {
          const said = changeList(changes);
          const last = chs.map((c) => c.passengers.length > 0).lastIndexOf(true);
          namesFrom = (last < 0 ? [text!, ...said] : said.slice(last)).join("\n");
          // Replied to more than once: each reply's changes in order, the latest last.
          return chs.reduce((acc, ch, i) => mergeBookingRequest(acc, ch, said[i]), base);
        })
      : await readBookingRequest(text!);
  const request = fillNins(fillLoneBirthDate(fillContactDefaults(read, typeof contactDefaults === "string" ? contactDefaults : null), `${text ?? ""}\n${changes ?? ""}`), written);
  const missing = missingDetails(request);
  // Someone in the message who wasn't read: asked about, never booked without them (TDIS, 2026-12-25).
  const gap = namesFrom === null ? null : (passengerGap(namesFrom, request.passengers) ?? ageGap(namesFrom, request.passengers));
  if (gap) missing.push(gap);
  if (missing.length > 0) return Response.json({ status: "missing", missing, request });
  const airline = request.airline!;

  // Overland's flights can only be read in the helper's own window, while
  // booking: a time that isn't there comes back with the ones that are.
  if (airline === "OVERLAND") {
    if (!OVERLAND_AIRPORTS.has(request.origin!) || !OVERLAND_AIRPORTS.has(request.destination!)) return Response.json({ status: "none", request });
    const at = (time: string | null | undefined): Flight => ({ departureTime: time || "", label: time ? to12h(time) : "the day's flight" });
    return Response.json({ status: "ready", request, flight: at(departureTime || request.time), ...(request.returnDate ? { returnFlight: at(request.returnTime) } : {}) });
  }

  // Both legs searched at once, to stay inside the time limit.
  const backSearch = request.returnDate ? flightsOn(airline, request.destination!, request.origin!, request.returnDate, request.returnCabin ?? request.cabin, futureFareClass(request), watch) : null;
  let flight: Flight | null = null;
  if (departureTime) {
    flight = { departureTime, label: to12h(departureTime) };
  } else if (request.futureFare && !again && !watch) {
    // The 10th day, or the first day after it with seats (TDIS, 2026-12-27).
    const seats = request.passengers.filter((p) => p.type !== "INFANT").length;
    const day = await firstFutureDay(request.date!, seats, async (date, limitMs) => {
      const out = await flightsOn(airline, request.origin!, request.destination!, date, request.cabin, futureFareClass(request), false, limitMs);
      return { ...out, flights: out.flights.filter((f) => !gone.has(`${date} ${f.departureTime}`)) };
    });
    if (day.kind === "error") return Response.json({ status: "error", message: `Couldn't search ${airline} on ${day.date}: ${day.error}`, request });
    if (day.kind === "none") return Response.json({ status: "none", request, lastDate: day.to });
    request.date = day.date;
    flight = request.time ? matchFlightTime(request.time, day.flights) : day.flights.length === 1 ? day.flights[0] : null;
    if (!flight) return Response.json({ status: "choose", leg: "outbound", request, flights: day.flights, askedTime: request.time ? to12h(request.time) : null, soldOut: null });
  } else {
    const out = await flightsOn(airline, request.origin!, request.destination!, request.date!, request.cabin, futureFareClass(request), watch);
    if (out.error) return Response.json({ status: "error", message: `Couldn't search ${airline}: ${out.error}`, request });
    out.flights = out.flights.map((f) => (gone.has(f.departureTime) ? { ...f, price: null, offer: null, soldOut: true } : f));
    if (out.flights.length === 0) return Response.json({ status: "none", request });
    flight = request.time ? matchFlightTime(request.time, out.flights) : out.flights.length === 1 ? out.flights[0] : null;
    const soldOut = flight?.soldOut ? flight.label : null;
    if (soldOut) flight = null;
    if (!flight) {
      const open = bookable(out.flights);
      if (open.length === 0) return Response.json({ status: "none", request, soldOut: true });
      return Response.json({ status: "choose", leg: "outbound", request, flights: open, askedTime: request.time ? to12h(request.time) : null, soldOut });
    }
  }
  if (!request.returnDate) return Response.json({ status: "ready", request, flight });

  const back = await backSearch!;
  if (back.error) return Response.json({ status: "error", message: `Couldn't search ${airline} for the return: ${back.error}`, request });
  if (back.flights.length === 0) return Response.json({ status: "none", leg: "return", request });
  let returnFlight = request.returnTime ? matchFlightTime(request.returnTime, back.flights) : back.flights.length === 1 ? back.flights[0] : null;
  const backSoldOut = returnFlight?.soldOut ? returnFlight.label : null;
  if (backSoldOut) returnFlight = null;
  if (!returnFlight) {
    const open = bookable(back.flights);
    if (open.length === 0) return Response.json({ status: "none", leg: "return", request, soldOut: true });
    return Response.json({
      status: "choose",
      leg: "return",
      request,
      flight,
      flights: open,
      askedTime: request.returnTime ? to12h(request.returnTime) : null,
      soldOut: backSoldOut,
    });
  }
  return Response.json({ status: "ready", request, flight, returnFlight });
}
