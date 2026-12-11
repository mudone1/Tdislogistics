import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { resolveTemplate } from "../../../src/modules/whatsapp-ops/templates/catalog";

// Reply templates edited in the ops dashboard (Settings). Only edited ones
// are stored; the rest use the catalogue's default wording. Refreshed every
// 30 s and mirrored to a file, so a restart while the database is down still
// uses the last edits. Rendering never throws for a bad edit: an override
// that fails validation falls back to the default (see resolveTemplate).
export class ReplyTemplates {
  private overrides = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly load: () => Promise<{ key: string; text: string }[]>,
    private readonly filePath: string | null,
  ) {
    this.loadFromFile();
  }

  text(
    key: string,
    vars?: Record<string, string | number | null | undefined>,
  ): string {
    return resolveTemplate(key, this.overrides, vars);
  }

  get customCount(): number {
    return this.overrides.size;
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref?.();
  }

  async refresh(): Promise<void> {
    let rows: { key: string; text: string }[];
    try {
      rows = await this.load();
    } catch (err) {
      console.warn(
        "[templates] refresh failed, keeping the last known templates:",
        err instanceof Error ? err.message : err,
      );
      return;
    }
    const next = new Map(rows.map((r) => [r.key, r.text]));
    const changed =
      next.size !== this.overrides.size ||
      [...next].some(([k, v]) => this.overrides.get(k) !== v);
    if (!changed) return;
    this.overrides = next;
    console.log(`[templates] ${next.size} edited reply template(s) in use`);
    this.saveToFile();
  }

  private loadFromFile(): void {
    if (!this.filePath) return;
    try {
      const rows = JSON.parse(readFileSync(this.filePath, "utf8")) as {
        key: string;
        text: string;
      }[];
      this.overrides = new Map(rows.map((r) => [r.key, r.text]));
    } catch {
      // No file yet, or unreadable: defaults until the database answers.
    }
  }

  private saveToFile(): void {
    if (!this.filePath) return;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(
        tmp,
        JSON.stringify(
          [...this.overrides].map(([key, text]) => ({ key, text })),
        ),
      );
      renameSync(tmp, this.filePath);
    } catch (err) {
      console.warn(
        "[templates] could not save the local copy:",
        err instanceof Error ? err.message : err,
      );
    }
  }
}
