import { lagosHour, type Baseline } from "./baseline";

// The risk checks. Pure: facts in, one result per check out. The bot runs them
// every minute and keeps the alerts; the dashboard runs the same ones to show
// the numbers now. They are TDIS's own indicators: WhatsApp's are not public.

export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const SEVERITIES: Severity[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
export const severityRank = (s: Severity | null | undefined) => (s ? SEVERITIES.indexOf(s) + 1 : 0);

export interface RiskMessage {
  chatJid: string;
  direction: string; // IN | OUT
  outcome: string;
  workflow: string | null;
  textHash: string | null;
  inReplyToId: string | null;
  occurredAt: Date;
}

export interface RiskInput {
  now: Date;
  messages: RiskMessage[]; // the last 60 minutes, oldest first
  lastInbound: Map<string, Date>; // per chat written to: its last incoming message in 24 hours
  optedOut: Map<string, Date>; // per chat: when it asked not to be messaged
  events: { type: string; waMessageId: string | null; detail: unknown; occurredAt: Date }[]; // 60 minutes
  complaints24h: number;
  optOuts24h: number;
  inboundLast2h: number;
  connected: boolean;
  baseline: Baseline;
}

export interface Indicator {
  key: DetectorKey;
  label: string;
  checks: string; // what it looks at, in plain words
  severity: Severity | null; // null: normal
  value: string; // the number now
  observed: string[]; // counts from our own records
  inferred: string | null; // what we think it means
  action: string | null;
  workflow: string | null;
}

export const DETECTORS = {
  LOGGED_OUT: ["WhatsApp login", "The number is still linked to WhatsApp."],
  DISCONNECTS: ["Connection drops", "Times WhatsApp closed the connection in the last hour."],
  REPEATED_REPLY: ["Same reply again and again", "The same message sent to one chat in 10 minutes, more often than people wrote there."],
  SPIKE: ["Messages sent per hour", "Messages sent in the last hour against what is usual for this time of day."],
  UNSOLICITED: ["Writing first", "Messages to chats where nobody wrote in the last 24 hours."],
  FOLLOW_UPS: ["Many messages in a row", "Messages to one chat with no reply in between, in the last hour."],
  FAILED_SENDS: ["Messages that didn't go out", "Share of messages that failed in the last hour."],
  RETRY_LOOP: ["Retrying the same reply", "Failed attempts to answer one message in the last hour."],
  FAILED_REQUESTS: ["Requests the bot couldn't answer", "Incoming requests that ended in an error in the last hour."],
  UNOPENED: ["Messages that couldn't be opened", "Incoming messages that never opened, even after asking again."],
  GONE_QUIET: ["Nothing coming in", "No incoming messages for 2 hours at a time of day that is usually busy."],
  OPT_OUT: ["Asked not to be messaged", "People who wrote STOP, and messages sent to them afterwards."],
  COMPLAINTS: ["Complaints", "Messages calling the bot spam, or asking who it is, in 24 hours."],
  NO_WORKFLOW: ["Messages with no known job", "Messages sent that don't belong to quotes, bookings or any other job."],
} as const satisfies Record<string, readonly [string, string]>;
export type DetectorKey = keyof typeof DETECTORS;

const MIN = 60_000;
const tier = (value: number, medium: number, high = Infinity, critical = Infinity): Severity | null =>
  value >= critical ? "CRITICAL" : value >= high ? "HIGH" : value >= medium ? "MEDIUM" : null;
const times = (n: number) => `${n} time${n === 1 ? "" : "s"}`;
const msgs = (n: number) => `${n} message${n === 1 ? "" : "s"}`;

/** The usual highest for an hour; a fixed one while there is too little history. */
export function usualMax(b: Baseline, now: Date): number {
  return Math.max(b.hours[lagosHour(now)]?.outP95 ?? 0, b.learning ? 60 : 20);
}

export function evaluate(i: RiskInput): Indicator[] {
  const out: Indicator[] = [];
  const add = (key: DetectorKey, severity: Severity | null, value: string, observed: string[], inferred: string | null, action: string | null, workflow: string | null = null) =>
    out.push({ key, label: DETECTORS[key][0], checks: DETECTORS[key][1], severity, value, observed, inferred: severity ? inferred : null, action: severity ? action : null, workflow: severity ? workflow : null });
  const since = (minutes: number) => i.now.getTime() - minutes * MIN;
  const sent = i.messages.filter((m) => m.direction === "OUT");
  const delivered = sent.filter((m) => m.outcome !== "FAILED");

  // ── Connection ──
  const closes = i.events.filter((e) => e.type === "CONNECTION_CLOSE");
  const codeOf = (e: { detail: unknown }) => (e.detail ?? {}) as { statusCode?: number | null; loggedOut?: boolean; reason?: string };
  const lastOpen = Math.max(0, ...i.events.filter((e) => e.type === "CONNECTION_OPEN").map((e) => e.occurredAt.getTime()));
  const loggedOut = closes.filter((e) => (codeOf(e).loggedOut || [403, 405].includes(codeOf(e).statusCode ?? 0)) && e.occurredAt.getTime() > lastOpen);
  add(
    "LOGGED_OUT",
    loggedOut.length ? "CRITICAL" : null,
    loggedOut.length ? "Refused" : i.connected ? "Linked" : "Not connected",
    loggedOut.map((e) => `WhatsApp closed the connection with code ${codeOf(e).statusCode ?? "unknown"}.`).slice(-3),
    "The number was unlinked, or WhatsApp refused it.",
    "Check WhatsApp on the phone for a notice, then scan the QR code again."
  );
  // 515 is WhatsApp's normal restart right after a QR scan.
  const drops = closes.filter((e) => codeOf(e).statusCode !== 515);
  const why = [...new Set(drops.map((e) => codeOf(e).reason).filter(Boolean))].slice(0, 2).join("; ");
  add(
    "DISCONNECTS",
    tier(drops.length, 4, 10),
    times(drops.length),
    [`WhatsApp closed the connection ${times(drops.length)} in the last hour.`, ...(why ? [`Reasons given: ${why}.`] : [])],
    "The connection is unstable; messages may come late or be missed.",
    "Check the timeline on WhatsApp Monitoring. If it goes on, look at the bot's logs."
  );

  // ── What the bot sends ──
  const recent = delivered.filter((m) => m.textHash && m.occurredAt.getTime() >= since(10));
  const repeats = new Map<string, RiskMessage[]>();
  for (const m of recent) repeats.set(`${m.chatJid}|${m.textHash}`, [...(repeats.get(`${m.chatJid}|${m.textHash}`) ?? []), m]);
  let worst: RiskMessage[] = [];
  for (const group of repeats.values()) {
    // "Copy" once per request is normal: only more than people wrote counts.
    const written = i.messages.filter((m) => m.direction === "IN" && m.chatJid === group[0].chatJid && m.occurredAt.getTime() >= since(10)).length;
    if (group.length > Math.max(1, written) && group.length > worst.length) worst = group;
  }
  add(
    "REPEATED_REPLY",
    tier(worst.length, 3, 4, 8),
    worst.length ? times(worst.length) : "None",
    worst.length ? [`The same message went to one chat ${times(worst.length)} in 10 minutes.`] : [],
    "The bot may be stuck repeating itself.",
    "Open the chat and check. Pause that job if it is still going.",
    worst[0]?.workflow ?? null
  );

  const usual = usualMax(i.baseline, i.now);
  const n = delivered.length;
  add(
    "SPIKE",
    n > usual * 6 && n > 60 ? "CRITICAL" : n > usual * 4 ? "HIGH" : n > usual * 2 ? "MEDIUM" : null,
    `${n} (usual up to ${Math.round(usual)})`,
    [`${msgs(n)} sent in the last hour.`, `Usual highest for this time: ${Math.round(usual)}${i.baseline.learning ? " (fixed limit while learning)" : ""}.`],
    "Far more messages than normal go out, which WhatsApp may see as spam.",
    "Check which job is sending on Messaging Analytics, and pause it if it isn't expected."
  );

  const first = delivered.filter((m) => {
    const last = i.lastInbound.get(m.chatJid);
    return !last || m.occurredAt.getTime() - last.getTime() > 24 * 60 * MIN;
  });
  const firstChats = new Set(first.map((m) => m.chatJid)).size;
  add(
    "UNSOLICITED",
    tier(first.length, 10, 30),
    msgs(first.length),
    [`${msgs(first.length)} to ${firstChats} chat${firstChats === 1 ? "" : "s"} where nobody wrote in 24 hours.`],
    "Writing to people who didn't write first is the most common reason numbers get restricted.",
    "Check what was sent and stop any broadcast that isn't needed."
  );

  const run = new Map<string, number>();
  let longest = 0;
  for (const m of i.messages) {
    if (m.direction === "IN") run.set(m.chatJid, 0);
    else if (m.outcome !== "FAILED") {
      run.set(m.chatJid, (run.get(m.chatJid) ?? 0) + 1);
      longest = Math.max(longest, run.get(m.chatJid)!);
    }
  }
  add(
    "FOLLOW_UPS",
    tier(longest, 12, 20), // an airline mail draft is up to 10: the mail and its addresses
    longest ? `${longest} in a row` : "None",
    [`Up to ${msgs(longest)} in a row to one chat, with no reply in between.`],
    "One chat is getting more messages than people read.",
    "Look at that chat and see whether the messages can be fewer."
  );

  const failed = sent.filter((m) => m.outcome === "FAILED");
  const share = sent.length ? Math.round((failed.length / sent.length) * 100) : 0;
  add(
    "FAILED_SENDS",
    failed.length < 3 ? null : share > 25 ? "HIGH" : share > 10 ? "MEDIUM" : null,
    sent.length ? `${share}% (${failed.length} of ${sent.length})` : "None sent",
    [`${failed.length} of ${msgs(sent.length)} failed to send in the last hour.`],
    "Customers may be waiting for replies that never arrived.",
    "Check the failed sends on WhatsApp Monitoring and the connection."
  );
  const tries = new Map<string, RiskMessage[]>();
  for (const m of failed) if (m.inReplyToId) tries.set(m.inReplyToId, [...(tries.get(m.inReplyToId) ?? []), m]);
  const most = [...tries.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  add("RETRY_LOOP", most.length > 3 ? "HIGH" : null, most.length ? times(most.length) : "None", [`Answering one message failed ${times(most.length)}.`], "The bot keeps retrying something that can't work.", "Pause that job and check its errors.", most[0]?.workflow ?? null);

  const noJob = delivered.filter((m) => !m.workflow);
  add("NO_WORKFLOW", tier(noJob.length, 5), msgs(noJob.length), [`${msgs(noJob.length)} sent with no job recorded.`], "Something is sending outside the bot's known jobs.", "Tell whoever maintains the bot.");

  // ── What comes in ──
  const errors = i.messages.filter((m) => m.direction === "IN" && m.outcome === "FAILED");
  add("FAILED_REQUESTS", tier(errors.length, 3, 8), msgs(errors.length), [`${msgs(errors.length)} ended in an error in the last hour.`], "A job the bot depends on may be down.", "Answer those customers by hand and check which job failed.", errors[0]?.workflow ?? null);

  const recovered = new Set(i.events.filter((e) => e.type === "MESSAGE_RECOVERED").map((e) => e.waMessageId));
  const lost = i.events.filter((e) => e.type === "MESSAGE_UNOPENED" && !recovered.has(e.waMessageId) && e.occurredAt.getTime() < since(5));
  add("UNOPENED", tier(lost.length, 3, 10), msgs(lost.length), [`${msgs(lost.length)} never opened in the last hour.`], "Customers may have written without the bot seeing it.", "Check the groups by hand. If it goes on, the number may need linking again.");

  const h = lagosHour(i.now);
  const expected = Math.round((i.baseline.hours[(h + 23) % 24]?.inMedian ?? 0) + (i.baseline.hours[(h + 22) % 24]?.inMedian ?? 0));
  add(
    "GONE_QUIET",
    i.inboundLast2h === 0 && expected >= 20 ? "HIGH" : null,
    `${msgs(i.inboundLast2h)} in 2 hours`,
    [`No incoming messages for 2 hours. Usual for this time: about ${expected}.`],
    "The bot may look connected but not be receiving.",
    "Send the bot a test message. If it doesn't answer, restart it."
  );

  // ── People ──
  // Writing back after the person writes again is fine; so is the answer to the STOP itself.
  const broken = delivered.filter((m) => {
    const asked = i.optedOut.get(m.chatJid)?.getTime();
    return asked !== undefined && m.occurredAt.getTime() > asked + 2 * MIN && (i.lastInbound.get(m.chatJid)?.getTime() ?? 0) <= asked;
  });
  add(
    "OPT_OUT",
    broken.length ? "CRITICAL" : i.optOuts24h ? "LOW" : null,
    i.optOuts24h ? `${i.optOuts24h} in 24 hours` : "None",
    [...(broken.length ? [`${msgs(broken.length)} sent to someone who asked not to be messaged.`] : []), ...(i.optOuts24h ? [`${times(i.optOuts24h)} someone asked not to be messaged.`] : [])],
    broken.length ? "A request to stop was not respected." : "Someone doesn't want messages from this number.",
    broken.length ? "Stop messages to that chat now." : "Don't write to them first. They can still ask for a quote."
  );
  add("COMPLAINTS", tier(i.complaints24h, 3, 8), `${i.complaints24h} in 24 hours`, [`${i.complaints24h} complaint messages in 24 hours.`], "People may report the number to WhatsApp.", "Read those chats and answer personally.");

  return out;
}

export function overall(indicators: Pick<Indicator, "severity">[]): Severity | null {
  return indicators.reduce<Severity | null>((top, x) => (severityRank(x.severity) > severityRank(top) ? x.severity : top), null);
}

/** "STOP" and the like (private chats only), or a complaint. Only the kind is recorded, never the words. */
export function feedbackIn(text: string, isGroup: boolean): "OPT_OUT" | "COMPLAINT" | null {
  const t = text.trim().toLowerCase().replace(/[’]/g, "'");
  if (!isGroup && /^(?:please\s+|pls\s+)?(?:stop|unsubscribe|opt\s*out|remove me|stop (?:messaging|texting|sending) me(?: messages)?|(?:don't|dont|do not) (?:message|text|write) me(?: again| anymore)?)[\s.!]*$/.test(t)) return "OPT_OUT";
  if (/\b(?:stop (?:spamming|sending (?:me )?(?:these|this|messages))|(?:this|you) (?:is|are|na) (?:a )?spam(?:mer|ming)?|(?:reported|blocking) (?:this|you))\b/.test(t)) return "COMPLAINT";
  if (!isGroup && /^(?:who is this|who are you|how did you get my number)[\s?!.]*$/.test(t)) return "COMPLAINT";
  return null;
}
