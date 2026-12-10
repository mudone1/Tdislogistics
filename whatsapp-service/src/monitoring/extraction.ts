// Assessing one document read (passport/ID, ticket, name list) for the ops
// dashboard. The vision parsers don't report a confidence score, so the
// "check level" here is rule-based and says why:
//   HIGH   — everything the reply needs was found and validated
//   MEDIUM — a usable reply, but something a person should glance at
//   LOW    — nothing usable (unreadable, or the read failed)
//   NONE   — not a travel document at all (no reply expected)
// MEDIUM and LOW results the bot actually acted on go to the review queue.

export type ExtractionKind = "ID" | "TICKET" | "NOTE" | "NONE" | "ERROR";
export type CheckLevel = "HIGH" | "MEDIUM" | "LOW" | "NONE";

export interface DocumentResult {
  kind: "ID" | "TICKET" | "NOTE" | "NONE";
  readable?: boolean;
  reply?: string;
  // Present on newer main-app responses; older ones leave them out.
  passengerNames?: string[];
  passengers?: { name: string; dateOfBirth: string | null }[];
  pnr?: string | null;
  ticketNumber?: string | null;
  namesSplit?: boolean; // ID: first and last name read separately
  hasDateOfBirth?: boolean;
}

export interface Assessment {
  kind: ExtractionKind;
  readable: boolean | null;
  checkLevel: CheckLevel;
  checkNotes: string[];
  passengerCount: number;
  hasPnr: boolean;
  hasTicketNumber: boolean;
  hasDateOfBirth: boolean;
  needsReview: boolean;
  reviewReason: string | null;
}

// A PNR is 5–6 letters/digits; the ticket parser already validates it, this
// is a second guard so the dashboard flags anything odd rather than trusting it.
const PNR_RE = /^[A-Z0-9]{5,6}$/;

export function assessDocument(
  result: DocumentResult | null,
  error: string | null,
  deliberate: boolean,
): Assessment {
  const base: Assessment = {
    kind: "NONE",
    readable: null,
    checkLevel: "NONE",
    checkNotes: [],
    passengerCount: 0,
    hasPnr: false,
    hasTicketNumber: false,
    hasDateOfBirth: false,
    needsReview: false,
    reviewReason: null,
  };

  if (error || !result) {
    return {
      ...base,
      kind: "ERROR",
      checkLevel: "LOW",
      checkNotes: ["the document could not be read"],
      needsReview: true,
      reviewReason: "Reading failed",
    };
  }
  if (result.kind === "NONE") {
    // A deliberate request (private chat or Extract command) that found
    // nothing is worth a look: the customer expected an answer.
    return deliberate
      ? {
          ...base,
          checkNotes: ["no ID, ticket or names found"],
          needsReview: true,
          reviewReason: "Asked to read, nothing found",
        }
      : base;
  }

  const readable = result.readable !== false;
  const notes: string[] = [];

  if (result.kind === "ID") {
    const a: Assessment = {
      ...base,
      kind: "ID",
      readable,
      passengerCount: readable ? 1 : 0,
      hasDateOfBirth: !!result.hasDateOfBirth,
    };
    if (!readable)
      return {
        ...a,
        checkLevel: "LOW",
        checkNotes: ["name not legible; customer asked for a clearer photo"],
        needsReview: true,
        reviewReason: "Unreadable ID",
      };
    if (result.namesSplit === false)
      notes.push("first and last name not separated");
    return finish(a, notes);
  }

  if (result.kind === "TICKET") {
    const names = result.passengerNames ?? [];
    const pnr = result.pnr ?? null;
    const a: Assessment = {
      ...base,
      kind: "TICKET",
      readable,
      passengerCount: names.length,
      hasPnr: !!pnr,
      hasTicketNumber: !!result.ticketNumber,
    };
    if (!readable)
      return {
        ...a,
        checkLevel: "LOW",
        checkNotes: ["PNR or passenger names not legible"],
        needsReview: true,
        reviewReason: "Unreadable ticket",
      };
    if (!pnr)
      notes.push(
        result.ticketNumber
          ? "no PNR; ticket number used instead"
          : "no PNR or ticket number",
      );
    else if (!PNR_RE.test(pnr)) notes.push("PNR has an unusual format");
    if (names.length === 0) notes.push("no passenger names");
    // The reply must lead with the PNR (or the ticket-number line) and never
    // with anything else — the team's agreed format.
    const firstLine = (result.reply ?? "").split("\n")[0]?.trim();
    if (pnr && firstLine !== pnr)
      notes.push("reply does not start with the PNR");
    return finish(a, notes);
  }

  // NOTE: handwritten or typed name list.
  const people = result.passengers ?? [];
  const a: Assessment = {
    ...base,
    kind: "NOTE",
    readable,
    passengerCount: people.length,
    hasDateOfBirth: people.some((p) => !!p.dateOfBirth),
  };
  if (!readable)
    return {
      ...a,
      checkLevel: "LOW",
      checkNotes: ["names not legible; customer asked for a clearer picture"],
      needsReview: true,
      reviewReason: "Unreadable name list",
    };
  // Handwriting is never certain enough to skip a human check.
  notes.push("handwritten or typed list; spellings should be checked");
  if (people.length === 0) notes.push("no names returned");
  return finish(a, notes);
}

