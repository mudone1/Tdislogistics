# TDIS domestic route intelligence

Generated from `src/modules/travel-assistant/routes/domesticRoutes.json` (updated 2026-12-10). Refresh with `node scripts/verify-domestic-routes.mjs`, then regenerate this page.

The route list only decides which airlines are **searched** for a domestic route. It never proves seats: every quote is a live search. An airline is skipped only when its complete route list is under 45 days old and the route is not on it, or when an admin marks the route inactive (`/api/admin/domestic-routes`). International routes are not affected.

| Airline | IATA | Route list | Last verified | How |
|---|---|---|---|---|
| Air Peace | P4 | partial (advisory) | – | No readable route list (booking site is Cloudflare-protected). Searched on every route between its airports; FlyBro answers 'doesn't fly' at search time. |
| Ibom Air | QI | partial (advisory) | – | As Air Peace (FlyBro). |
| Aero Contractors | N2 | partial (advisory) | – | As Air Peace (FlyBro). |
| Arik Air | W3 | partial (advisory) | – | Booking link only; FlyBro's route list decides per search. |
| Overland Airways | OF | partial (advisory) | – | Booking link only; FlyBro's route list decides per search. |
| ValueJet | VK | complete | 2026-12-10 | Route list from ValueJet's booking API (scripts/verify-domestic-routes.mjs). |
| Enugu Air | – | complete | 2026-12-10 | Route list from its VARS booking form (scripts/verify-domestic-routes.mjs). |
| United Nigeria Airlines | – | complete | 2026-12-10 | Route list from its VARS booking form (scripts/verify-domestic-routes.mjs). |
| XEJet | – | complete | 2026-12-10 | Route list from its VARS booking form (scripts/verify-domestic-routes.mjs). |
| Rano Air | – | complete | 2026-12-10 | Route list from its VARS booking form (scripts/verify-domestic-routes.mjs). |

## Air Peace (26 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Asaba (ABB) | Abuja (ABV) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Asaba (ABB) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Asaba (ABB) | Lagos (LOS) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Abuja (ABV) | Asaba (ABB) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | Live fares returned in a TDIS search (via FlyBro), 2026-12-10 |
| Abuja (ABV) | Owerri (QOW) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Anambra (ANA) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Benin City (BNI) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Enugu (ENU) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Ibadan (IBA) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Asaba (ABB) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Anambra (ANA) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Benin City (BNI) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Enugu (ENU) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Ibadan (IBA) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Port Harcourt (PHC) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Owerri (QOW) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Kano (KAN) | Warri (QRW) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Lagos (LOS) | Asaba (ABB) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | Live fares returned in a TDIS search (via FlyBro), 2026-12-10 |
| Lagos (LOS) | Owerri (QOW) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Port Harcourt (PHC) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Owerri (QOW) | Abuja (ABV) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Owerri (QOW) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |
| Owerri (QOW) | Lagos (LOS) | unverified | 2026-12-10 | Air Peace frequency announcement, June 2026 (arise.tv) |
| Warri (QRW) | Kano (KAN) | unverified | 2026-12-10 | Air Peace new Kano routes from 20 Nov 2026 (newnationalstar.com) |

## Ibom Air (6 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | Live fares returned in a TDIS search (via FlyBro), 2026-12-10 |
| Abuja (ABV) | Uyo (QUO) | unverified | 2026-12-10 | Ibom Air network, Uyo hub (flightconnections.com, June 2026) |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | Live fares returned in a TDIS search (via FlyBro), 2026-12-10 |
| Lagos (LOS) | Uyo (QUO) | unverified | 2026-12-10 | Ibom Air network, Uyo hub (flightconnections.com, June 2026) |
| Uyo (QUO) | Abuja (ABV) | unverified | 2026-12-10 | Ibom Air network, Uyo hub (flightconnections.com, June 2026) |
| Uyo (QUO) | Lagos (LOS) | unverified | 2026-12-10 | Ibom Air network, Uyo hub (flightconnections.com, June 2026) |

