import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";

// Shared voiceover recordings for the explainer pages (public/explainer, public/vpass).
// One row per (project, scene); a new take replaces the old one.
//   GET    ?project=vpass               -> { takes: [{ scene, mime, dur, size, at }] }
//   GET    ?project=vpass&scene=3       -> the audio file
//   PUT    ?project=vpass&scene=3&dur=12.3   body = audio bytes -> { at }
//   DELETE ?project=vpass&scene=3
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECTS = new Set(["vpass", "explainer"]);
const MAX_BYTES = 4 * 1024 * 1024;

let ready: Promise<unknown> | null = null;
function ensureTable() {
  ready ??= prisma.$executeRawUnsafe(
    `CREATE TABLE IF NOT EXISTS voice_takes (
       project text NOT NULL,
       scene integer NOT NULL,
       mime text NOT NULL,
       dur real NOT NULL DEFAULT 0,
       data bytea NOT NULL,
       updated_at timestamptz NOT NULL DEFAULT now(),
       PRIMARY KEY (project, scene)
     )`
  ).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

function parse(req: NextRequest, needScene: boolean) {
  const u = new URL(req.url);
  const project = u.searchParams.get("project") || "";
  if (!PROJECTS.has(project)) return { error: "unknown project" } as const;
  const sceneStr = u.searchParams.get("scene");
  if (sceneStr === null) return needScene ? ({ error: "scene required" } as const) : ({ project, scene: null, u } as const);
  const scene = Number(sceneStr);
  if (!Number.isInteger(scene) || scene < 0 || scene > 49) return { error: "bad scene" } as const;
  return { project, scene, u } as const;
}

const noStore = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const p = parse(req, false);
  if ("error" in p) return NextResponse.json({ error: p.error }, { status: 400 });
  try {
    await ensureTable();
    if (p.scene === null) {
      const rows = await prisma.$queryRaw<{ scene: number; mime: string; dur: number; size: number; at: Date }[]>`
        SELECT scene, mime, dur, octet_length(data)::int AS size, updated_at AS at
        FROM voice_takes WHERE project = ${p.project} ORDER BY scene`;
      return NextResponse.json(
        { takes: rows.map((r) => ({ scene: r.scene, mime: r.mime, dur: Number(r.dur), size: r.size, at: new Date(r.at).getTime() })) },
        { headers: noStore }
      );
    }
    const rows = await prisma.$queryRaw<{ mime: string; data: Uint8Array }[]>`
      SELECT mime, data FROM voice_takes WHERE project = ${p.project} AND scene = ${p.scene}`;
    if (!rows.length) return NextResponse.json({ error: "not found" }, { status: 404 });
    return new NextResponse(Buffer.from(rows[0].data), { headers: { "Content-Type": rows[0].mime, ...noStore } });
  } catch (e) {
    console.error("voice-takes GET", e);
    return NextResponse.json({ error: "storage unavailable" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const p = parse(req, true);
  if ("error" in p) return NextResponse.json({ error: p.error }, { status: 400 });
  const mime = (req.headers.get("content-type") || "").split(";")[0].trim() || "audio/webm";
  if (!/^audio\/[a-z0-9.+-]+$/i.test(mime)) return NextResponse.json({ error: "audio only" }, { status: 415 });
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length < 500 || buf.length > MAX_BYTES) return NextResponse.json({ error: "bad size" }, { status: 413 });
  const dur = Math.max(0, Math.min(600, Number(p.u.searchParams.get("dur")) || 0));
  try {
    await ensureTable();
    const rows = await prisma.$queryRaw<{ at: Date }[]>`
      INSERT INTO voice_takes (project, scene, mime, dur, data, updated_at)
      VALUES (${p.project}, ${p.scene}, ${mime}, ${dur}, ${buf}, now())
      ON CONFLICT (project, scene) DO UPDATE
        SET mime = EXCLUDED.mime, dur = EXCLUDED.dur, data = EXCLUDED.data, updated_at = now()
      RETURNING updated_at AS at`;
    return NextResponse.json({ at: new Date(rows[0].at).getTime() }, { headers: noStore });
  } catch (e) {
    console.error("voice-takes PUT", e);
    return NextResponse.json({ error: "storage unavailable" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const p = parse(req, true);
  if ("error" in p) return NextResponse.json({ error: p.error }, { status: 400 });
  try {
    await ensureTable();
    await prisma.$executeRaw`DELETE FROM voice_takes WHERE project = ${p.project} AND scene = ${p.scene}`;
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (e) {
    console.error("voice-takes DELETE", e);
    return NextResponse.json({ error: "storage unavailable" }, { status: 500 });
  }
}
