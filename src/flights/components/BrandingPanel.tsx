"use client";
// "Branding on the image": TDIS (the default) or the visitor's own company.
// The form only edits the visitor's custom brand; TDIS_BRAND is never
// touched, and every download sheet opens on TDIS branding.
import { useEffect, useId, useMemo, useState } from "react";
import { emptyCustomBrand, normalizeHex, resolveBrand, TDIS_COLORS, type Brand, type BrandColors, type CustomBrandInput } from "@/flights/features/quote/branding/brand";
import { colorWarnings } from "@/flights/features/quote/branding/theme";
import { LOGO_ACCEPT, processLogo } from "@/flights/features/quote/branding/logo";
import { clearCustomBrand, loadCustomBrand, saveCustomBrand } from "@/flights/features/quote/branding/storage";

export type BrandMode = "tdis" | "custom";

/** Branding state for one download sheet. */
export function useBranding() {
  const [mode, setMode] = useState<BrandMode>("tdis");
  const [custom, setCustom] = useState<CustomBrandInput>(() => emptyCustomBrand());
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { setCustom(loadCustomBrand()); setLoaded(true); }, []);
  useEffect(() => { if (loaded) { const t = setTimeout(() => saveCustomBrand(custom), 300); return () => clearTimeout(t); } }, [custom, loaded]);
  const brand: Brand = useMemo(() => resolveBrand(mode, custom), [mode, custom]);
  const reset = () => { setMode("tdis"); setCustom(emptyCustomBrand()); clearCustomBrand(); };
  return { mode, setMode, custom, setCustom, brand, reset };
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

export function BrandingPanel({ state, previewId }: { state: ReturnType<typeof useBranding>; previewId: string }) {
  const { mode, setMode, custom, setCustom, reset } = state;
  const [logoMsg, setLogoMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof CustomBrandInput) => (e: React.ChangeEvent<HTMLInputElement>) => setCustom({ ...custom, [k]: e.target.value });
  const setColor = (k: keyof BrandColors, v: string) => setCustom({ ...custom, colors: { ...custom.colors, [k]: v } });
  const warnings = colorWarnings(custom.colors);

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

  return (
    <div className="brand-box">
      <div className="bx-title">Branding on the image</div>
      <div className="brand-mode" role="radiogroup" aria-label="Branding on the image">
        <button type="button" role="radio" aria-checked={mode === "tdis"} className={mode === "tdis" ? "on" : ""} onClick={() => setMode("tdis")}>
          <b>TDIS Logistics</b><small>Default</small>
        </button>
        <button type="button" role="radio" aria-checked={mode === "custom"} className={mode === "custom" ? "on" : ""} onClick={() => setMode("custom")}>
          <b>My company</b><small>Your logo, details, colours</small>
        </button>
      </div>

      {mode === "custom" && (
        <div className="brand-form">
          <label htmlFor="bCompany">Company name</label>
          <input id="bCompany" value={custom.company} onChange={set("company")} maxLength={80} placeholder="e.g. Acme Travel & Tours" />

          <label>Logo</label>
          <div className="logo-up">
            <div className="logo-thumb" aria-hidden="true">
              {custom.logo ? <img src={custom.logo} alt="" /> : <span>{custom.company.trim() ? custom.company.trim() : "No logo"}</span>}
            </div>
            <div className="logo-btns">
              <label className="btn-ghost up-btn">
                {busy ? "Reading…" : custom.logo ? "Change logo" : "Upload logo"}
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

          <div className="brand-foot">
            <a className="linkish show-sm" href={`#${previewId}`}>See preview ↓</a>
            <button type="button" className="linkish" onClick={reset}>Reset to TDIS branding</button>
          </div>
          <div className="note">Your company details stay on this device.</div>
        </div>
      )}
    </div>
  );
}
