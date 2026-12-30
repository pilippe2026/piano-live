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

const GOOD = '46,196,110';         // bonne note entendue (mode « L'app m'écoute »)

// world : univers choisi (worlds.js). good : touches de active déjà bien jouées, en vert. safeBottom : hauteur occupée par la barre d'accueil de l'iPhone, sous les repères.
// Une touche jouée s'enfonce : sa face avant disparaît presque, et ses voisines lui font de l'ombre.
function paintKeyboard(ctx, world, top, width, height, active, view, safeBottom, good) {
  const { keys: look, tones } = world;
  const keys = visibleKeys(view, width);
  const unit = width / (view.x1 - view.x0);                 // largeur d'une touche blanche
  const bottom = top + height - safeBottom * 0.55, long = bottom - top, bh = long * 0.62;
  const lip = Math.min(13, long * 0.075), radius = Math.min(7, unit * 0.17), gap = Math.min(1.2, unit * 0.045);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, width, height);
  ctx.clip();
  ctx.fillStyle = look.bed;
  ctx.fillRect(0, top, width, height);
  ctx.textAlign = 'center';

  const ivory = gradient(ctx, 0, top, 0, bottom, [[0, look.white[0]], [0.3, look.white[1]], [1, look.white[2]]]);
  const bright = gradient(ctx, 0, bottom - lip - radius * 3, 0, bottom - lip, [[0, 'rgba(255,255,255,0)'], [1, 'rgba(255,255,255,.75)']]);
  const sunk = gradient(ctx, 0, top, 0, top + long * 0.5, [[0, 'rgba(0,0,0,.4)'], [1, 'rgba(0,0,0,0)']]);
  const side = Math.max(1, unit * 0.09);
  for (const k of keys) {
    if (k.black) continue;
    const on = active.has(k.midi), x = k.x + gap, w = k.w - 2 * gap, c = on && (good?.has(k.midi) ? GOOD : tone(k, width, tones));
    const end = bottom - (on ? lip * 0.3 : lip);            // bord du dessus de la touche
    ctx.fillStyle = on ? `rgb(${c})` : look.lip;            // face avant
    roundRect(ctx, x, top, w, long, [0, 0, radius, radius]);
    if (on) { ctx.fillStyle = 'rgba(0,0,0,.35)'; roundRect(ctx, x, top, w, long, [0, 0, radius, radius]); }
    ctx.fillStyle = on ? `rgb(${c})` : ivory;
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = on ? look.glow : 0;
    roundRect(ctx, x, top, w, end - top, [0, 0, radius, radius]);
    ctx.shadowBlur = 0;
    if (on) {
      ctx.fillStyle = sunk;
      ctx.fillRect(x, top, w, long * 0.5);
      ctx.fillStyle = 'rgba(0,0,0,.22)';
      ctx.fillRect(x, top, side, end - top - radius);
      ctx.fillRect(x + w - side, top, side, end - top - radius);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,.4)';               // arête éclairée à gauche, ombrée à droite
      ctx.fillRect(x, top, side * 0.6, end - top - radius);
      ctx.fillStyle = 'rgba(0,0,0,.09)';
      ctx.fillRect(x + w - side, top, side, end - top - radius);
      ctx.fillStyle = bright;
      roundRect(ctx, x, end - radius * 3, w, radius * 3, [0, 0, radius, radius]);
    }
    if (k.midi % 12 === 0) {                                // repère sur chaque do
      ctx.fillStyle = on ? look.markOn : look.mark;
      ctx.font = `600 ${Math.min(12, k.w * 0.5)}px system-ui, sans-serif`;
      ctx.fillText(`Do${k.midi / 12 - 1}`, k.x + k.w / 2, bottom - lip - 9 - safeBottom * 0.45);
    }
  }

  // Touches noires : ombre portée, flancs, puis dessus bombé et brillant
  for (const k of keys) {
    if (!k.black) continue;
    const on = active.has(k.midi), { x, w } = k, r = Math.min(5, w * 0.22);
    const h = bh, slope = Math.min(12, bh * 0.1) * (on ? 0.45 : 1), edge = w * 0.13;
    for (const [d, alpha] of on ? [[0.1, 0.22]] : [[0.34, 0.12], [0.24, 0.14], [0.12, 0.2]]) {
      ctx.fillStyle = `rgba(0,0,0,${alpha})`;
      roundRect(ctx, x + w * 0.05, top, w * (0.95 + d), h + w * d * 0.8, [0, 0, r * 1.5, r * 1.5]);
    }
    const c = on && (good?.has(k.midi) ? GOOD : tone(k, width, tones));
    ctx.fillStyle = on ? `rgb(${c})` : look.black[2];
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = on ? look.glow * 0.6 : 0;
    roundRect(ctx, x, top, w, h, [0, 0, r, r]);
    ctx.shadowBlur = 0;
    if (on) { ctx.fillStyle = 'rgba(0,0,0,.4)'; roundRect(ctx, x, top, w, h, [0, 0, r, r]); }
    const tx = x + edge, tw = w - 2 * edge, th = h - slope;
    ctx.fillStyle = on ? `rgb(${c})` : gradient(ctx, tx, 0, tx + tw, 0, [[0, look.black[0]], [0.28, look.black[1]], [1, look.black[1]]]);
    roundRect(ctx, tx, top, tw, th, [0, 0, r, r]);
    ctx.fillStyle = gradient(ctx, 0, top + th * 0.55, 0, top + th, [[0, 'rgba(255,255,255,0)'], [1, `rgba(255,255,255,${on ? 0.45 : 0.24})`]]);
    roundRect(ctx, tx, top + th * 0.55, tw, th * 0.45, [0, 0, r, r]);
  }

  // Ombre du couvercle, en haut des touches
  ctx.fillStyle = gradient(ctx, 0, top, 0, top + long * 0.11, [[0, 'rgba(0,0,0,.55)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(0, top, width, long * 0.11);
  ctx.restore();
}

// Le clavier n'est repeint que si une touche, la vue ou l'univers change ; sinon la dernière image est recopiée.
let painted = null, paintedKey = '';
export function drawKeyboard(ctx, world, top, width, height, active, view, safeBottom = 0, good = null) {
  const scale = ctx.getTransform().a;
  const key = [world.id, width, height, safeBottom, scale, view.x0, view.x1, ...active, '/', ...(good || [])].join();
  if (key !== paintedKey) {
    paintedKey = key;
    painted ??= document.createElement('canvas');
    painted.width = Math.round(width * scale); painted.height = Math.round(height * scale);
    const c = painted.getContext('2d');
    c.setTransform(scale, 0, 0, scale, 0, 0);
    paintKeyboard(c, world, 0, width, height, active, view, safeBottom, good);
  }
  ctx.drawImage(painted, 0, top, width, height);
}

// Dessine les notes entre ceiling (bas du bandeau) et le clavier.
// Les notes à venir descendent vers le clavier. calm : sans particules.
// faded(note) : vrai pour les notes à estomper, celles que l'élève n'a pas à jouer.
// Renvoie les notes jouées depuis moins de 2 s, pour les effets dessinés par-dessus le clavier.
export function drawNotes(ctx, world, notes, now, ceiling, top, width, pxPerSec, view, calm, faded = () => false) {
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
    const pale = faded(n);
    if (n.start <= now && !pale) played.push({ cx, w: k.w, c, n });
    if (yTop > top) continue;
    const gap = Math.min(4, k.w * 0.12);
    ctx.globalAlpha = pale ? 0.22 : 1;
    world.note(ctx, {
      x: k.x + gap, w: k.w - 2 * gap, cx, yTop, start, c,
      h: Math.max(6, start - yTop - 3), // 3 px de jour entre deux notes répétées
      on: n.start <= now && now < n.end && !pale,
      label: midiToName(n.midi).replace(/-?\d+$/, ''),
    }, top);
  }
  ctx.globalAlpha = 1;
  if (!calm) world.air?.(ctx, played, now, top);
  ctx.restore();
  return played;
}
