import { AIRLINE_NAMES, airlinesNamedIn } from "@/flights/lib/airlines";
import { toDeskAirline } from "@/modules/staff/airlineLogins";
import { BOOKING_TITLES, mergeBookingRequest, readBookingRequest, type BookingPassenger, type BookingRequest } from "./bookingRequest";
import { cabinsIn, splitCabins } from "./cabinSections";

// A request for passengers in different cabins, read as one booking per cabin
// (TDIS, 2026-12-20):
//   - one airline named: every booking is on it;
//   - an airline named for each cabin: each booking is on its own;
//   - an airline the bot doesn't book: that booking is left out, the others
//     go ahead.

type Reader = (text: string) => Promise<BookingRequest>;
type Named = { airline: BookingRequest["airline"]; airlineText: string | null };

const words = (s: string) => s.toLowerCase().split(/[^\p{L}']+/u).filter((w) => w.length > 1);
const nameWords = (p: BookingPassenger) => words(`${p.firstName} ${p.lastName}`);
const personKey = (p: BookingPassenger) => nameWords(p).sort().join(" ");

/** The airline the text names ("Dana" in a passenger's name isn't one). */
function namedAirline(text: string, passengers: BookingPassenger[] = []): Named | null {
  const names = new Set(passengers.flatMap(nameWords));
  const id = airlinesNamedIn(text.replace(/[\p{L}']+/gu, (w) => (names.has(w.toLowerCase()) ? " " : w)))[0];
  if (!id) return null;
  const airline = toDeskAirline(id);
  return { airline, airlineText: airline ? null : (AIRLINE_NAMES[id] ?? id) };
}

const withAirline = (text: string, named: Named | null) => (named?.airline ? `${text}\nAirline: ${AIRLINE_NAMES[named.airline] ?? named.airline}` : text);

/**
 * One request per cabin, or null when the message isn't for several cabins (or
 * isn't clear): the caller then reads it as a single request.
 * answers: what the group sent after "Please send: …". changes: a reply's new
 * details ("B United" replying to the customer's message).
 */
export async function readCabinRequests(input: { text: string; answers?: string; changes?: string[] }, read: Reader = readBookingRequest): Promise<BookingRequest[] | null> {
  let { text } = input;
  let answers = input.answers?.trim() ?? "";
  let cut = splitCabins(text);
  if (!cut && answers) {
    // The names and cabins came with the answer.
    text = `${text}\n${answers}`;
    answers = "";
    cut = splitCabins(text);
  }
  if (!cut) return null;
  const { shared, sections } = cut;
  const changes = (input.changes ?? []).filter((c) => c.trim());

  // The airline decides the order of the names, so it is told to the reader.
  const ahead = [...changes].reverse().map((c) => (splitCabins(c) ? null : namedAirline(c))).find(Boolean) ?? null;
  const everywhere = airlinesNamedIn([text, ...changes].join("\n"));
  const only = everywhere.length === 1 ? namedAirline([text, ...changes].join("\n")) : null;
  const [reads, replies, answer] = await Promise.all([
    Promise.all(sections.map((s) => read(withAirline([shared, s.text].filter(Boolean).join("\n"), ahead ?? namedAirline(s.text) ?? namedAirline(shared) ?? only)))),
    Promise.all(changes.map(async (c) => ({ text: c, cut: splitCabins(c), whole: await read(c) }))),
    answers ? read(answers) : null,
  ]);

  // Everyone must be in exactly one cabin.
  const people = reads.flatMap((r) => r.passengers.map(personKey));
  if (reads.some((r) => r.passengers.length === 0) || new Set(people).size !== people.length) return null;

  let groups: BookingRequest[] = reads.map((r, i) => {
    const own = namedAirline(sections[i].text, r.passengers) ?? namedAirline(shared, r.passengers);
    const airline = own ?? (only || ahead ? { airline: null, airlineText: null } : { airline: r.airline, airlineText: r.airlineText });
    return { ...r, ...airline, cabin: sections[i].cabin, returnCabin: null };
  });
  // The route and date written with one cabin's names (the cabins under the
  // names, or the trip at the end) are for all of them.
  const first = <K extends "origin" | "destination" | "date" | "time" | "returnDate" | "returnTime" | "phone" | "email">(k: K) => groups.find((g) => g[k])?.[k] ?? null;
  const trip = { origin: first("origin"), destination: first("destination"), date: first("date"), time: first("time"), returnDate: first("returnDate"), returnTime: first("returnTime") };
  const contact = { phone: first("phone"), email: first("email") };
  groups = groups.map((g) => ({
    ...(g.origin || g.destination || g.date ? { ...g, origin: g.origin ?? trip.origin, destination: g.destination ?? trip.destination, date: g.date ?? trip.date } : { ...g, ...trip, time: g.time ?? trip.time }),
    phone: g.phone ?? contact.phone,
    email: g.email ?? contact.email,
  }));

  for (const reply of replies) {
    // New travellers in the reply: whose cabin they take isn't known.
    if (!fillPassengers(groups, reply.whole.passengers, reply.text)) return null;
    const parts = reply.cut ? await Promise.all(reply.cut.sections.map(async (s) => ({ ...s, read: await read([reply.cut!.shared, s.text].filter(Boolean).join("\n")) }))) : null;
    const cabins = cabinsIn(reply.text);
    const named = namedAirline(reply.text, reply.whole.passengers);
    // "Business ValueJet" is about the business booking only; "economy" alone moves everyone.
    const about = !parts && cabins.length === 1 && (named || reply.whole.time) && groups.some((g) => g.cabin === cabins[0]) ? cabins[0] : null;
    groups = groups.map((g) => {
      if (about && g.cabin !== about) return g;
      const part = parts ? parts.find((p) => p.cabin === g.cabin) : null;
      if (parts && !part) return g;
      const said = part ? (namedAirline(part.text, g.passengers) ?? namedAirline(reply.cut!.shared, g.passengers)) : named;
      return mergeBookingRequest(g, { ...(part?.read ?? reply.whole), airline: said?.airline ?? null, airlineText: said?.airlineText ?? null, passengers: [] }, part ? "" : reply.text);
    });
  }
  if (answer) {
    fillPassengers(groups, answer.passengers, answers);
    const named = namedAirline(answers, answer.passengers) ?? (answer.airline ? { airline: answer.airline, airlineText: null } : null);
    groups = groups.map((g) => mergeBookingRequest(g, { ...answer, airline: null, airlineText: null, passengers: [] }, ""));
    // The airline is only asked for when a booking has none.
    if (named) groups = groups.map((g) => (g.airline || g.airlineText ? g : { ...g, ...named }));
  }

  // One airline named: it is for every booking.
  const said = [...new Map(groups.filter((g) => g.airline || g.airlineText).map((g) => [g.airline ?? g.airlineText, { airline: g.airline, airlineText: g.airlineText }])).values()];
  if (said.length === 1) groups = groups.map((g) => ({ ...g, ...said[0] }));
  // An airline the bot doesn't book: left out when another booking can go ahead.
  if (groups.some((g) => g.airline)) groups = groups.filter((g) => g.airline || !g.airlineText);

  // The same flight and cabin after all (a reply moved everyone to economy): one booking.
  const merged = new Map<string, BookingRequest>();
  for (const g of groups) {
    const key = JSON.stringify([g.airline, g.airlineText, g.origin, g.destination, g.date, g.time, g.returnDate, g.returnTime, g.cabin, g.phone, g.email]);
    const same = merged.get(key);
    merged.set(key, same ? { ...same, passengers: [...same.passengers, ...g.passengers] } : g);
  }
  return [...merged.values()];
}

/**
 * Titles and fuller names sent afterwards, given to the passengers they are
 * about. False when someone new is named.
 */
function fillPassengers(groups: BookingRequest[], sent: BookingPassenger[], text: string): boolean {
  let known = true;
  let matched = 0;
  for (const p of sent) {
    const has = new Set(nameWords(p));
    let best: { group: BookingRequest; i: number; score: number } | null = null;
    for (const group of groups) {
      group.passengers.forEach((q, i) => {
        const score = nameWords(q).filter((w) => has.has(w)).length;
        if (score > (best?.score ?? 0)) best = { group, i, score };
      });
    }
    const hit = best as { group: BookingRequest; i: number; score: number } | null;
    if (!hit) {
      known = false;
      continue;
    }
    matched++;
    const q = hit.group.passengers[hit.i];
    const fuller = !!p.firstName && !!p.lastName && has.size > nameWords(q).length;
    const next = { ...q, ...(fuller ? { firstName: p.firstName, lastName: p.lastName } : {}), ...(p.type ? { type: p.type, dateOfBirth: p.dateOfBirth, title: p.title } : { title: titleWritten(p, text) ?? q.title ?? p.title, ...(p.dateOfBirth ? { dateOfBirth: p.dateOfBirth } : {}) }) };
    hit.group.passengers = hit.group.passengers.map((x, i) => (i === hit.i ? next : x));
  }
  // "Ms" on its own: for the passengers whose title was asked, in order.
  const bare = matched === 0 ? titlesIn(text) : [];
  const untitled = groups.flatMap((g) => g.passengers.map((p, i) => ({ g, i, p }))).filter((x) => !x.p.title);
  if (bare.length > 0 && bare.length === untitled.length) {
    untitled.forEach(({ g, i }, n) => (g.passengers = g.passengers.map((p, j) => (j === i ? { ...p, title: bare[n] } : p))));
  }
  return known;
}

const TITLE_WORD = new RegExp(`\\b(${BOOKING_TITLES.join("|")})\\b`, "gi");
const asTitle = (w: string) => BOOKING_TITLES.find((t) => t.toLowerCase() === w.toLowerCase())!;
const titlesIn = (text: string) => [...text.matchAll(TITLE_WORD)].map((m) => asTitle(m[1]));

/** The title written on the passenger's own line. */
function titleWritten(p: BookingPassenger, text: string): string | null {
  const names = new Set(nameWords(p));
  const line = text.split(/[\n,;]/).find((l) => words(l).some((w) => names.has(w)));
  return line ? (titlesIn(line)[0] ?? null) : null;
}
