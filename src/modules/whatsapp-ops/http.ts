import { OpsAuthError, opsErrorResponse } from "./auth/opsAuth";
import { OpsRequestError, isMissingTableError } from "./control";

// Shared error mapping for /api/ops/whatsapp/* routes.
export function opsRouteError(err: unknown): Response {
  if (err instanceof OpsAuthError) return opsErrorResponse(err);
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
