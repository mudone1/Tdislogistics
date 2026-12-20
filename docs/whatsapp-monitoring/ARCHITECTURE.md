# TDIS WhatsApp Monitoring, Analytics, Extraction & Operational Safety — Architecture Proposal

Status: **Phases 0–1 implemented** (2026-12-10); later phases as planned below. Admin login decided: **Supabase Auth + user-ID allowlist** (D1). Data lives in the existing Supabase Postgres database via Prisma.

---

## 1. What exists today (inspection findings)

| Area | Where | What it does | Gap for this project |
|---|---|---|---|
| Baileys connection | `whatsapp-service/src/whatsapp.ts` | One socket, `useMultiFileAuthState(AUTH_DIR)`, exponential reconnect (2s→60s), logout = stop. Status kept in a module variable. | Connection state, disconnect reasons and uptime are only logged to console — nothing persisted. |
| Inbound routing | `whatsapp.ts` `messages.upsert` | Skips `fromMe`; in-memory dedup of last 500 message IDs; routes image → `imageHandler`, deposit tag, balance update post, extract command, else `messageHandler`. Groups need `@tdisbot` for text. | Dedup is lost on restart. `documentMessage` (PDFs) is silently ignored. No record of what was received, ignored or answered. |
| Outbound sends | `sender.sendText/sendImage` closure in `whatsapp.ts`, plus the scheduler lambda passed to `startDepositScheduler` | Every reply, booking-poll follow-up, balance poll and scheduled report goes through one of these two closures straight to `sock.sendMessage`. | **Good news: this is a natural single choke point.** No queue, no pause check, no record of sends or failures. |
| Background senders | `bookingPoll.ts`, `balanceUpdatePoll.ts`, `depositScheduler.ts` (node-cron, daily report + hourly balances to `DEPOSIT_REPORT_CHAT_IDS`) | Unsolicited/delayed outbound messages. | Must obey pause; scheduled reports are the closest thing to "bulk" messaging. |
| Image extraction | `imageHandler.ts` → `POST /api/assistant/document` → `DocumentParser` → `PassportParser` + `TicketParser` (Groq vision via `llmClient.visionJsonCompletion`) | ID/passport → name (surname first); ticket → PNR line then passenger names, no labels (already the format you asked for). Groups: ID auto; ticket **only** with `Extract`/`X` caption (deliberate earlier product decision to avoid noise). | No PDFs, no handwriting path, no confidence score (only a `readable` boolean), no extraction history, no manual-review queue. Runs inline in the message handler. |
| Persistence | Postgres via Prisma (`prisma/schema.prisma`) — `ChatSession` keyed `whatsapp:<chatId>`, append-only `ChatMessage` | Conversation memory for the assistant. | Not designed for analytics: no direction/delivery status/message IDs, no group vs personal flag, no sender inside a group. |
| Hosting | Next.js app (Vercel, serverless); `whatsapp-service` is a separate always-on Node process (Railway/PM2). `whatsapp-service` already depends on `@prisma/client` but currently holds no DB connection. | | Anything that must run continuously (risk engine, recovery checks, queue drain) has to live in `whatsapp-service`, not in serverless routes. |
| Auth / roles | `src/lib/store.tsx` + Firebase client SDK | Roles (`admin`, `superadmin`, `manager`, …) live **client-side** (localStorage user list). **No API route verifies who is calling** — there is no middleware and no server-side token check. | **Blocking for this project.** Pause/resume, revealing phone numbers and viewing passport data cannot be protected by hiding buttons. Resolved in Phase 0: `/api/ops/*` routes verify a Supabase Auth token on the server (`src/modules/whatsapp-ops/auth/opsAuth.ts`). |

Untracked files currently in the working tree (`patch_*.py`, `travelatal-integration*`, modified `.claude/launch.json`) are not touched by this work.

---

## 2. Design principles

1. **One gateway for every outbound message.** A new `WaGateway` wraps `sock.sendMessage`. It is the only code allowed to send. It enforces pause state, opt-outs, dedup and rate limits, and records the outcome. Hiding dashboard buttons is never the enforcement mechanism.
2. **Provider-neutral core.** Monitoring, control, risk and extraction talk to a `MessagingChannel` interface (`send`, `onInbound`, `onReceipt`, `onConnection`). Baileys is one adapter; a WhatsApp Cloud API adapter can be added later without touching the monitoring layer. Every table carries `channelId`, so a second number is a new row, not a rebuild. Only one channel (the current number) is created.
3. **Durable, idempotent events.** Every inbound/outbound/receipt/control/extraction event is written with a natural unique key (`channelId + waMessageId + direction`, etc.) so a Baileys redelivery or a retried write can never be counted twice.
4. **Hot path stays fast.** Event writes are fire-and-forget into a small in-process buffer flushed in batches; the pause check reads an in-memory copy of the control state (refreshed on change + every 5s). A customer reply never waits on analytics.
5. **Fail safe, not fail open.** If the control state cannot be read, the gateway uses the last known state persisted on disk; a paused bot never resumes because a database was briefly unreachable.
6. **Manual resume by default.** Automation can *suspend*; only a human can *resume*, except low-risk technical incidents an admin has explicitly opted into auto-recovery for.
7. **No evasion.** No randomised delays to look human, no number rotation, no fingerprint spoofing. Rate limits exist to protect customers and reduce risk, and the dashboard says plainly that Baileys is unofficial and that nothing here guarantees the number will not be restricted.

---

## 3. Component architecture

