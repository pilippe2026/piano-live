// « L'app vous écoute » : compare ce que le micro entend aux seules notes attendues du morceau.
// Chercher une note connue est bien plus sûr que deviner n'importe quelle note parmi 88.
import { FIRST, LAST } from './piano.js';

const KEYS = LAST - FIRST + 1;
const TOGETHER = 0.06;       // notes jouées ensemble : écart maximal dans le morceau (s)
const HEARD = 0.1;           // probabilité d'attaque suffisante pour une note attendue…
const EASY = 0.05;           // …et après un moment d'attente
const PATIENCE = 2;          // attente avant d'être moins exigeant (s)
const GRACE = 0.3;           // temps laissé aux dernières notes d'un accord (s)
const AHEAD = 2;             // étapes suivantes à entendre pour rattraper une note manquée

// Notes -> étapes à jouer : [{ start, keys: [midi…] }]. notes : triées par début.
export function toSteps(notes) {
  const steps = [];
  for (const n of notes) {
    const s = steps[steps.length - 1];
    if (!s || n.start - s.start > TOGETHER) steps.push({ start: n.start, keys: [n.midi] });
    else if (!s.keys.includes(n.midi)) s.keys.push(n.midi);
  }
  return steps;
}

// Avance d'étape en étape. hear(onsets, t) reçoit, image après image, la probabilité que chaque touche
// vienne d'être frappée ; il renvoie true si quelque chose a changé à l'écran.
export function createFollower(steps, from = 0) {
  const before = new Float32Array(KEYS), hits = Array.from({ length: KEYS }, () => []);
  let since = -Infinity, waiting = null;         // on ne compte que les notes jouées après l'étape précédente
  const f = { index: from, found: new Set(), missed: 0, done: from >= steps.length, hear, skip };

  // Notes de l'étape s entendues après l'instant a : Map touche -> instant
  function match(s, a) {
    const got = new Map();
    for (const m of s.keys) {
      const t = hits[m - FIRST]?.find((h) => h >= a);
      if (t !== undefined) got.set(m, t);
    }
    return got;
  }

  // Une note d'accord peut se fondre dans les autres, surtout à l'octave : on ne bloque pas pour elle.
  function enough(s, got, now) {
    if (got.size === s.keys.length) return true;
    if (!got.size || now - Math.max(...got.values()) < GRACE) return false;
    const missing = s.keys.filter((m) => !got.has(m));
    if (missing.every((m) => [...got.keys()].some((g) => (g - m) % 12 === 0))) return true;
    return s.keys.length > 2 && got.size >= s.keys.length * 0.6;
  }

  function advance(got) {
    for (const [m, t] of got) { const h = hits[m - FIRST]; h.splice(0, h.indexOf(t) + 1); }
    if (got.size) since = Math.min(...got.values()) - 0.03;
    f.index++;
    waiting = null;
    f.found = new Set();
    f.done = f.index >= steps.length;
  }

  // L'utilisateur passe l'étape à la main
  function skip(t = since) { if (!f.done) { f.missed++; since = Math.max(since, t); advance(new Map()); } }

  function hear(onsets, t) {
    if (f.done) return false;
    waiting ??= t;
    const limit = t - waiting > PATIENCE ? EASY : HEARD;
    for (let k = 0; k < KEYS; k++) {
      const p = onsets[k], h = hits[k];
      // Nouvelle attaque : la probabilité monte nettement, et la précédente date un peu
      if (p > limit && (before[k] <= limit || p > before[k] * 2) && !(t - h.last < 0.1)) { h.push(t); h.last = t; }
      before[k] = p;
      while (h.length && h[0] < t - 6) h.shift();
    }
    let changed = false;
    for (;;) {
      const s = steps[f.index], got = match(s, since);
      if (enough(s, got, t)) { advance(got); changed = true; if (f.done) return true; continue; }
      if (got.size !== f.found.size) { f.found = new Set(got.keys()); changed = true; }
      // Note jouée mais pas entendue : les étapes suivantes, jouées dans l'ordre, le montrent
      let a = since, i = f.index + 1;
      for (; i <= f.index + AHEAD && i < steps.length; i++) {
        const next = match(steps[i], a);
        if (next.size < steps[i].keys.length) break;
        a = Math.max(...next.values()) + 0.02;
      }
      if (i <= f.index + AHEAD) return changed;
      f.missed++;
      advance(got);
      changed = true;
    }
  }
  return f;
}
