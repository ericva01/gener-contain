"use client";

import { useEffect, useRef, useState } from "react";
import { INK } from "./node-art";
import type { Pt } from "./iso";

/** Progress 0→1 over `duration` ms that honours pause and reports completion once. */
function useProgress(duration: number, paused: boolean, onDone: () => void) {
  const [t, setT] = useState(0);
  const elapsed = useRef(0);
  const done = useRef(false);
  const doneRef = useRef(onDone);
  useEffect(() => { doneRef.current = onDone; }, [onDone]);
  useEffect(() => {
    if (paused || done.current) return;
    const start = performance.now() - elapsed.current;
    // A timer owns completion so steps keep time even where animation frames are throttled.
    const finish = window.setTimeout(() => {
      elapsed.current = duration;
      done.current = true;
      setT(1);
      doneRef.current();
    }, Math.max(duration - elapsed.current, 0));
    let raf = 0;
    const tick = (now: number) => {
      elapsed.current = Math.min(now - start, duration);
      setT(elapsed.current / duration);
      if (elapsed.current < duration) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(finish); elapsed.current = Math.min(performance.now() - start, duration); };
  }, [duration, paused]);
  return t;
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export function JourneyPacket({ d, reverse, kind, duration, paused, onDone }: { d: string; reverse?: boolean; kind: "request" | "response" | "handshake"; duration: number; paused: boolean; onDone: () => void }) {
  const pathRef = useRef<SVGPathElement>(null);
  const t = useProgress(duration, paused, onDone);
  const [pt, setPt] = useState<Pt | null>(null);
  useEffect(() => {
    const path = pathRef.current;
    if (!path) return;
    const len = path.getTotalLength();
    const at = path.getPointAtLength(len * (reverse ? 1 - ease(t) : ease(t)));
    // Reading geometry needs the DOM, so the position is stored after render.
    setPt({ x: at.x, y: at.y });
  }, [t, reverse, d]);
  const style = kind === "request" ? { fill: "#f0a96b", stroke: INK } : kind === "response" ? { fill: "#9fd08f", stroke: INK } : { fill: "#fffdf7", stroke: "#3e8f5a" };
  return <g className="journey-packet" pointerEvents="none">
    <path ref={pathRef} d={d} fill="none" stroke="none"/>
    <path d={d} className="journey-trail"/>
    {pt && <>
      <circle cx={pt.x} cy={pt.y} r="14" fill={style.fill} opacity=".25"/>
      <circle cx={pt.x} cy={pt.y} r="8.5" fill={style.fill} stroke={style.stroke} strokeWidth="2.6"/>
    </>}
  </g>;
}

export function JourneyPulse({ at, duration, paused, onDone }: { at: Pt; duration: number; paused: boolean; onDone: () => void }) {
  const t = useProgress(duration, paused, onDone);
  return <g className="journey-pulse" pointerEvents="none">
    {[0, 0.33, 0.66].map((o) => { const p = (t + o) % 1; return <ellipse key={o} cx={at.x} cy={at.y} rx={30 + p * 60} ry={15 + p * 30} fill="none" stroke="#3a7bd5" strokeWidth="2.5" opacity={1 - p}/>; })}
  </g>;
}
