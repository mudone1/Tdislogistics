# TDIS Logistics flight search — Requirements, Architecture & Implementation Plan

> **Project:** the **B2C Platform**: a customer-facing flight search and quotation page on the TDIS site, branded **TDIS Logistics**, at **`/flights`**.
> **Status:** Stages 1–2 approved (8 December 2026). Stage 3 built. Stage 4 end-to-end suite and Stage 6 QA done on sample fares (see `02-qa-report.md`). Stage 5 demo recorded: `docs/flights/demo/tdis-flights-demo-desktop.webm` and `tdis-flights-demo-phone.webm`; re-record with `npm run flights:demo`. **8 December 2026: renamed to TDIS Logistics, moved to `/flights` on the main TDIS address (no subdomain), and switched to the bot's own quote search code (see §4.6a and §4.7).**
> **Date:** 8 December 2026

---

## 0. Project identity and naming convention

| Name in every task, commit and bug report | What it means | Where it lives |
|---|---|---|
| **TDIS Corporate Website** | The existing TDIS Logistics website, landing page and staff dashboard (sales reports, airline balances, travel assistant, WhatsApp bot, explainers) | Repository root (`/src`, `/connector-service`, `/whatsapp-service`) |
| **TDIS flight search** (the **B2C Platform**) | The public page where anyone can search for flights and download a quotation | Inside the TDIS app (`src/flights`, `src/app/(flights)/flights`), at `/flights` |

**Name (decided 8 December 2026):** the page carries the **TDIS Logistics** name and logo. It has no separate product name. An earlier working name was dropped at the owner's request.

Conventions:
- Commits for this project start with `Flights:` (for example `Flights: add NL parser tests`).
- Bug reports and requests say **"flight search"** or **"Corporate Website"**, never just "the website".
- The flight search code never imports staff-only features (booking automation, sales reports, deposits, staff profiles).

---

## 1. Design reference study

**Reference:** *Flight Finder – Mobile Airline Booking App*, by Faruk Hossain on Dribbble.

| What the reference does | How the flight search uses it |
|---|---|
| Near-black screens (`#020203`) with one bright accent (`#FFDE00` yellow) | Deep TDIS navy (`#0B2232` → `#123B58`) as the dark base, with **TDIS gold `#C07C4C` / `#D9A06B`** as the single accent. This gives the same premium, high-contrast feel in TDIS colours. |
| A full-bleed aircraft photo on the splash screen ("Your Journey Made Memorable") | The landing hero: a night-sky gradient, a large headline and the search card directly below it |
| Very large, bold IATA codes (`LON` → `DXB`) joined by a line with a plane in the middle, city names in small grey text underneath | Used in the search card, every result card and the quotation |
| A bright "Choose your aircraft" card showing the passenger count and the route | The selected-flight summary card is gold, so the choice stands out |
| Pill segmented toggles (List / Map) | Trip type toggle (One-way / Round trip) and the results sort control |
| Dark result cards, each with the airline mark, flight number, and codes joined by a plane line | Result cards follow the same layout: airline, times, codes, duration, stops, seats and price |
| Rounded corners of about 24px, soft greys (`#AEAEAE`, `#E1E5EB`), a modern geometric sans-serif | Corners of 20–28px, Inter font (already used by the TDIS Corporate Website) |

**Brand rules:**
- The colours come from the TDIS Corporate Website's design tokens (`tailwind.config.ts`, `globals.css`): navy `#184F73`, navy-dark `#123B58`, navy-light `#3D86AC`, gold `#C07C4C`, gold-light `#D9A06B`, gold-pale `#F4E6D8`.
- The logo (`public/images/Tdis_logo.jpeg`) is used **unchanged**. It is a JPEG with a white background, so on dark surfaces it always sits on a white rounded plate. We never recolour it, crop it or place it on a transparent background.
- 🔶 *To confirm:* is there a vector (SVG/PNG with transparency) version of the logo? It would look sharper on the quotation. Is navy/gold the official palette, or are the logo's own indigo (`#1F1A5E`) and taupe the official colours?

---

## 2. Requirements

