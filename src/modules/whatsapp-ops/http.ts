import { OpsAuthError, opsErrorResponse } from "./auth/opsAuth";
import { OpsRequestError, isMissingTableError } from "./control";
import { DateRangeError, resolveRange, type DateRange } from "./analytics/range";

// Shared error mapping for /api/ops/whatsapp/* routes.
export function opsRouteError(err: unknown): Response {
  if (err instanceof OpsAuthError) return opsErrorResponse(err);
  if (err instanceof DateRangeError) return Response.json({ error: err.message, code: "BAD_RANGE" }, { status: 400 });
  if (err instanceof OpsRequestError) return Response.json({ error: err.message, code: err.code }, { status: err.status });
  if (isMissingTableError(err)) {
    return Response.json(
      { error: "The monitoring database tables haven't been created yet. Apply the WhatsApp monitoring migrations (see docs/whatsapp-monitoring/ARCHITECTURE.md §13).", code: "MIGRATION_PENDING" },
      { status: 503 }
    );
  }
  return opsErrorResponse(err);
}

export function clientIp(req: Request): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;
}

export const noStore = { "cache-control": "no-store" };

// ?range=today|yesterday|last7|last30|thisMonth|prevMonth|custom&from=YYYY-MM-DD&to=YYYY-MM-DD
export function rangeFromRequest(req: Request): DateRange {
  const q = new URL(req.url).searchParams;
  return resolveRange(q.get("range"), { from: q.get("from"), to: q.get("to") });
}

export function orderFrom(q: URLSearchParams): "asc" | "desc" {
  return q.get("order") === "asc" ? "asc" : "desc";
}
