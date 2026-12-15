import { visionJsonCompletion } from "@/modules/travel-assistant/ai/llmClient";

// "B Abuja to Lagos 20 Dec" replying to a ticket, itinerary or ID card
// picture (TDIS, 2026-12-15): the passengers' names, exactly as written on it,
// for a new booking. One line per passenger: "Mr John OKAFOR".

const PROMPT = `You are looking at a picture sent to a Nigerian travel agency: an airline ticket, itinerary, booking screenshot, or an ID card / passport / driver's licence.
Return ONLY JSON: {"passengers": [{"title": string|null, "name": string}]}
Rules:
- One entry per passenger (a ticket may list several; an ID card has one person).
- name: every name of the person, spelled exactly as printed. On tickets names are often "SURNAME/FIRSTNAME MIDDLE MR":
  write them as "FIRSTNAME MIDDLE SURNAME", keeping each word's spelling and capitals, and move MR/MRS/MS/MISS/MSTR/DR into title.
  On ID cards write given names then surname, as printed.
- title: Mr, Mrs, Ms, Miss, Master or Dr only when printed (MSTR means Master); otherwise null.
- Never invent a name. No people found: {"passengers": []}.`;

export function parseNamesJson(raw: string): string[] {
  let data: { passengers?: { title?: unknown; name?: unknown }[] };
  try {
    data = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return [];
  }
  return (data.passengers ?? [])
    .map((p) => {
      const name = typeof p.name === "string" ? p.name.replace(/\s+/g, " ").trim() : "";
      const title = typeof p.title === "string" && /^(mr|mrs|ms|miss|master|dr)\.?$/i.test(p.title.trim()) ? p.title.trim().replace(/\.$/, "") : null;
      return name ? (title ? `${title[0].toUpperCase()}${title.slice(1).toLowerCase()} ${name}` : name) : "";
    })
    .filter(Boolean)
    .slice(0, 9);
}

export async function passengerNamesFromImage(imageDataUrl: string): Promise<string[]> {
  return parseNamesJson(await visionJsonCompletion(PROMPT, [imageDataUrl]));
}
