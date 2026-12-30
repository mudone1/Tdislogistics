import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/modules/airline-connectors/services/CredentialService";
import { ISSUED_PROMPT } from "@/modules/booking-desk/issuedTicketPrompt";
import { DailyLimitReached, pictureAllowed } from "../ai/aiUsage";
import { visionJsonCompletion } from "../ai/llmClient";
import { PAYMENT_PROMPT } from "../deposits/PaymentReceiptParser";
import { NOTE_PROMPT } from "./NoteParser";
import { ID_PROMPT } from "./PassportParser";
import { TICKET_PROMPT } from "./TicketParser";

// One AI request a picture (TDIS, 2026-12-30). Every group picture used to be
// sent up to four times by the number that reads IDs and names (ID, ticket,
// payment slip, name list) and once more by the booking desk's number (issued
// ticket). Now all five questions go in one request and the answer is kept for
// a day under the picture's fingerprint, so the other number, or the same
// picture forwarded to another group, costs nothing.
//
// Kept in app_config, encrypted (it can hold names and dates of birth), and
// deleted after a day.

const MODULE = "picture-read";
const KEEP_MS = 24 * 3_600_000;
const PENDING = "reading";
// The website stops a request at 60 s, so an older claim was left by one that died.
const DEAD_CLAIM_MS = 65_000;
const WAIT_MS = 50_000;
const POLL_MS = 1_500;

const PARTS = { id: ID_PROMPT, ticket: TICKET_PROMPT, payment: PAYMENT_PROMPT, note: NOTE_PROMPT, issued: ISSUED_PROMPT } as const;
type Part = keyof typeof PARTS;
/** The model's answer to each question, as JSON text. */
export type PictureAnswers = Record<Part, string>;

const KEYS = Object.keys(PARTS) as Part[];

export const PICTURE_PROMPT = `You are looking at ONE picture. Below are ${KEYS.length} separate tasks about it, named ${KEYS.join(", ")}. Do each task on its own, exactly as its instructions say, as if it were the only one; one task's answer never changes another's. Most pictures are none of these things: then give each task its "not one" answer. For the task "issued", when the picture shows no airline ticket or booking at all, answer exactly {"issued": false}.

Where a task says to return only a JSON object, that object is the value under the task's name. Reply with ONE JSON object holding all ${KEYS.length} names and nothing else:
{${KEYS.map((k) => `"${k}": {...}`).join(", ")}}

${KEYS.map((k) => `===== TASK "${k}" =====\n${PARTS[k]}`).join("\n\n")}`;

/** Null when an answer is missing or isn't an object: the caller then asks separately. */
export function splitAnswers(raw: string): PictureAnswers | null {
  try {
    const start = raw.indexOf("{");
    const all = JSON.parse(raw.slice(start, raw.lastIndexOf("}") + 1)) as Record<string, unknown>;
    const isObject = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
    if (!KEYS.every((k) => isObject(all[k]))) return null;
    return Object.fromEntries(KEYS.map((k) => [k, JSON.stringify(all[k])])) as PictureAnswers;
  } catch {
    return null;
  }
}

export interface ReadStore {
  /** True when this request is the one that reads the picture. */
  claim(key: string): Promise<boolean>;
  get(key: string): Promise<{ value: string; createdAt: Date } | null>;
  save(key: string, value: string): Promise<void>;
  /** Removes the row, only while it still holds this value and date. */
  drop(key: string, value: string, createdAt?: Date): Promise<void>;
  clear(before: Date): Promise<void>;
}

export const dbReads: ReadStore = {
  async claim(key) {
    const made = await prisma.appConfig.createMany({ data: [{ module: MODULE, key, value: PENDING }], skipDuplicates: true });
    return made.count === 1;
  },
  get: (key) => prisma.appConfig.findUnique({ where: { module_key: { module: MODULE, key } }, select: { value: true, createdAt: true } }),
  save: async (key, value) => void (await prisma.appConfig.updateMany({ where: { module: MODULE, key }, data: { value } })),
  drop: async (key, value, createdAt) => void (await prisma.appConfig.deleteMany({ where: { module: MODULE, key, value, ...(createdAt ? { createdAt } : {}) } })),
  clear: async (before) => void (await prisma.appConfig.deleteMany({ where: { module: MODULE, createdAt: { lt: before } } })),
};

interface Deps {
  store: ReadStore;
  read: (prompt: string, imageDataUrls: string[]) => Promise<string>;
  /** False once today's limit is reached: kept answers are still given, new pictures aren't read. */
  allowed: () => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

const live: Deps = { store: dbReads, read: (prompt, urls) => visionJsonCompletion(prompt, urls, "picture"), allowed: () => pictureAllowed(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now };

/** Same bytes, same questions: the same picture. */
function fingerprint(imageDataUrl: string): string {
  const bytes = imageDataUrl.slice(imageDataUrl.indexOf(",") + 1);
  return createHash("sha256").update(PICTURE_PROMPT).update("\n").update(bytes).digest("hex");
}

/** Reads the picture, or gives the answer another request already got. Throws when the AI can't be reached, and DailyLimitReached past today's limit. */
export async function readPictureOnce(imageDataUrl: string, deps: Partial<Deps> = {}): Promise<PictureAnswers | null> {
  const { store, read, allowed, sleep, now } = { ...live, ...deps };
  const key = fingerprint(imageDataUrl);
  const readNow = async () => {
    if (!(await allowed())) throw new DailyLimitReached();
    return splitAnswers(await read(PICTURE_PROMPT, [imageDataUrl]));
  };

  const startedAt = now();
  let mine = false;
  while (!mine) {
    let row: Awaited<ReturnType<ReadStore["get"]>>;
    try {
      mine = await store.claim(key);
      if (mine) break;
      row = await store.get(key);
      if (row && row.value !== PENDING) {
        const kept = now() - row.createdAt.getTime() < KEEP_MS ? open(row.value) : null;
        if (kept) {
          console.log("[picture] answer shared, no AI request");
          return kept;
        }
        await store.drop(key, row.value, row.createdAt);
        continue;
      }
      if (row && now() - row.createdAt.getTime() > DEAD_CLAIM_MS) {
        await store.drop(key, PENDING, row.createdAt);
        continue;
      }
    } catch (err) {
      // Sharing is a saving, not a need: the picture is still read.
      console.error("[picture] shared answers unavailable, reading alone:", err);
      return readNow();
    }
    if (!row) continue; // the other read failed: this one tries
    if (now() - startedAt > WAIT_MS) throw new Error("The picture was still being read by another request");
    await sleep(POLL_MS);
  }

  let answers: PictureAnswers | null = null;
  try {
    answers = await readNow();
    console.log(`[picture] read with one AI request${answers ? "" : ", answer unusable"}`);
    return answers;
  } finally {
    try {
      if (answers) await store.save(key, encryptSecret(JSON.stringify(answers)));
      else await store.drop(key, PENDING);
      await store.clear(new Date(now() - KEEP_MS));
    } catch (err) {
      console.error("[picture] answer not kept:", err);
      await store.drop(key, PENDING).catch(() => {});
    }
  }
}

/** A kept answer; null when it can't be opened, so the picture is read again. */
function open(value: string): PictureAnswers | null {
  try {
    const kept = JSON.parse(decryptSecret(value)) as PictureAnswers;
    return KEYS.every((k) => typeof kept[k] === "string") ? kept : null;
  } catch {
    return null;
  }
}
