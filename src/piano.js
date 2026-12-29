// Géométrie et dessin du clavier 88 touches (MIDI 21 = La0 à MIDI 108 = Do8).

import { midiToName } from './names.js';

export const FIRST = 21;
export const LAST = 108;

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
export const isBlack = (midi) => BLACK_PCS.has(midi % 12);

const WHITE_COUNT = 52;

// Nombre de touches blanches strictement avant cette note
function whitesBefore(midi) {
  let n = 0;
  for (let m = FIRST; m < midi; m++) if (!isBlack(m)) n++;
  return n;
}

// Position et largeur d'une touche pour une largeur de clavier donnée
export function keyGeometry(midi, width) {
  const w = width / WHITE_COUNT;
  if (!isBlack(midi)) return { x: whitesBefore(midi) * w, w, black: false };
  const bw = w * 0.6;
  return { x: whitesBefore(midi) * w - bw / 2, w: bw, black: true };
}

// Partie visible du clavier, en touches blanches (0 à 52).
export const FULL_VIEW = { x0: 0, x1: WHITE_COUNT };

// Cadre les notes de min à max sur des octaves entières (de do à do), trois au minimum.
export function viewFor(min, max) {
  let lo = Math.floor(min / 12) * 12;
  let hi = Math.ceil(max / 12) * 12;
  for (let up = true; hi - Math.max(FIRST, lo) < 36; up = !up) {
    if ((up && hi < LAST) || lo <= 24) hi += 12; else lo -= 12;
  }
  lo = Math.max(FIRST, lo); hi = Math.min(LAST, hi);
  return { x0: whitesBefore(lo), x1: whitesBefore(hi) + 1 };
}

// Touches (au moins en partie) visibles, avec leur position à l'écran
function visibleKeys(view, width) {
  const k = width / (view.x1 - view.x0);
  const keys = [];
  for (let m = FIRST; m <= LAST; m++) {
    const g = keyGeometry(m, WHITE_COUNT);
    const x = (g.x - view.x0) * k, w = g.w * k;
    if (x + w > 0.5 && x < width - 0.5) keys.push({ midi: m, x, w, black: g.black });
  }
  return keys;
}

export function gradient(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  ctx.fill();
}

// Couleur d'une note selon sa place à l'écran, des graves (à gauche) aux aigus (à droite)
function tone(k, width, tones) {
  const p = Math.max(0, Math.min(1.999, ((k.x + k.w / 2) / width) * 2));
  const i = Math.floor(p), f = p - i;
  return tones[i].map((v, j) => Math.round(v + (tones[i + 1][j] - v) * f)).join();
}

// world : univers choisi (worlds.js). safeBottom : hauteur occupée par la barre d'accueil de l'iPhone, sous les repères.
export function drawKeyboard(ctx, world, top, width, height, active, view, safeBottom = 0) {
  const { keys: look, tones } = world;
  const keys = visibleKeys(view, width);
  const bottom = top + height, bh = height * 0.6;
  ctx.fillStyle = look.bed;
  ctx.fillRect(0, top, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, width, height);
  ctx.clip();
  ctx.textAlign = 'center';
  for (const k of keys) {
    if (k.black) continue;
    const on = active.has(k.midi), gap = Math.min(1.5, k.w * 0.05);
    ctx.fillStyle = on ? `rgb(${tone(k, width, tones)})` : look.white;
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = on ? look.glow : 0;
    ctx.fillRect(k.x + gap, top, k.w - 2 * gap, height);
    ctx.shadowBlur = 0;
    if (k.midi % 12 === 0) { // repère sur chaque do
      ctx.fillStyle = on ? look.markOn : look.mark;
      ctx.font = `600 ${Math.min(12, k.w * 0.5)}px system-ui, sans-serif`;
      ctx.fillText(`Do${k.midi / 12 - 1}`, k.x + k.w / 2, bottom - 12 - safeBottom);
    }
  }
  for (const k of keys) {
    if (!k.black) continue;
    const r = Math.min(5, k.w / 4), edge = Math.min(2, k.w * 0.1);
    ctx.fillStyle = look.bed;
    roundRect(ctx, k.x - edge, top, k.w + 2 * edge, bh + edge * 1.4, [0, 0, r + 1, r + 1]);
    ctx.fillStyle = active.has(k.midi) ? `rgb(${tone(k, width, tones)})` : look.black;
    roundRect(ctx, k.x, top, k.w, bh, [0, 0, r, r]);
  }
  ctx.restore();
}

// Dessine les notes entre ceiling (bas du bandeau) et le clavier.
// Les notes à venir descendent vers le clavier. calm : sans particules.
// Renvoie les notes jouées depuis moins de 2 s, pour les effets dessinés par-dessus le clavier.
export function drawNotes(ctx, world, notes, now, ceiling, top, width, pxPerSec, view, calm) {
  const keys = new Map(visibleKeys(view, width).map((k) => [k.midi, k]));
  const played = [];
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, ceiling, width, top - ceiling);
  ctx.clip();
  if (!calm) world.sky?.(ctx, now, width, top);
  for (const n of notes) {
    const start = top - (n.start - now) * pxPerSec, yTop = top - (n.end - now) * pxPerSec;
    if (start < ceiling || now > n.end + 2) continue;
    const k = keys.get(n.midi);
    if (!k) continue;
    const c = tone(k, width, world.tones), cx = k.x + k.w / 2;
    if (n.start <= now) played.push({ cx, w: k.w, c, n });
    if (yTop > top) continue;
    const gap = Math.min(4, k.w * 0.12);
    world.note(ctx, {
      x: k.x + gap, w: k.w - 2 * gap, cx, yTop, start, c,
      h: Math.max(6, start - yTop - 3), // 3 px de jour entre deux notes répétées
      on: n.start <= now && now < n.end,
      label: midiToName(n.midi).replace(/-?\d+$/, ''),
    }, top);
  }
  if (!calm) world.air?.(ctx, played, now, top);
  ctx.restore();
  return played;
}
