# TDIS Logistics flight search

The public flight search and quotation page of the TDIS site. Anyone can search every airline, pick flights and download a quotation. It is built **inside the TDIS app** (this repository) and lives at **`/flights`** on the main TDIS address, for example `https://tdislogistics.vercel.app/flights`. There is no separate subdomain.

- Requirements and architecture: [01-requirements-and-architecture.md](01-requirements-and-architecture.md)
- QA report and demo videos: [02-qa-report.md](02-qa-report.md), [demo/](demo/)
- Approved design prototype: [prototype/index.html](prototype/index.html)

## Run locally (from the repository root)

```bash
npm install
# in .env.local: TDIS_FLIGHTS_SOURCE=mock for sample fares (see env.example)
npm run dev                 # http://localhost:3000/flights
npm run flights:test        # unit tests (Vitest)
npm run flights:e2e         # end-to-end QA (Playwright, uses Microsoft Edge)
npm run flights:demo        # re-records docs/flights/demo/*.webm
```

For **live fares**, set `TDIS_FLIGHTS_SOURCE=connector` (the default). The page uses the `CONNECTOR_SERVICE_URL` / `CONNECTOR_SERVICE_API_KEY` the TDIS app already has.

## Same search as the WhatsApp bot

Searches run through the bot's own quote search, `src/modules/travel-assistant/search/quoteSearch.ts`. The bot and this page call the same functions:

- `airlinesToQuery` picks the airlines for the route. Domestic routes cover Enugu Air, United Nigeria, XeJet, Rano and ValueJet, plus Air Peace, Aero, Arik and Ibom (through FlyBro) where they fly the route. International routes add TravelAtal.
- `searchAllAirlines` runs the search: one connector call per airline, the bot's timeouts, one retry for a failed airline, and the bot's cabin filter.

The page passes an `onAirline` callback, so each airline's fares appear as soon as that airline answers. The bot does not pass it and works exactly as before. A quote here therefore matches the bot's quote for the same route and date.

## Where things are

| Path | What it holds |
|---|---|
| `src/app/(flights)/flights` | The page's own root layout, page, styles and icon (no dashboard login, Firebase or service worker) |
| `src/app/(dashboard)` | The staff dashboard, unchanged, in its own route group |
| `src/app/api/flights/search` | Search API: NDJSON stream, one line per airline |
| `src/flights/components` | UI: search card, pickers, results, quotation sheets |
| `src/flights/features` | Search model and NL parser, results normaliser, pricing engine and graphics, booking interfaces |
| `src/flights/providers` | Fare sources: `TdisSearchProvider` (live, the bot's quote search) and `MockProvider` (local only) |
| `src/flights/e2e` | Playwright QA suite and demo recorder |
| `src/modules/travel-assistant/search/quoteSearch.ts` | The bot's quote search, shared by the bot and this page |
| `public/airline-logos`, `public/images/Tdis_logo.jpeg` | Airline logos and the TDIS logo |

The page never imports Prisma, Firebase or staff features.

## Deploy (after approval)

It ships with the TDIS app on the same Vercel project and needs no new domain. Add the `NEXT_PUBLIC_TDIS_FLIGHTS_*` settings from [env.example](env.example). Sample fares are refused when `VERCEL_ENV=production`.
