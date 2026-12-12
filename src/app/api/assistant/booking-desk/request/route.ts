import { callSearch, AIRLINE_TIMEOUT_MS } from "@/modules/travel-assistant/search/quoteSearch";
import { matchFlightTime, missingDetails, readBookingRequest, to12h } from "@/modules/booking-desk/bookingRequest";
import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { text } — reads a "B ..." booking message. Answers one of:
//   missing: details to ask the customer for
//   choose:  the asked time isn't there (or none given) — flights to pick from
//   ready:   everything is in place, with the matching flight
//   error:   the search itself failed
export async function POST(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const { text } = (await req.json().catch(() => ({}))) as { text?: string };
  if (!text?.trim()) return Response.json({ error: "text is required" }, { status: 400 });

  const request = await readBookingRequest(text);
  const missing = missingDetails(request);
  if (missing.length > 0) return Response.json({ status: "missing", missing, request });

  const result = await callSearch(
    request.airline!,
    request.origin!,
    request.destination!,
    request.date!,
    AIRLINE_TIMEOUT_MS[request.airline!] ?? 45000
  );
  if (result.error && result.options.length === 0) {
    return Response.json({ status: "error", message: `Couldn't search ${request.airline}: ${result.error}`, request });
  }
  const flights = result.options
    .filter((o) => o.departureTime)
    .sort((a, b) => a.departureTime.localeCompare(b.departureTime))
    .map((o) => ({ departureTime: o.departureTime, label: to12h(o.departureTime), seatStatus: o.seatStatus }));
  const unique = flights.filter((f, i) => flights.findIndex((g) => g.departureTime === f.departureTime) === i);
  if (unique.length === 0) return Response.json({ status: "none", request });

  const match = request.time ? matchFlightTime(request.time, unique) : unique.length === 1 ? unique[0] : null;
  if (match) return Response.json({ status: "ready", request, flight: match });
  return Response.json({ status: "choose", request, flights: unique, askedTime: request.time ? to12h(request.time) : null });
}
