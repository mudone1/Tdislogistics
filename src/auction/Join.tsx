"use client";

import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import LockKey from "./LockKey";
import { rejoin } from "./live";
import { demoStore } from "./demoStore";
import { isTestCode } from "./testCode";

/** For anyone not signed in. There is no sign-up: codes come from TDIS staff. */
export default function Join() {
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // The code sits after the #, which browsers never send to a server or log.
    const sent = /^#join=([\w-]{8,12})$/.exec(window.location.hash)?.[1];
    if (!sent) return;
    setCode(sent);
    window.history.replaceState(null, "", "/auction");
  }, []);

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    if (isTestCode(code)) { setOpen(true); return; }
    try {
      const res = await fetch("/api/auction/join", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      if (res.ok) { setOpen(true); return; }
      setProblem((await res.json().catch(() => ({}))).error ?? "That didn't work. Try again.");
    } catch {
      setProblem("No connection. Check your internet and try again.");
    }
    setBusy(false);
  };

  const enter = () => {
    if (!isTestCode(code)) return rejoin();
    demoStore.restart?.(); // always a full set of open lots
    window.location.assign("/auction/demo");
  };

  return (
    <main className="join">
      <div className="join-art"><LockKey bids={3} holder="" open={open} yours onUnlocked={() => setTimeout(enter, 500)} /></div>
      <form onSubmit={join}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/Tdis_logo.jpeg" alt="TDIS Logistics" width={110} height={57} />
        <h1>Enter the auction room</h1>
        <p>Bid on gadgets, home items, fashion, vehicles and trips. For now the auction is for TDIS staff only: type the code you were sent.</p>
        <label htmlFor="join-code">Your code</label>
        <input id="join-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABCDE-23456" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={14} required aria-describedby="join-problem" />
        <p id="join-problem" role="alert" className="problem">{problem}</p>
        <button className="primary" disabled={busy}><KeyRound size={20} aria-hidden="true" /> {open ? "Welcome" : busy ? "Checking…" : "Unlock the room"}</button>
        <p className="note">No code? Ask the TDIS office to add you as a bidder.</p>
      </form>
    </main>
  );
}
