import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DeskFlight, DeskRequestDetails, ReadResult } from "./bookingDesk";

// Monitor & book (TDIS, 2026-12-19): "MB ..." watches a sold-out flight and
// books it on hold as soon as a seat opens in the asked cabin. This file holds
// the watches and their checks; the booking itself is the booking desk's.
// Watches are saved next to the WhatsApp login, so a restart keeps them.

export interface Watch {
  id: number;
  chatId: string;
  group: string;
  details: DeskRequestDetails; // the passengers still to book, with contacts filled in
  // The exact flights watched ("07:10"), once the airline has listed them:
  // another flight in the same hour is never booked instead.
  exact: string | null;
  exactReturn: string | null;
  login: { userId: string; name: string }; // used when no login is picked for the shift
  nextAt: number;
  attempts: number; // seats that went again, or weren't enough
  errors: number; // searches failed in a row
  attempting?: boolean; // a booking is running
  toldShort?: boolean; // the group knows some seats opened, but not enough
}

export interface WatchStore {
  load(): Watch[];
  save(watches: Watch[]): void;
}

export function fileWatchStore(): WatchStore {
  const file = join(process.env.AUTH_DIR || "auth_info", "seat-watches.json");
  return {
    load() {
      try {
        const saved = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown) : [];
        return Array.isArray(saved) ? (saved as Watch[]) : [];
      } catch (err) {
        console.error("[seat-watch] couldn't read the saved watches:", err);
        return [];
      }
    },
    save(watches) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(watches));
      renameSync(`${file}.tmp`, file);
    },
  };
}

export function memoryWatchStore(initial: Watch[] = []): WatchStore {
  let saved = JSON.stringify(initial);
  return { load: () => JSON.parse(saved) as Watch[], save: (w) => void (saved = JSON.stringify(w)) };
}

const MIN = 60_000;
export const CHECK_EVERY_MS = 5 * MIN; // the site keeps a search for 3 minutes
const TICK_MS = MIN;
export const MAX_WATCHES = 30; // checked one at a time, so customers' searches aren't slowed
const ERRORS_BEFORE_TELLING = 12; // about an hour

/** "MB ..." with something after it. */
export const isMonitorTrigger = (text: string) => /^\s*mb(?:\s*[:,.\-]\s*|\s+)\S/i.test(text);
/** Bare "MB", replying to a request. */
export const isBareMonitorTrigger = (text: string) => /^\s*mb\s*[.!]?\s*$/i.test(text);
/** The same request as a "B ...". */
export const monitorToBooking = (text: string) => text.replace(/^\s*mb\b/i, "B");

export function monitorCommand(text: string): { kind: "list" } | { kind: "stop"; which: number | "all" | null } | null {
  if (/^\s*mb\s+(?:list|status)\s*[.!?]?\s*$/i.test(text)) return { kind: "list" };
  const m = /^\s*mb\s+(?:stop|cancel|end)(?:\s+(\d{1,2}|all))?\s*[.!]?\s*$/i.exec(text);
  if (!m) return null;
  return { kind: "stop", which: !m[1] ? null : /all/i.test(m[1]) ? "all" : Number(m[1]) };
}

/** A fare is listed in the asked cabin. */
export const hasSeat = (f: DeskFlight | null | undefined): boolean => !!f?.price;
/** Listed, with no seat in the asked cabin (some searches give no fares at all: that's not known to be full). */
export const isFull = (f: DeskFlight): boolean => f.price === null && (!!f.offer || /sold\s*out/i.test(f.seatStatus ?? ""));

