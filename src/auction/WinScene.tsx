"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import LockKey from "./LockKey";
import LotPicture from "./LotPicture";
import { buzz, sounds } from "./alerts";
import { useStore } from "./store";
import { bidsOn, naira, priceOf, type Lot } from "@/modules/auction/engine";

const PAPER = ["#F2B53A", "#8FC4F2", "#FFFFFF", "#E4573F", "#4CBF87"];

/** The winner's moment: the key fires, the lock opens, the product comes out with its ticket. */
export default function WinScene({ lot, sound, done }: { lot: Lot; sound: boolean; done: () => void }) {
  const still = useReducedMotion();
  const { live } = useStore();
  const [fire, setFire] = useState(false);
  const [out, setOut] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
    const t = setTimeout(() => setFire(true), 500);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => { if (out) button.current?.focus({ preventScroll: true }); }, [out]);

  const confetti = useMemo(() => Array.from({ length: 46 }, (_, i) => {
    const angle = (i / 46) * Math.PI * 2;
    const reach = 150 + Math.random() * 260;
    return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach * 0.8 - 120, spin: Math.random() * 720 - 360, color: PAPER[i % PAPER.length], w: 7 + Math.random() * 7, h: 10 + Math.random() * 10, time: 2 + Math.random() * 1.4 };
  }), []);

  const unlocked = () => {
    buzz([60, 40, 60, 40, 200]);
    if (sound) sounds.win();
    setTimeout(() => setOut(true), still ? 0 : 420);
  };

  return (
    <dialog ref={dialog} className="win" aria-label={`You won ${lot.title}`} onCancel={(e) => { e.preventDefault(); if (out) done(); }}>
      <div className={`rays${out ? " on" : ""}`} aria-hidden="true" />
      {!out ? (
        <motion.div className="win-lock" initial={{ scale: 0.86, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
          <h2>{fire ? "Unlocking…" : "Time's up. The key is yours."}</h2>
          <LockKey bids={bidsOn(lot)} holder="YOU" open={fire} yours play onStrike={() => { buzz(80); if (sound) sounds.strike(); }} onUnlocked={unlocked} />
        </motion.div>
      ) : (
        <div className="win-out">
          {!still && <div className="confetti" aria-hidden="true">
            {confetti.map((c, i) => (
              <motion.i key={i} style={{ background: c.color, width: c.w, height: c.h }} initial={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
                animate={{ x: c.x, y: [0, c.y, c.y + 620], rotate: c.spin, opacity: [1, 1, 0] }} transition={{ duration: c.time, times: [0, 0.3, 1], ease: ["easeOut", "easeIn"] }} />
            ))}
          </div>}
          <h2>It&apos;s yours!</h2>
          <motion.div className="prize" initial={still ? false : { scale: 0.2, y: 90, rotate: -10 }} animate={{ scale: 1, y: 0, rotate: 0 }} transition={{ type: "spring", stiffness: 210, damping: 14 }}>
            <LotPicture lot={lot} />
          </motion.div>
          <motion.div className="stub" initial={still ? false : { clipPath: "inset(0 0 100% 0)", y: -18 }} animate={{ clipPath: "inset(0 0 -10% 0)", y: 0 }} transition={{ delay: 0.35, duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}>
            <p>{lot.title}</p>
            <dl>
              <div><dt>Winning bid</dt><dd>{naira(priceOf(lot))}</dd></div>
              <div><dt>Lot</dt><dd>{lot.number}</dd></div>
              <div><dt>Closed</dt><dd>{new Date(lot.endsAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" })}</dd></div>
            </dl>
            <motion.b initial={still ? false : { scale: 2.6, opacity: 0, rotate: -24 }} animate={{ scale: 1, opacity: 1, rotate: -11 }} transition={{ delay: 1.15, type: "spring", stiffness: 420, damping: 19 }}>Won</motion.b>
            <small>{live ? "TDIS will contact you to arrange payment and collection." : "Sample win. There is nothing to pay."}</small>
          </motion.div>
          <button ref={button} className="gold" onClick={done}>See what you&apos;ve won</button>
        </div>
      )}
    </dialog>
  );
}