function finish(a: Assessment, notes: string[]): Assessment {
  if (notes.length === 0) return { ...a, checkLevel: "HIGH" };
  return {
    ...a,
    checkLevel: "MEDIUM",
    checkNotes: notes,
    needsReview: true,
    reviewReason: notes[0][0].toUpperCase() + notes[0].slice(1),
  };
}

export type ExtractionSource = "PHOTO" | "PDF" | "FILE_IMAGE";

// What a handler reports after trying to read one document (or PDF page).
export interface ExtractionReport {
  source: ExtractionSource;
  deliberate: boolean; // private chat, or a group message with Extract / X
  page?: number | null;
  result: DocumentResult | null;
  error?: string | null;
  replied: boolean;
  durationMs: number;
}

export interface ExtractionRow {
  channelId: string;
  chatJid: string;
  conversationKind: string;
  waMessageId: string | null;
  source: ExtractionSource;
  trigger: "AUTO" | "COMMAND";
  page: number | null;
  kind: ExtractionKind;
  readable: boolean | null;
  checkLevel: CheckLevel;
  checkNotes: string[];
  passengerCount: number;
  hasPnr: boolean;
  hasTicketNumber: boolean;
  hasDateOfBirth: boolean;
  replied: boolean;
  replyEnc: string | null;
  error: string | null;
  durationMs: number;
  occurredAt: Date;
  reviewStatus: "NOT_NEEDED" | "PENDING";
  reviewReason: string | null;
}

export function extractionRow(
  report: ExtractionReport,
  ctx: {
    channelId: string;
    chatJid: string;
    conversationKind: string;
    waMessageId: string | null;
    commanded: boolean;
    encrypt: (s: string | null) => string | null;
    now?: Date;
  },
): ExtractionRow {
  const a = assessDocument(
    report.result,
    report.error ?? null,
    report.deliberate,
  );
  return {
    channelId: ctx.channelId,
    chatJid: ctx.chatJid,
    conversationKind: ctx.conversationKind,
    waMessageId: ctx.waMessageId,
    source: report.source,
    trigger: ctx.commanded ? "COMMAND" : "AUTO",
    page: report.page ?? null,
    kind: a.kind,
    readable: a.readable,
    checkLevel: a.checkLevel,
    checkNotes: a.checkNotes,
    passengerCount: a.passengerCount,
    hasPnr: a.hasPnr,
    hasTicketNumber: a.hasTicketNumber,
    hasDateOfBirth: a.hasDateOfBirth,
    replied: report.replied,
    replyEnc: ctx.encrypt(report.result?.reply ?? null),
    error: report.error ? report.error.slice(0, 500) : null,
    durationMs: report.durationMs,
    occurredAt: ctx.now ?? new Date(),
    reviewStatus: a.needsReview ? "PENDING" : "NOT_NEEDED",
    reviewReason: a.reviewReason,
  };
}
