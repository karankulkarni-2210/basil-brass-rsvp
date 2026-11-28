"use client";
import { useEffect, useState } from "react";

// Basil & Brass motion layer. Decorative only: aria-hidden, no pointer events, still under reduced motion.
const LEAF = "M0 -21 C 13 -15 15 6 0 21 C -15 6 -13 -15 0 -21Z";
const DRIFT = [
  { x: 6, c: "var(--deep)", s: 0.9, d: 13, delay: 0 }, { x: 18, c: "var(--fern)", s: 0.6, d: 17, delay: -6 },
  { x: 31, c: "var(--raised)", s: 1.1, d: 15, delay: -11 }, { x: 47, c: "var(--sage)", s: 0.7, d: 19, delay: -3 },
  { x: 62, c: "var(--deep)", s: 0.8, d: 14, delay: -9 }, { x: 76, c: "var(--fern)", s: 1, d: 18, delay: -14 },
  { x: 90, c: "var(--deep)", s: 0.65, d: 16, delay: -5 },
];

export function Leaves() {
  return (
    <div className="leaves" aria-hidden="true">
      {DRIFT.map((l, i) => (
        <span key={i} className="leaf" style={{ left: `${l.x}%`, animationDuration: `${l.d}s`, animationDelay: `${l.delay}s`, opacity: l.c === "var(--sage)" ? 0.3 : 0.6 }}>
          <svg width="34" height="44" viewBox="-17 -22 34 44" style={{ transform: `scale(${l.s})`, animationDuration: `${2.4 + (i % 3) * 0.7}s` }}>
            <path d={LEAF} fill={l.c} /><path d="M0 -17 L0 19" stroke="var(--ground)" strokeOpacity=".35" strokeWidth="1.4" />
          </svg>
        </span>
      ))}
    </div>
  );
}

/** Basil growing from a brass lota. Grows once per event per browser, then rests grown. */
export function Sprig({ id }: { id: string }) {
  const [grow, setGrow] = useState<boolean | null>(null);
  useEffect(() => {
    const k = `bb-sprig-${id}`;
    let seen = false;
    try { seen = localStorage.getItem(k) === "1"; localStorage.setItem(k, "1"); } catch {}
    setGrow(!seen);
  }, [id]);
  return (
    <svg className={`sprig ${grow ? "go" : grow === false ? "grown" : ""}`} width="50" height="78" viewBox="0 0 50 78" aria-hidden="true">
      <path className="stem" d="M25 58 C 24 44 26 30 25 8" stroke="var(--fern)" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <path className="sl" style={{ animationDelay: ".35s" }} d="M25 42 C 12 42 6 34 8 28 C 16 28 24 34 25 42Z" fill="var(--deep)" />
      <path className="sl" style={{ animationDelay: ".55s" }} d="M25 32 C 38 32 44 24 42 18 C 34 18 26 24 25 32Z" fill="var(--fern)" />
      <path className="sl" style={{ animationDelay: ".8s" }} d="M25 12 C 17 10 16 2 22 0 C 28 2 30 8 25 12Z" fill="var(--sage)" />
      <path d="M11 56 H39 C 39 66 34 76 25 76 C 16 76 11 66 11 56Z" fill="var(--brass)" />
      <rect x="9" y="53" width="32" height="5" rx="2.5" fill="var(--brass-hi)" />
      <path d="M17 62 C 18 68 21 71 24 72" stroke="var(--brass-glint)" strokeOpacity=".6" strokeWidth="1.5" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Engraved brass plate; the glint replays whenever `moment` changes (open, at capacity, closed). */
export function Plate({ code, moment }: { code: string; moment: string }) {
  return <span className="plate" key={moment}>[{code}]<span className="glint" aria-hidden="true" /></span>;
}

export function SeatRail({ filled, capacity }: { filled: number; capacity: number }) {
  const pct = Math.min(100, (filled / Math.max(capacity, 1)) * 100);
  return (
    <div className="rail" role="progressbar" aria-label="Seats filled" aria-valuemin={0} aria-valuemax={capacity} aria-valuenow={filled}>
      <div className="rail-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}
