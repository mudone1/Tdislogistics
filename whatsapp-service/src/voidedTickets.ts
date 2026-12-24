import { MAIN_APP_URL } from "./config";

// A deleted ticket picture is a voided ticket (TDIS, 2026-12-24). Every
// message deleted for everyone is checked with the website; when it was an
// issued ticket the bot recorded, the control room is told, with the
// airline's balance read again. The group itself is told nothing.

export interface VoidedTicket {
  status: "voided";
  pnr: string;
  airline: string;
  group: string | null;
  passengers: string | null;
  ticketNumbers: string[];
  amount: number | null;
  deletedBy: string | null;
  /** The balance known when the picture was deleted. */
  balance: { amount: number; readAt: string | null } | null;
  since: string;
  /** The balance is being read again. */
  reading: boolean;
}
type Answer = VoidedTicket | { status: "not_ticket" | "still_posted" | "error"; pnr?: string };

const NAMES: Record<string, string> = {
  UNITED: "United Nigeria",
  ENUGU: "Enugu Air",
  RANO: "Rano Air",
  XEJET: "XeJet",
  VALUEJET: "ValueJet",
  AIRPEACE: "Air Peace",
  AERO: "Aero",
  IBOM: "Ibom Air",
  ARIK: "Arik Air",
  OVERLAND: "Overland",
};
const naira = (n: number) => `₦${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const lagos = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

/** The balance part of the notice. `now` is null when it couldn't be read again. */
export function balanceLines(v: VoidedTicket, now: number | null): string {
  const before = v.balance ? `Balance before: ${naira(v.balance.amount)}${v.balance.readAt ? ` (read ${lagos(v.balance.readAt)})` : ""}` : null;
  if (now == null) return [before, "The balance couldn't be read again now. Please check it on the portal."].filter(Boolean).join("\n\n");
  const lines = [before, `Balance now: ${naira(now)}`];
  if (v.balance && v.amount != null) {
    const change = now - v.balance.amount;
    // A naira either way: portals round.
    if (Math.abs(change - v.amount) <= 1) lines.push("The ticket price is back in the balance.");
    else lines.push(`The balance changed by ${change < 0 ? "-" : "+"}${naira(Math.abs(change))}, not the ticket price. Please check the void on the portal. Other tickets or deposits can also change it.`);
  }
  return lines.filter(Boolean).join("\n\n");
}

export function voidedNotice(v: VoidedTicket, now: number | null): string {
  return [
    "🗑️ *TICKET VOIDED*",
    `${NAMES[v.airline] ?? v.airline}, PNR *${v.pnr}*`,
    v.passengers && `Passenger: ${v.passengers}`,
    v.ticketNumbers.length ? `Ticket number: ${v.ticketNumbers.join(", ")}` : null,
    `Price: ${v.amount != null ? naira(v.amount) : "not read"}`,
    v.group && `Group: ${v.group}`,
    `The ticket picture was deleted${v.deletedBy ? ` by ${v.deletedBy}` : ""}.`,
    balanceLines(v, now),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface VoidIo {
  tell: (text: string) => Promise<unknown>;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<unknown>;
}

const URL_ = `${MAIN_APP_URL}/api/assistant/booking-desk/issued/deleted`;
const TRIES = 3;
const BALANCE_CHECKS = 24; // 4 minutes, 10 s apart: a busy login can take that long

// Deletions of the last hours. A picture deleted while it was still being
// read is voided as soon as it has been recorded (see deletedMeanwhile).
const deleted = new Map<string, string | null>();

export async function messageDeleted(messageId: string, by: string | null, io: VoidIo): Promise<void> {
  deleted.set(messageId, by);
  if (deleted.size > 1000) deleted.delete(deleted.keys().next().value!);
  await checkDeleted(messageId, by, io);
}

/** Called once a ticket picture has been recorded: was it deleted while being read? */
export async function deletedMeanwhile(messageId: string, io: VoidIo): Promise<void> {
  if (deleted.has(messageId)) await checkDeleted(messageId, deleted.get(messageId) ?? null, io);
}

async function checkDeleted(messageId: string, by: string | null, io: VoidIo): Promise<void> {
  const key = process.env.CONNECTOR_SERVICE_API_KEY;
  if (!key) return;
  const get = io.fetch ?? fetch;
  const wait = io.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const headers = { "content-type": "application/json", "x-internal-api-key": key };

  let answer: Answer | null = null;
  for (let i = 0; i < TRIES && !answer; i++) {
    if (i) await wait(15_000 * i);
    try {
      const res = await get(URL_, { method: "POST", headers, body: JSON.stringify({ messageId, by }), signal: AbortSignal.timeout(60_000) });
      if (res.ok) answer = (await res.json()) as Answer;
      else console.warn(`[voided-ticket] ${messageId}: HTTP ${res.status}`);
    } catch (err) {
      console.warn(`[voided-ticket] ${messageId}: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (!answer) return console.error(`[voided-ticket] ${messageId}: couldn't be checked`);
  if (answer.status !== "voided") {
    if (answer.status === "still_posted") console.log(`[voided-ticket] ${answer.pnr}: one picture deleted, another is still posted`);
    return;
  }

  const ticket = answer;
  console.log(`[voided-ticket] ${ticket.airline} ${ticket.pnr}: voided`);
  let now: number | null = null;
  for (let i = 0; ticket.reading && now == null && i < BALANCE_CHECKS; i++) {
    await wait(10_000);
    try {
      const res = await get(`${URL_}?airline=${ticket.airline}&since=${encodeURIComponent(ticket.since)}`, { headers, signal: AbortSignal.timeout(15_000) });
      if (res.ok) now = ((await res.json()) as { balance: number | null }).balance;
    } catch {
      // asked again in 10 s
    }
  }
  await io.tell(voidedNotice(ticket, now));
}
