import { describe, it, expect, beforeAll } from "vitest";
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet, type JWTVerifyGetKey } from "jose";
import { verifyOpsToken, OpsAuthError, type OpsAuthConfig } from "./opsAuth";

const URL_ = "https://example-project.supabase.co";
const ADMIN = "11111111-1111-1111-1111-111111111111";
const VIEWER = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";
const SECRET = "test-secret-at-least-32-characters-long!!";

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let jwks: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  privateKey = pair.privateKey as CryptoKey;
  otherPrivateKey = (await generateKeyPair("ES256")).privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "ES256" };
  jwks = createLocalJWKSet({ keys: [jwk] });
});

function config(): OpsAuthConfig {
  return { supabaseUrl: URL_, jwtSecret: SECRET, adminIds: new Set([ADMIN]), viewerIds: new Set([VIEWER]), jwks };
}

async function es256(sub: string, opts: { key?: CryptoKey; iss?: string; aud?: string; exp?: string; extra?: Record<string, unknown> } = {}) {
  return new SignJWT({ email: "a@tdis.test", ...opts.extra })
    .setProtectedHeader({ alg: "ES256", kid: "k1" })
    .setSubject(sub)
    .setIssuer(opts.iss ?? `${URL_}/auth/v1`)
    .setAudience(opts.aud ?? "authenticated")
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "1h")
    .sign(opts.key ?? privateKey);
}

async function expectStatus(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toBeInstanceOf(OpsAuthError);
  await p.catch((e: OpsAuthError) => expect(e.status).toBe(status));
}

describe("verifyOpsToken", () => {
  it("accepts an allowlisted admin (asymmetric key)", async () => {
    await expect(verifyOpsToken(await es256(ADMIN), config())).resolves.toEqual({ userId: ADMIN, email: "a@tdis.test", role: "ops_admin" });
  });

  it("gives viewers the viewer role", async () => {
    expect((await verifyOpsToken(await es256(VIEWER), config())).role).toBe("ops_viewer");
  });

  it("accepts a legacy HS256 token signed with the project secret", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(ADMIN)
      .setIssuer(`${URL_}/auth/v1`)
      .setAudience("authenticated")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(SECRET));
    expect((await verifyOpsToken(token, config())).role).toBe("ops_admin");
  });

  it("rejects a valid user who is not on the allowlist with 403", async () => {
    await expectStatus(verifyOpsToken(await es256(STRANGER), config()), 403);
  });

  it("rejects tokens signed by another key, issuer or audience, and expired tokens with 401", async () => {
    await expectStatus(verifyOpsToken(await es256(ADMIN, { key: otherPrivateKey }), config()), 401);
    await expectStatus(verifyOpsToken(await es256(ADMIN, { iss: "https://evil.supabase.co/auth/v1" }), config()), 401);
    await expectStatus(verifyOpsToken(await es256(ADMIN, { aud: "anon" }), config()), 401);
    await expectStatus(verifyOpsToken(await es256(ADMIN, { exp: "-1m" }), config()), 401);
  });

  it("rejects anonymous sessions and garbage", async () => {
    await expectStatus(verifyOpsToken(await es256(ADMIN, { extra: { is_anonymous: true } }), config()), 401);
    await expectStatus(verifyOpsToken("not-a-jwt", config()), 401);
  });

  it("refuses HS256 when no secret is configured (no alg confusion)", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(ADMIN)
      .setIssuer(`${URL_}/auth/v1`)
      .setAudience("authenticated")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(SECRET));
    await expectStatus(verifyOpsToken(token, { ...config(), jwtSecret: null }), 401);
  });
});