### 2.1 Functional requirements (version 1)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| F1 | TDIS-branded landing page | Hero, search card, "how it works", partner airlines, contact. Lighthouse mobile performance score of 90 or more. |
| F2 | Conventional search | From/To airport pickers with type-ahead (city, airport name or IATA code), a swap button, a date picker, a return date (round trip only), One-way/Round-trip toggle, and a passenger stepper for Adults, Children (2–11) and Infants (under 2) |
| F3 | Validation | Origin and destination cannot be the same. Dates cannot be in the past. Return date must be on or after departure. Infants cannot outnumber adults. At most 9 seats. |
| F4 | Natural-language (NL) search | A single text box. The text is parsed into the **same search object** the form produces, and the form fields fill in visibly so the customer can see and correct them. |
| F5 | NL clarification | If the origin, destination or date is missing or unclear, show a chip prompt ("Which city are you flying from?") and highlight the empty field. The search does not run until the required fields are filled. |
| F6 | One search pipeline | Form search and NL search both call `runSearch(SearchRequest)`. Results look and behave the same. |
| F7 | Results | One card layout for every result: airline name and logo, flight number, departure/arrival times and airports, duration, stops, seats left (when known), price per adult, and fare conditions (baggage, refund rules) when known. Results can be sorted by Cheapest, Earliest or Fastest, and filtered by airline. |
| F8 | Progressive loading | Each airline's results appear as soon as that airline replies. Airlines still searching show skeleton cards. Airlines that fail show a gentle "couldn't reach X" line, and the search does not fail as a whole. |
| F9 | Selection | Tapping a card selects it. Round trip: pick the outbound flight, then the return flight. A summary shows the price breakdown before the quotation. |
| F10 | Optional passenger details | Lead passenger name, phone and email (all optional) to print on the quotation |
| F11 | Quotation | Branded itinerary-style graphic (see §5) with the correct per-passenger and total prices, quotation date, reference number, validity period, terms and TDIS contact details |
| F12 | Download | PNG at **1080 × 1350 px (Instagram portrait, 4:5)**, 2× pixel density, also sharp on WhatsApp. "Share" through the Web Share API on phones. |
| F13 | Comparison graphic (added 8 Dec 2026) | One downloadable 1080 × 1350 image of the **whole search**: every airline's cheapest fare on each leg side by side, per adult and for the whole party, plus the "fare on request" airlines. |

### 2.2 Non-functional requirements

- **Responsive:** designed mobile-first for 360 px screens and up, with a two-column desktop layout from 1024 px.
- **Cost:** no paid flight-data API in version 1. Reuse the existing connector service. Avoid duplicate searches (see §4.4).
- **Accessibility:** WCAG AA contrast, full keyboard use, labelled controls, visible focus.
- **Privacy:** passenger details stay in the browser and are only drawn onto the quotation. Nothing is stored in version 1.
- **Part of the TDIS site:** the page lives at `/flights` with its own root layout. The staff dashboard looks and behaves exactly as before, and the page never loads the dashboard's login, Firebase, service worker or styles.

### 2.3 Out of scope for version 1 (designed for, not built)
Booking, passenger details for ticketing, payment, ticket issuing, customer accounts, booking history, booking management.

---

## 3. What already exists in the TDIS Corporate Website, and what the flight search reuses

| Existing asset | Location | Reused? |
|---|---|---|
| Deterministic NL parser (route, dates, round trip) | `src/modules/travel-assistant/parser/parseFlightQuery.ts`, `aliases.ts` | **Yes**, extended with passenger counts, "next Friday", "in N days" and clarification flags |
| Airport aliases (about 30 Nigerian airports plus Accra) | `parser/aliases.ts` | **Yes**, extended with display names, cities and airport names for the pickers |
| The bot's quote search: airline choice per route, one connector call per airline, timeouts, retry, cabin filter | `travel-assistant/search/quoteSearch.ts` (`airlinesToQuery`, `searchAllAirlines`), calling `connector-service` → `POST /internal/travel-assistant/search` | **Yes, the same code.** It was moved out of `ConversationOrchestrator.ts` unchanged so both the bot and the page call it (§4.6a). The API key never reaches the browser. |
| Flight types (`FlightOption`, `FareClassOption`) | `travel-assistant/core/types.ts` | **Yes**, mapped into the page's own `FlightOffer` type, so the UI is not tied to scraper output |
| Air Peace, Ibom, Aero, Arik | `search/directBookingLinks.ts`, FlyBro through the connector | **Searched live** through FlyBro on domestic routes, as the bot does. An airline that flies the route but is not searched live is shown as "Fare on request". |
| Airline logos | `public/airline-logos/*.svg` | **Yes** |
| Quote image (Satori / `next/og`) | `src/app/api/assistant/quote-image/route.tsx` | The approach is reused, but with a new design. The current image is a list of fares, not an itinerary. |
| LLM orchestrator (Mistral/Gemini/Groq) | `travel-assistant/ai/*` | **Not in version 1.** It is staff-oriented and costs money per call. It is planned as an *optional fallback* when the deterministic parser gives up (see §4.3). |
| Booking automation (Book-on-Hold) | `travel-assistant/booking/*`, `connector-service /book-hold` | Not in version 1. It is the natural starting point for the booking phase (§6). |