```
                         ┌─────────────────────── whatsapp-service (always-on) ───────────────────────┐
 WhatsApp ◄──Baileys──►  │ BaileysChannel (adapter)                                                    │
                         │   │ inbound / receipts / connection events                                 │
                         │   ▼                                                                         │
                         │ InboundPipeline ──► EventRecorder (batched, idempotent) ──► Postgres        │
                         │   │ classify: personal/group, text/image/pdf, ignored/filtered              │
                         │   ├─► existing handlers (messageHandler, imageHandler, deposits, …)         │
                         │   │       all replies ──► WaGateway                                         │
                         │   └─► ExtractionQueue (async worker, concurrency 2) ──► WaGateway           │
                         │                                                                             │
                         │ WaGateway: control-state check → opt-out → dedup → rate limit →             │
                         │            send now | hold in outbox (paused) → record result               │
                         │ ControlState cache  ◄── LISTEN/poll ── wa_control_state                     │
                         │ RiskEngine (every minute) · BaselineJob (hourly) · RecoveryMonitor (30s)    │
                         │ OutboxDrainer (only after authorised resume)                                │
                         │ Internal HTTP: /internal/health, /internal/status (signed by shared secret) │
                         └─────────────────────────────────────────────────────────────────────────────┘
                                         ▲ Postgres (shared)            ▲ signed internal HTTP
 Next.js app (Vercel)                    │                               │
   /ops/whatsapp/* dashboard pages ──► /api/ops/whatsapp/* (admin-verified, server-side RBAC)
   existing /api/assistant/* unchanged, plus /api/assistant/document extended for PDFs
```

**Why the risk engine and recovery monitor live in `whatsapp-service`:** the main app is serverless, so it cannot run minute-by-minute loops. `whatsapp-service` is already always-on and is where messages actually flow.

**Why `whatsapp-service` writes to Postgres directly** (it already has `@prisma/client`): if events went over HTTP to the main app, a main-app outage would lose monitoring data and, worse, the pause state. The service uses the same `DATABASE_URL`; the Prisma schema stays single-source in `/prisma`.

---

## 4. Database schema (new tables only — existing tables untouched)

All timestamps stored as `timestamptz` UTC; converted to Africa/Lagos (UTC+1, no DST) only at query/presentation time. Aggregations bucket with `AT TIME ZONE 'Africa/Lagos'` so "today" means Lagos today.

```prisma
model WaChannel {            // one row today: the current Baileys number
  id String @id             // e.g. "primary"
  provider String           // "baileys" | "cloud_api"
  displayNumberMasked String
  createdAt DateTime @default(now())
}

model WaConversation {       // one per chat JID per channel
  id String @id @default(cuid())
  channelId String
  chatJid String
  kind String               // PERSONAL | GROUP  (from JID suffix @g.us, confirmed by message metadata)
  title String?             // group subject / push name
  phoneEnc String?          // AES-GCM encrypted full number (personal only)
  phoneMasked String?       // +234 80* *** **78
  firstSeenAt DateTime; lastSeenAt DateTime
  optedOutAt DateTime?      // set by STOP/unsubscribe detection or admin
  @@unique([channelId, chatJid])
}

model WaParticipant {        // a person, possibly seen in many groups
  id String @id @default(cuid())
  channelId String; jid String
  displayName String?; phoneEnc String?; phoneMasked String?
  firstSeenAt DateTime; lastSeenAt DateTime
  @@unique([channelId, jid])
}

model WaMessageEvent {       // the analytics fact table — one row per message per direction
  id String @id @default(cuid())
  channelId String; conversationId String; participantId String?
  waMessageId String
  direction String          // IN | OUT
  contentType String        // TEXT | IMAGE | DOCUMENT | AUDIO | OTHER
  workflow String?          // FLIGHT_SEARCH | BOOKING | OCR | BALANCE | DEPOSIT | REPORT | HELP | GENERAL
  outcome String            // IN: RECEIVED → ANSWERED | IGNORED | FILTERED | DEFERRED | FAILED
                            // OUT: QUEUED → SENT → DELIVERED → READ | FAILED | HELD | DISCARDED
  inReplyToId String?       // OUT → the IN event it answers (drives "answered" counts)
  isAutomated Boolean       // OUT sent by the bot vs. by a human on the linked phone
  textHash String?          // sha256 of normalised text, for duplicate-response detection; text itself NOT stored here
  errorCode String?; latencyMs Int?
  occurredAt DateTime; updatedAt DateTime @updatedAt
  @@unique([channelId, waMessageId, direction])
  @@index([channelId, occurredAt]); @@index([conversationId, occurredAt])
}

model WaHourlyRollup {       // pre-aggregated per Lagos hour, rebuilt idempotently from WaMessageEvent
  channelId String; hourLagos DateTime; conversationKind String
  received Int; sent Int; answered Int; ignored Int; failed Int; delivered Int
  duplicatesPrevented Int; uniqueConversations Int; uniqueParticipants Int
  imagesIn Int; pdfsIn Int; extractionsOk Int; extractionsFailed Int
  @@id([channelId, hourLagos, conversationKind])
}

model WaOutbox {             // messages held while paused / rate-limited — NOT the normal path
  id String @id @default(cuid())
  channelId String; conversationId String; workflow String
  payload Json              // text or media reference
  dedupeKey String          // hash(conversation + workflow + normalised content)
  priority Int              // 0 operational (booking PNR) … 9 informational
  expiresAt DateTime?       // quotes/availability: short; booking results: longer
  status String             // HELD | REVALIDATING | SENT | DISCARDED_EXPIRED | DISCARDED_DUPLICATE | DISCARDED_OPTOUT | DISCARDED_IRRELEVANT
  createdAt DateTime; decidedAt DateTime?; decisionReason String?
  @@unique([channelId, dedupeKey])
}

model WaControlState {       // persistent pause/resume state — survives restarts
  channelId String; scope String        // GLOBAL | workflow name
  state String              // RUNNING | PAUSED_MANUAL | SUSPENDED_AUTO
  reason String?; incidentId String?
  changedBy String; changedAt DateTime
  version Int               // optimistic concurrency: UPDATE … WHERE version = $v
  autoRecoveryAllowed Boolean @default(false)
  @@id([channelId, scope])
}

model WaIncident {           // a suspension or serious alert cluster, with its recovery lifecycle
  id String @id @default(cuid())
  channelId String; scope String; trigger String   // MANUAL | AUTO:<detector>
  severity String; status String  // OPEN | ACKNOWLEDGED | INVESTIGATING | RECOVERY_READY | RESOLVED
  reason String; causeSummary String?; correctionSummary String?
  openedAt DateTime; recoveryReadyAt DateTime?; resolvedAt DateTime?
  resumedBy String?; resumedAt DateTime?
}

model WaAlert {
  id String @id @default(cuid())
  channelId String; incidentId String?; detector String
  severity String           // LOW | MEDIUM | HIGH | CRITICAL
  title String; workflow String?; description String
  facts Json                // observed numbers, e.g. {sentLastHour: 150, baselineP95: 24}
  inferences Json           // clearly labelled interpretations
  recommendedAction String; status String
  dedupeKey String          // one open alert per detector+scope, updated rather than duplicated
  createdAt DateTime; updatedAt DateTime
}

model WaRecoveryCheck {      // each evaluation of an incident's recovery conditions
  id String @id @default(cuid())
  incidentId String; checkName String; passed Boolean; detail Json; checkedAt DateTime
}

model WaBaseline {           // learned normal behaviour, per metric per Lagos hour-of-week
  channelId String; metric String; hourOfWeek Int
  median Float; p95 Float; sampleCount Int; computedAt DateTime
  @@id([channelId, metric, hourOfWeek])
}

model WaExtraction {
  id String @id @default(cuid())
  channelId String; conversationId String; waMessageId String
  fileSha256 String         // duplicate-attachment detection
  mimeType String; pages Int?; bytes Int
  docType String            // PASSPORT | NATIONAL_ID | ITINERARY | TICKET | HANDWRITTEN_NAME | OTHER | UNKNOWN
  status String             // PENDING | PROCESSING | SUCCEEDED | LOW_CONFIDENCE | NEEDS_REVIEW | FAILED | DUPLICATE
  confidence Float?         // 0..1, see §6
  resultEnc String?         // AES-GCM encrypted JSON of extracted fields
  resultMasked Json?        // e.g. {pnr: "ABC123", names: ["MUHAMMED A."], passportNo: "A0****89"}
  attempts Int; errorDetail String?; processingMs Int?
  reviewedBy String?; reviewedAt DateTime?; reviewDecision String?
  fileStoredUntil DateTime? // null = original never stored
  createdAt DateTime
  @@unique([channelId, waMessageId])
  @@index([fileSha256])
}

model OpsAuditLog {          // every admin action, every reveal of PII, every pause/resume
  id String @id @default(cuid())
  actor String; action String; target String?; detail Json?; ip String?; at DateTime
}

model WaSetting {            // thresholds, recovery conditions, retention — editable in Settings
  key String @id; value Json; updatedBy String; updatedAt DateTime
}
```

