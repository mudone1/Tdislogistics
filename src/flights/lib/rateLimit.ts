// Sliding-window limit per key (visitor IP), per server instance. Protects
// the connector service (headless browsers on Railway) from bursts.
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}

  /** Records `cost` hits; returns false (and records nothing) if over the limit. */
  take(key: string, cost = 1, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length + cost > this.limit) { this.hits.set(key, recent); return false; }
    for (let i = 0; i < cost; i++) recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) this.prune(now);
    return true;
  }

  private prune(now: number) {
    for (const [k, v] of this.hits) if (!v.some((t) => t > now - this.windowMs)) this.hits.delete(k);
  }
}
