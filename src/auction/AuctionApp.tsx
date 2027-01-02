"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Bell, BellRing, Gavel, KeyRound, Minus, Plus, Trophy, X } from "lucide-react";
import Dial from "./Dial";
import LockKey from "./LockKey";
import LotPicture from "./LotPicture";
import WinScene from "./WinScene";
import AlertsSheet from "./AlertsSheet";
import { useSnapshot, useStore } from "./store";
import { buzz, notify, registerWorker, sounds, syncDevice, wakeSound } from "./alerts";
import {
  CATEGORIES, MAX_RAISES, YOU, bidsOn, clockText, following, leftWords, minBid, naira, phaseOf, priceOf, topBid, youBid, youLead,
  type AuctionEvent, type Category, type Lot,
} from "@/modules/auction/engine";

type Tab = "live" | "following" | "won";
type Toast = { id: number; title: string; body: string; lot?: string; tone: "info" | "hot" };

const initials = (who?: string) => (!who ? "" : who === YOU ? "YOU" : who.replace(/[^A-Za-z ]/g, "").split(" ").map((w) => w[0]).join(""));

export default function AuctionApp() {
  const store = useStore();
  const { status, now, lots, settings, online, me } = useSnapshot(store);
  const ready = status === "ready";
  const [lotId, setLotId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("live");
  const [sheet, setSheet] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextToast = useRef(1);

  const say = useCallback((t: Omit<Toast, "id">) => {
    const id = nextToast.current++;
    setToasts((all) => [...all.slice(-1), { ...t, id }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 5500);
  }, []);

  const open = useCallback((id: string | null) => {
    setLotId(id);
    window.history.pushState(null, "", id ? `${store.base}?lot=${encodeURIComponent(id)}` : store.base);
    window.scrollTo(0, 0);
  }, [store]);

  useEffect(() => {
    registerWorker();
    const read = () => setLotId(new URLSearchParams(window.location.search).get("lot"));
    read();
    const fromAlert = (e: MessageEvent) => { if (e.data?.openLot) open(e.data.openLot); };
    window.addEventListener("popstate", read);
    window.addEventListener("pointerdown", wakeSound);
    navigator.serviceWorker?.addEventListener("message", fromAlert);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("pointerdown", wakeSound);
      navigator.serviceWorker?.removeEventListener("message", fromAlert);
    };
  }, [open]);

  // Keep the server in step with this phone's alert choices.
  const { early, minute, outbid } = settings;
  const pushed = useRef(false);
  useEffect(() => {
    if (store.live && ready) void syncDevice({ early, minute, outbid }).then((on) => { pushed.current = on; });
  }, [store, ready, early, minute, outbid]);

  useEffect(() => store.onEvent((e: AuctionEvent) => {
    const s = store.current().settings;
    const { lot } = e;
    let title = "", body = "";
    if (e.type === "closing") {
      if (!(e.mark === 300 ? s.early : e.mark === 60 ? s.minute : s.final)) return;
      title = `${leftWords(e.left)} left: ${lot.title}`;
      body = youLead(lot) ? `You hold the key at ${naira(priceOf(lot))}.` : `Now at ${naira(priceOf(lot))}. Bid ${naira(minBid(lot))} to take the key.`;
    } else if (e.type === "outbid") {
      if (!s.outbid) return;
      title = `${e.by} took the key from you`;
      body = `${lot.title} is at ${naira(priceOf(lot))}. Bid ${naira(minBid(lot))} to take it back.`;
    } else if (e.type === "won") {
      title = `You won: ${lot.title}`;
      body = `Unlocked with your bid of ${naira(priceOf(lot))}.`;
    } else if (e.type === "cancelled") {
      title = `Cancelled: ${lot.title}`;
      body = "TDIS has cancelled this auction. No one has won it.";
    } else {
      title = `Closed: ${lot.title}`;
      body = topBid(lot) ? `${topBid(lot)!.who} unlocked it at ${naira(priceOf(lot))}.` : "It closed without a bid.";
    }
    // The server already alerts a phone it can reach; don't do it twice.
    if (document.hidden && (!pushed.current || (e.type === "closing" && e.mark === 10))) void notify(title, body, lot.id, `${lot.id}-${e.type}`);
    if (e.type !== "won") {
      // On the lot's own page the clock and lock already show this; a banner would cover them.
      const onScreen = new URLSearchParams(window.location.search).get("lot") === lot.id;
      if (!onScreen || e.type === "outbid" || e.type === "cancelled") say({ title, body, lot: lot.id, tone: e.type === "lost" ? "info" : "hot" });
      if (s.sound) sounds.alert();
      buzz([90, 50, 90]);
    }
  }), [say, store]);

  const lot = lots.find((l) => l.id === lotId);
  const left = lot ? lot.endsAt - now : 0;
  const lotLive = lot ? phaseOf(lot, now) === "live" : false;

  // Tick through the last ten seconds of the lot on screen.
  const second = lotLive && left <= 10_000 ? Math.ceil(left / 1000) : 0;
  useEffect(() => { if (second && settings.sound) sounds.tick(); }, [second, settings.sound]);

  const title = lot && lotLive ? `${clockText(left)} · ${lot.title}` : "TDIS Auction";
  useEffect(() => { document.title = title; }, [title]);

  // The latest win first, when several closed while the page was shut.
  const win = ready ? lots.find((l) => phaseOf(l, now) === "ended" && youLead(l) && !l.seen) : undefined;
  const wonCount = lots.filter((l) => phaseOf(l, now) === "ended" && youLead(l)).length;
  const go = (t: Tab) => { setTab(t); if (lotId) open(null); else window.scrollTo({ top: 0, behavior: "smooth" }); };

  const tabs = [
    { id: "live" as const, name: "Auctions", icon: Gavel },
    { id: "following" as const, name: "Following", icon: KeyRound },
    { id: "won" as const, name: "Won", icon: Trophy },
  ];

  return (
    <>
      <header className="top">
        <button className="brand" onClick={() => go("live")} aria-label="TDIS Auction home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/Tdis_logo.jpeg" alt="TDIS Logistics" width={88} height={46} />
          <span>Auction</span>
        </button>
        <nav aria-label="Auction sections">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => go(t.id)} aria-current={!lotId && tab === t.id ? "page" : undefined}>
              {!lotId && tab === t.id && <motion.i layoutId="tab" transition={{ type: "spring", stiffness: 480, damping: 34 }} />}
              <t.icon size={20} aria-hidden="true" />
              <span>{t.name}{t.id === "won" && wonCount > 0 ? ` (${wonCount})` : ""}</span>
            </button>
          ))}
        </nav>
        <button className="bell" onClick={() => setSheet(true)}><Bell size={19} aria-hidden="true" /><span>Alerts</span></button>
      </header>

      {!online && <p className="offline" role="alert">Connection lost. Prices here may be old, and you can&apos;t bid until it&apos;s back.</p>}

      <main>
        {!ready ? <p className="loading">Opening the auction room…</p>
          : lot ? <LotPage key={lot.id} lot={lot} now={now} online={online} back={() => open(null)} say={say} sound={settings.sound} />
            : <Room tab={tab} lots={lots} now={now} open={open} toLive={() => setTab("live")} />}
      </main>

      {ready && (
        <footer className="demo">
          {store.restart ? <>
            <p>Practice room: sample lots and sample bidders. Nothing here is for sale. <a href="/auction">Enter with a real code</a></p>
            <button onClick={() => { store.restart?.(); open(null); setTab("live"); }}>Restart the demo</button>
          </> : <p>Signed in as {me}. All times are Lagos time.</p>}
        </footer>
      )}

      <div className="toasts" role="status">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div key={t.id} layout className={`toast ${t.tone}`} initial={{ opacity: 0, y: -24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}>
              <button className="toast-main" onClick={() => { if (t.lot) open(t.lot); }}>
                <BellRing size={20} aria-hidden="true" /><span><strong>{t.title}</strong>{t.body}</span>
              </button>
              <button className="x" aria-label="Dismiss" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}><X size={18} /></button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {sheet && <AlertsSheet settings={settings} close={() => setSheet(false)} />}
      {win && <WinScene key={win.id} lot={win} sound={settings.sound} done={() => { store.markSeen(win.id); setTab("won"); open(null); }} />}
    </>
  );
}