## Aero Contractors (2 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | Live fares returned in a TDIS search (via FlyBro), 2026-12-10 |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | Live fares returned in a TDIS search (via FlyBro), 2026-12-10 |

## Arik Air (6 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Abuja (ABV) | Lagos (LOS) | unverified | 2026-12-10 | Arik Air busiest routes (flightradar24.com) |
| Abuja (ABV) | Port Harcourt (PHC) | unverified | 2026-12-10 | Arik Air busiest routes (flightradar24.com) |
| Lagos (LOS) | Abuja (ABV) | unverified | 2026-12-10 | Arik Air busiest routes (flightradar24.com) |
| Lagos (LOS) | Port Harcourt (PHC) | unverified | 2026-12-10 | Arik Air busiest routes (flightradar24.com) |
| Port Harcourt (PHC) | Abuja (ABV) | unverified | 2026-12-10 | Arik Air busiest routes (flightradar24.com) |
| Port Harcourt (PHC) | Lagos (LOS) | unverified | 2026-12-10 | Arik Air busiest routes (flightradar24.com) |

## Overland Airways (24 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Abuja (ABV) | Akure (AKR) | unverified | 2026-12-10 | Overland busiest routes (flightradar24.com) |
| Abuja (ABV) | Ibadan (IBA) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Abuja (ABV) | Ilorin (ILR) | unverified | 2026-12-10 | Overland busiest routes (flightradar24.com) |
| Abuja (ABV) | Jalingo (JAL) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Abuja (ABV) | Minna (MXJ) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Abuja (ABV) | Warri (QRW) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Akure (AKR) | Abuja (ABV) | unverified | 2026-12-10 | Overland busiest routes (flightradar24.com) |
| Akure (AKR) | Lagos (LOS) | unverified | 2026-12-10 | Overland resumed Lagos-Akure 23 Mar 2026 (thisdaylive.com) |
| Ibadan (IBA) | Abuja (ABV) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Ibadan (IBA) | Lagos (LOS) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Ilorin (ILR) | Abuja (ABV) | unverified | 2026-12-10 | Overland busiest routes (flightradar24.com) |
| Ilorin (ILR) | Lagos (LOS) | unverified | 2026-12-10 | Overland busiest routes (flightradar24.com) |
| Jalingo (JAL) | Abuja (ABV) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Jalingo (JAL) | Lagos (LOS) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Lagos (LOS) | Akure (AKR) | unverified | 2026-12-10 | Overland resumed Lagos-Akure 23 Mar 2026 (thisdaylive.com) |
| Lagos (LOS) | Ibadan (IBA) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Lagos (LOS) | Ilorin (ILR) | unverified | 2026-12-10 | Overland busiest routes (flightradar24.com) |
| Lagos (LOS) | Jalingo (JAL) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Lagos (LOS) | Minna (MXJ) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Lagos (LOS) | Warri (QRW) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Minna (MXJ) | Abuja (ABV) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Minna (MXJ) | Lagos (LOS) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Warri (QRW) | Abuja (ABV) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |
| Warri (QRW) | Lagos (LOS) | unverified | 2026-12-10 | Overland restored Lagos/Abuja routes, Mar 2026 (thisdaylive.com) |

