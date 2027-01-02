import { clockText } from "@/modules/auction/engine";

// The TDIS auction sticker as a live clock: each arc is one of the last five
// minutes, and the plane goes round once a minute.
const ARC = "M100 14A86 86 0 0 1 177.700 63.200";

export default function Dial({ left, label, hot }: { left: number; label: string; hot: boolean }) {
  const secs = Math.max(0, left / 1000);
  return (
    <div className={`dial${hot ? " hot" : ""}`} role="timer" aria-label={`${label} ${clockText(left)}`}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="98" fill="#fff" />
        <circle cx="100" cy="100" r="94" fill="var(--sky-pale)" stroke="currentColor" strokeWidth="2.500" />
        {[0, 1, 2, 3, 4].map((i) => {
          const part = Math.min(1, Math.max(0, secs / 60 - i));
          return (
            <g key={i} transform={`rotate(${i * 72 + 3} 100 100)`} fill="none" strokeWidth="6" strokeLinecap="round">
              <path d={ARC} stroke="var(--sky)" opacity=".38" />
              {part > 0 && <path d={ARC} stroke="currentColor" pathLength={1} strokeDasharray={`${part} 2`} />}
            </g>
          );
        })}
        {secs > 0 && (
          <g style={{ transform: `rotate(${-secs * 6}deg)`, transformOrigin: "100px 100px", transition: "transform .26s linear" }}>
            <path transform="translate(100 14) scale(.95)" d="M15 0c0-2-3-3-6-3H3L-5-14h-4l4 11h-6l-4-5h-3l2 8-2 8h3l4-5h6l-4 11h4L3 3h6c3 0 6-1 6-3Z" fill="currentColor" stroke="#fff" strokeWidth="2.500" paintOrder="stroke" />
          </g>
        )}
      </svg>
      <div className="dial-text" aria-hidden="true">
        <span>{label}</span>
        <strong className={secs >= 3600 ? "long" : undefined}>{clockText(left)}</strong>
      </div>
    </div>
  );
}
