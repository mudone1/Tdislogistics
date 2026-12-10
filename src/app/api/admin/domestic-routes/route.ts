import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/modules/airline-connectors/storage/prismaClient";
import { ensureRouteTables, loadOverrides, routeDecision, routeFile } from "@/modules/travel-assistant/routes/domesticRoutes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Domestic route intelligence (see routes/domesticRoutes.ts).
//
// GET  /api/admin/domestic-routes                 everything: airlines (with
//      stale flags), routes with any admin override, discovered routes.
// GET  /api/admin/domestic-routes?origin=LOS&destination=ABV
//      which airlines would be searched on that route, and why.
// PUT  /api/admin/domestic-routes   header x-admin-key: <ROUTES_ADMIN_KEY>
//      { "airline": "UNITED", "origin": "LOS", "destination": "JOS",
//        "status": "active" | "inactive" | "clear", "note": "...", "by": "name" }
//      "clear" removes the override (the route file decides again).
// Writes are refused until ROUTES_ADMIN_KEY is set in the environment.

const CODE = /^[A-Z]{3}$/;

function adminKeyOk(req: Request): boolean {
  const expected = process.env.ROUTES_ADMIN_KEY ?? "";
  const given = req.headers.get("x-admin-key") ?? "";
  if (!expected || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const file = routeFile();
  const overrides = await loadOverrides(true);
  const origin = url.searchParams.get("origin")?.toUpperCase();
  const destination = url.searchParams.get("destination")?.toUpperCase();
  if (origin && destination) {
    if (!CODE.test(origin) || !CODE.test(destination)) return NextResponse.json({ error: "origin/destination must be IATA codes" }, { status: 400 });
    return NextResponse.json({
      origin,
      destination,
      airlines: Object.keys(file.airlines).map((airline) => ({ airline, ...routeDecision(airline, origin, destination) })),
    });
  }

  const now = Date.now();
  const airlines = Object.entries(file.airlines).map(([airline, info]) => ({
    airline,
    ...info,
    stale: info.routeListComplete && (!info.lastVerified || now - Date.parse(`${info.lastVerified}T00:00:00Z`) > file.staleAfterDays * 86_400_000),
  }));
  let discovered: unknown[] = [];
  try {
    await ensureRouteTables();
    discovered = await prisma.$queryRawUnsafe(
      `SELECT airline, origin, destination, first_seen, last_seen, times_seen FROM domestic_route_observations ORDER BY last_seen DESC LIMIT 500`
    );
  } catch (err) {
    console.warn("[routes] couldn't read discovered routes:", err);
  }
  return NextResponse.json({
    updatedAt: file.updatedAt,
    staleAfterDays: file.staleAfterDays,
    airlines,
    routes: file.routes,
    overrides: [...overrides.values()],
    discovered,
  });
}

export async function PUT(req: Request) {
  if (!process.env.ROUTES_ADMIN_KEY) {
    return NextResponse.json({ error: "Route editing is off: set ROUTES_ADMIN_KEY in the environment first." }, { status: 503 });
  }
  if (!adminKeyOk(req)) return NextResponse.json({ error: "wrong or missing x-admin-key" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { airline?: string; origin?: string; destination?: string; status?: string; note?: string; by?: string };
  const airline = body.airline?.toUpperCase() ?? "";
  const origin = body.origin?.toUpperCase() ?? "";
  const destination = body.destination?.toUpperCase() ?? "";
  if (!routeFile().airlines[airline]) return NextResponse.json({ error: `unknown airline (one of ${Object.keys(routeFile().airlines).join(", ")})` }, { status: 400 });
  if (!CODE.test(origin) || !CODE.test(destination) || origin === destination) return NextResponse.json({ error: "origin/destination must be two different IATA codes" }, { status: 400 });
  if (!["active", "inactive", "clear"].includes(body.status ?? "")) return NextResponse.json({ error: 'status must be "active", "inactive" or "clear"' }, { status: 400 });

  await ensureRouteTables();
  if (body.status === "clear") {
    await prisma.$executeRaw`DELETE FROM domestic_route_overrides WHERE airline = ${airline} AND origin = ${origin} AND destination = ${destination}`;
  } else {
    const note = body.note?.slice(0, 500) ?? null;
    const by = body.by?.slice(0, 100) ?? null;
    await prisma.$executeRaw`INSERT INTO domestic_route_overrides (airline, origin, destination, status, note, updated_by, updated_at)
      VALUES (${airline}, ${origin}, ${destination}, ${body.status}, ${note}, ${by}, now())
      ON CONFLICT (airline, origin, destination) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()`;
  }
  await loadOverrides(true);
  return NextResponse.json({ ok: true, decision: routeDecision(airline, origin, destination) });
}
