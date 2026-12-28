import { pooledDatabaseUrl } from "../databaseUrl";

const SESSION = "postgresql://user.ref:p%40ss%2Fword@aws-0-x.pooler.supabase.com:5432/postgres";

describe("pooledDatabaseUrl", () => {
  it("moves Supabase's session pooler to the transaction pooler, password untouched", () => {
    expect(pooledDatabaseUrl(SESSION, 5)).toBe(
      "postgresql://user.ref:p%40ss%2Fword@aws-0-x.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5&pool_timeout=20"
    );
  });

  it("keeps settings already in the address", () => {
    const url = pooledDatabaseUrl(`${SESSION}?sslmode=require&connection_limit=2`, 5)!;
    expect(url).toContain("sslmode=require");
    expect(url).toContain("connection_limit=2");
    expect(url).not.toContain("connection_limit=5");
  });

  it("leaves every other address alone", () => {
    for (const url of [SESSION.replace("5432", "6543"), "postgresql://a:b@localhost:5432/tdis", "postgresql://a:b@db.ref.supabase.co:5432/postgres", "not an address", "", undefined]) {
      expect(pooledDatabaseUrl(url, 5)).toBe(url);
    }
  });
});
