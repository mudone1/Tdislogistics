# TDIS Logistics flight search: QA report (Stage 6)

> **Date:** 8 December 2026 · **Build:** production build (`next build` + `next start`), **sample fares** (`TDIS_FLIGHTS_SOURCE=mock`)
> **Browser:** Microsoft Edge (Chromium) on Windows 11, through Playwright · **Phone profile:** Pixel 7 (412 × 915, touch)

## Summary

| Suite | Result |
|---|---|
| Unit tests (`npm run flights:test`, Vitest) | **105 / 105 passed** (8 files, incl. the live provider on the bot’s quote search with a fake connector) |
| End-to-end QA (`npm run flights:e2e`, Playwright) | **27 / 27 passed** (desktop 24, phone 3), run on `localhost/flight` |
| Type check (`tsc --noEmit`) | no errors in the flight search’s files; dashboard Jest suite 111 / 111 passed |
| Production build of the whole TDIS app (`npm run build`) | builds; all dashboard routes present and unchanged |

The suites can be re-run at any time from the repository root: `npm run flights:test` and `npm run flights:e2e` (both use sample fares; nothing calls the live connector).

## Checklist (docs/flights/01 §9)

| Check | How it was tested | Result |
|---|---|---|
| NL: every brief example + 40 or more phrasings fill the right fields | 54 unit-test phrasings, plus e2e typed searches on desktop and phone | ✅ |
| NL: missing fields trigger a clarification, and no search runs until answered | e2e: "to Kano tomorrow" with no departure shows the question; answering "Lagos" runs LOS → KAN | ✅ |
| Form and NL with the same inputs give identical result links | e2e: "Abuja to Lagos tomorrow" typed vs. picked in the form, compared URLs | ✅ |
| Prices: 1A · 2A · 2A+1C · 2A+1C+1I · round trip × 3A | e2e for each: summary-bar total = expected; quotation lines add up to the total | ✅ |
| Same city · past date · return before departure · infants > adults | e2e in the form, on tampered result links and directly on `/api/flights/search` | ✅ (see note 1) |
| No "sample" branding; TDIS logo watermark on both images | Sample PNGs regenerated and reviewed (`docs/flights/samples/`) | ✅ |
| Page fares equal the TDIS quote code | Unit tests: the page prices with `cabinBucketsForFlight` / `nextFareInCabin` from `formatFlightResults.ts`; bot Jest suite 111 / 111 | ✅ |
| PNG size | e2e downloads both PNGs and reads the file header: **2160 × 2700** (1080 × 1350 at 2×) | ✅ |
| PNG opens and reads clearly in WhatsApp on Android and iOS | Needs a real phone | ⏳ **manual** |
| Layout at 360, 390, 768, 1024, 1440 px | e2e: no sideways scrolling on the landing page or results; screenshots reviewed | ✅ |
| An airline failing mid-search leaves the other results working | e2e: one airline's answer replaced by a timeout; the "Couldn't reach …" line shows, other cards stay selectable and quotable | ✅ |
| Keyboard use with visible focus | e2e: airport picker, search and card selection by keyboard only; focus outline present | ✅ |
| Live fares from the connector service | Needs `CONNECTOR_SERVICE_URL` / `CONNECTOR_SERVICE_API_KEY` | ⏳ **pending settings** |
| Lighthouse mobile performance ≥ 90 (F1) | Not run yet; best done on the Vercel preview | ⏳ at deployment |

**Note 1:** the form stops impossible input before it happens. A return date earlier than the departure date snaps to the departure date, and the "+" button for infants is disabled once infants equal adults. Results links and the API reject the same cases independently.

## Re-run after the direction update (9 December 2026)
The page moved to `/flight` on the existing TDIS site. It now takes its fares only from the existing TDIS code: the bot’s quote search, plus the bot’s own fare-class and “next fare up” functions, now exported and used directly. The page’s own service-charge setting was removed, and the quotation and comparison images carry a faint TDIS logo watermark instead of a “SAMPLE FARES” stamp. All suites were re-run: Vitest 105 / 105, Jest 111 / 111, Playwright 27 / 27 (incl. `/flight` serves the page and `/` is unchanged).

## Issues found and fixed

| # | Issue | Fix |
|---|---|---|
| 1 | On narrow phones the date strip opened scrolled to the left, so the chosen date sat at the edge and later dates were hidden | The strip now centres the chosen date (checked at every width in e2e) |
| 2 | Three TypeScript errors left from Stage 3 | Fixed; type check clean |
| 3 | At 360 px the results column grew 23 px wider than the screen once Air Peace, Aero, Arik and Ibom joined the results | The results grid columns are capped at the screen width |

One finding was **not a bug**. "Return in 9 days" counts from the outbound date, which is the deliberate, unit-tested behaviour, so the e2e test was corrected instead.

## Feature demo (Stage 5)

| File | Length | Shows |
|---|---|---|
| `docs/flights/demo/tdis-flights-demo-desktop.webm` | 67 s, 1280 × 800 | Typed search (round trip, 2 adults + 1 child) → results streaming in → sort → outbound and return picked → quotation with a name → PNG download → all-options image download |
| `docs/flights/demo/tdis-flights-demo-phone.webm` | 39 s, 390 × 844 | Classic form (Abuja → Port Harcourt, 2 adults) → results → pick → quotation → PNG download |

Both use sample fares (the quotation carries the "SAMPLE FARES" stamp). Re-record with `npm run flights:demo`, for example with live fares once the connector is configured.

## Still to do before go-live
1. Run with live fares once the connector settings are added to `.env.local`.
2. Open the two PNGs in WhatsApp on an Android and an iOS phone.
3. Lighthouse check on the Vercel preview.
4. Settle the open decisions in docs/flights/01 §8 (service charge, child and infant pricing, validity, contact details). They are placeholder values today.
