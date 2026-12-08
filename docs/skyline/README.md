# Skyline

The **B2C Platform**: a public flight search and quotation website. It is built **inside the TDIS app** (this repository) and served on **its own subdomain**. Locally it is also at `/skyline`.

- Requirements and architecture: [01-requirements-and-architecture.md](01-requirements-and-architecture.md)
- QA report and demo videos: [02-qa-report.md](02-qa-report.md), [demo/](demo/)
- Approved design prototype: [prototype/index.html](prototype/index.html)

## Run locally (from the repository root)

```bash
npm install
# in .env.local: SKYLINE_FLIGHT_SOURCE=mock for sample fares (see env.example)
npm run dev                 # http://localhost:3000/skyline  or  http://skyline.localhost:3000
npm run skyline:test        # unit tests (Vitest)
npm run skyline:e2e         # end-to-end QA (Playwright, uses Microsoft Edge)
npm run skyline:demo        # re-records docs/skyline/demo/*.webm
```

For **live fares**, set `SKYLINE_FLIGHT_SOURCE=connector` (the default). Skyline uses the `CONNECTOR_SERVICE_URL` / `CONNECTOR_SERVICE_API_KEY` the TDIS app already has, so it searches with the WhatsApp bot's own flight search module and its quotes match the bot's.

## Where things are

| Path | What it holds |
|---|---|
| `src/middleware.ts` | Sends the Skyline host to `/skyline`; the dashboard API is 404 there |
| `src/app/(skyline)/skyline` | Skyline's own root layout, page, styles and icon (no dashboard login, Firebase or service worker) |
| `src/app/(dashboard)` | The staff dashboard, unchanged, in its own route group |
| `src/app/api/skyline/search` | Search API: NDJSON stream, one line per airline |
| `src/skyline/components` | UI: search card, pickers, results, quotation sheets |
| `src/skyline/features` | Search model and NL parser, results normaliser, pricing engine and graphics, booking interfaces |
| `src/skyline/providers` | Fare sources: connector service (live), mock (local only) |
| `src/skyline/e2e` | Playwright QA suite and demo recorder |
| `public/skyline` | Airline logos and the TDIS logo |

Skyline imports the bot's code read-only from `src/modules/travel-assistant` (airport aliases, airline list, fare-class rules, flight types). It never imports Prisma, Firebase or staff features.

## Deploy (after approval)

It ships with the TDIS app on the same Vercel project. To give it its own address, add a domain to that project: `skyline.<tdis-domain>` (a CNAME record to Vercel) or a free name such as `tdis-skyline.vercel.app`. Any host starting with `skyline.` works automatically; for other names set `SKYLINE_HOSTS` (comma-separated). Add the `NEXT_PUBLIC_SKYLINE_*` settings from [env.example](env.example). Sample fares are refused when `VERCEL_ENV=production`.
