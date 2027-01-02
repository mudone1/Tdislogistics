"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { alertStatus, notify, signOut, sounds, syncDevice, type AlertStatus } from "./alerts";
import { useStore, type Settings } from "./store";

type InstallEvent = Event & { prompt: () => Promise<void> };
let installEvent: InstallEvent | undefined;
// The browser offers this once, early, so it is caught before the sheet opens.
if (typeof window !== "undefined") window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e as InstallEvent; });

const CHOICES: [keyof Settings, string][] = [
  ["early", "5 minutes before closing"],
  ["minute", "1 minute before closing"],
  ["final", "10 seconds before closing"],
  ["outbid", "When someone outbids me"],
  ["sound", "Play sounds"],
];

export default function AlertsSheet({ settings, close }: { settings: Settings; close: () => void }) {
  const store = useStore();
  const ref = useRef<HTMLDialogElement>(null);
  const [reached, setReached] = useState<boolean | null>(null);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<AlertStatus>(alertStatus);
  const [note, setNote] = useState("");
  const [canInstall, setCanInstall] = useState(Boolean(installEvent));
  const installed = window.matchMedia("(display-mode: standalone)").matches;
  const apple = /iPhone|iPad/.test(navigator.userAgent);

  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => {
    if (store.live && status === "granted") void syncDevice(store.current().settings).then(setReached);
  }, [store, status]);

  const turnOn = async () => setStatus(await Notification.requestPermission());
  const test = async () => {
    sounds.alert();
    const sent = store.live && reached
      ? await fetch("/api/auction/push", { method: "POST", headers: { "content-type": "application/json" }, body: '{"test":true}' }).then((r) => r.json()).then((r) => r.sent > 0, () => false)
      : await notify("1 minute left: test alert", "This is how an auction alert looks.", undefined, "test");
    setNote(sent ? "Sent. Check your notifications." : "The alert couldn't be shown. Check this browser's notification settings.");
  };
  const addDevice = async () => {
    const res = await fetch("/api/auction/device-code", { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (res?.ok) setCode(body.code);
    else setNote(body?.error ?? "No connection. Try again.");
  };
  const install = async () => { await installEvent?.prompt(); installEvent = undefined; setCanInstall(false); };

  return (
    <dialog ref={ref} className="sheet" aria-labelledby="alerts-title" onClose={close} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div>
        <header><h2 id="alerts-title">Alerts</h2><button className="round" aria-label="Close" onClick={() => ref.current?.close()}><X size={20} /></button></header>
        <p>You get these for lots you bid on or follow with the bell.</p>
        {CHOICES.map(([key, label]) => (
          <label key={key} className="switch"><span>{label}{store.live && key === "final" ? " (while open)" : ""}</span><input type="checkbox" role="switch" checked={settings[key]} onChange={(e) => store.settings({ [key]: e.target.checked })} /></label>
        ))}
        <div className="sheet-actions">
          {status === "default" && <button className="primary" onClick={turnOn}>Turn on phone notifications</button>}
          {status === "granted" && <button className="primary" onClick={test}>Send a test alert</button>}
          {status === "denied" && <p>Notifications are blocked. Allow them for this site in your browser&apos;s settings.</p>}
          {status === "unsupported" && <p>{apple ? "On iPhone, add TDIS Auction to your home screen first, then turn on notifications from there." : "This browser can't show notifications. Alerts still appear on the page."}</p>}
          {canInstall && <button className="quiet" onClick={install}>Install TDIS Auction</button>}
          {!canInstall && !installed && apple && <p>To install: tap Share, then Add to Home Screen.</p>}
        </div>
        <p role="status" className="note">{note}</p>
        {status === "granted" && <p className="note">{reached ? "Alerts reach this device even when TDIS Auction is closed." : "Keep TDIS Auction open in the background to receive alerts."}</p>}
        {store.live && (
          <div className="sheet-account">
            {code ? <p>On your other device, open TDIS Auction and type <strong>{code}</strong> within 10 minutes.</p>
              : <button className="quiet" onClick={addDevice}>{apple ? "Get a code for the home screen app or another device" : "Sign in on another device"}</button>}
            <button className="quiet" onClick={() => void signOut().finally(() => window.location.assign("/auction"))}>Sign out</button>
          </div>
        )}
      </div>
    </dialog>
  );
}
