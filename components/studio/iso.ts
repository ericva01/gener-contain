import { GRID_SIZE } from "@/lib/graph";

/** Tile footprint on screen (2:1 isometric). */
export const TILE_W = 156;
export const TILE_H = 78;
export const HALF_W = TILE_W / 2;
export const HALF_H = TILE_H / 2;

export interface Pt { x: number; y: number }

export function toScreen(gx: number, gy: number): Pt {
  return { x: (gx - gy) * HALF_W, y: (gx + gy) * HALF_H };
}

export function toGrid(p: Pt): Pt {
  return { x: (p.x / HALF_W + p.y / HALF_H) / 2, y: (p.y / HALF_H - p.x / HALF_W) / 2 };
}

export function diamond(c: Pt, w: number, h: number): Pt[] {
  return [{ x: c.x, y: c.y - h }, { x: c.x + w, y: c.y }, { x: c.x, y: c.y + h }, { x: c.x - w, y: c.y }];
}

/** Closed path through `pts` with rounded corners of radius `r`. */
export function roundedPath(pts: Pt[], r: number): string {
  const n = pts.length;
  let d = "";
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], cur = pts[i], next = pts[(i + 1) % n];
    const a = towards(cur, prev, r), b = towards(cur, next, r);
    d += `${i === 0 ? "M" : "L"}${f(a.x)},${f(a.y)} Q${f(cur.x)},${f(cur.y)} ${f(b.x)},${f(b.y)} `;
  }
  return `${d}Z`;
}

function towards(from: Pt, to: Pt, r: number): Pt {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1, k = Math.min(r, len / 2) / len;
  return { x: from.x + dx * k, y: from.y + dy * k };
}

export const f = (n: number) => Math.round(n * 10) / 10;
export const pts = (list: Pt[]) => list.map((p) => `${f(p.x)},${f(p.y)}`).join(" ");

/** Edge route that follows the grid axes (x first, then y) with a soft corner. */
export function edgePath(a: { x: number; y: number }, b: { x: number; y: number }, lift = 0): string {
  const p1 = toScreen(a.x, a.y), p3 = toScreen(b.x, b.y);
  if (a.x === b.x || a.y === b.y) return `M${f(p1.x)},${f(p1.y - lift)} L${f(p3.x)},${f(p3.y - lift)}`;
  const p2 = toScreen(b.x, a.y);
  const r = 22;
  const c1 = towards(p2, p1, r), c2 = towards(p2, p3, r);
  return `M${f(p1.x)},${f(p1.y - lift)} L${f(c1.x)},${f(c1.y - lift)} Q${f(p2.x)},${f(p2.y - lift)} ${f(c2.x)},${f(c2.y - lift)} L${f(p3.x)},${f(p3.y - lift)}`;
}

/** Board extent in screen space, padded for objects and labels. */
export function boardBounds() {
  const max = GRID_SIZE - 1;
  return { x: -max * HALF_W - HALF_W - 40, y: -HALF_H - 150, w: (max * HALF_W + HALF_W + 40) * 2, h: max * TILE_H + TILE_H + 150 + 90 };
}

/** Mix a hex colour toward white (amount > 0) or black (amount < 0). */
export function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount)));
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
