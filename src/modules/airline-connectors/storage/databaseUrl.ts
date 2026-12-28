// Supabase's session pooler (port 5432) keeps a connection for every open
// client and allows 15 in all. The bots, the connector and the website held
// all 15 while idle, and everything after that was refused (TDIS, 2026-12-28).
// The transaction pooler (port 6543) lends a connection for each query or
// transaction only, so idle services hold none and a busy moment waits its turn.
// No import here: the website, the connector and the bots all load this file.

/** The address to open, for at most `limit` connections. Anything but Supabase's session pooler is left as it is. */
export function pooledDatabaseUrl(raw: string | undefined, limit: number): string | undefined {
  if (!raw) return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  if (!url.hostname.endsWith(".pooler.supabase.com") || (url.port && url.port !== "5432")) return raw;
  url.port = "6543";
  url.searchParams.set("pgbouncer", "true");
  if (!url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", String(limit));
  if (!url.searchParams.has("pool_timeout")) url.searchParams.set("pool_timeout", "20");
  return url.toString();
}

/** Prisma options for that address; empty when there is none, so Prisma reports it as usual. */
export function pooledDatasource(limit = 5): { datasourceUrl?: string } {
  const datasourceUrl = pooledDatabaseUrl(process.env.DATABASE_URL, limit);
  return datasourceUrl ? { datasourceUrl } : {};
}