**How code is shared:** the page imports the bot's modules directly from `src/modules/travel-assistant` (quote search, airline list, aliases, fare rules, flight types). It never imports Prisma, Firebase or staff modules.

---

## 4. Proposed architecture

### 4.1 Stack
- **Next.js 15 (App Router) + React 19 + Tailwind**, the same stack as the TDIS Corporate Website, so the team already knows it. It is built **inside the TDIS app** (same repository, dependencies and Vercel project) and served at **`/flights`** (§4.7). It has its own root layout, so it never loads the dashboard's login, Firebase, service worker or styles.
- No database in version 1. Search results are temporary, and quotations are built from the selected offer in the browser.
- Graphics (quotation and comparison): drawn **in the browser on a canvas** at 1080 × 1350, 2× density. Changed from the server-side `next/og` plan: no server cost or extra API call per download, it works the moment the customer taps Download, and the browser font has the ₦ glyph. Same-origin logos only, so the canvas can always be exported.

### 4.2 Layers and folders

```
src/
  app/
    (dashboard)/              the staff dashboard, unchanged (own root layout)
    (flights)/flights/        the page's root layout, page, styles and icon
    api/flights/search/       streams results (NDJSON), one line per airline
  flights/
    components/               search card, pickers, results, quotation sheets
    features/
      search/                 SearchRequest model, validation, NL parser, search service
      results/                FlightOffer model, normaliser (bot's fare rule), sorting
      quote/                  pricing engine (the only money code), quote model, 1080 × 1350 graphics
      booking/                interfaces only (see §6)
    providers/                TdisSearchProvider (live, the bot's quote search) and mock (local only)
    lib/                      airports, airlines, money, dates, config, cache, rate limit
    e2e/                      Playwright QA suite and demo recorder
  modules/travel-assistant/   the bot's code; search/quoteSearch.ts is shared by the bot and the page
public/airline-logos/         airline logos (TDIS logo in public/images)
docs/flights/                 these docs, QA report, prototype, demo videos
```

**Rule:** UI → features → providers. Providers never import UI. Every page reads and writes a `SearchRequest` and never reads raw scraper output.

### 4.3 The single search pipeline

```
 [Form fields]──┐
                ├─► SearchRequest ─► validate ─► GET /flights?… ─► POST /api/flights/search ─► providers (parallel)
 [NL text box]──┘        ▲                                                     │
   parseNaturalLanguage  │ fills the form visibly,                              ▼
   → {request, missing}  │ asks only for missing fields         FlightOffer[] (normalised) streamed
                         └────────────────────────────          → one ResultsList component
```

```ts
interface SearchRequest {
  tripType: "ONE_WAY" | "ROUND_TRIP";
  origin: string;        // IATA
  destination: string;   // IATA
  departDate: string;    // YYYY-MM-DD
  returnDate?: string;
  passengers: { adults: number; children: number; infants: number };
  cabin?: "ECONOMY" | "BUSINESS";
}
```

The NL box can only *produce* a `SearchRequest`; it has no search path of its own. That is how F6 (one pipeline) is guaranteed.

**NL interpretation** is deterministic first: free, instant and testable. Supported phrasing:
- Routes: "A to B", "from A to B", "A-B", "ABV LOS", any known city, airport or code
- Dates: today, tomorrow, "next Friday", "this Saturday", "on the 15th", "15 Jan", "January 15", "15/01", "in 3 days"
- Return: "return on the 20th", "round trip", "back on Sunday"
- Passengers: "two adults", "2 adults and 1 child", "for 3 people", "with my baby" (counts as 1 infant)
- One-way: "one way" sets the trip type explicitly

When the parser cannot fill a required field, the UI asks for that field only. An optional LLM fallback (the Groq key already exists in the TDIS Corporate Website) can be switched on later for unusual phrasing. It would be called **only when** the deterministic parser returns nothing, which keeps cost close to zero.

### 4.4 Search performance and cost (the main risk)
The existing searches run a headless browser per airline (up to about 38 s per airline) on Railway, which has tight memory limits. Public traffic needs protection:

1. **Streaming:** `/api/flights/search` returns NDJSON, so the first airline shows as soon as it finishes instead of after the slowest one.
2. **Caching at two levels:** the connector service already caches for 3 minutes. The page adds a 5-minute cache per airline keyed by `route+date`, and only searches the airlines not in it, so popular routes are searched once for many customers. The passenger count is **not** in the cache key: the price is calculated per passenger afterwards.
3. **Route filtering:** the bot's `airlinesToQuery` decides which airlines are called for the route.
4. **Rate limiting:** a limit per IP (for example 10 searches per 10 minutes), plus a Turnstile check only after unusual volume.
5. **Connector queue:** the connector service gets its own queue for public search traffic, so public searches can never block staff Book-on-Hold jobs. 🔶 *We need to agree on Railway sizing.*

