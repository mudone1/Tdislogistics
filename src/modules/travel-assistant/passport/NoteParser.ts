import { visionJsonCompletion } from "../ai/llmClient";

export interface NoteParseResult {
  isNote: boolean;
  readable: boolean;
  passengers: { name: string; dateOfBirth: string | null }[];
}

// A handwritten (or typed) note listing traveller names — e.g. a sheet of
// paper with names written on it, photographed and sent to the bot. Only
// used when the ID and ticket checks found nothing (see DocumentParser.ts),
// so a passport or ticket is never read as a "note".
export const NOTE_PROMPT = `You are looking at a photo. Determine whether it is a HANDWRITTEN or typed NOTE that lists one or more people's names for travel/booking — e.g. names written on paper, a notebook page, a sticky note, a whiteboard, or a typed list of names in a chat or document screenshot.

It is NOT a note for this purpose if:
- It is a government photo ID (passport, National ID, driver's license, voter's card) — handled elsewhere.
- It is a payment receipt, bank transfer, invoice or price list.
- No person's name can be read, or it is an unrelated photo.

A SCREENSHOT OF AN AIRLINE OR TRAVEL WEBSITE, APP OR EMAIL that shows passengers is not a person's own list. Return its names like a note's, but set "bookingPage": true. This includes a cropped part of such a page with no PNR or flight in view, e.g. only its passenger section: names in a website heading style such as "Amina Bello (Mrs.)" with "Phone:" and "Email:" lines under each, a passenger table, fares, or flight times. Set "bookingPage": false for handwriting, and for names somebody typed themselves in a chat message or a document, even with titles, phone numbers or dates of birth beside them.

If it is NOT such a note, return exactly: {"isNote": false}

If it IS, extract every person's name listed, in the order written:
- "readable": true if at least one name is clearly legible, false otherwise.
- "passengers": an array of {"name": "...", "dateOfBirth": "YYYY-MM-DD" or null}. Copy each name exactly as written (same word order, same spelling — do not "correct" unusual names). Include a date of birth only if one is written next to that name and you can read it with confidence.

Rules:
- Read handwriting carefully, letter by letter. Never invent or guess a name: if a word is illegible, leave that person out rather than guessing.
- Ignore phone numbers, prices, routes, dates of travel and other notes — names (and their dates of birth) only.
- Return ONLY a JSON object, e.g.: {"isNote": true, "bookingPage": false, "readable": true, "passengers": [{"name": "Adebayo Tunde Okafor", "dateOfBirth": null}, {"name": "Grace Eze", "dateOfBirth": "1990-04-12"}]}`;

const NOT_A_NOTE: NoteParseResult = { isNote: false, readable: false, passengers: [] };
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * bookingPages: "X" was asked on this image, so the names on a booking page
 * are given too. Without it a booking page is not a name list: the passenger
 * part of one, with no PNR in view, passed the ticket check as "not a ticket"
 * and the bot posted its names unasked (TDIS, 2026-12-24).
 */
export async function parseNoteImage(buffer: Buffer, mimeType: string, opts: { bookingPages?: boolean } = {}): Promise<NoteParseResult> {
  return parseNoteJson(await visionJsonCompletion(NOTE_PROMPT, [`data:${mimeType};base64,${buffer.toString("base64")}`]), opts);
}

/** The model's answer to NOTE_PROMPT, checked. */
export function parseNoteJson(raw: string, opts: { bookingPages?: boolean } = {}): NoteParseResult {
  let parsed: { isNote?: unknown; bookingPage?: unknown; readable?: unknown; passengers?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NOT_A_NOTE;
  }
  if (parsed.isNote !== true) return NOT_A_NOTE;
  if (parsed.bookingPage === true && !opts.bookingPages) return NOT_A_NOTE;

  const seen = new Set<string>();
  const passengers: NoteParseResult["passengers"] = [];
  for (const p of Array.isArray(parsed.passengers) ? parsed.passengers : []) {
    const name = typeof p?.name === "string" ? p.name.replace(/\s+/g, " ").trim() : "";
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const dob = typeof p?.dateOfBirth === "string" && ISO_DATE_RE.test(p.dateOfBirth.trim()) ? p.dateOfBirth.trim() : null;
    passengers.push({ name, dateOfBirth: dob });
  }
  return { isNote: true, readable: parsed.readable === true && passengers.length > 0, passengers };
}
