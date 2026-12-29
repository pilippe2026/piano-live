// Notes -> tablature : sur quelle corde et à quelle case jouer chaque note. Accordage standard.
// Une même note se joue à plusieurs endroits du manche : on cherche la suite de doigtés la plus confortable.
import { clusters } from './rhythm.js';

export const OPEN = [40, 45, 50, 55, 59, 64]; // cordes à vide, du mi grave au mi aigu
export const FRETS = 24;
const SPAN = 3;              // écart de cases sans extension (un doigt par case)
const WIDEST = 4;            // écart le plus grand accepté
const BEAM = 40;             // doigtés gardés d'un instant à l'autre

// Ramène une note dans l'étendue de la guitare, à l'octave près.
export function fold(midi) {
  while (midi < OPEN[0]) midi += 12;
  while (midi > OPEN[5] + FRETS) midi -= 12;
  return midi;
}

// Doigtés possibles de notes jouées ensemble : [{ at: [corde…], lo, hi, cost }], lo = 0 si tout est à vide.
function fingerings(midis) {
  const out = [], at = [];
  const visit = (i, used, lo, hi, fretted) => {
    if (i === midis.length) {
      const bar = midis.filter((m, j) => m - OPEN[at[j]] === lo).length; // un barré ne prend qu'un doigt
      const fingers = fretted && fretted - bar + 1;
      if (fingers > 4) return;
      const span = fretted ? hi - lo : 0;
      const cost = Math.max(0, span - SPAN) * 3 + span * 0.3 + fingers * 0.25
        + (fretted ? lo * 0.12 : 0) + Math.max(0, hi - 12) * 0.4
        + (fretted && fretted < midis.length && lo > 5 ? 1.5 : 0); // cordes à vide loin de la main
      out.push({ at: [...at], lo: fretted ? lo : 0, hi, cost });
      return;
    }
    for (let s = 0; s < 6; s++) {
      const f = midis[i] - OPEN[s];
      if (used & (1 << s) || f < 0 || f > FRETS) continue;
      const l = f ? Math.min(lo, f) : lo, h = f ? Math.max(hi, f) : hi;
      if (h - l > WIDEST) continue;
      at[i] = s;
      visit(i + 1, used | (1 << s), l, h, fretted + (f ? 1 : 0));
    }
  };
  visit(0, 0, Infinity, 0, 0);
  return out.sort((a, b) => a.cost - b.cost).slice(0, BEAM);
}

// Notes jouables ensemble : si aucun doigté ne convient, on retire la note la moins utile
// (doublon à l'octave d'abord, puis note du milieu), en gardant la basse et la mélodie.
function playable(group) {
  let notes = group;
  for (;;) {
    const options = notes.length <= 6 ? fingerings(notes.map((n) => n.midi)) : [];
    if (options.length) return { notes, options };
    const inner = notes.slice(1, -1);
    const rank = (n) => (n.velocity ?? 64) / 127 - (notes.some((o) => o !== n && o.midi % 12 === n.midi % 12) ? 1 : 0);
    const drop = inner.length ? inner.reduce((a, b) => (rank(b) < rank(a) ? b : a)) : notes[0];
    notes = notes.filter((n) => n !== drop);
  }
}

// Dans un accord gratté, le micro fait parfois entendre en trop l'octave d'une corde, au-dessus ou au-dessous.
// On essaie aussi sans cette note : elle ne reste que si elle tombe bien sous les doigts.
const GHOST = 1;             // ce que coûte l'abandon d'une note
function variants(group) {
  const { notes, options } = playable(group);
  const all = options.map((o) => ({ ...o, notes }));
  if (notes.length < 4) return all;
  const doubled = (n) => notes.some((o) => Math.abs(o.midi - n.midi) === 12 && (o.velocity ?? 64) >= (n.velocity ?? 64));
  const without = (...out) => {
    if (!out.every(doubled)) return;
    const kept = notes.filter((n) => !out.includes(n));
    for (const o of fingerings(kept.map((n) => n.midi)).slice(0, 8)) all.push({ ...o, notes: kept, cost: o.cost + GHOST * out.length });
  };
  const low = notes[0], high = notes[notes.length - 1], under = notes[notes.length - 2];
  for (const out of [[low], [high], [under], [low, high], [high, under], [low, high, under]]) {
    if (notes.length - out.length >= 3) without(...out);
  }
  return all;
}

// Renvoie les notes jouables, triées, avec string (0 = mi grave) et fret (0 = à vide).
export function arrange(notes) {
  const steps = clusters(notes.map((n) => ({ ...n, midi: fold(n.midi) }))).map((c) => {
    const one = new Map();   // deux notes ramenées à la même hauteur n'en font qu'une
    for (const n of c.notes) { const o = one.get(n.midi); if (!o || o.end < n.end) one.set(n.midi, n); }
    return { t: c.t, options: variants([...one.values()].sort((a, b) => a.midi - b.midi)) };
  });
  // Suite de doigtés la moins coûteuse. hand = place de l'index ; une corde à vide ne la change pas.
  let states = [{ total: 0, hand: null, held: [], from: null }];
  for (const { t, options } of steps) {
    const next = options.map((o) => {
      const group = o.notes;
      let top = null;
      for (const p of states) {
        let move = 0;
        if (o.lo && p.hand !== null) { // la main couvre quatre cases sans bouger
          const low = Math.min(p.hand, o.lo), high = Math.max(p.hand + SPAN, o.hi);
          const shift = Math.max(0, high - low - SPAN);
          move = shift ? 0.6 + shift * 0.45 : 0;
        }
        if (!o.lo && p.hand > 4) move = 1.5; // corde à vide au milieu d'un passage joué haut sur le manche
        let cut = 0;
        group.forEach((n, i) => { // couper une corde qui sonne encore : l'arpège perd sa résonance
          const h = p.held[o.at[i]];
          if (h && h.end - t > 0.15 && h.midi !== n.midi) cut += Math.min(1, h.end - t);
        });
        const total = p.total + move + cut * 1.2;
        if (!top || total < top.total) top = { total, p };
      }
      const held = [...top.p.held];
      group.forEach((n, i) => { held[o.at[i]] = n; });
      const hand = !o.lo ? top.p.hand : top.p.hand !== null && o.lo >= top.p.hand && o.hi <= top.p.hand + SPAN ? top.p.hand
        : top.p.hand !== null && o.lo > top.p.hand ? Math.max(1, Math.min(o.lo, o.hi - SPAN)) : o.lo;
      return { total: top.total + o.cost, hand, held, from: top.p, o };
    });
    states = next.sort((a, b) => a.total - b.total);
  }
  const out = [];
  let s = states[0];
  for (; s.o; s = s.from) {
    s.o.notes.forEach((n, j) => out.push({ ...n, string: s.o.at[j], fret: n.midi - OPEN[s.o.at[j]] }));
  }
  out.sort((a, b) => a.start - b.start || a.string - b.string);
  // Une corde ne joue qu'une note à la fois.
  const last = [];
  for (const n of out) {
    const p = last[n.string];
    if (p && p.end > n.start) p.end = Math.max(p.start + 0.03, n.start);
    last[n.string] = n;
  }
  return out;
}
