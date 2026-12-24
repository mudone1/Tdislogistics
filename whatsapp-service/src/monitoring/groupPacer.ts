// One queue per WhatsApp number for messages to groups (TDIS, 2026-12-15):
// when several groups ask at once, the replies go out one after another, each
// at least GROUP_SEND_GAP (5-10s, varied) after the last, instead of in a
// burst. A reply when the number has been quiet still waits the short
// GROUP_REPLY_PAUSE (2-6s). Messages keep the order they were ready in.

export interface PacerOptions {
  pauseMinMs: number;
  pauseMaxMs: number;
  gapMinMs: number;
  gapMaxMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Called with the time each message's turn comes (tests). */
  onTurn?: (at: number) => void;
}

export class GroupSendPacer {
  private tail: Promise<void> = Promise.resolve();
  private lastSentAt = -Infinity;
  private waiting = 0;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(private readonly opts: PacerOptions) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts.random ?? Math.random;
  }

  /** Messages waiting their turn right now. */
  get queued(): number {
    return this.waiting;
  }

  /** Resolves when it's this message's turn to go out. */
  async wait(): Promise<void> {
    this.waiting++;
    const between = (min: number, max: number) => min + this.random() * Math.max(0, max - min);
    const turn = this.tail.then(async () => {
      const pause = between(this.opts.pauseMinMs, this.opts.pauseMaxMs);
      const gap = between(this.opts.gapMinMs, this.opts.gapMaxMs);
      const readyAt = Math.max(this.now() + pause, this.lastSentAt + gap);
      const ms = readyAt - this.now();
      if (ms > 0) await this.sleep(ms);
      this.lastSentAt = this.now();
      this.opts.onTurn?.(this.lastSentAt);
    });
    this.tail = turn.catch(() => {});
    try {
      await turn;
    } finally {
      this.waiting--;
    }
  }
}

/**
 * Airline mail drafts in the staff groups (TDIS, 2026-12-24): a mail and up to
 * eight addresses took almost a minute at the pace above. A line of their own,
 * about a second apart, so they neither wait for customer groups nor hold them up.
 */
export const quickPacer = (over: Partial<PacerOptions> = {}) => new GroupSendPacer({ pauseMinMs: 200, pauseMaxMs: 500, gapMinMs: 800, gapMaxMs: 1300, ...over });

export function groupPacerFromEnv(): GroupSendPacer {
  const n = (name: string, fallback: number) => {
    const v = Number(process.env[name]);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  return new GroupSendPacer({
    pauseMinMs: n("GROUP_REPLY_PAUSE_MIN_MS", 2000),
    pauseMaxMs: n("GROUP_REPLY_PAUSE_MAX_MS", 6000),
    gapMinMs: n("GROUP_SEND_GAP_MIN_MS", 5000),
    gapMaxMs: n("GROUP_SEND_GAP_MAX_MS", 10000),
  });
}
