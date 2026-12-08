# Skyline

The **B2C Platform**: a public flight search and quotation website. It is a separate project from the **TDIS Corporate Website** (the rest of this repository), with its own app, dependencies and deployment.

- Requirements and architecture: [docs/01-requirements-and-architecture.md](docs/01-requirements-and-architecture.md)
- Approved design prototype: [docs/prototype/index.html](docs/prototype/index.html)

## Run locally

```bash
cd skyline
npm install
cp .env.example .env.local   # SKYLINE_FLIGHT_SOURCE=mock gives sample fares
npm run dev                  # http://localhost:4610
npm test                     # unit tests (parser, pricing, normaliser, search)
```

For **live fares**, set `SKYLINE_FLIGHT_SOURCE=connector` and use the same `CONNECTOR_SERVICE_URL` / `CONNECTOR_SERVICE_API_KEY` as the TDIS Corporate Website. Skyline then searches with the WhatsApp bot's own flight search module, so its quotes match the bot's.

## Layout

| Folder | What it holds |
|---|---|
| `src/app` | Page and `/api/search` (NDJSON stream, one line per airline) |
| `src/components` | UI: search card, pickers, results, quotation sheets |
| `src/features/search` | `SearchRequest` model, natural-language parser, search service |
| `src/features/results` | `FlightOffer` model, normaliser (bot's fare rule), sorting |
| `src/features/quote` | Pricing engine (the only money code), quote model, 1080 × 1350 graphics |
| `src/features/booking` | Interfaces only, for the booking phase |
| `src/providers` | Fare sources: connector service (live), mock (local only) |

Code shared with the Corporate Website is imported read-only through `@shared/*` (airport aliases, airline list, fare-class rules, flight types). Skyline never imports Prisma, Firebase or staff features.

## Deploy (after approval)

Separate Vercel project, root directory `skyline`, with "Include files outside the root directory" enabled (needed for `@shared/*`). Set the environment variables from `.env.example`. Sample fares are refused when `VERCEL_ENV=production`.