## ValueJet (54 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Asaba (ABB) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Asaba (ABB) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Asaba (ABB) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 20 scheduled dates in the booking window |
| Asaba (ABB) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 12 scheduled dates in the booking window |
| Abuja (ABV) | Asaba (ABB) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Abuja (ABV) | Benin City (BNI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Abuja (ABV) | Calabar (CBQ) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Abuja (ABV) | Ogun (Gateway) (GWI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 37 scheduled dates in the booking window |
| Abuja (ABV) | Jos (JOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 29 scheduled dates in the booking window |
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Abuja (ABV) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Abuja (ABV) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Benin City (BNI) | Asaba (ABB) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 47 scheduled dates in the booking window |
| Benin City (BNI) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Benin City (BNI) | Calabar (CBQ) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 6 scheduled dates in the booking window |
| Benin City (BNI) | Ogun (Gateway) (GWI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Benin City (BNI) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Benin City (BNI) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 51 scheduled dates in the booking window |
| Benin City (BNI) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 34 scheduled dates in the booking window |
| Calabar (CBQ) | Asaba (ABB) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 15 scheduled dates in the booking window |
| Calabar (CBQ) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Calabar (CBQ) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Calabar (CBQ) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 49 scheduled dates in the booking window |
| Calabar (CBQ) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Ogun (Gateway) (GWI) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 37 scheduled dates in the booking window |
| Ogun (Gateway) (GWI) | Jos (JOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 21 scheduled dates in the booking window |
| Ogun (Gateway) (GWI) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Ogun (Gateway) (GWI) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Ogun (Gateway) (GWI) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Jos (JOS) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 29 scheduled dates in the booking window |
| Jos (JOS) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 29 scheduled dates in the booking window |
| Jos (JOS) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 25 scheduled dates in the booking window |
| Jos (JOS) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 29 scheduled dates in the booking window |
| Lagos (LOS) | Asaba (ABB) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Lagos (LOS) | Benin City (BNI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Lagos (LOS) | Calabar (CBQ) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Lagos (LOS) | Ogun (Gateway) (GWI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 37 scheduled dates in the booking window |
| Lagos (LOS) | Jos (JOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 29 scheduled dates in the booking window |
| Lagos (LOS) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Lagos (LOS) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Port Harcourt (PHC) | Asaba (ABB) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 35 scheduled dates in the booking window |
| Port Harcourt (PHC) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Port Harcourt (PHC) | Benin City (BNI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Port Harcourt (PHC) | Calabar (CBQ) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 40 scheduled dates in the booking window |
| Port Harcourt (PHC) | Ogun (Gateway) (GWI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Port Harcourt (PHC) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Port Harcourt (PHC) | Owerri (QOW) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 33 scheduled dates in the booking window |
| Owerri (QOW) | Asaba (ABB) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 14 scheduled dates in the booking window |
| Owerri (QOW) | Abuja (ABV) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Owerri (QOW) | Calabar (CBQ) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 52 scheduled dates in the booking window |
| Owerri (QOW) | Ogun (Gateway) (GWI) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 36 scheduled dates in the booking window |
| Owerri (QOW) | Lagos (LOS) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 53 scheduled dates in the booking window |
| Owerri (QOW) | Port Harcourt (PHC) | active | 2026-12-10 | ValueJet booking API (api.flyvaluejet.com/ibe/routes) — 51 scheduled dates in the booking window |

## Enugu Air (26 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Asaba (ABB) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Abuja (ABV) | Enugu (ENU) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Abuja (ABV) | Kano (KAN) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Abuja (ABV) | Owerri (QOW) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Abuja (ABV) | Warri (QRW) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Benin City (BNI) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Enugu (ENU) | Abuja (ABV) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Enugu (ENU) | Kano (KAN) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Enugu (ENU) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Kano (KAN) | Abuja (ABV) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Kano (KAN) | Enugu (ENU) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Kano (KAN) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Asaba (ABB) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Benin City (BNI) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Enugu (ENU) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Kano (KAN) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Port Harcourt (PHC) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Owerri (QOW) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Lagos (LOS) | Warri (QRW) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Port Harcourt (PHC) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Owerri (QOW) | Abuja (ABV) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Owerri (QOW) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Warri (QRW) | Abuja (ABV) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |
| Warri (QRW) | Lagos (LOS) | active | 2026-12-10 | ENUGU booking site (booking.enuguairlines.ng) |

## United Nigeria Airlines (92 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Asaba (ABB) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Asaba (ABB) | Ekiti (EKK) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Asaba (ABB) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Asaba (ABB) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Asaba (ABB) | Port Harcourt (PHC) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Asaba (ABB) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Anambra (ANA) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Yenagoa (BIA) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Benin City (BNI) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Ekiti (EKK) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Enugu (ENU) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Ilorin (ILR) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Port Harcourt (PHC) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Owerri (QOW) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Warri (QRW) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Abuja (ABV) | Sokoto (SKO) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Anambra (ANA) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Anambra (ANA) | Ilorin (ILR) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Anambra (ANA) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Yenagoa (BIA) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Yenagoa (BIA) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Yenagoa (BIA) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Benin City (BNI) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Benin City (BNI) | Enugu (ENU) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Benin City (BNI) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Benin City (BNI) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Benin City (BNI) | Port Harcourt (PHC) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Benin City (BNI) | Sokoto (SKO) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Asaba (ABB) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Anambra (ANA) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Enugu (ENU) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Port Harcourt (PHC) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Owerri (QOW) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ekiti (EKK) | Sokoto (SKO) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Enugu (ENU) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Enugu (ENU) | Ekiti (EKK) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Enugu (ENU) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Enugu (ENU) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Enugu (ENU) | Port Harcourt (PHC) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Enugu (ENU) | Sokoto (SKO) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ilorin (ILR) | Asaba (ABB) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ilorin (ILR) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ilorin (ILR) | Enugu (ENU) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ilorin (ILR) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ilorin (ILR) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Ilorin (ILR) | Port Harcourt (PHC) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Jos (JOS) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Jos (JOS) | Ilorin (ILR) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Jos (JOS) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Jos (JOS) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Jos (JOS) | Owerri (QOW) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Kano (KAN) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Kano (KAN) | Jos (JOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Kano (KAN) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Kano (KAN) | Owerri (QOW) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Asaba (ABB) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Anambra (ANA) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Yenagoa (BIA) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Benin City (BNI) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Ekiti (EKK) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Enugu (ENU) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Ilorin (ILR) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Jos (JOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Port Harcourt (PHC) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Owerri (QOW) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Warri (QRW) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Lagos (LOS) | Sokoto (SKO) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Port Harcourt (PHC) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Port Harcourt (PHC) | Ekiti (EKK) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Port Harcourt (PHC) | Enugu (ENU) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Port Harcourt (PHC) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Port Harcourt (PHC) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Owerri (QOW) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Owerri (QOW) | Ekiti (EKK) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Owerri (QOW) | Jos (JOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Owerri (QOW) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Owerri (QOW) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Warri (QRW) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Warri (QRW) | Ekiti (EKK) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Warri (QRW) | Enugu (ENU) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Warri (QRW) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Warri (QRW) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Sokoto (SKO) | Abuja (ABV) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Sokoto (SKO) | Kano (KAN) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |
| Sokoto (SKO) | Lagos (LOS) | active | 2026-12-10 | UNITED booking site (booking.flyunitednigeria.com) |

## XEJet (8 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Abuja (ABV) | Kano (KAN) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |
| Abuja (ABV) | Gusau (QUS) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |
| Kano (KAN) | Abuja (ABV) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |
| Kano (KAN) | Gusau (QUS) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |
| Gusau (QUS) | Abuja (ABV) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |
| Gusau (QUS) | Kano (KAN) | active | 2026-12-10 | XEJET booking site (booking.xejet.com) |

## Rano Air (18 routes)

| From | To | Status | Verified | Source |
|---|---|---|---|---|
| Abuja (ABV) | Bauchi (BCU) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Abuja (ABV) | Gombe (GMO) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Abuja (ABV) | Kano (KAN) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Abuja (ABV) | Lagos (LOS) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Abuja (ABV) | Maiduguri (MIU) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Abuja (ABV) | Sokoto (SKO) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Bauchi (BCU) | Abuja (ABV) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Gombe (GMO) | Abuja (ABV) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Kaduna (KAD) | Lagos (LOS) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Kano (KAN) | Abuja (ABV) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Kano (KAN) | Lagos (LOS) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Kano (KAN) | Sokoto (SKO) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Lagos (LOS) | Abuja (ABV) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Lagos (LOS) | Kaduna (KAD) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Lagos (LOS) | Kano (KAN) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Maiduguri (MIU) | Abuja (ABV) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Sokoto (SKO) | Abuja (ABV) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
| Sokoto (SKO) | Kano (KAN) | active | 2026-12-10 | RANO booking site (customer3.videcom.com) |
