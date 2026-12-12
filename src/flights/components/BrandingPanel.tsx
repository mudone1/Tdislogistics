"use client";
// "Branding on the image": TDIS (the default) or the visitor's own company.
//
// The visitor's company branding is a profile saved in this browser
// (branding/storage.ts): it is saved as they edit, loaded the next time they
// choose "My company", and kept until they clear it. "Reset to TDIS branding"
// only switches the image back to TDIS; it does not delete the profile.
// TDIS_BRAND is never touched, and every download sheet opens on TDIS.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { emptyCustomBrand, normalizeHex, resolveBrand, TDIS_COLORS, type Brand, type BrandColors, type CustomBrandInput } from "@/flights/features/quote/branding/brand";
import { colorWarnings } from "@/flights/features/quote/branding/theme";
import { LOGO_ACCEPT, processLogo } from "@/flights/features/quote/branding/logo";
import { brandStore, hasContent, type BrandProfileStore, type SavedProfile } from "@/flights/features/quote/branding/storage";

export type BrandMode = "tdis" | "custom";
/** ok: saving works · full: the browser's storage is full · unavailable: the browser blocks saving. */
export type StoreHealth = "ok" | "full" | "unavailable";

const AUTOSAVE_MS = 400;

/** Branding state for one download sheet. */
export function useBranding(store: BrandProfileStore = brandStore) {
  const [mode, setModeState] = useState<BrandMode>("tdis");
  const [custom, setCustomState] = useState<CustomBrandInput>(() => emptyCustomBrand());
  const [saved, setSaved] = useState<SavedProfile | null>(null);
  const [health, setHealth] = useState<StoreHealth>("ok");
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const touched = useRef(false);

  // Load the saved profile once, when the sheet opens.
  useEffect(() => {
    const r = store.load();
    if (r.status === "loaded") { setCustomState(r.profile.brand); setSaved(r.profile); }
    else if (r.status === "corrupt") setNotice("Your saved branding couldn't be read, so it was removed. Please set it up again.");
    else if (r.status === "unavailable") setHealth("unavailable");
  }, [store]);

  const persist = useCallback((b: CustomBrandInput): boolean => {
    if (!hasContent(b)) { store.clear(); setSaved(null); return true; }
    const r = store.save(b);
    if (r.ok) { setSaved(r.profile); setHealth("ok"); setJustSaved(true); return true; }
    setHealth(r.reason);
    return false;
  }, [store]);

  // Save automatically as the visitor edits (only their own edits, never the load itself).
  useEffect(() => {
    if (!touched.current) return;
    const t = setTimeout(() => persist(custom), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [custom, persist]);

  const setCustom = (b: CustomBrandInput) => { touched.current = true; setJustSaved(false); setNotice(""); setCustomState(b); };
  /** Choosing "My company" uses the saved profile straight away; with none saved, the form opens. */
  const setMode = (m: BrandMode) => { setNotice(""); if (m === "custom") setEditing(!saved); setModeState(m); };
  /** Save now and close the form, back to the saved-profile card. */
  const saveNow = () => { const ok = persist(custom); touched.current = false; if (ok && hasContent(custom)) setEditing(false); return ok; };
  const edit = () => { setNotice(""); setEditing(true); };
  /** Back to TDIS branding on the image. The saved company profile is kept. */
  const resetToTdis = () => { if (touched.current) { persist(custom); touched.current = false; } setModeState("tdis"); setEditing(false); };
  /** Remove the saved company profile from this browser. */
  const clearSaved = () => {
    store.clear(); touched.current = false;
    setCustomState(emptyCustomBrand()); setSaved(null); setJustSaved(false);
    setModeState("tdis"); setEditing(false);
    setNotice("Your saved company branding was removed from this browser.");
  };

  const brand: Brand = useMemo(() => resolveBrand(mode, custom), [mode, custom]);
  return { mode, setMode, custom, setCustom, brand, saved, health, editing, notice, justSaved, saveNow, edit, resetToTdis, clearSaved };
}

const COLOR_FIELDS: [keyof BrandColors, string][] = [
  ["primary", "Header"],
  ["secondary", "Header gradient"],
  ["accent", "Accent (prices, plane)"],
  ["text", "Text"],
  ["footer", "Footer & total bar"],
];

function ColorField({ k, label, value, onChange }: { k: keyof BrandColors; label: string; value: string; onChange: (k: keyof BrandColors, v: string) => void }) {
  const id = useId();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="bc-row">
      <input type="color" aria-label={`${label} colour picker`} value={normalizeHex(value) ?? TDIS_COLORS[k]} onChange={(e) => onChange(k, e.target.value)} />
      <label htmlFor={id}>{label}</label>
      <input id={id} className="hex" aria-label={`${label} colour (hex)`} value={text} maxLength={7} spellCheck={false}
        onChange={(e) => { setText(e.target.value); const h = normalizeHex(e.target.value); if (h) onChange(k, h); }}
        onBlur={() => setText(value)} />
    </div>
  );
}

function LogoThumb({ b }: { b: CustomBrandInput }) {
  return (
    <div className="logo-thumb" aria-hidden="true">
      {b.logo ? <img src={b.logo} alt="" /> : <span>{b.company.trim() || "No logo"}</span>}
    </div>
  );
}

const savedWhen = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const HEALTH_MSG: Record<Exclude<StoreHealth, "ok">, string> = {
  full: "Couldn't save: this browser's storage is full. Your branding works for this download; try a smaller logo to save it.",
  unavailable: "This browser isn't allowing saved data (private browsing or a privacy setting), so your branding lasts for this visit only.",
};

export function BrandingPanel({ state, previewId }: { state: ReturnType<typeof useBranding>; previewId: string }) {
  const { mode, setMode, custom, setCustom, saved, health, editing, notice, justSaved, saveNow, edit, resetToTdis, clearSaved } = state;
  const [logoMsg, setLogoMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const set = (k: keyof CustomBrandInput) => (e: React.ChangeEvent<HTMLInputElement>) => setCustom({ ...custom, [k]: e.target.value });
  const setColor = (k: keyof BrandColors, v: string) => setCustom({ ...custom, colors: { ...custom.colors, [k]: v } });
  const warnings = colorWarnings(custom.colors);
  const savedName = saved?.brand.company.trim() || "your company";

  const onLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true); setLogoMsg("");
    const r = await processLogo(file);
    setBusy(false);
    if (r.ok) setCustom({ ...custom, logo: r.dataUrl });
    else setLogoMsg(r.error);
  };

  const clearControls = saved && (confirmClear ? (
    <div className="confirm-clear" role="group" aria-label="Clear saved branding">
      <p>Remove your saved logo, details and colours from this browser? You&apos;d need to set them up again.</p>
      <div className="brand-actions">
        <button type="button" className="btn-ghost danger" onClick={() => { setConfirmClear(false); clearSaved(); }}>Yes, clear saved branding</button>
        <button type="button" className="linkish" onClick={() => setConfirmClear(false)}>Keep it</button>
      </div>
    </div>
  ) : (
    <button type="button" className="linkish danger" onClick={() => setConfirmClear(true)}>Clear saved branding</button>
  ));

  const status = health !== "ok"
    ? <div className="form-err" role="status">{HEALTH_MSG[health]}</div>
    : saved && justSaved ? <div className="saved-ok" role="status">✓ Saved in this browser</div> : null;

  return (
    <div className="brand-box">
      <div className="bx-title">Branding on the image</div>
      <div className="brand-mode" role="radiogroup" aria-label="Branding on the image">
        <button type="button" role="radio" aria-checked={mode === "tdis"} className={mode === "tdis" ? "on" : ""} onClick={() => setMode("tdis")}>
          <b>TDIS Logistics</b><small>Default</small>
        </button>
        <button type="button" role="radio" aria-checked={mode === "custom"} className={mode === "custom" ? "on" : ""} onClick={() => setMode("custom")}>
          <b>My company</b><small>{saved ? `Use saved: ${savedName}` : "Your logo, details, colours"}</small>
        </button>
      </div>

      {notice && <div className="note brand-notice" role="status">{notice}</div>}
      {mode === "tdis" && saved && !notice && (
        <div className="note brand-notice">Your saved branding for {savedName} is kept. Choose <b>My company</b> to use it.</div>
      )}

      {mode === "custom" && !editing && saved && (
        <div className="saved-brand">
          <div className="saved-card">
            <LogoThumb b={custom} />
            <div className="sc-body">
              <b>{custom.company.trim() || "Your company"}</b>
              <small>{[custom.phone || custom.whatsapp, custom.email, custom.website].filter(Boolean).join(" · ") || "No contact details yet"}</small>
              <div className="sc-swatches" aria-label="Saved colours">
                {COLOR_FIELDS.map(([k, label]) => <span key={k} title={`${label}: ${custom.colors[k]}`} style={{ background: custom.colors[k] }} />)}
              </div>
            </div>
          </div>
          <div className="note">Saved in this browser · {savedWhen(saved.savedAt)}. The preview shows it on your image.</div>
          {status}
          <div className="brand-actions">
            <button type="button" className="btn-ghost" onClick={edit}>Update branding</button>
            <a className="linkish show-sm" href={`#${previewId}`}>See preview ↓</a>
            <button type="button" className="linkish" onClick={resetToTdis}>Reset to TDIS branding</button>
          </div>
          {clearControls}
        </div>
      )}

      {mode === "custom" && (editing || !saved) && (
        <div className="brand-form">
          <label htmlFor="bCompany">Company name</label>
          <input id="bCompany" value={custom.company} onChange={set("company")} maxLength={80} placeholder="e.g. Acme Travel & Tours" />

          <label>Logo</label>
          <div className="logo-up">
            <LogoThumb b={custom} />
            <div className="logo-btns">
              <label className="btn-ghost up-btn">
                {busy ? "Reading…" : custom.logo ? "Replace logo" : "Upload logo"}
                <input type="file" accept={LOGO_ACCEPT} onChange={onLogo} aria-label="Upload company logo" />
              </label>
              {custom.logo && <button type="button" className="linkish" onClick={() => setCustom({ ...custom, logo: null })}>Remove</button>}
            </div>
          </div>
          <div className="note">PNG (transparent works), JPG or SVG, up to 5 MB. No logo: your company name is shown instead.</div>
          {logoMsg && <div className="form-err" role="alert">{logoMsg}</div>}

          <div className="two-eq">
            <div><label htmlFor="bPhone">Phone</label><input id="bPhone" inputMode="tel" value={custom.phone} onChange={set("phone")} maxLength={30} placeholder="+234…" /></div>
            <div><label htmlFor="bWa">WhatsApp</label><input id="bWa" inputMode="tel" value={custom.whatsapp} onChange={set("whatsapp")} maxLength={30} placeholder="If different" /></div>
          </div>
          <label htmlFor="bEmail">Email</label>
          <input id="bEmail" inputMode="email" value={custom.email} onChange={set("email")} maxLength={60} placeholder="bookings@yourcompany.com" />
          <label htmlFor="bWeb">Website <span className="opt">optional</span></label>
          <input id="bWeb" inputMode="url" value={custom.website} onChange={set("website")} maxLength={60} placeholder="yourcompany.com" />
          <div className="two-eq">
            <div><label htmlFor="bSocial">Social <span className="opt">optional</span></label><input id="bSocial" value={custom.social} onChange={set("social")} maxLength={60} placeholder="Instagram @you" /></div>
            <div><label htmlFor="bRc">Reg. number <span className="opt">optional</span></label><input id="bRc" value={custom.rc} onChange={set("rc")} maxLength={30} placeholder="RC 123456" /></div>
          </div>

          <label>Colours</label>
          <div className="bc-list">
            {COLOR_FIELDS.map(([k, label]) => <ColorField key={k} k={k} label={label} value={custom.colors[k]} onChange={setColor} />)}
          </div>
          {warnings.map((w) => <div className="note" key={w}>{w}</div>)}
          <label className="chk"><input type="checkbox" checked={custom.watermark} onChange={(e) => setCustom({ ...custom, watermark: e.target.checked })} /> Faint logo watermark behind the flights</label>

          {status}
          <div className="brand-actions">
            <button type="button" className="btn-ghost" onClick={saveNow} disabled={!hasContent(custom)}>Save branding</button>
            <a className="linkish show-sm" href={`#${previewId}`}>See preview ↓</a>
            <button type="button" className="linkish" onClick={resetToTdis}>Reset to TDIS branding</button>
          </div>
          {clearControls}
          <div className="note">Saved automatically in this browser on this device only. It won&apos;t follow you to another phone, computer or browser, and clearing this browser&apos;s site data removes it. Resetting to TDIS branding keeps it saved.</div>
        </div>
      )}
    </div>
  );
}
