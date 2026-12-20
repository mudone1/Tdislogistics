import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Workflow } from "./types";

// Pause/resume state as seen by the bot. The source of truth is the
// wa_control_state table (changed only from the ops dashboard); this keeps
// an in-memory copy so every send/inbound check is instant, refreshes it
// every couple of seconds, and mirrors it to a local file.
//
// Fail-safe rules:
//  - On start, the local file is loaded BEFORE anything else, so a bot that
//    was paused comes back up paused even if the database is unreachable.
//  - If a refresh fails, the last known state is kept. A paused bot never
//    resumes because the database was briefly unreachable.

export type ControlScope = "GLOBAL" | Workflow;
export type ControlStateValue = "RUNNING" | "PAUSED_MANUAL" | "SUSPENDED_AUTO";

export const PAUSABLE_WORKFLOWS: Workflow[] = ["FLIGHT_SEARCH", "BOOKING", "OCR", "BALANCE", "DEPOSIT", "REPORTS", "HELP", "GENERAL"];

export interface ControlRow {
  scope: ControlScope;
  state: ControlStateValue;
  reason: string | null;
  changedAt: string; // ISO
  version: number;
}

export interface ControlSnapshot {
  rows: ControlRow[];
  loadedFrom: "none" | "file" | "database";
  lastRefreshOkAt: string | null;
  lastRefreshError: string | null;
}

export class ControlState {
  private rows = new Map<ControlScope, ControlRow>();
  private loadedFrom: ControlSnapshot["loadedFrom"] = "none";
  private lastRefreshOkAt: string | null = null;
  private lastRefreshError: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private listeners: Array<(prev: Map<ControlScope, ControlRow>, next: Map<ControlScope, ControlRow>) => void> = [];

  constructor(
    private readonly load: () => Promise<ControlRow[]>,
    private readonly filePath: string | null
  ) {
    this.loadFromFile();
  }

  isPaused(workflow?: Workflow | null): boolean {
    if (this.isScopePaused("GLOBAL")) return true;
    return workflow ? this.isScopePaused(workflow) : false;
  }

  // Which scope is responsible for a pause (GLOBAL wins), for logging.
  pausedBy(workflow?: Workflow | null): ControlScope | null {
    if (this.isScopePaused("GLOBAL")) return "GLOBAL";
    if (workflow && this.isScopePaused(workflow)) return workflow;
    return null;
  }

  snapshot(): ControlSnapshot {
    return { rows: [...this.rows.values()], loadedFrom: this.loadedFrom, lastRefreshOkAt: this.lastRefreshOkAt, lastRefreshError: this.lastRefreshError };
  }

  onChange(cb: (prev: Map<ControlScope, ControlRow>, next: Map<ControlScope, ControlRow>) => void): void {
    this.listeners.push(cb);
  }

  start(intervalMs = 2000): void {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref?.();
  }

  async refresh(): Promise<void> {
    let rows: ControlRow[];
    try {
      rows = await this.load();
    } catch (err) {
      this.lastRefreshError = err instanceof Error ? err.message : String(err);
      return; // keep the last known state
    }
    this.lastRefreshOkAt = new Date().toISOString();
    this.lastRefreshError = null;
    this.loadedFrom = "database";
    const next = new Map(rows.map((r) => [r.scope, r]));
    const changed = rows.length !== this.rows.size || rows.some((r) => this.rows.get(r.scope)?.version !== r.version || this.rows.get(r.scope)?.state !== r.state);
    if (!changed) return;
    const prev = this.rows;
    this.rows = next;
    this.saveToFile();
    for (const l of this.listeners) {
      try {
        l(prev, next);
      } catch (err) {
        console.error("[control] change listener failed:", err);
      }
    }
  }

  /**
   * What this number does, set per number in the ops dashboard (rows
   * "FEATURE:<key>", state ON/OFF). No row: the fallback (the old env setting).
   */
  featureOn(key: string, fallback: boolean): boolean {
    const row = this.rows.get(`FEATURE:${key}` as ControlScope);
    return row ? row.state === ("ON" as ControlStateValue) : fallback;
  }

  /** Whether the bot may pause itself on a serious alert. Off until an admin turns it on. */
  autoProtect(scope: string): boolean {
    return this.rows.get(scope as ControlScope)?.state === ("ON" as ControlStateValue);
  }

  private isScopePaused(scope: ControlScope): boolean {
    const row = this.rows.get(scope);
    return !!row && row.state !== "RUNNING";
  }

  private loadFromFile(): void {
    if (!this.filePath) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as { rows?: ControlRow[] };
      if (Array.isArray(parsed.rows)) {
        this.rows = new Map(parsed.rows.map((r) => [r.scope, r]));
        this.loadedFrom = "file";
      }
    } catch {
      // No file yet (first run) or unreadable — start from the database.
    }
  }

  private saveToFile(): void {
    if (!this.filePath) return;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), rows: [...this.rows.values()] }, null, 2));
      renameSync(tmp, this.filePath); // atomic replace
    } catch (err) {
      console.error("[control] could not write the local control-state file:", err);
    }
  }
}
