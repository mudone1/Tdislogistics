# TDIS Logistics flight search (`/flight`)

A new customer-facing **flight search and quotation page inside the existing TDIS Logistics website**. It is not a separate website, repository or deployment. It is one more route on the TDIS site:

| Address | What it shows |
|---|---|
| `https://tdislogistics-sand.vercel.app/` | The existing TDIS site, unchanged |
| `https://tdislogistics-sand.vercel.app/flight` | The new flight search and quotation page |

When TDIS buys a domain for it, that domain is pointed at `/flight` on the same Vercel project. No second app is needed.

- Requirements and architecture: [01-requirements-and-architecture.md](01-requirements-and-architecture.md) (read §0 first)
- Child and infant fares by airline (research): [03-child-and-infant-fares.md](03-child-and-infant-fares.md)
- QA report and demo videos: [02-qa-report.md](02-qa-report.md), [demo/](demo/)
- Approved design prototype: [prototype/index.html](prototype/index.html)

## One source of truth for fares

The page is a new interface over the **existing TDIS flight search and quotation code**. It does not have its own pricing engine.

| Step | Existing TDIS code it uses |
|---|---|
| Which airlines to search for the route | `airlinesToQuery` in `src/modules/travel-assistant/search/quoteSearch.ts` (the WhatsApp bot's own function) |
| Searching the airlines, timeouts, retry | `searchAllAirlines` in the same file, through the connector service's airline integrations |
| Markups (Air Peace, Aero, Ibom, Arik through FlyBro) and the TravelAtal charge | Applied by the connector service, exactly as for the bot |
| The fare quoted for each flight and cabin | `cabinBucketsForFlight`, `nextFareInCabin`, `shortCabinClass` in `formatting/formatFlightResults.ts` |
| Money formatting | `formatNaira` in `formatting/formatFlightResults.ts` |

The page adds only what the B2C experience needs and TDIS doesn't have yet: the screens, a passenger count (number of travellers × the TDIS fare) and the 1080 × 1350 quotation and comparison images.

## Run locally (from the repository root)

```bash
npm install
# in .env.local: TDIS_FLIGHTS_SOURCE=mock for sample fares (see env.example)
npm run dev                 # http://localhost:3000/flight
npm run flights:test        # unit tests (Vitest)
npm run flights:e2e         # end-to-end QA (Playwright, uses Microsoft Edge)
npm run flights:demo        # re-records docs/flights/demo/*.webm and docs/flights/samples/*.png
```

For **live fares**, leave `TDIS_FLIGHTS_SOURCE` unset (or `connector`). The page uses the `CONNECTOR_SERVICE_URL` / `CONNECTOR_SERVICE_API_KEY` the TDIS app already has.

## Where things are

| Path | What it holds |
|---|---|
| `src/app/(flights)/flight` | The `/flight` page: layout, page, styles and icon. It has its own layout so it never loads the staff dashboard's login or Firebase |
| `src/app/(dashboard)` | The existing site, unchanged, in its own route group |
| `src/app/api/flights/search` | Search API used by the page: streams each airline's result as it arrives |
| `src/flights/components` | Screens: search card, pickers, results, quotation sheets |
| `src/flights/features` | Search form model and typed-search parser, results, passenger totals and images, booking interfaces |
| `src/flights/providers` | `TdisSearchProvider` (live: the TDIS quote search) and `MockProvider` (sample fares, local development only) |
| `src/flights/e2e` | Playwright QA suite and demo recorder |

## Deploy (after approval)

Nothing new to set up: it ships with the TDIS app on the same Vercel project. Add the `NEXT_PUBLIC_TDIS_FLIGHTS_*` contact and pricing settings from [env.example](env.example). Sample fares are refused when `VERCEL_ENV=production`.