/* ---------- The list of lots ---------- */

function Room({ tab, lots, now, open, toLive }: { tab: Tab; lots: Lot[]; now: number; open: (id: string) => void; toLive: () => void }) {
  const [category, setCategory] = useState<Category | "All">("All");

  if (tab !== "live") {
    const mine = lots.filter((l) => (tab === "won" ? phaseOf(l, now) === "ended" && youLead(l) : following(l) && phaseOf(l, now) !== "ended"));
    return (
      <section className="list">
        <h1>{tab === "won" ? "Unlocked by you" : "Auctions you follow"}</h1>
        {mine.length ? <div className="grid">{mine.map((l) => <Card key={l.id} lot={l} now={now} open={open} />)}</div> : (
          <div className="empty">
            <KeyRound size={34} aria-hidden="true" />
            <p>{tab === "won" ? "Anything you win appears here." : "Bid on a lot, or tap its bell, and it appears here with alerts before it closes."}</p>
            <button className="primary" onClick={toLive}>See live auctions</button>
          </div>
        )}
      </section>
    );
  }

  const live = lots.filter((l) => phaseOf(l, now) === "live").sort((a, b) => a.endsAt - b.endsAt);
  const next = live[0];
  const kinds = CATEGORIES.filter((c) => lots.some((l) => l.category === c));
  const shown = [...live, ...lots.filter((l) => phaseOf(l, now) === "upcoming").sort((a, b) => a.opensAt - b.opensAt), ...lots.filter((l) => phaseOf(l, now) === "ended" && now - l.endsAt < 86_400_000)]
    .filter((l) => l !== next && (category === "All" || l.category === category));

  return (
    <>
      {next && (
        <section className="hero">
          <div className="hero-copy">
            <p>Closing next</p>
            <h1>{next.title}</h1>
            <div className="hero-price"><strong>{naira(priceOf(next))}</strong><span>{youLead(next) ? "You hold the key" : `${topBid(next)?.who ?? "No one"} holds the key`}</span></div>
            <button className="gold" onClick={() => open(next.id)}><KeyRound size={20} aria-hidden="true" /> Bid for the key</button>
          </div>
          <div className="hero-art">
            <svg className="wave" viewBox="0 0 120 600" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0h46c-34 110 52 190 30 300s-70 190-16 300H0Z" fill="#001C8A" /></svg>
            <LotPicture lot={next} />
            <Dial left={next.endsAt - now} label="Ends in" hot={next.endsAt - now < 60_000} />
          </div>
        </section>
      )}
      <section className="list">
        <div className="list-head">
          <h2>{next ? "More auctions" : "All auctions"}</h2>
          <div className="chips" role="group" aria-label="Filter by type">
            {(kinds.length > 1 ? (["All", ...kinds] as const) : []).map((c) => <button key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>)}
          </div>
        </div>
        {shown.length ? <div className="grid">{shown.map((l) => <Card key={l.id} lot={l} now={now} open={open} />)}</div>
          : <p className="none">{!next && category === "All" ? "No auctions yet. New ones appear here." : `Nothing else in ${category === "All" ? "the room" : category.toLowerCase()} right now.`}</p>}
      </section>
    </>
  );
}

