"use client";

// Everything that reaches a bidder outside the page itself: phone
// notifications, sound, vibration and the install prompt.

export type AlertStatus = "unsupported" | "default" | "granted" | "denied";

export const alertStatus = (): AlertStatus =>
  typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator) ? "unsupported" : Notification.permission;

let registration: Promise<ServiceWorkerRegistration | undefined> | undefined;
export function registerWorker() {
  if (!("serviceWorker" in navigator)) return;
  registration ??= navigator.serviceWorker.register("/auction-sw.js", { scope: "/auction" }).catch((e) => {
    console.warn("[auction] service worker registration failed:", e);
    return undefined;
  });
}

export async function notify(title: string, body: string, lot?: string, tag?: string): Promise<boolean> {
  if (alertStatus() !== "granted") return false;
  const reg = await registration;
  if (!reg) return false;
  try {
    await reg.showNotification(title, {
      body, tag, icon: "/auction/icon-192.png", badge: "/auction/badge-96.png", data: { lot }, vibrate: [120, 60, 120], renotify: Boolean(tag),
    } as NotificationOptions);
    return true;
  } catch (e) {
    console.warn("[auction] notification failed:", e);
    return false;
  }
}

type DeviceSettings = { early: boolean; minute: boolean; outbid: boolean };

const keyBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Real auction: tells the server how to reach this device when it's closed. True when it can. */
export async function syncDevice(settings: DeviceSettings): Promise<boolean> {
  if (alertStatus() !== "granted" || !("PushManager" in window)) return false;
  try {
    if (!(await registration)) return false;
    const { key } = (await fetch("/api/auction/push").then((r) => r.json())) as { key?: string | null };
    if (!key) return false;
    const reg = await ready();
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    const { endpoint, keys } = sub.toJSON();
    const res = await fetch("/api/auction/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint, keys, settings }) });
    return res.ok;
  } catch (e) {
    console.warn("[auction] push sign-up failed:", e);
    return false;
  }
}

/** The worker, once it is running: a browser won't subscribe before that. */
async function ready(): Promise<ServiceWorkerRegistration> {
  const reg = (await registration)!;
  const waiting = reg.installing ?? reg.waiting;
  if (!reg.active && waiting) await new Promise<void>((done) => waiting.addEventListener("statechange", () => { if (waiting.state === "activated") done(); }));
  return reg;
}

export async function signOut() {
  const sub = await (await registration)?.pushManager?.getSubscription().catch(() => null);
  await fetch("/api/auction/leave", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub?.endpoint }) });
  await sub?.unsubscribe().catch(() => false);
}

let audio: AudioContext | undefined;
/** Browsers allow sound only after a tap, so this runs on the first one. */
export function wakeSound() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    // No sound on this device.
  }
}

function note(freq: number, at: number, length: number, gain: number, type: OscillatorType) {
  if (!audio || audio.state !== "running") return;
  const t = audio.currentTime + at;
  const osc = audio.createOscillator();
  const vol = audio.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  vol.gain.setValueAtTime(gain, t);
  vol.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(vol).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length);
}

export const sounds = {
  tick: () => note(1150, 0, 0.05, 0.12, "square"),
  alert: () => [880, 1175].forEach((f, i) => note(f, i * 0.14, 0.25, 0.16, "sine")),
  strike: () => { note(140, 0, 0.18, 0.35, "square"); note(2200, 0.02, 0.06, 0.1, "square"); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.1, 0.5, 0.16, "triangle")),
};

export const buzz = (pattern: number | number[]) => { navigator.vibrate?.(pattern); };