Retention defaults (configurable in Settings): raw message events 180 days, hourly rollups forever, extraction results 90 days, original document files **not stored** by default (processed in memory; optional encrypted storage with a 7-day max for manual review), audit log 2 years.

---

## 5. Messaging accuracy rules

- **Received** = inbound `WaMessageEvent` rows (excluding `fromMe` and protocol/reaction/status messages).
- **Answered** = inbound events that at least one automated `OUT` event references via `inReplyToId` and whose send reached `SENT` or better. Counted once per inbound message, regardless of how many replies were sent.
- **Ignored/filtered** = group messages without a mention, unsupported types, non-ID/non-ticket images, opted-out senders. Recorded with a reason, never counted as answered or unanswered.
- **Unanswered** = inbound events eligible for a reply (not ignored) with no answering send.
- **Delivered/read** = from Baileys `messages.update` receipts where WhatsApp provides them; shown as "where available", never inferred.
- **Duplicate prevented** = a send the gateway refused because the same `textHash` went to the same conversation in reply to the same inbound message within a window, or an inbound redelivery caught by the unique key. The current in-memory 500-ID dedup is kept as a fast first check and backed by the DB unique constraint across restarts.
- **Personal vs group**: `@g.us` JID = group; `@s.whatsapp.net` / `@lid` = personal. In groups the individual is `key.participant`, so customer rankings can attribute group activity to people too (shown separately).
- **Engagement ≠ value**: customer engagement ranking uses message counts only; booking/quote counts come from existing `BookingJob` / `FlightSearchRecord` joined by session key and are shown in a separate "conversion" view.

---

## 6. Document & image extraction

### Pipeline (asynchronous)

```
inbound image/document ─► InboundPipeline records event, returns immediately
   └► ExtractionQueue (in-process, persisted as WaExtraction PENDING; resumes after restart)
        1. type check (JPEG/PNG/WebP/PDF; HEIC→JPEG; DOCX later) & size limit (e.g. 20 MB, 15 pages)
        2. download via Baileys, sha256 → duplicate check (same file in same chat within 24h ⇒ reuse result, no second reply)
        3. image quality check (resolution, blur estimate via Laplacian variance with sharp) → reject early with a "clearer photo" reply
        4. PDF: try text layer (pdfjs-dist). Text present ⇒ text classifier + parsers. No text ⇒ render pages to PNG ⇒ image path
        5. classify + extract (vision model, per page; existing PassportParser/TicketParser prompts reused & extended)
        6. validate (below) → confidence
        7. reply through WaGateway (workflow = OCR, so it obeys an OCR-only pause)
        8. record result (encrypted + masked)
```

A large PDF never blocks chat: replies to ordinary text messages keep flowing while the worker runs (concurrency 2, per-job timeout 90s).

### Confidence — real signals, not a number the model makes up