function Card({ lot, now, open }: { lot: Lot; now: number; open: (id: string) => void }) {
  const phase = phaseOf(lot, now);
  const left = lot.endsAt - now;
  const top = topBid(lot);
  return (
    <article className={`card ${phase}${phase === "ended" && youLead(lot) ? " yours" : ""}`}>
      <button className="card-main" onClick={() => open(lot.id)}>
        <span className="card-art" style={{ background: lot.tint }}><LotPicture lot={lot} /></span>
        <span className="card-title">{lot.title}</span>
        <span className="pair">
          <span><small>{phase === "ended" ? "Final bid" : top ? "Highest bid" : "Starts at"}</small><b>{naira(priceOf(lot))}</b></span>
          <span className={phase === "live" && left < 60_000 ? "hot" : ""}>
            <small>{phase === "ended" ? "Unlocked by" : phase === "upcoming" ? "Opens in" : "Time left"}</small>
            <b>{phase === "ended" ? top?.who ?? "No one" : clockText(phase === "upcoming" ? lot.opensAt - now : left)}</b>
          </span>
        </span>
        {phase === "live" && youBid(lot) && <span className={`flag ${youLead(lot) ? "ok" : "out"}`}>{youLead(lot) ? "You hold the key" : "You've been outbid"}</span>}
      </button>
      {phase !== "ended" && <WatchButton lot={lot} />}
    </article>
  );
}

function WatchButton({ lot }: { lot: Lot }) {
  const store = useStore();
  return (
    <button className="watch" aria-pressed={lot.watching} aria-label={`Alert me before ${lot.title} closes`} onClick={() => store.watch(lot.id)}>
      {lot.watching ? <BellRing size={20} /> : <Bell size={20} />}
    </button>
  );
}

/* ---------- One lot ---------- */

