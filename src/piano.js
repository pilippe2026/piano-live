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

function gradient(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  ctx.fill();
}

// Couleur d'une note selon sa place à l'écran : bleu à gauche (graves), rose à droite (aigus)
const TONES = [[63, 208, 255], [139, 141, 255], [255, 143, 184]];
function tone(k, width) {
  const p = Math.max(0, Math.min(1.999, ((k.x + k.w / 2) / width) * 2));
  const i = Math.floor(p), f = p - i;
  return TONES[i].map((v, j) => Math.round(v + (TONES[i + 1][j] - v) * f)).join();
}

// Fond de nuit derrière les notes
export function drawNight(ctx, width, height) {
  ctx.fillStyle = gradient(ctx, 0, 0, 0, height, [[0, '#0d1127'], [1, '#1c2350']]);
  ctx.fillRect(0, 0, width, height);
}

// safeBottom : hauteur occupée par la barre d'accueil de l'iPhone, sous les repères.
export function drawKeyboard(ctx, top, width, height, active, view, safeBottom = 0) {
  const keys = visibleKeys(view, width);
  const bottom = top + height, bh = height * 0.6;
  ctx.fillStyle = '#080a18';
  ctx.fillRect(0, top, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, width, height);
  ctx.clip();
  ctx.textAlign = 'center';
  for (const k of keys) {
    if (k.black) continue;
    const on = active.has(k.midi), gap = Math.min(1.5, k.w * 0.05);
    ctx.fillStyle = on ? `rgb(${tone(k, width)})` : '#434d80';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = on ? 50 : 0;
    ctx.fillRect(k.x + gap, top, k.w - 2 * gap, height);
    ctx.shadowBlur = 0;
    if (k.midi % 12 === 0) { // repère sur chaque do
      ctx.fillStyle = on ? '#10142c' : '#d5dcfa';
      ctx.font = `600 ${Math.min(12, k.w * 0.5)}px system-ui, sans-serif`;
      ctx.fillText(`Do${k.midi / 12 - 1}`, k.x + k.w / 2, bottom - 12 - safeBottom);
    }
  }
  for (const k of keys) {
    if (!k.black) continue;
    const r = Math.min(5, k.w / 4), edge = Math.min(2, k.w * 0.1);
    ctx.fillStyle = '#080a18';
    roundRect(ctx, k.x - edge, top, k.w + 2 * edge, bh + edge * 1.4, [0, 0, r + 1, r + 1]);
    ctx.fillStyle = active.has(k.midi) ? `rgb(${tone(k, width)})` : '#141935';
    roundRect(ctx, k.x, top, k.w, bh, [0, 0, r, r]);
  }
  ctx.restore();
}

// Dessine les notes entre ceiling (bas du bandeau) et le clavier.
// mode 'live' : les notes passées montent depuis le clavier.
// mode 'play' : les notes futures descendent vers le clavier.
export function drawNotes(ctx, notes, now, ceiling, top, width, pxPerSec, mode, view) {
  const keys = new Map(visibleKeys(view, width).map((k) => [k.midi, k]));
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, ceiling, width, top - ceiling);
  ctx.clip();
  for (const n of notes) {
    const end = n.end ?? now;
    const y1 = top - (mode === 'live' ? now - n.start : n.start - now) * pxPerSec;
    const y2 = top - (mode === 'live' ? now - end : end - now) * pxPerSec;
    const yTop = Math.min(y1, y2), yBot = Math.max(y1, y2);
    if (yBot < ceiling || yTop > top) continue;
    const k = keys.get(n.midi);
    if (!k) continue;
    const on = n.start <= now && now < end;
    const gap = Math.min(4, k.w * 0.12), w = k.w - 2 * gap;
    const h = Math.max(6, yBot - yTop - 3); // 3 px de jour entre deux notes répétées
    const c = tone(k, width);
    if (on) { // la note jouée éclaire le fond au-dessus de sa touche
      const x = k.x + k.w / 2, halo = ctx.createRadialGradient(x, top, 0, x, top, 150);
      halo.addColorStop(0, `rgba(${c},.42)`);
      halo.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = halo;
      ctx.fillRect(x - 150, top - 150, 300, 150);
    }
    ctx.fillStyle = gradient(ctx, 0, yTop, 0, yTop + h,
      [[0, `rgba(${c},.55)`], [1, on ? '#fff' : `rgb(${c})`]]);
    ctx.shadowColor = `rgb(${c})`;
    ctx.shadowBlur = on ? 50 : 0; // réservé aux notes jouées : coûteux sur téléphone
    roundRect(ctx, k.x + gap, yTop, w, h, Math.min(w / 2, 8));
    ctx.shadowBlur = 0;
    // Nom de la note à jouer, en bas de sa barre, quand la place suffit
    const label = mode === 'play' && midiToName(n.midi).replace(/-?\d+$/, '');
    if (label && h >= 16) {
      const size = Math.min(13, (w - 2) / (label.length * 0.62));
      if (size >= 8) {
        ctx.fillStyle = '#10142c';
        ctx.font = `600 ${size}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(label, k.x + k.w / 2, yTop + h - 5);
      }
    }
  }
  // Les notes se fondent dans la nuit sous les commandes
  ctx.fillStyle = gradient(ctx, 0, ceiling, 0, ceiling + 56, [[0, 'rgb(15,19,44)'], [1, 'rgba(15,19,44,0)']]);
  ctx.fillRect(0, ceiling, width, 56);
  ctx.restore();
}
