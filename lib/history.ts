/** Undo/redo stack: `present` is shown, `past` and `future` are capped snapshots. */
export interface History<T> { past: T[]; present: T; future: T[] }

export const HISTORY_LIMIT = 60;

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/** Record a new state. Returns the same history when nothing changed. */
export function commit<T>(h: History<T>, next: T | ((current: T) => T)): History<T> {
  const value = typeof next === "function" ? (next as (current: T) => T)(h.present) : next;
  return value === h.present ? h : { past: [...h.past.slice(-HISTORY_LIMIT), h.present], present: value, future: [] };
}

/** Change the present without an undo step (e.g. while a drag is in progress). */
export function replace<T>(h: History<T>, next: (current: T) => T): History<T> {
  return { ...h, present: next(h.present) };
}

/** Save the present as an undo step before a series of `replace` calls. */
export function checkpoint<T>(h: History<T>): History<T> {
  return { past: [...h.past.slice(-HISTORY_LIMIT), h.present], present: h.present, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
