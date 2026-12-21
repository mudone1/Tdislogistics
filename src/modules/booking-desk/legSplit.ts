import { mergeBookingRequest, readBookingRequest, type BookingRequest } from "./bookingRequest";
import { splitLegs } from "./legSections";

type Reader = (text: string) => Promise<BookingRequest>;

// The rest of a reply or an answer, without a route: the journeys stay as written.
const noRoute = (r: BookingRequest): BookingRequest => ({ ...r, origin: null, destination: null, date: null, time: null, returnDate: null, returnTime: null });

/**
 * One one-way booking per journey of a multi-city request (TDIS, 2026-12-21),
 * or null when the message isn't one. Each journey keeps its own route, date
 * and time; the passengers, airline and contact are for all of them.
 * answers: what the group sent after "Please send: …". changes: a reply's new
 * details ("B Enugu Air" replying to the customer's message).
 */
export async function readLegRequests(input: { text: string; answers?: string; changes?: string[] }, read: Reader = readBookingRequest): Promise<BookingRequest[] | null> {
  const cut = splitLegs(input.text);
  if (!cut) return null;
  const changes = (input.changes ?? []).filter((c) => c.trim());
  const answers = input.answers?.trim() ?? "";
  const [reads, replies, answer] = await Promise.all([
    Promise.all(cut.legs.map((leg) => read([cut.shared, leg.text].filter(Boolean).join("\n")))),
    Promise.all(changes.map(async (c) => ({ text: c, read: await read(c) }))),
    answers ? read(answers) : null,
  ]);

  let legs: BookingRequest[] = reads.map((r, i) => ({ ...r, origin: cut.legs[i].origin, destination: cut.legs[i].destination, returnDate: null, returnTime: null, returnCabin: null }));
  for (const reply of replies) legs = legs.map((g) => mergeBookingRequest(g, noRoute(reply.read), reply.text));
  if (answer) legs = legs.map((g) => mergeBookingRequest(g, noRoute(answer), answers));

  // What one journey's read found (the airline, the names, the contact) is for every journey.
  const first = <K extends "phone" | "email">(k: K) => legs.find((g) => g[k])?.[k] ?? null;
  const airline = legs.find((g) => g.airline || g.airlineText);
  // The passengers are read once: each journey's own read may split a name
  // differently (TDIS, 2026-12-21: "Daisy Shokare" on one, "Shokare Daisy" on the other).
  const people = legs.reduce((most, g) => (g.passengers.length > most.length ? g.passengers : most), legs[0].passengers);
  return legs.map((g) => ({
    ...g,
    ...(g.airline || g.airlineText || !airline ? {} : { airline: airline.airline, airlineText: airline.airlineText }),
    passengers: people,
    phone: g.phone ?? first("phone"),
    email: g.email ?? first("email"),
  }));
}
