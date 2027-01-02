"use client";

import { useEffect, useId, useRef, useState } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";

const POST = 330; // height of the slingshot posts
const REST = 374; // key waiting just under the lock
const HOME = 254; // key fully inside the lock
const NOTCH = 7; // each bid pulls the key this much further back
const CUTS = [4, 8, 2, 7, 3, 6];
export const PULL_STEPS = 5;

type Props = {
  bids: number;
  /** Initials engraved on the key: whoever holds the highest bid. */
  holder: string;
  open: boolean;
  yours: boolean;
  /** Animate the unlocking when first shown already open. */
  play?: boolean;
  onPull?: (steps: number) => void;
  onUnlocked?: () => void;
  onStrike?: () => void;
};

export default function LockKey({ bids, holder, open, yours, play, onPull, onUnlocked, onStrike }: Props) {
  const id = useId().replace(/:/g, "");
  const still = useReducedMotion();
  const startsOpen = open && !play;
  const ready = REST + Math.min(bids, 6) * NOTCH;

  const y = useMotionValue(startsOpen ? HOME : ready);
  const band = useMotionValue(startsOpen ? POST : ready + 16);
  const shackle = useMotionValue(startsOpen ? -24 : 0);
  const shake = useMotionValue(0);
  const [inside, setInside] = useState(startsOpen);
  const played = useRef(startsOpen);
  const grab = useRef<{ from: number; steps: number } | null>(null);
  const calls = useRef({ onUnlocked, onStrike });
  calls.current = { onUnlocked, onStrike };

  const bandPath = useTransform(band, (b) => {
    const sag = Math.min(1, Math.max(0, (b - POST) / 40)) * 18;
    return `M36 ${POST}L136 ${b}Q160 ${b + sag} 184 ${b}L284 ${POST}`;
  });

  // Every new bid, yours or not, pulls the key back a notch.
  useEffect(() => {
    if (open || grab.current) return;
    const spring = still ? { duration: 0 } : { type: "spring" as const, stiffness: 420, damping: 13 };
    const a = animate(y, ready, spring);
    const b = animate(band, ready + 16, spring);
    return () => { a.stop(); b.stop(); };
  }, [ready, open, still, y, band, holder]);

  // Closing time: draw back, fire, strike, unlock.
  useEffect(() => {
    if (!open || played.current) return;
    let live = true;
    const settle = () => {
      y.set(HOME); band.set(POST); shackle.set(-24);
      setInside(true);
      played.current = true;
      calls.current.onUnlocked?.();
    };
    if (still) { settle(); return; }
    (async () => {
      const draw = { duration: 0.75, ease: [0.3, 0, 0.2, 1] as const };
      animate(band, ready + 46, draw);
      await animate(y, ready + 30, draw);
      if (!live) return;
      animate(band, POST, { type: "spring", stiffness: 900, damping: 9 });
      await animate(y, HOME, { duration: 0.16, ease: "easeIn" });
      if (!live) return;
      setInside(true);
      calls.current.onStrike?.();
      animate(shake, [0, -7, 5, -3, 0], { duration: 0.32 });
      await new Promise((r) => setTimeout(r, 430));
      if (!live) return;
      await animate(shackle, -24, { type: "spring", stiffness: 380, damping: 11, restDelta: 0.5 });
      if (live) { played.current = true; calls.current.onUnlocked?.(); }
    })();
    return () => { live = false; };
    // The bid count can't change once a lot has closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, still]);

  const drag = onPull && !open && {
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      grab.current = { from: e.clientY, steps: 0 };
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!grab.current) return;
      const pull = Math.min(60, Math.max(0, e.clientY - grab.current.from));
      y.set(ready + pull * 0.7);
      band.set(ready + 16 + pull * 0.7);
      const steps = Math.round((pull / 60) * PULL_STEPS);
      if (steps !== grab.current.steps) { grab.current.steps = steps; onPull(steps); }
    },
    onPointerUp: () => release(),
    onPointerCancel: () => release(),
  };
  function release() {
    if (!grab.current) return;
    grab.current = null;
    const spring = { type: "spring" as const, stiffness: 420, damping: 13 };
    animate(y, ready, spring);
    animate(band, ready + 16, spring);
  }

  const won = inside && yours;
  return (
    <svg className="lock" viewBox="0 0 320 478" role="img" aria-label={inside ? `Unlocked by ${yours ? "you" : holder}` : `Locked. ${bids} bids so far`}>
      <defs>
        <linearGradient id={`${id}b`} x1="0" x2="1" y2="1"><stop stopColor="#3F6FE0" /><stop offset="1" stopColor="#001C8A" /></linearGradient>
        <linearGradient id={`${id}w`} x1="0" x2="1" y2="1"><stop stopColor="#4CBF87" /><stop offset="1" stopColor="#1C7049" /></linearGradient>
        <linearGradient id={`${id}s`} x1="0" x2="1"><stop stopColor="#F4F7FB" /><stop offset=".5" stopColor="#AAB7C8" /><stop offset="1" stopColor="#6F7E93" /></linearGradient>
        <linearGradient id={`${id}k`} x1="0" x2="1"><stop stopColor="#FFDC86" /><stop offset=".55" stopColor="#F2B53A" /><stop offset="1" stopColor="#C07F17" /></linearGradient>
      </defs>

      <motion.g style={{ x: shake }}>
        <motion.path d="M120 112V72a40 40 0 0 1 80 0v66" fill="none" stroke={`url(#${id}s)`} strokeWidth="17" strokeLinecap="round" style={{ y: shackle }} />
        <rect x="80" y="108" width="160" height="134" rx="26" fill="#0D143C" opacity=".16" />
        <rect x="80" y="102" width="160" height="134" rx="26" fill={`url(#${id}b)`} />
        <motion.rect x="80" y="102" width="160" height="134" rx="26" fill={`url(#${id}w)`} initial={false} animate={{ opacity: won ? 1 : 0 }} />
        <path d="M92 128a14 14 0 0 1 14-14h92" stroke="#fff" strokeWidth="4" strokeLinecap="round" fill="none" opacity=".4" />
        <path d="M138 236V134a10 10 0 0 1 10-10h62a10 10 0 0 1 10 10v84a10 10 0 0 1-10 10h-28v8Z" fill="#080D2B" />
        {CUTS.map((_, i) => (
          <circle key={i} cx="109" cy={137 + i * 15} r="4.500" fill={inside || i < bids ? "#FFD978" : "#0A1B62"} opacity={inside || i < bids ? 1 : 0.6} />
        ))}
      </motion.g>

      <circle cx="36" cy={POST} r="13" fill="#0D143C" opacity=".12" transform="translate(0 5)" />
      <circle cx="284" cy={POST} r="13" fill="#0D143C" opacity=".12" transform="translate(0 5)" />

      <motion.g style={{ y, cursor: drag ? "grab" : undefined, touchAction: drag ? "none" : undefined }} {...(drag || {})}>
        {/* A taller invisible handle, easier to grab with a thumb */}
        {drag && <rect x="110" y="-60" width="100" height="110" fill="transparent" />}
        <path d="M149-20V-124L160-134 169-126V-121h4v9h-4v6h8v9h-8v6h2v9h-2v6h7v9h-7v6h3v9h-3v6h6v9h-6V-20Z" fill={`url(#${id}k)`} />
        <path d="M155-26V-118" stroke="#FFF0C4" strokeWidth="3" strokeLinecap="round" />
        <rect x="143" y="-34" width="34" height="9" rx="4" fill="#D39522" />
        <circle cx="160" cy="0" r="30" fill={`url(#${id}k)`} />
        <circle cx="160" cy="0" r="22" fill="#FFF6DD" stroke="#C07F17" strokeWidth="2" />
        <text x="160" y="6" textAnchor="middle" fontFamily="var(--display)" fontWeight="800" fontSize="16" fill="#6E4504">{holder}</text>
      </motion.g>

      <motion.g style={{ x: shake }}>
        {CUTS.map((cut, i) => (
          <motion.g key={i} initial={false} animate={{ x: inside ? 170 + cut : 166 }} transition={still ? { duration: 0 } : { type: "spring", stiffness: 700, damping: 14, delay: inside ? i * 0.045 : 0 }}>
            <path d={`M0 ${137 + i * 15}l5-4h9v8h-9Z`} fill={won ? "#8FE3B8" : "#F2B53A"} />
            <path d={`M15 ${137 + i * 15}l3-4 4 8 4-8 4 8 3-4`} fill="none" stroke="#9DB0CC" strokeWidth="1.800" />
          </motion.g>
        ))}
      </motion.g>

      <motion.path d={bandPath} fill="none" stroke="#315BB5" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
      <motion.path d={bandPath} fill="none" stroke="#8FB4F5" strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
      {[36, 284].map((x) => <circle key={x} cx={x} cy={POST} r="11" fill="#fff" stroke="#001C8A" strokeWidth="6" />)}
    </svg>
  );
}