/** "07:10 AM" -> "07:10", "07:10 PM" -> "19:10". */
export function from12h(label: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(label?.trim() ?? "");
  if (!m) return null;
  const h = (Number(m[1]) % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** When the flight leaves (Lagos time); the end of the day when any flight will do. */
export function departsAt(w: Pick<Watch, "details" | "exact">): number {
  return Date.parse(`${w.details.date}T${w.exact ?? w.details.time ?? "23:59"}:00+01:00`);
}

/** The flight(s) to book when this check shows a seat for the watch, else null. */
export function openSeat(w: Watch, result: ReadResult): { flight: DeskFlight; returnFlight: DeskFlight | null } | null {
  const d = w.details;
  if (result.status === "ready") {
    const { flight, returnFlight } = result;
    if (!hasSeat(flight) || (w.exact && flight.departureTime !== w.exact)) return null;
    if (!d.returnDate) return { flight, returnFlight: null };
    if (!hasSeat(returnFlight) || (w.exactReturn && returnFlight!.departureTime !== w.exactReturn)) return null;
    return { flight, returnFlight: returnFlight! };
  }
  // No time asked (one way): the first flight of the day with a seat.
  if (result.status === "choose" && !d.time && !d.returnDate) {
    const flight = result.flights.find(hasSeat);
    return flight ? { flight, returnFlight: null } : null;
  }
  return null;
}

export interface WatchHandlers {
  check(details: DeskRequestDetails): Promise<ReadResult>;
  /** A seat is open: start the booking (the watch is marked as attempting). */
  onOpen(w: Watch, seat: { flight: DeskFlight; returnFlight: DeskFlight | null }): Promise<void>;
  /** The flight has left with no seat. */
  onExpired(w: Watch): Promise<void>;
  /** The bot restarted in the middle of this booking: it may have gone through. */
  onInterrupted(w: Watch): Promise<void>;
  /** The searches keep failing (told once). */
  onErrors(w: Watch, error: string): Promise<void>;
  /** False while the booking desk is off or paused. */
  active(): boolean;
}

export class SeatWatcher {
  private watches: Watch[] | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private interrupted = new Set<number>();

  constructor(
    private readonly store: WatchStore,
    private readonly on: WatchHandlers
  ) {}

  private all(): Watch[] {
    if (!this.watches) {
      this.watches = this.store.load();
      for (const w of this.watches) if (w.attempting) this.interrupted.add(w.id);
    }
    return this.watches;
  }

  private save(): void {
    try {
      this.store.save(this.all());
    } catch (err) {
      console.error("[seat-watch] couldn't save the watches:", err);
    }
  }

  /** Goes on with the watches saved before a restart. */
  start(): void {
    const n = this.all().length;
    if (n > 0) console.log(`[seat-watch] ${n} watch${n === 1 ? "" : "es"} kept from before the restart`);
    this.schedule();
  }

  private schedule(): void {
    if (this.timer || this.all().length === 0) return;
    this.timer = setTimeout(() => {
      void this.tick()
        .catch((err) => console.error("[seat-watch] check failed:", err))
        .finally(() => {
          this.timer = null;
          this.schedule();
        });
    }, TICK_MS);
  }

  list(chatId: string | null): Watch[] {
    return this.all().filter((w) => !chatId || w.chatId === chatId);
  }

  isFullUp(): boolean {
    return this.all().length >= MAX_WATCHES;
  }

  /** The same passengers already watched on the same flight from this chat. */
  same(chatId: string, d: DeskRequestDetails): Watch | null {
    const key = (x: DeskRequestDetails) =>
      [x.airline, x.origin, x.destination, x.date, x.time, x.returnDate, x.returnTime, x.cabin, ...x.passengers.map((p) => `${p.firstName} ${p.lastName}`.toLowerCase()).sort()]
        .map((v) => v ?? "")
        .join("|");
    return this.all().find((w) => w.chatId === chatId && key(w.details) === key(d)) ?? null;
  }

  add(w: Omit<Watch, "id" | "nextAt" | "attempts" | "errors">): Watch {
    const id = this.all().reduce((max, x) => Math.max(max, x.id), 0) + 1;
    const watch: Watch = { ...w, id, nextAt: Date.now() + CHECK_EVERY_MS, attempts: 0, errors: 0 };
    this.all().push(watch);
    this.save();
    this.schedule();
    return watch;
  }

  remove(id: number): void {
    this.watches = this.all().filter((w) => w.id !== id);
    this.save();
  }

  /** The seat went, or there weren't enough: watch on for the passengers left, a little later each time. */
  again(id: number, passengers: DeskRequestDetails["passengers"], toldShort = false): void {
    const w = this.all().find((x) => x.id === id);
    if (!w) return;
    w.details = { ...w.details, passengers };
    w.attempting = false;
    w.toldShort = w.toldShort || toldShort;
    w.attempts++;
    w.nextAt = Date.now() + Math.min(6, w.attempts) * CHECK_EVERY_MS;
    this.save();
    this.schedule();
  }

  private async tick(): Promise<void> {
    if (!this.on.active()) return;
    for (const w of [...this.all()]) {
      if (this.interrupted.delete(w.id)) {
        this.remove(w.id);
        await this.on.onInterrupted(w);
        continue;
      }
      if (w.attempting || !this.all().includes(w)) continue;
      if (departsAt(w) <= Date.now()) {
        this.remove(w.id);
        await this.on.onExpired(w);
        continue;
      }
      if (w.nextAt > Date.now()) continue;
      await this.checkOne(w);
    }
  }

  private async checkOne(w: Watch): Promise<void> {
    const route = `#${w.id} ${w.details.airline} ${w.details.origin}-${w.details.destination} ${w.details.date} ${w.exact ?? w.details.time ?? "any time"}`;
    let result: ReadResult;
    try {
      result = await this.on.check(w.details);
      if (result.status === "error") throw new Error(result.message);
    } catch (err) {
      w.errors++;
      w.nextAt = Date.now() + CHECK_EVERY_MS;
      this.save();
      const why = err instanceof Error ? err.message : String(err);
      console.warn(`[seat-watch] ${route}: search failed (${w.errors} in a row): ${why}`);
      if (w.errors === ERRORS_BEFORE_TELLING) await this.on.onErrors(w, why);
      return;
    }
    // Stopped while the search ran: nothing is booked.
    if (!this.all().includes(w)) return;
    w.errors = 0;
    const seat = openSeat(w, result);
    console.log(`[seat-watch] ${route}: ${seat ? `SEAT OPEN on ${seat.flight.departureTime} at ${seat.flight.price}` : "no seat"}`);
    if (!seat) {
      w.nextAt = Date.now() + CHECK_EVERY_MS;
      this.save();
      return;
    }
    // Saved before booking: after a restart the booking is never made twice.
    w.attempting = true;
    this.save();
    await this.on.onOpen(w, seat);
  }
}
