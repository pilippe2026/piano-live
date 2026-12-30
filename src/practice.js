// Mode Apprentissage : partage des deux mains et découpage du morceau en passages à répéter.
import { splitHands } from './score.js';
import { toSteps } from './follow.js';

export const SIZES = { short: 5, medium: 10, long: 20 }; // durée visée d'un passage (s)
export const RAMP = { from: 0.5, step: 0.1, to: 1 };     // tempo progressif

export const faster = (rate) => Math.min(RAMP.to, Math.round((rate + RAMP.step) * 100) / 100);

// Notes jouées par chaque main : { right: Set, left: Set }. notes : triées par début.
export function handsOf(notes) {
  if (!notes.length) return { right: new Set(), left: new Set() };
  let tick = 0, at = notes[0].start;
  const placed = notes.map((n) => {
    if (n.start - at > 0.06) { tick++; at = n.start; }
    return { tick, midi: n.midi, end: tick + 1, n };
  });
  placed.sort((a, b) => a.tick - b.tick || a.midi - b.midi);
  const [right, left] = splitHands(placed).map((h) => new Set(h.map((p) => p.n)));
  return { right, left };
}

// Passages d'environ size secondes : [{ from, to }]. On coupe de préférence là où la musique respire.
export function passagesOf(notes, duration, size) {
  const starts = toSteps(notes).map((s) => s.start), out = [];
  if (!starts.length) return out;
  let from = starts[0];
  while (duration - from > size * 1.5) {
    let best = null, top = -Infinity;
    for (let i = 1; i < starts.length; i++) {
      const length = starts[i] - from;
      if (length < size * 0.6) continue;
      if (length > size * 1.4) break;
      const score = Math.min(2, starts[i] - starts[i - 1]) - Math.abs(length - size) / size;
      if (score > top) { top = score; best = starts[i]; }
    }
    best ??= starts.find((s) => s > from + size * 0.6); // long silence : jusqu'à la note suivante
    if (best === undefined) break;
    out.push({ from, to: best });
    from = best;
  }
  out.push({ from, to: duration });
  return out;
}
