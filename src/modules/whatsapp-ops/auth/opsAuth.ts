import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

// Server-side authentication for the WhatsApp ops dashboard (/api/ops/*).
//
// Admins sign in with Supabase Auth in the browser; every ops API call
// carries the Supabase access token as `Authorization: Bearer <jwt>`. This
// module verifies that token ON THE SERVER and checks the user against an
// allowlist. The rest of the TDIS app keeps its existing client-side login
// untouched — that login has no server-verifiable identity, so it can't be
// trusted for pause/resume or for revealing customer/passenger data.
//
// Allowlist is by Supabase user ID (a UUID, from Supabase dashboard →
// Authentication → Users), not by email: an email allowlist would let
// anyone who can sign up with that address in the Supabase project in.
//
//   OPS_ADMIN_USER_IDS   full access: pause/resume, reveal numbers, settings
//   OPS_VIEWER_USER_IDS  read-only, masked data only
//
// Token verification supports both Supabase key setups:
//   - asymmetric signing keys (RS256/ES256): verified against the project's
//     public JWKS at <SUPABASE_URL>/auth/v1/.well-known/jwks.json
//   - legacy shared secret (HS256): verified with SUPABASE_JWT_SECRET

export type OpsRole = "ops_admin" | "ops_viewer";

export interface OpsUser {
  userId: string;
  email: string | null;
  role: OpsRole;
}

export class OpsAuthError extends Error {
  constructor(
    public readonly status: 401 | 403 | 500,
    message: string
  ) {
    super(message);
  }
}

export interface OpsAuthConfig {
  supabaseUrl: string;
  jwtSecret: string | null;
  adminIds: Set<string>;
  viewerIds: Set<string>;
  // Injected in tests; defaults to the project's remote JWKS.
  jwks?: JWTVerifyGetKey;
}

function parseIdList(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function opsAuthConfigFromEnv(env: NodeJS.ProcessEnv = process.env): OpsAuthConfig {
  const supabaseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  if (!supabaseUrl) throw new OpsAuthError(500, "Ops auth is not configured (SUPABASE_URL missing)");
  return {
    supabaseUrl,
    jwtSecret: env.SUPABASE_JWT_SECRET?.trim() || null,
    adminIds: parseIdList(env.OPS_ADMIN_USER_IDS),
    viewerIds: parseIdList(env.OPS_VIEWER_USER_IDS),
  };
}

const jwksCache = new Map<string, JWTVerifyGetKey>();
function remoteJwks(supabaseUrl: string): JWTVerifyGetKey {
  let jwks = jwksCache.get(supabaseUrl);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`));
    jwksCache.set(supabaseUrl, jwks);
  }
  return jwks;
}

// Verifies a Supabase access token and returns who it belongs to, with no
// allowlist check. Shared with staff sign-in (src/modules/staff).
export async function verifySupabaseToken(
  token: string,
  config: Pick<OpsAuthConfig, "supabaseUrl" | "jwtSecret" | "jwks">
): Promise<{ userId: string; email: string | null }> {
  let alg: string | undefined;
  try {
    alg = decodeProtectedHeader(token).alg;
  } catch {
    throw new OpsAuthError(401, "Malformed token");
  }

  const options = { issuer: `${config.supabaseUrl}/auth/v1`, audience: "authenticated" };
  let payload: JWTPayload;
  try {
    if (alg === "HS256") {
      if (!config.jwtSecret) throw new OpsAuthError(401, "HS256 token but SUPABASE_JWT_SECRET is not configured");
      ({ payload } = await jwtVerify(token, new TextEncoder().encode(config.jwtSecret), { ...options, algorithms: ["HS256"] }));
    } else {
      ({ payload } = await jwtVerify(token, config.jwks ?? remoteJwks(config.supabaseUrl), {
        ...options,
        algorithms: ["RS256", "ES256"],
      }));
    }
  } catch (err) {
    if (err instanceof OpsAuthError) throw err;
    throw new OpsAuthError(401, "Invalid or expired session");
  }

  const userId = typeof payload.sub === "string" ? payload.sub.toLowerCase() : "";
  if (!userId || payload.is_anonymous === true) throw new OpsAuthError(401, "Not a signed-in user");

  const email = typeof payload.email === "string" ? payload.email : null;
  return { userId, email };
}

export async function verifyOpsToken(token: string, config: OpsAuthConfig): Promise<OpsUser> {
  const { userId, email } = await verifySupabaseToken(token, config);
  if (config.adminIds.has(userId)) return { userId, email, role: "ops_admin" };
  if (config.viewerIds.has(userId)) return { userId, email, role: "ops_viewer" };
  throw new OpsAuthError(403, "This account is not allowed to use the WhatsApp ops dashboard");
}

export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

// Use at the top of every /api/ops/* route handler. Throws OpsAuthError;
// pair with opsErrorResponse() in the route's catch.
export async function requireOpsUser(req: Request, minimumRole: OpsRole = "ops_viewer"): Promise<OpsUser> {
  const token = bearerToken(req);
  if (!token) throw new OpsAuthError(401, "Sign in required");
  const user = await verifyOpsToken(token, opsAuthConfigFromEnv());
  if (minimumRole === "ops_admin" && user.role !== "ops_admin") {
    throw new OpsAuthError(403, "Administrator access required");
  }
  return user;
}

export function opsErrorResponse(err: unknown): Response {
  if (err instanceof OpsAuthError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  console.error("[ops] unexpected error:", err);
  return Response.json({ error: "Internal error" }, { status: 500 });
}
