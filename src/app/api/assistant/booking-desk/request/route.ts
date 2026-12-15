import { callSearch, AIRLINE_TIMEOUT_MS } from "@/modules/travel-assistant/search/quoteSearch";
import { fillContactDefaults, matchFlightTime, mergeBookingRequest, missingDetails, readBookingRequest, to12h } from "@/modules/booking-desk/bookingRequest";
import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";
import { fareForCabin, type DeskCabin, type CabinOffer } from "@/modules/booking-desk/cabinFare";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { text } — reads a "B ..." booking message. Answers one of:
//   missing: details to ask the customer for
//   choose:  the asked time isn't there (or none given) — flights to pick from
//   ready:   everything is in place, with the matching flight
//   error:   the search itself failed
// price: the cheapest fare in the asked cabin ("₦95,000"), null when that
// cabin has no seats; offer: then the next cabin that has seats, with its fare.
type Flight = { departureTime: string; label: string; seatStatus?: string | null; price?: string | null; offer?: CabinOffer | null };

async function flightsOn(airline: string, from: string, to: string, date: string, cabin: DeskCabin): Promise<{ flights: Flight[]; error?: string }> {
  const result = await callSearch(airline as never, from, to, date, AIRLINE_TIMEOUT_MS[airline] ?? 45000);
  if (result.error && result.options.length === 0) return { flights: [], error: result.error };
  const flights = result.options
    .filter((o) => o.departureTime)
    .sort((a, b) => a.departureTime.localeCompare(b.departureTime))
    .map((o) => ({ departureTime: o.departureTime, label: to12h(o.departureTime), seatStatus: o.seatStatus, ...fareForCabin(o, cabin) }));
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
  const { text, departureTime, contactDefaults, changes } = (await req.json().catch(() => ({}))) as {
    text?: string;
    departureTime?: string;
    contactDefaults?: string;
    changes?: string; // a reply's new details: they replace the earlier request's
  };
  if (!text?.trim()) return Response.json({ error: "text is required" }, { status: 400 });

  const read =
    typeof changes === "string" && changes.trim()
      ? await Promise.all([readBookingRequest(text), ...changeList(changes).map((c) => readBookingRequest(c))]).then(([base, ...chs]) =>
          // Replied to more than once: each reply's changes in order, the latest last.
          chs.reduce((acc, ch, i) => mergeBookingRequest(acc, ch, changeList(changes)[i]), base)
        )
      : await readBookingRequest(text);
  const request = fillContactDefaults(read, typeof contactDefaults === "string" ? contactDefaults : null);
  const missing = missingDetails(request);
  if (missing.length > 0) return Response.json({ status: "missing", missing, request });
  const airline = request.airline!;

  // Both legs searched at once, to stay inside the time limit.
  const backSearch = request.returnDate ? flightsOn(airline, request.destination!, request.origin!, request.returnDate, request.cabin) : null;
  let flight: Flight | null = null;
  if (departureTime) {
    flight = { departureTime, label: to12h(departureTime) };
  } else {
    const out = await flightsOn(airline, request.origin!, request.destination!, request.date!, request.cabin);
    if (out.error) return Response.json({ status: "error", message: `Couldn't search ${airline}: ${out.error}`, request });
    if (out.flights.length === 0) return Response.json({ status: "none", request });
    flight = request.time ? matchFlightTime(request.time, out.flights) : out.flights.length === 1 ? out.flights[0] : null;
    if (!flight) {
      return Response.json({ status: "choose", leg: "outbound", request, flights: out.flights, askedTime: request.time ? to12h(request.time) : null });
    }
  }
  if (!request.returnDate) return Response.json({ status: "ready", request, flight });

  const back = await backSearch!;
  if (back.error) return Response.json({ status: "error", message: `Couldn't search ${airline} for the return: ${back.error}`, request });
  if (back.flights.length === 0) return Response.json({ status: "none", leg: "return", request });
  const returnFlight = request.returnTime ? matchFlightTime(request.returnTime, back.flights) : back.flights.length === 1 ? back.flights[0] : null;
  if (!returnFlight) {
    return Response.json({
      status: "choose",
      leg: "return",
      request,
      flight,
      flights: back.flights,
      askedTime: request.returnTime ? to12h(request.returnTime) : null,
    });
  }
  return Response.json({ status: "ready", request, flight, returnFlight });
}
