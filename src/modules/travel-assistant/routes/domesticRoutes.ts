// Domestic route intelligence: which airlines are worth searching for a
// Nigerian domestic route. It only decides who gets SEARCHED — it is never
// proof of seats; every quote still comes from a live airline search.
//
// Sources, in order of precedence:
//   1. Admin overrides (database, /api/admin/domestic-routes): "active" or
//      "inactive" for one airline on one route.
//   2. domesticRoutes.json: routes read from the airlines' own booking
//      systems (scripts/verify-domestic-routes.mjs) plus public sources.
//
// An airline is skipped only when we hold its COMPLETE route list
// (routeListComplete), that list is recent (staleAfterDays), and the route
// isn't on it — or an admin marked the route inactive. Anything uncertain
// (no list, an old list, an unverified record) is searched as before.
// International routes never come here.
import data from "./domesticRoutes.json";
import { prisma } from "../../airline-connectors/storage/prismaClient";

export type RouteStatus = "active" | "inactive" | "unverified";

export interface DomesticRoute {
  airline: string;
  origin: string;
  originAirport?: string;
  destination: string;
  destinationAirport?: string;
  status: RouteStatus;
  lastVerified: string | null;
  source: string;
  note?: string;
  review?: string;
  firstSeen?: string;
}

interface AirlineInfo {
  name: string;
  iata: string | null;
  routeListComplete: boolean;
  lastVerified: string | null;
  how: string;
}

interface RouteFile {
  updatedAt: string;
  staleAfterDays: number;
  airlines: Record<string, AirlineInfo>;
  routes: DomesticRoute[];
}

const FILE = data as unknown as RouteFile;
const key = (airline: string, origin: string, destination: string) => `${airline}:${origin}-${destination}`;
const FILE_ROUTES = new Map(FILE.routes.map((r) => [key(r.airline, r.origin, r.destination), r]));

export function routeFile(): RouteFile {
  return FILE;
}

// ─── Admin overrides (database) ─────────────────────────────────────────
interface Override {
  airline: string;
  origin: string;
  destination: string;
  status: "active" | "inactive";
  note: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

let overrides = new Map<string, Override>();
let overridesLoadedAt = 0;
let overridesLoading: Promise<void> | null = null;
const OVERRIDES_TTL_MS = 5 * 60_000;

let tablesReady: Promise<void> | null = null;
export function ensureRouteTables(): Promise<void> {
  tablesReady ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS domestic_route_overrides (
      airline text NOT NULL, origin text NOT NULL, destination text NOT NULL,
      status text NOT NULL, note text, updated_by text, updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (airline, origin, destination))`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS domestic_route_observations (
      airline text NOT NULL, origin text NOT NULL, destination text NOT NULL,
      first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
      times_seen int NOT NULL DEFAULT 1, PRIMARY KEY (airline, origin, destination))`);
  })().catch((err) => {
    tablesReady = null;
    throw err;
  });
  return tablesReady;
}

export async function loadOverrides(force = false): Promise<Map<string, Override>> {
  if (!force && Date.now() - overridesLoadedAt < OVERRIDES_TTL_MS) return overrides;
  overridesLoading ??= (async () => {
    try {
      await ensureRouteTables();
      const rows = await prisma.$queryRawUnsafe<
        { airline: string; origin: string; destination: string; status: string; note: string | null; updated_by: string | null; updated_at: Date }[]
      >(`SELECT airline, origin, destination, status, note, updated_by, updated_at FROM domestic_route_overrides`);
      overrides = new Map(
        rows
          .filter((r) => r.status === "active" || r.status === "inactive")
          .map((r) => [
            key(r.airline, r.origin, r.destination),
            { airline: r.airline, origin: r.origin, destination: r.destination, status: r.status as "active" | "inactive", note: r.note, updatedBy: r.updated_by, updatedAt: r.updated_at.toISOString() },
          ])
      );
      overridesLoadedAt = Date.now();
    } catch (err) {
      // Keep the last good copy; the file alone still works.
      console.warn("[routes] couldn't load route overrides:", err instanceof Error ? err.message : err);
      overridesLoadedAt = Date.now() - OVERRIDES_TTL_MS + 30_000; // try again in 30s
    } finally {
      overridesLoading = null;
    }
  })();
  await overridesLoading;
  return overrides;
}

// For tests.
export function setOverridesForTest(list: Override[]): void {
  overrides = new Map(list.map((o) => [key(o.airline, o.origin, o.destination), o]));
  overridesLoadedAt = Date.now();
}

// ─── The decision ───────────────────────────────────────────────────────
export interface RouteDecision {
  search: boolean;
  reason: string;
}

function isFresh(date: string | null, now: Date): boolean {
  if (!date) return false;
  const ageDays = (now.getTime() - new Date(`${date}T00:00:00Z`).getTime()) / 86_400_000;
  return ageDays <= FILE.staleAfterDays;
}

export function routeDecision(airline: string, origin: string, destination: string, now = new Date()): RouteDecision {
  const o = origin.toUpperCase();
  const d = destination.toUpperCase();
  const override = overrides.get(key(airline, o, d));
  if (override) return { search: override.status === "active", reason: `admin: ${override.status}${override.note ? ` (${override.note})` : ""}` };

  const info = FILE.airlines[airline];
  if (!info) return { search: true, reason: "airline not in the route file" };
  const record = FILE_ROUTES.get(key(airline, o, d));
  if (record?.status === "active" || record?.status === "unverified") return { search: true, reason: `${record.status} (${record.source})` };
  if (!info.routeListComplete) return { search: true, reason: "no complete route list for this airline" };
  if (!isFresh(info.lastVerified, now)) return { search: true, reason: `route list older than ${FILE.staleAfterDays} days — searched to be safe` };
  return {
    search: false,
    reason: record ? `inactive: ${record.note ?? record.source}` : `not on ${info.name}'s booking system (checked ${info.lastVerified})`,
  };
}

// Keeps the airlines worth searching for a domestic route. Starts a
// background refresh of the admin overrides when due (the current copy is
// used meanwhile, so this stays synchronous).
export function airlinesForDomesticRoute(airlines: readonly string[], origin: string, destination: string): string[] {
  if (Date.now() - overridesLoadedAt >= OVERRIDES_TTL_MS && !overridesLoading) void loadOverrides().catch(() => {});
  const kept: string[] = [];
  const skipped: string[] = [];
  for (const a of airlines) {
    const decision = routeDecision(a, origin, destination);
    if (decision.search) kept.push(a);
    else skipped.push(`${a} (${decision.reason})`);
  }
  if (skipped.length > 0) console.log(`[routes] ${origin}-${destination}: not searching ${skipped.join("; ")}`);
  return kept;
}

// ─── Discovered routes ──────────────────────────────────────────────────
// An airline returned live fares on a route the file doesn't list as active:
// recorded for review (shown by /api/admin/domestic-routes).
export function noteRouteSeen(airline: string, origin: string, destination: string): void {
  const record = FILE_ROUTES.get(key(airline, origin, destination));
  if (record?.status === "active") return;
  void ensureRouteTables()
    .then(() =>
      prisma.$executeRaw`INSERT INTO domestic_route_observations (airline, origin, destination)
        VALUES (${airline}, ${origin}, ${destination})
        ON CONFLICT (airline, origin, destination) DO UPDATE SET last_seen = now(), times_seen = domestic_route_observations.times_seen + 1`
    )
    .catch((err) => console.warn("[routes] couldn't record a discovered route:", err instanceof Error ? err.message : err));
}