| Doc type | Validation that produces confidence |
|---|---|
| Passport | Parse the **MRZ** (two 44-char lines) deterministically and verify ICAO 9303 check digits (passport no., DOB, expiry, composite). All digits pass + visual-zone name agrees with MRZ name ⇒ high. MRZ unreadable ⇒ model-only result ⇒ capped at medium ⇒ "please confirm". |
| Itinerary / ticket | PNR matches airline record-locator shape (6 alphanumeric, not a common word, not the ticket number); passenger names in `SURNAME/GIVEN` or plain form; for text PDFs the PNR must literally occur in the text. Two independent extraction passes must agree for "verified". |
| Handwritten name | Two passes; names must agree after normalisation; reject lines with digits, dates, or more than 4 words; anything less than agreement ⇒ NEEDS_REVIEW. |

Low-confidence results are **never written into booking slots** (the current code writes passport names into `ChatSession.slots`; that will only happen at high confidence). They are replied with an explicit "please confirm" and appear in the dashboard's manual-review queue.

### Reply formats

- Itinerary/ticket: PNR on line 1, one passenger name per line under it, no labels (already implemented; kept). No PNR found ⇒ no invented PNR — the existing route currently prints the literal text `PNR not found`; this will become a short "couldn't confirm a PNR" reply instead, so the "first line is the PNR" rule is never violated by placeholder text.
- Passport/ID: name as today (surname first), with passport no./DOB/nationality/expiry only on request or in the dashboard — the number is masked in chat by default (decision D3).
- Handwritten: the name, plus "please confirm" unless high confidence.

### Groups — change from current behaviour

Your spec asks for automatic extraction in groups without a command. Today tickets in groups need an `Extract`/`X` caption by an earlier deliberate decision to avoid noise. The plan follows your new spec: tickets, itineraries, passports, handwritten names and PDFs are processed automatically in groups too, but **the bot still stays silent for images it classifies as anything else** (photos, memes, receipts handled by deposit tracking), so groups are not flooded. The `Extract`/`X` command keeps working.

### Model and data handling

Extraction keeps using the existing vision client (`llmClient.visionJsonCompletion`, Groq) so nothing new is introduced unless you want it. Passport images are sent to that provider today already; the dashboard will state this in Settings. Passport images and itinerary files are not stored after processing unless manual-review storage is enabled.

---

## 7. Behaviour baselines and risk engine

**Baselines** (hourly job): for each metric — outbound per hour, inbound per hour, group share, replies per conversation, failure rate, processing latency, extraction volume — compute median and p95 per *Lagos hour-of-week* over the trailing 28 days. **Hours that were inside an open incident or flagged as anomalous are excluded**, so a spike can never become the new normal. With <14 days of data the engine uses conservative fixed defaults and labels baselines "learning".

**Detectors** (every minute, each yields facts + inferences + severity):

| # | Indicator | Observable fact used | Example escalation |
|---|---|---|---|
| 1 | Unsolicited bulk | automated sends to conversations with no inbound in the last 24h | >10/h MEDIUM, >30/h HIGH |
| 2 | Messaging spike | outbound/h vs baseline p95 | >2× MEDIUM, >4× HIGH, >6× and >60 msgs CRITICAL |
| 3 | Repeated automated responses | same `textHash` to same conversation ≥3 in 10 min | HIGH; ≥5 CRITICAL |
| 4 | Excessive follow-ups | >3 automated sends without an inbound in between | MEDIUM |
| 5 | Delivery failure rate | failed / attempted over 30 min vs baseline | >10% MEDIUM, >25% HIGH |
| 6 | Retry loops | same outbox item / same send retried >3 | HIGH |
| 7 | Opt-out requests | inbound matching STOP/unsubscribe/"don't message" | each = LOW info + sets `optedOutAt` |
| 8 | Negative feedback | inbound matching complaint lexicon ("spam", "stop sending", "who is this") | MEDIUM when ≥3/day |
| 9 | Connection instability | disconnects/h, non-loggedOut close codes | ≥4/h MEDIUM; `loggedOut`/403/405 CRITICAL |
| 10 | Unusual automation | sends outside a workflow's usual hours / from an unknown workflow | MEDIUM |
| 11 | Opt-out not respected | any automated send to an opted-out conversation (the gateway should make this impossible — if it happens it is a bug) | CRITICAL |
| 12 | Unsupported integration | Baileys version refused, decrypt failures, 405s | HIGH |

Overall risk status = highest open alert severity, with an explanation panel listing every contributing indicator, each tagged **Observed** (counts from our own data) or **Inferred** (our interpretation). The dashboard carries a fixed note: *"These are TDIS's own internal indicators. WhatsApp's enforcement systems are not public; nothing here can confirm or guarantee the number's standing."*

---

## 8. Pause, suspension, recovery and resume

### Control model

`WaControlState` rows: one `GLOBAL` + one per workflow (`FLIGHT_SEARCH`, `BOOKING`, `OCR`, `BALANCE`, `DEPOSIT`, `REPORTS`, `HELP`). Effective state for a send = GLOBAL ∧ its workflow.