### 4.5 Pricing engine (`features/quote/pricing.ts`)
This is one pure, unit-tested function. The UI never does its own price arithmetic.

```
perPaxFare[type]  = base fare for that passenger type (from the fare class; fallback below)
legTotal          = Σ over passenger types (count × perPaxFare[type])
charges           = service charge (configurable, per passenger or per booking) + taxes if itemised
grandTotal        = Σ legs + charges
```
- **Adult** fare is used as returned by the airline.
- **Child and infant** fares: the scrapers currently return adult fares only. Version 1 shows child fares **equal to the adult fare**, and infants as **"priced on request"** (or a configurable percentage). It labels these clearly as estimates and does not guess silently. 🔶 *Needs a decision (see §8).*
- All amounts are whole naira (integers). No floating-point currency.
- Round trip: outbound plus return, each with its own per-passenger and total lines.
- The quotation shows a per-passenger price, a subtotal per leg, charges and a **grand total**. Each line is printed as `count × unit = total` so anyone can check it.

### 4.6 Quotation
- Reference number `TDIS-YYMMDD-XXXX`; the PNG is saved as `TDIS-Quote-YYMMDD-XXXX.png` (date plus random suffix). Valid until the end of the next business day, or "subject to availability" (configurable).
- The image is built from `QuoteModel`, not from a screenshot.
- 1080 × 1350 px (Instagram portrait), 2× density. Sections stretch or shrink so one-way and round-trip quotations both fill the frame.

### 4.6a Fare accuracy: the bot's own search code (8 December 2026)
The page searches with **the WhatsApp bot's own quote search code**, not a copy. `airlinesToQuery` and `searchAllAirlines` were moved unchanged from `ai/ConversationOrchestrator.ts` into `search/quoteSearch.ts`; the bot imports them from there, and so does the page's `TdisSearchProvider`. That means the same airline list for the route (Enugu Air, United Nigeria, XeJet, Rano, ValueJet; Air Peace, Aero, Arik and Ibom through FlyBro on domestic routes; TravelAtal on international routes), the same timeouts (38 s, 40 s for FlyBro), the same single retry for a failed airline, and the same cabin filter.

`searchAllAirlines` gained one optional argument, `onAirline`, called with each airline's result as soon as it is final. The page uses it to stream results; the bot doesn't pass it, so the bot behaves exactly as before. The page asks for all three cabins (Economy, Premium Economy, Business), as the bot does when a customer asks for them, and shows Economy first with the higher cabins tagged.

Each result is priced with the bot's own rule from `formatFlightResults.ts`: per cabin, the cheapest fare class that isn't sold out, and when only 1–2 seats are left, the next fare up is shown too. A quote on the page therefore equals the bot's quote for the same route and date. Sample fares (`MockProvider`) exist only for local development and tests; the server refuses them on the production deployment, and every sample graphic is stamped "SAMPLE FARES".

**Known issue in the Corporate Website's parser (not changed here):** `parseFlightQuery.ts` reads "15th **of** January" as 15 December, because its date pattern doesn't allow "of". The flight search's parser handles it.

### 4.7 Hosting (changed 8 December 2026)
- Deployed **with the TDIS app** on its existing Vercel project (`tdislogistics.vercel.app`). No separate project and **no subdomain**: the page is at `/flights` on the main address.
- Environment variables (same Vercel project): `CONNECTOR_SERVICE_URL` and `CONNECTOR_SERVICE_API_KEY` are already set for the bot, so live fares need nothing new. Add `TDIS_FLIGHTS_SEARCH_RATE_LIMIT` and the `NEXT_PUBLIC_TDIS_FLIGHTS_*` pricing and contact settings (see `env.example`).

---

## 5. Quotation layout (approved in the prototype)

1. **Header band (navy):** TDIS logo on a white plate, "Flight Quotation", reference number and issue date
2. **Route hero:** big codes `ABV ✈ LOS`, city names, trip type and date(s)
3. **Passengers:** lead name (if given) and counts per type
4. **Flight segment(s):** a ticket-style block with a perforated edge: airline and logo, flight number, departure and arrival times, duration, stops, cabin/fare class, baggage
5. **Fare breakdown:** `2 × Adult @ ₦85,000 = ₦170,000`, then charges, then a **TOTAL** in gold
6. **Terms:** fares subject to availability until ticketed, validity, fare rules belong to the airline, child/infant fares are estimates
7. **Footer:** TDIS phone, WhatsApp, email, address and website