function LotPage({ lot, now, online, back, say, sound }: { lot: Lot; now: number; online: boolean; back: () => void; say: (t: Omit<Toast, "id">) => void; sound: boolean }) {
  const store = useStore();
  const phase = phaseOf(lot, now);
  const left = lot.endsAt - now;
  const settling = phase === "live" && left <= 0; // time is up; the server is settling the last bid
  const top = topBid(lot);
  const lead = youLead(lot);
  const floor = minBid(lot);
  const [raise, setRaise] = useState(0);
  const [moved, setMoved] = useState(false);
  const [sending, setSending] = useState(false);
  const [unlocked, setUnlocked] = useState(phase === "ended");
  const amount = floor + raise * lot.step;
  const first = useRef(true);

  // When someone else bids, hold the button briefly so a tap already on its
  // way can't land on a price the bidder hasn't read.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setRaise(0);
    setMoved(true);
    const t = setTimeout(() => setMoved(false), 700);
    return () => clearTimeout(t);
  }, [floor]);

  const bid = async () => {
    setSending(true);
    const problem = await store.bid(lot.id, amount);
    setSending(false);
    if (problem) say({ title: "Bid not placed", body: problem, tone: "hot" });
    else { buzz(40); if (sound) sounds.strike(); }
  };

  const status = phase === "ended"
    ? unlocked ? (top ? (lead ? "You unlocked it" : `${top.who} unlocked it`) : "Closed without a bid") : "Time's up"
    : settling ? "Time's up. Checking the last bid…" : phase === "upcoming" ? "Bidding hasn't opened"
      : lead ? "You hold the key" : top ? `${top.who} holds the key` : "No one holds the key yet";

  return (
    <div className="lot">
      <section className="lot-show" style={{ background: lot.tint }}>
        <div className="lot-bar">
          <button className="round" onClick={back} aria-label="Back to auctions"><ArrowLeft size={22} /></button>
          {phase !== "ended" && <WatchButton lot={lot} />}
        </div>
        <LotPicture lot={lot} />
        <div className="lot-title"><h1>{lot.title}</h1><p>{lot.summary}</p></div>
        <dl>{lot.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </section>

      <section className="lot-bid">
        <div className="score">
          <div>
            <small>{phase === "ended" ? "Final bid" : top ? "Highest bid" : "Starts at"}</small>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.strong key={priceOf(lot)} initial={{ y: 22, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -22, opacity: 0 }} transition={{ duration: 0.22 }}>{naira(priceOf(lot))}</motion.strong>
            </AnimatePresence>
            <p className={lead ? "ok" : youBid(lot) ? "out" : ""} aria-live="polite">{status}</p>
          </div>
          <Dial left={phase === "upcoming" ? lot.opensAt - now : left} label={phase === "upcoming" ? "Opens in" : phase === "ended" ? "Ended" : "Ends in"} hot={phase === "live" && left < 60_000} />
        </div>

        <div className={`lock-stage${lead ? " mine" : ""}`}>
          {/* A win plays full screen in WinScene, so it is not played twice here. */}
          <LockKey
            bids={bidsOn(lot)} holder={initials(top?.who)} open={phase === "ended" && Boolean(top)} yours={lead}
            onPull={phase === "live" && !lead && !settling ? setRaise : undefined}
            onStrike={() => { if (sound && !lead) sounds.strike(); }}
            onUnlocked={() => setUnlocked(true)}
          />
          {phase === "live" && !settling && <p>{lead ? "If no one bids higher, this key fires when the clock stops." : "Every bid pulls the key back. Pull it yourself to raise your bid."}</p>}
        </div>

        {phase === "live" && !settling && (
          <div className="bidbar">
            {lead ? <p className="holding"><KeyRound size={20} aria-hidden="true" /> You hold the key at {naira(priceOf(lot))}</p> : (
              <>
                <div className="stepper" role="group" aria-label="Your bid">
                  <button aria-label={`Lower by ${naira(lot.step)}`} disabled={raise === 0} onClick={() => setRaise((r) => r - 1)}><Minus size={20} /></button>
                  <output>{naira(amount)}</output>
                  <button aria-label={`Raise by ${naira(lot.step)}`} disabled={raise >= MAX_RAISES} onClick={() => setRaise((r) => r + 1)}><Plus size={20} /></button>
                </div>
                <button className="primary" disabled={moved || sending || !online} onClick={bid}>{sending ? "Sending…" : moved ? "Price moved" : "Place bid"}</button>
              </>
            )}
          </div>
        )}
        {store.hurry && phase === "live" && left > 20_000 && <button className="hurry" onClick={() => store.hurry?.(lot.id)}>Demo: skip to the last 15 seconds</button>}

        <div className="about"><h2>About this lot</h2><p>{lot.summary}</p><dl>{lot.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>
        <h2>Bids{bidsOn(lot) > 8 ? ` (latest 8 of ${bidsOn(lot)})` : ""}</h2>
        {lot.bids.length ? (
          <ol className="bids">
            <AnimatePresence initial={false}>
              {[...lot.bids].reverse().slice(0, 8).map((b, i) => (
                <motion.li key={b.at + b.who} layout initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} className={b.who === YOU ? "me" : ""}>
                  <i aria-hidden="true">{b.who === YOU ? "Y" : initials(b.who)}</i><span>{b.who}{i === 0 && <em>{phase === "ended" ? "Winner" : "Highest"}</em>}</span><b>{naira(b.amount)}</b>
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        ) : <p className="none">No bids yet. {phase === "upcoming" ? "Tap the bell to be told before it closes." : "Yours could be the first."}</p>}
      </section>
    </div>
  );
}