Changes are atomic (`UPDATE … SET state, version = version + 1 WHERE version = $expected`), written with an audit row in the same transaction. `whatsapp-service` picks them up by polling every 2s (the Supabase pooler runs in transaction mode, where `LISTEN/NOTIFY` doesn't work; Supabase Realtime can replace polling later). The service also writes the last known state to a local file so a restart with the DB unavailable still comes up paused.

### While paused (global)

- `WaGateway` refuses every automated send; nothing reaches `sock.sendMessage`.
- Inbound messages are still received, recorded (`outcome = DEFERRED`) and **not** passed to the assistant — so no new bookings, holds or searches are triggered by the bot while it is paused. (Generating replies and holding them would let stale flight prices pile up; re-running the request later is safer.)
- Booking polls already running keep polling the main app (the hold itself completes on the airline side); their PNR result goes to the outbox as HELD, priority 0, so the customer can still get it after resume.
- Scheduled reports are skipped and recorded as skipped.
- Socket stays connected; auth session untouched; dashboard, records and health checks keep running.
- In-flight send already handed to Baileys cannot be recalled — the dashboard shows "pause effective at HH:MM:SS, N sends were already in flight".

### Automated suspension

Only on CRITICAL alerts or HIGH alerts persisting ≥15 min, scoped as narrowly as possible: a duplicate-response burst in OCR suspends OCR only; an opt-out violation or messaging spike across workflows suspends GLOBAL. Each creates a `WaIncident` with the evidence. A single MEDIUM warning never suspends.

### Recovery monitoring and RECOVERY READY

Each incident type has configurable recovery conditions (stored in `WaSetting`), e.g. duplicate responses:

1. Admin marks "underlying issue corrected" with a note (required for policy-type incidents).
2. No duplicate `textHash` detections in the observation window (default 30 min).
3. Gateway self-test passes (dry-run of the dedup + pause logic, no real send).
4. Socket open and stable ≥10 min; DB and main-app health OK; outbox revalidation dry-run succeeds.

All passing ⇒ incident status `RECOVERY_READY` and the banner: **RECOVERY READY** — "TDIS WhatsApp automation has passed its configured internal health checks. Review the incident and authorise resumption." The panel shows original reason, cause, what was corrected, each check, remaining warnings, and the explicit line that technical recovery says nothing about WhatsApp/Meta account standing.

### Resume

Always manual (admin, confirmation dialog, typed reason), recorded with who/when. Optional auto-resume only for incidents tagged *technical-low-risk* (e.g. connection instability) and only if an admin enabled it per incident type. Manual pauses and policy-type suspensions (opt-out, bulk, spike) can never auto-resume.

### Safe outbox drain after resume

Revalidate every HELD item: drop expired (quotes/availability default 30 min TTL), drop duplicates (`dedupeKey`), drop opted-out, re-check booking notifications against `BookingJob` status (still relevant?), then send by priority at a configurable rate (default 6/min, max 1 per conversation per 20s). Deferred inbound messages are listed for the admin with a choice: reprocess those younger than N hours, or leave them for staff to answer manually. Nothing is ever dumped at once.

---

## 9. Dashboard

New protected route group `src/app/(ops)/ops/whatsapp/…` reusing the existing design tokens (Inter / Inter Tight, `#123B58`), with light/dark themes. Pages match your navigation: Overview · WhatsApp Monitoring · Messaging Analytics · Customer Rankings · Group Analytics · Document & Image Extraction · Behaviour Analysis · Risk & Alerts · Emergency Controls · Recovery Monitoring · Event Logs · Settings.

- A persistent header strip on every page: connection status, bot state (RUNNING / PAUSED / SUSPENDED), risk level, and the red **PAUSE ALL AUTOMATED WHATSAPP OPERATIONS** button.
- Date filter (Today, Yesterday, Last 7/30 days, This/Previous month, Custom) shared across pages; all times Africa/Lagos.
- Charts: a small charting dependency (Recharts) is needed — the app has none today.
- Phone numbers masked; "Reveal" is a server call that checks role, logs to `OpsAuditLog`, and returns the number for that one row.
- Analytics read `WaHourlyRollup` (cheap) for ranges; only drill-downs touch `WaMessageEvent`, always with index-backed ranges and pagination. No analytics query runs in `whatsapp-service`.
- Exports (CSV) for rankings/logs, admin only, masked unless the exporter has reveal permission, audited.
- Notifications: in-dashboard alert bell (polling every 15s) + existing nodemailer for HIGH/CRITICAL emails to configured admin addresses. WhatsApp itself is not used to alert admins (it may be the thing that's broken or paused).

---

## 10. Decisions needed from you

- **D1 — Decided: Supabase Auth.** Ops admins sign in with Supabase Auth (the project already hosts the database). The server verifies the access token (public JWKS, or the legacy HS256 secret) and checks the Supabase user ID against `OPS_ADMIN_USER_IDS` / `OPS_VIEWER_USER_IDS`. User IDs, not emails, so a self-registered account with an admin's email address can't get in. The existing TDIS login is untouched.
- **D2 — Group auto-extraction.** Plan follows your spec (automatic in groups, silent on non-document images). Say if you'd rather keep the `Extract`/`X` gate for tickets in groups.
- **D3 — Passport fields in chat.** Plan: name in chat; passport number masked, DOB/nationality/expiry only in the dashboard. Say if staff need full numbers in the WhatsApp reply.
- **D4 — Admin alert email recipients** (can be set later in Settings).

---

## 11. Performance & security implications

- Hot-path cost per message: one in-memory state check + one buffered insert (flushed every 1s / 100 rows). No added network hop before replying.
- Postgres growth: ~2 event rows per handled message; with 180-day retention and a daily purge job this stays small for one number. Rollups keep long-range charts fast.
- PDF/vision work is bounded (size/page caps, concurrency 2, timeouts) and off the message path.
- PII: full phone numbers and extraction results AES-256-GCM encrypted with a key in env (`OPS_DATA_KEY`); masked copies for display; every reveal audited. Message *text* is not copied into the analytics tables (the assistant's existing `ChatMessage` log is unchanged).
- Internal endpoints on `whatsapp-service` (status, test hooks) require a shared-secret HMAC header.
- New dependencies: `jose` (token verification, added in Phase 0), `@supabase/supabase-js` (dashboard sign-in, Phase 1), `pdfjs-dist` (PDF text + page render), `sharp` (image quality/convert), `recharts` (charts). No new OCR vendor.

---

## 12. Phased implementation plan

Each phase ships independently, preserves existing behaviour, and ends with its own tests.

| Phase | Scope | Behaviour change for customers |
|---|---|---|
| **0. Foundations** ✅ | Server-side admin auth (D1); Prisma migration for the Phase 0 tables (each later phase adds its own); `MessagingChannel` interface + Baileys adapter; `WaGateway` wrapping both existing send closures (pass-through, recording only); `EventRecorder` for inbound/outbound/receipts/connection; DB-backed dedup. | None — record only. |
| **1. Control plane** ✅ | `WaControlState`, global + per-workflow pause enforced in the gateway, deferred inbound, HELD outbox, restart-safe state, audit log; Emergency Controls page with confirmation dialogs. | Admins can pause. |
| **2. Analytics** | Rollup job, Overview, WhatsApp Monitoring, Messaging Analytics (daily/weekly/monthly/custom, hourly view, comparisons), Customer Rankings, Group Analytics, masking + audited reveal, CSV export. | None. |
| **3. Extraction** | PDF/document support, async extraction queue, quality checks, MRZ validation, handwritten-name path, two-pass agreement, duplicate-file detection, manual review queue, retention, extraction analytics; group auto-extraction (D2). | PDFs and handwritten names now answered; groups get automatic extraction. |
| **4. Risk & alerts** | Baselines, 12 detectors, alert lifecycle, in-dashboard + email notifications, automated narrow suspension, Behaviour Analysis + Risk pages. | Bot may self-suspend on critical conditions. |
| **5. Recovery** | Recovery conditions, RECOVERY READY, manual resume flow, optional low-risk auto-recovery, safe outbox drain. | Resumes are gradual and filtered. |
| **6. Logs, settings, acceptance** | Event Logs explorer, Settings (thresholds, retention, recovery rules), retention purge job, full Part 20 acceptance run. | None. |

### Testing approach

- Unit (vitest, matching the flights setup): counting rules, idempotent insert, gateway decisions, MRZ check digits, PNR validation, detectors against synthetic event streams, recovery condition evaluation, outbox revalidation.
- Integration: a `FakeChannel` adapter that replays scripted inbound messages/receipts through the real pipeline against a test database — this is how "restart while paused", duplicate redelivery, spikes and recovery are tested without touching the real number.
- Live checks on the real number (passport, handwritten name, PDF, itinerary, group image, pause/resume) are done by you or staff from a phone; the plan lists them per phase. I won't send test traffic from the production number myself.

---

## 13. Phase 0 — what was built

| Piece | File |
|---|---|
| Tables `wa_channels`, `wa_conversations`, `wa_participants`, `wa_message_events`, `wa_ops_events`, `ops_audit_logs` | `prisma/schema.prisma`, `prisma/migrations/20261210_whatsapp_monitoring_phase0/migration.sql` (new tables only; nothing existing altered) |
| Supabase token verification + allowlist, `GET /api/ops/whatsapp/me` | `src/modules/whatsapp-ops/auth/opsAuth.ts`, `src/app/api/ops/whatsapp/me/route.ts` |
| Provider-neutral types, buffered idempotent recorder, send gateway, Prisma store | `whatsapp-service/src/monitoring/*` |
| Wiring: every send goes through `WaGateway`; inbound, receipts, connection changes and duplicates recorded; restart-safe duplicate check | `whatsapp-service/src/whatsapp.ts`, `messageHandler.ts`, `imageHandler.ts`, `searchOnly.ts` |
| Tests (19) | `npx vitest run --config vitest.ops.config.ts` |

Customer-visible behaviour is unchanged, with two deliberate exceptions:
- **Restart-safe dedup:** a message redelivered right after a restart that the database shows was already received is skipped instead of answered twice (DB check capped at 300 ms, treated as new on timeout/error).
- **Sends after a reconnect** go out on the current socket. Before this, a booking-poll follow-up captured the socket from when the message arrived and failed if the connection had been replaced meanwhile.

### Deploying Phase 0

1. ✅ **Applied to Supabase on 2026-12-10** with `prisma db execute` (both monitoring migrations, one transaction). **Do not run `npx prisma migrate deploy` against this database:** its migration history was never baselined (`0_init` isn't recorded as applied), so deploy would try to re-run `0_init` over existing tables. The database also has three tables not in `schema.prisma` (`domestic_route_observations`, `domestic_route_overrides`, `voice_takes`), so `prisma db push` would offer to drop them. Apply future monitoring migrations the same way: `npx prisma db execute --url "$DIRECT_URL" --file <migration.sql>`, after checking with `prisma migrate diff`.
2. whatsapp-service: set `DATABASE_URL` (and optionally `OPS_DATA_KEY`) and redeploy. Without `DATABASE_URL` it runs exactly as before with monitoring off.
3. Main app: set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `OPS_ADMIN_USER_IDS` (and `SUPABASE_JWT_SECRET` only if the project uses legacy JWT secrets).
4. In Supabase → Authentication: create the admin user(s), copy their UIDs into `OPS_ADMIN_USER_IDS`, and **turn off public sign-ups** unless the project needs them for something else.

---

## 14. Phase 1 — what was built

Dashboard: **`/ops/whatsapp`** (own root layout, Supabase sign-in, light/dark, responsive). Overview, Emergency Controls, and placeholders for the later sections. No mock numbers anywhere.

| Piece | File |
|---|---|
| Tables `wa_control_state`, `wa_outbox` | `prisma/migrations/20261210_whatsapp_monitoring_phase1/migration.sql` |
| Control plane (atomic, version-checked, audited) | `src/modules/whatsapp-ops/control.ts`, `GET/POST /api/ops/whatsapp/control` |
| Status for the header strip and controls page | `src/modules/whatsapp-ops/status.ts`, `GET /api/ops/whatsapp/status` |
| Bot-side state cache (2s refresh, local file, fail-safe) | `whatsapp-service/src/monitoring/control.ts` |
| Enforcement in the send gateway; booking results held | `whatsapp-service/src/monitoring/gateway.ts` |
| Gradual release after resume (≤ 6/min, expired discarded) | `whatsapp-service/src/monitoring/outbox.ts` |
| Inbound deferral; per-workflow checks before side effects | `whatsapp.ts`, `messageHandler.ts`, `imageHandler.ts`, `depositScheduler.ts` |
| Booking backstop in the main app | `BookingJobRepository.create` refuses WhatsApp bookings while BOOKING/GLOBAL is paused (no-op until the migration exists) |
| UI | `src/modules/whatsapp-ops/ui/*`, `src/app/(ops)/ops/whatsapp/*` |
| Tests (13 new, 32 total) | `npx vitest run --config vitest.ops.config.ts` |

**What a pause does**

- *Global:* nothing automated is sent (replies, poll follow-ups, scheduled reports, typing indicator). Incoming messages are recorded as `DEFERRED` and not passed to the assistant, so no search or booking starts. The socket stays connected and logged in.
- *Workflow:* new requests for that workflow are deferred before anything with side effects starts (booking, search, document reading, deposit check); its replies are blocked in the gateway; its scheduled job (daily report / hourly balances incl. forced sync) is skipped.
- *Booking results* produced while paused are held (6h expiry) and released one every 10s after resume; others are suppressed and logged.
- *Pause takes effect* within ~2s (the bot's refresh interval). The dashboard shows when the bot confirmed it. A message already handed to WhatsApp can't be recalled.
- *Restart while paused:* the bot loads `<AUTH_DIR>/tdis-control-state.json` before connecting, so it comes back paused even if the database is down (override the path with `CONTROL_STATE_FILE`).

**Known limits (addressed in later phases)**

- A "General assistant replies" or "Flight search" pause in full-assistant mode can only block the *reply* for messages the cheap pre-checks don't recognise; the assistant call itself still runs.
- Deposit "credit update"/airline-selection commands still update records while Deposit tracking is paused; only their replies are blocked.
- Messages deferred during a pause are not re-processed automatically (staff review them; Phase 5 adds a reprocess option).
- Resume is manual only; automated suspension, RECOVERY READY and revalidation beyond expiry come in Phases 4–5.

### Deploying Phase 1

Same as Phase 0 (§13) — both migrations are already applied; `@supabase/supabase-js` is a new main-app dependency. Open `/ops/whatsapp` and sign in with an allowlisted Supabase user.

## 15. Phase 2 — what was built

Messaging analytics, customer rankings, group analytics and WhatsApp monitoring, all from recorded events (no estimates, no sample data). All times and day boundaries are Africa/Lagos (UTC+1).

| Area | Where |
|---|---|
| Migration (3 nullable columns on `wa_channels`: `lastHeartbeatAt`, `connectionState`, `processStartedAt`), applied 2026-12-10 the same way as §13 | `prisma/migrations/20261210_whatsapp_monitoring_phase2/` |
| Bot: heartbeat every minute, `SERVICE_STARTED` event, connection state, group names (fetched once per group, refreshed every 6h, and on rename) | `whatsapp-service/src/monitoring/index.ts`, `whatsapp.ts` |
| Date ranges (today, yesterday, last 7/30 days, this/previous month, custom up to 366 days) and the matching previous period for comparisons | `src/modules/whatsapp-ops/analytics/range.ts` |
| Pure calculations (summary, uptime, busiest day/hour, customer insights, unusual group activity) | `analytics/compute.ts` |
| Queries | `analytics/queries.ts` |
| APIs (viewer+) | `GET /api/ops/whatsapp/analytics/{messaging,customers,customers/:id,groups}`, `GET /api/ops/whatsapp/monitoring`, `GET /api/ops/whatsapp/export?type=messaging\|customers\|groups` (CSV, audited `EXPORT_CSV`) |
| Reveal a full number (admin only, reason required, audited `PII_REVEAL_PHONE`; needs `OPS_DATA_KEY` on both the bot and the main app) | `POST /api/ops/whatsapp/analytics/customers/:id/reveal` |
| Pages | `/ops/whatsapp/{monitoring,messaging,customers,groups}`; shared filter bar, SVG charts (hover tooltips, table view, validated colour-blind-safe light/dark colours) |
| Tests (18 new, 50 total) | `analytics/analytics.test.ts` |

**How things are counted**

- *Received* = every incoming message recorded once (duplicates from WhatsApp are dropped by the unique key). *Answered* = incoming messages with at least one successful reply. *Unanswered* = needed a reply and got none (`RECEIVED` or `FAILED`). *Ignored* = intentionally not answered (e.g. group messages without @tdisbot). *Deferred* = kept while paused.
- *Reply time* = from the incoming message to the first successful reply to it (median and 90th percentile).
- *Bookings* come from `booking_jobs` whose `sessionKey` is `whatsapp:<chat>`. A booking made in a group counts for the group, not the person.
- *Uptime* uses connection open/close events plus the heartbeat: a bot process that stops without a close event counts as down from 3 minutes after its last heartbeat. Before the first event it shows "—", not 0%.
- *Unusually active group* = 20+ messages today and over 3× its 14-day daily average.
- Raw WhatsApp IDs never leave the server; customer rows carry an internal participant id and the masked number.

**Known limits**

- Everything is empty until the updated bot is deployed (it's what records events).
- Group names appear once the bot sees a new message in that group after deploying.
- "Delivered"/"read" depend on WhatsApp receipts; groups and people with read receipts off report fewer.

## 16. Phase 3: Document & image extraction (what was built)

**Recording.** Every document the bot tries to read writes one row to `wa_extractions`. That covers a photo, a photo sent as a file, or each PDF page that gave a result or failed. The row is written from `imageHandler.ts` / `pdfHandler.ts` through `sender.recordExtraction` → `monitoring.recordExtraction`, and it is written before the reply is sent. Each row holds:

- the kind (ID, TICKET, NOTE, NONE or ERROR) and whether the document was readable;
- the source (PHOTO, PDF or FILE_IMAGE) and the trigger (AUTO, or COMMAND for Extract / X / "use this name");
- the page number, the passenger count, whether a PNR, ticket number or date of birth was found, whether the bot replied, and how long the read took.

**Privacy.** The image is never stored. The reply text (names, PNR) is kept only AES-256-GCM encrypted with `OPS_DATA_KEY`. Without that key it isn't kept at all.

**Check level.** The vision parsers don't return a confidence score, so the level is rule-based (`whatsapp-service/src/monitoring/extraction.ts`, unit-tested):

- **HIGH**: everything found and validated. For a ticket, the PNR is 5–6 alphanumerics and the reply's first line is the PNR.
- **MEDIUM**: the reply is usable but worth a look. Examples: the ticket number was used because there is no PNR, the first and last names weren't split, or the document is a handwritten or typed list (always checked).
- **LOW**: unreadable, or the read failed.
- **NONE**: not a document.

MEDIUM and LOW rows, and deliberate requests that found nothing, enter the review queue as `PENDING`.

**API.**

- `GET /api/ops/whatsapp/extraction?range=…&kind=…&level=…&review=open` returns stats, a time series, the queue count and the latest 200 rows.
- `POST …/extraction/:id/review` takes `{decision: CONFIRMED|CORRECTED|DISMISSED, note}`. It is admin-only, a note is required for CORRECTED, and it is audited as `EXTRACTION_<decision>`.
- `POST …/extraction/:id/reply` takes `{reason}`. It is admin-only, needs a reason of 5–500 characters, decrypts the reply and is audited as `PII_VIEW_EXTRACTION`.

**Main app.** For an ID, `/api/assistant/document` now also returns `namesSplit` and `hasDateOfBirth`. Both are additive, and the reply format is unchanged.

**Migration.** `20261210_whatsapp_monitoring_phase3` creates `wa_extractions`. It was applied with `prisma db execute`, as in earlier phases.

## 17. Settings: editable reply templates (what was built)

**Scope.** The bot has 53 fixed messages: errors, prompts, progress and queue messages, payment prompts, Help Center pages and admin alerts. All 53 are editable in Settings. Two things are not, as agreed: replies written by the AI, and data layouts (PNR first line with names under it, flight result lists, booking amounts, balance reports).

**Catalogue.** `src/modules/whatsapp-ops/templates/catalog.ts` is pure and shared by the bot and the main app. Each template has:
- a key, group, audience, label and description;
- its placeholders, each marked required or optional, with a sample value;
- its default text, which is exactly the original wording.

The catalogue also holds the rules: `validateTemplate` rejects an empty message, anything over 4000 characters, unknown `{names}` and missing required placeholders. `resolveTemplate` uses a saved edit only while it still passes those rules, and otherwise falls back to the default.

**Storage.** `wa_reply_templates` holds only edited templates, with primary key (channelId, key); saving the default wording deletes the row. Every change is audited as `TEMPLATE_UPDATE` or `TEMPLATE_RESET`, with the before and after text, and the history view reads from that audit trail.

**Bot.** `monitoring/templates.ts` refreshes the edits every 30 s and keeps a copy in `AUTH_DIR/tdis-reply-templates.json`, so a restart while the database is down still uses them. Use `replyText(key, vars)` from `./monitoring`.

**Main app.** `templates/server.ts` provides `await replyText(key, vars)`, with a 30 s cache that falls back to the defaults on database errors. The document, passport and quote routes use it.

**API.**
- `GET /api/ops/whatsapp/templates` lists every template.
- `PUT /api/ops/whatsapp/templates/:key` with `{text}` saves an edit. Admins only.
- `DELETE /api/ops/whatsapp/templates/:key` resets to the default. Admins only.
- `GET /api/ops/whatsapp/templates/:key/history` returns the change history.

**Tests and the database.** The bot's monitoring module uses the no-op store and no local files when running under test (NODE_ENV=test, JEST_WORKER_ID or VITEST). The root jest setup loads `.env`, which once pointed a test run at production.

## 18. Phase 4: Behaviour Analysis and Risk & Alerts (what was built)

**Checks.** `src/modules/whatsapp-ops/risk/` is shared by the bot and the website, and unit-tested:

- `baseline.ts`: what is normal for each hour of the day (Lagos), from the last 28 days. Under 14 days of history, a fixed limit of 60 sent per hour is used. This is by hour of day, not hour of week (§7), because there is too little history for the latter.
- `detectors.ts`: 14 checks, each with its counts ("observed"), its meaning ("inferred") and what to do.
- `alerts.ts`: one open alert per check, closed after 30 normal minutes. Closed by hand, it stays quiet for an hour unless it gets worse.
- `load.ts`: the database reads, one at a time, because the session pooler allows only 15 clients in total.

**Bot.** `monitoring/risk.ts` runs the checks every minute per number and writes `wa_alerts`. A failure is logged and never touches a reply. "STOP" in a private chat sets `optedOutAt`; that and complaints are recorded as `FEEDBACK_*` events, without the words.

**Automatic protection.** Off until an admin turns it on, per number (`wa_control_state` row `PROTECT:AUTO_SUSPEND`). It acts only on REPEATED_REPLY, SPIKE and OPT_OUT, when critical or high for 15 minutes, once per alert. Resuming is always done by a person.

**API.** `GET risk`, `GET behaviour`, `POST risk/alerts/:id` (`ACKNOWLEDGE`, or `RESOLVE` with a note), `POST risk/protection` (`{on}`). The POSTs are admin-only and audited.

**Migration.** `20261220_whatsapp_monitoring_phase4` creates `wa_alerts`, with row level security on. Until it is applied the checks are shown live, but no alerts are kept.

**Not built.** Email alerts (no recipients chosen), and baselines or thresholds editable in Settings.