---

## 6. Preparing for the booking phase (no booking code is built in version 1)

| Future capability | What version 1 does now so it fits in later |
|---|---|
| Booking | `FlightOffer` keeps `provider`, `providerOfferRef` and `fareClass`. These are exactly what `startBookOnHold` needs. |
| Passenger information | `Passenger` type (`title, first, last, dob, type, phone, email`) is already used for the optional quotation details |
| Confirmation and PNR | `features/booking/` defines `BookingProvider` (`hold`, `confirm`, `cancel`) with the connector service's Book-on-Hold as the first adapter |
| Payment | `PaymentProvider` interface (Paystack or Flutterwave planned). The quotation reference becomes the payment reference. |
| Ticket and itinerary delivery | The quotation template is a reusable "document" renderer; the e-ticket and itinerary use the same engine |
| History and management | A database (Postgres/Prisma, separate schema `flights`) is added only at this point, with the quotation as the first saved record |

---

## 7. Implementation plan (following the TDIS development process)

| Stage | What | Output |
|---|---|---|
| 1. Documentation | This document | ✅ for review |
| 2. Design prototype | Clickable HTML prototype with mock data and a working PNG download | ✅ `docs/flights/prototype/index.html`, waiting for **visual approval** |
| 3a | Set up the flight search app, design tokens, airports/airlines data, `MockProvider` | Landing page and search form with mock results |
| 3b | NL parser extension and clarification UI, with unit tests (≥ 40 phrasings) | NL box fills the same form |
| 3c | Live provider on the bot's quote search, streaming `/api/flights/search`, cache, rate limit | Live results |
| 3d | Results list, sort/filter, selection, round trip | |
| 3e | Pricing engine (unit-tested), quotation model, PNG renderer, share | Downloadable quotation |
| 4. Local testing | Playwright end-to-end tests: form search, NL search, round trip, 1/2/5 passengers, download | Test report |
| 5. Feature animation | Recorded walkthrough (screen capture/GIF) of search → select → quote → download | Demo video |
| 6. QA | Checklist in §9 on mobile and desktop | Sign-off |
| 7. Deployment | Vercel preview, then merge to `main` after approval | Live on the vercel.app domain |

---

## 8. Open decisions (Stage 3 uses the placeholder defaults; all are settings in `.env`)

1. ~~Name~~: **TDIS Logistics**, at `/flights` (decided 8 December 2026).
2. **Palette:** confirm navy/gold, as used by the TDIS Corporate Website.
3. **Logo:** a vector or transparent-background version, if available.
4. **Service charge:** shown as a separate line, or built into the fare? How much, and per passenger or per booking? (TravelAtal fares already include ₦150,000.)
5. **Child and infant pricing:** equal to adult, a percentage, or "on request"?
6. **Quotation validity:** how many hours?
7. **Contact details for the quotation:** phone, WhatsApp, email, address.
8. ~~Air Peace / Ibom / Arik / Aero~~: now searched live through FlyBro, as the bot does.
9. **International routes** (TravelAtal): in version 1, or domestic only?
10. **"Next Friday":** said on a Tuesday, should it mean this coming Friday (the current behaviour) or the Friday of next week? Customers use both; the form always shows the date it picked so they can correct it.

## 8a. Prototype verification (8 December 2026)
- All four NL examples in the brief, plus seven more phrasings, filled the correct fields: round trip, "for 2 adults and 1 child", "with my baby", "in 3 days", "ABV-LOS 12/12", and a sentence with only a destination (which triggers a clarification).
- Round trip with 2 adults and 1 child: (2+1) × ₦68,000 + (2+1) × ₦107,000 = **₦525,000**. The on-screen breakdown and the quotation image show the same lines and total.
- Quotation image renders at 2160 × 4060 px (1080 px wide at 2× density).
- Layout checked at 375 px (mobile) and desktop: no sideways scrolling.

---

## 9. QA checklist (Stage 6)
- NL: every example in the brief, plus 40 or more phrasings, fills the correct fields. Missing fields trigger a clarification.
- Form and NL searches with the same inputs give identical result URLs and pages.
- Prices: 1A; 2A; 2A+1C; 2A+1C+1I; round trip × 3A. The total equals the sum of the lines, on screen and in the PNG.
- Validation edge cases (same city, past date, return before departure, infants > adults).
- PNG opens and reads clearly in WhatsApp on Android and iOS.
- Layout checked at 360, 390, 768, 1024 and 1440 px.
- An airline failure partway through a search leaves the other results working.
