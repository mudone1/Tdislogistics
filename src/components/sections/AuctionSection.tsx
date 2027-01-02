"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { staffFetch } from "@/modules/staff/ui/staffClient";
import { useApp } from "@/lib/store";
import { CATEGORIES, naira } from "@/modules/auction/engine";
import { TEST_CODE } from "@/auction/testCode";
import "./airlineConnector.css";
import "./auctionSection.css";

// Back office: approve auction bidders, and add, publish and follow lots.

type Bidder = { id: string; firstName: string; lastName: string; phone: string; status: "APPROVED" | "BLOCKED"; approvedBy: string; bids: number; joined: boolean };
type Bid = { id: string; name: string; phone: string; blocked: boolean; amount: number; at: string };
type Lot = {
  id: string; number: number; title: string; summary: string; facts: [string, string][]; category: string; start: number; step: number;
  opensAt: string; endsAt: string; status: "DRAFT" | "PUBLISHED" | "CANCELLED"; photoId: string | null; bidCount: number; topAmount: number | null; bids: Bid[];
};
type Invite = { name: string; phone: string; code: string };

// Lagos is UTC+1 all year, so times mean the same whatever this computer's clock is set to.
const LAGOS = 3_600_000;
const toInput = (at: number) => new Date(at + LAGOS).toISOString().slice(0, 16);
const fromInput = (v: string) => (v ? new Date(`${v}:00+01:00`).toISOString() : "");
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await staffFetch(`/api/staff/auction/${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? "That didn't work. Try again.");
  return data as T;
}

export default function AuctionSection() {
  const [tab, setTab] = useState<"lots" | "bidders">("lots");
  return (
    <div className="ac-page">
      <div className="ac-intro">
        <h2>Auction</h2>
        <p>For TDIS staff only for now. Only the people you add here can enter. Times are Lagos time.</p>
      </div>
      <div className="au-tabs" role="group" aria-label="Show">
        <button aria-pressed={tab === "lots"} onClick={() => setTab("lots")}>Lots</button>
        <button aria-pressed={tab === "bidders"} onClick={() => setTab("bidders")}>Approved bidders</button>
        <a href="/auction/demo" target="_blank" rel="noreferrer">Practice room (code {TEST_CODE})</a>
      </div>
      {tab === "lots" ? <Lots /> : <Bidders />}
    </div>
  );
}

/* ---------- Bidders ---------- */

function Bidders() {
  const { showToast } = useApp();
  const [bidders, setBidders] = useState<Bidder[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [form, setForm] = useState({ firstName: "", lastName: "", phone: "" });

  const load = useCallback(() => call<{ bidders: Bidder[] }>("bidders").then((d) => { setBidders(d.bidders); setError(""); }, (e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  async function run(job: () => Promise<void>) {
    setBusy(true);
    try { await job(); await load(); } catch (e) { showToast((e as Error).message, "warn"); }
    setBusy(false);
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { code } = await call<{ code: string }>("bidders", "POST", form);
      setInvite({ name: form.firstName, phone: form.phone, code });
      setForm({ firstName: "", lastName: "", phone: "" });
    });
  };
  const act = (b: Bidder, action: "code" | "block" | "unblock") => run(async () => {
    const { code } = await call<{ code?: string }>(`bidders/${b.id}`, "PATCH", { action });
    if (code) setInvite({ name: b.firstName, phone: b.phone, code });
    else showToast(action === "block" ? `${b.firstName} can no longer bid` : `${b.firstName} can bid again. Send a new code.`, "success");
  });

  return (
    <>
      <form className="au-panel au-form" onSubmit={add}>
        <h3>Approve a staff member to bid</h3>
        <div className="au-fields three">
          <label>First name<input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required maxLength={60} /></label>
          <label>Last name<input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required maxLength={60} /></label>
          <label>WhatsApp number<input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required placeholder="0803 123 4567" /></label>
        </div>
        <button className="ac-btn" disabled={busy}>Approve and get their code</button>
      </form>

      {invite && <InviteCard invite={invite} close={() => setInvite(null)} />}
      {error && <div className="ac-error">{error}</div>}
      {!bidders && !error && <div className="ac-loading">Loading…</div>}
      {bidders?.length === 0 && <p className="au-none">No bidders yet. Approve the first one above.</p>}
      <div className="sa-list">
        {bidders?.map((b) => (
          <div key={b.id} className={`sa-row ${b.status === "BLOCKED" ? "rejected" : "approved"}`}>
            <div className="sa-avatar">{b.firstName.charAt(0)}</div>
            <div className="sa-info">
              <div className="sa-name">{b.firstName} {b.lastName}{b.status === "BLOCKED" && <span className="sa-tag">Blocked</span>}</div>
              <div className="sa-meta">{b.phone} · {b.status === "BLOCKED" ? "Can't bid" : b.joined ? "Signed in" : "Hasn't used a code yet"} · {b.bids} bid{b.bids === 1 ? "" : "s"} · Approved by {b.approvedBy}</div>
            </div>
            <div className="ac-actions">
              {b.status === "APPROVED" ? <>
                <button className="ac-btn" disabled={busy} onClick={() => act(b, "code")}>New code</button>
                <button className="ac-btn ghost danger" disabled={busy} onClick={() => confirm(`Block ${b.firstName}? They are signed out at once. Bids they already placed stay, so if they are leading a lot they can still win it.`) && act(b, "block")}>Block</button>
              </> : <button className="ac-btn ghost" disabled={busy} onClick={() => act(b, "unblock")}>Unblock</button>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function InviteCard({ invite, close }: { invite: Invite; close: () => void }) {
  const { showToast } = useApp();
  const text = `Hello ${invite.name}, you are approved to bid in the TDIS staff auction.\n\nOpen: ${window.location.origin}/auction#join=${invite.code}\n\nYour code: ${invite.code}\n\nIt works once, within 3 days. Please don't share it.`;
  const digits = invite.phone.replace(/\D/g, "").replace(/^0/, "234");
  return (
    <div className="au-panel au-invite" role="status">
      <h3>{invite.name}&apos;s code: {invite.code}</h3>
      <p>Send it now. For safety it isn&apos;t kept, so it can&apos;t be shown again; you can always make a new one.</p>
      <pre>{text}</pre>
      <div className="ac-actions">
        <a className="ac-btn" href={`https://wa.me/${digits}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Open in WhatsApp</a>
        <button className="ac-btn ghost" onClick={() => navigator.clipboard.writeText(text).then(() => showToast("Message copied", "success"), () => showToast("Couldn't copy. Select the text instead.", "warn"))}>Copy message</button>
        <button className="ac-btn ghost" onClick={close}>Done</button>
      </div>
    </div>
  );
}

/* ---------- Lots ---------- */

const stage = (l: Lot, now: number) =>
  l.status === "DRAFT" ? "Draft" : l.status === "CANCELLED" ? "Cancelled" : now >= +new Date(l.endsAt) ? (l.bidCount ? "Sold" : "Ended, no bids") : now < +new Date(l.opensAt) ? "Opens soon" : "Live";

function Lots() {
  const { showToast } = useApp();
  const [lots, setLots] = useState<Lot[] | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Lot | "new" | null>(null);

  const load = useCallback(() => call<{ now: number; lots: Lot[] }>("lots").then((d) => { setLots(d.lots); setNow(d.now); setError(""); }, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function act(l: Lot, action: "publish" | "cancel") {
    setBusy(true);
    try {
      await call(`lots/${l.id}`, "PATCH", { action });
      showToast(action === "publish" ? `${l.title} is published` : `${l.title} is cancelled`, "success");
      await load();
    } catch (e) { showToast((e as Error).message, "warn"); }
    setBusy(false);
  }

  if (editing) return <LotForm lot={editing === "new" ? null : editing} done={() => { setEditing(null); void load(); }} />;

  return (
    <>
      <div><button className="ac-btn" onClick={() => setEditing("new")}>Add a lot</button></div>
      {error && <div className="ac-error">{error}</div>}
      {!lots && !error && <div className="ac-loading">Loading…</div>}
      {lots?.length === 0 && <p className="au-none">No lots yet.</p>}
      <div className="au-lots">
        {lots?.map((l) => {
          const s = stage(l, now);
          const open = s === "Live" || s === "Opens soon";
          const top = l.bids[0];
          return (
            <article key={l.id} className="au-panel au-lot">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {l.photoId ? <img src={`/api/auction/photo/${l.photoId}`} alt="" /> : <div className="au-nophoto">No picture</div>}
              <div className="au-lot-main">
                <h3>{l.title} <span className={`au-stage ${s === "Live" ? "live" : s === "Sold" ? "sold" : ""}`}>{s}</span></h3>
                <p>Lot {l.number} · {when(l.opensAt)} to {when(l.endsAt)} · from {naira(l.start)}, steps of {naira(l.step)}</p>
                {top && <p className="au-top"><strong>{naira(top.amount)}</strong> {s === "Sold" ? "won by" : "held by"} <strong>{top.name}</strong> ({top.phone}){top.blocked ? ", now blocked" : ""}</p>}
                {l.bidCount > 0 && (
                  <details><summary>{l.bidCount} bid{l.bidCount === 1 ? "" : "s"}{l.bidCount > l.bids.length ? ` (latest ${l.bids.length})` : ""}</summary>
                    <ol>{l.bids.map((b) => <li key={b.id}><b>{naira(b.amount)}</b> {b.name}, {new Date(b.at).toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos" })}</li>)}</ol>
                  </details>
                )}
                <div className="ac-actions">
                  {s === "Draft" && <button className="ac-btn" disabled={busy} onClick={() => confirm(`Publish ${l.title}? Every approved bidder will see it.`) && act(l, "publish")}>Publish</button>}
                  {(s === "Draft" || (open && !l.bidCount)) && <button className="ac-btn ghost" onClick={() => setEditing(l)}>Edit</button>}
                  {(s === "Draft" || open) && <button className="ac-btn ghost danger" disabled={busy} onClick={() => confirm(`Cancel ${l.title}?${l.bidCount ? ` Its ${l.bidCount} bids will count for nothing and the bidders are told.` : ""} This can't be undone.`) && act(l, "cancel")}>Cancel lot</button>}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

/** Shrinks a phone photo before upload, which also drops its location data. */
async function shrink(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.84);
}

function LotForm({ lot, done }: { lot: Lot | null; done: () => void }) {
  const { showToast } = useApp();
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState("");
  const form = useRef<HTMLFormElement>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form.current!)) as Record<string, string>;
    const body = {
      title: f.title, summary: f.summary, category: f.category, start: Number(f.start), step: Number(f.step), opensAt: fromInput(f.opensAt), endsAt: fromInput(f.endsAt),
      facts: f.facts.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1)]).filter(([k]) => k.trim()),
      ...(photo ? { photo } : {}),
    };
    setBusy(true);
    try {
      if (lot) await call(`lots/${lot.id}`, "PATCH", { action: "save", ...body });
      else await call("lots", "POST", body);
      showToast(lot ? "Lot saved" : "Draft saved. Publish it when it's ready.", "success");
      done();
    } catch (err) {
      showToast((err as Error).message, "warn");
      setBusy(false);
    }
  };

  const shown = photo || (lot?.photoId ? `/api/auction/photo/${lot.photoId}` : "");
  return (
    <form ref={form} className="au-panel au-form" onSubmit={save}>
      <h3>{lot ? `Edit lot ${lot.number}` : "Add a lot"}</h3>
      <div className="au-fields">
        <label>Title<input name="title" defaultValue={lot?.title} required minLength={3} maxLength={90} placeholder="Smart TV, 55 inch" /></label>
        <label>Type<select name="category" required defaultValue={lot?.category ?? ""}><option value="" disabled>Choose a type</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Starting price (₦)<input name="start" type="number" min={1} step={1} defaultValue={lot?.start} required /></label>
        <label>Each bid goes up by (₦)<input name="step" type="number" min={1} step={1} defaultValue={lot?.step} required /></label>
        <label>Bidding opens<input name="opensAt" type="datetime-local" defaultValue={toInput(lot ? +new Date(lot.opensAt) : Date.now())} required /></label>
        <label>Bidding closes<input name="endsAt" type="datetime-local" defaultValue={lot ? toInput(+new Date(lot.endsAt)) : ""} required /></label>
      </div>
      <label>Short description<textarea name="summary" rows={2} maxLength={240} defaultValue={lot?.summary} /></label>
      <label>Details, one per line<textarea name="facts" rows={4} defaultValue={lot?.facts.map(([k, v]) => `${k}: ${v}`).join("\n")} placeholder={"Condition: New\nPickup: Lagos office"} /></label>
      <label>Picture
        <input type="file" accept="image/*" onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) await shrink(file).then(setPhoto, () => showToast("That picture can't be opened. Try a JPEG or PNG.", "warn"));
        }} />
      </label>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {shown && <img className="au-preview" src={shown} alt="The lot's picture" />}
      <p className="au-none">The closing time is fixed: late bids add no extra time. After the first bid, a lot can be cancelled but not changed.</p>
      <div className="ac-actions">
        <button className="ac-btn" disabled={busy}>{busy ? "Saving…" : lot ? "Save" : "Save as draft"}</button>
        <button type="button" className="ac-btn ghost" onClick={done}>Back</button>
      </div>
    </form>
  );
}
