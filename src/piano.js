// Géométrie et dessin du clavier 88 touches (MIDI 21 = La0 à MIDI 108 = Do8).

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

// Rideau de velours derrière les notes
export function drawCurtain(ctx, width, height) {
  ctx.fillStyle = gradient(ctx, 0, 0, 0, height, [[0, '#2b070e'], [1, '#5c1220']]);
  ctx.fillRect(0, 0, width, height);
  for (let x = -10; x < width; x += 60) {
    ctx.fillStyle = gradient(ctx, x, 0, x + 60, 0,
      [[0, 'rgba(0,0,0,0)'], [0.45, 'rgba(0,0,0,.25)'], [0.6, 'rgba(255,138,138,.07)'], [1, 'rgba(0,0,0,0)']]);
    ctx.fillRect(x, 0, 60, height);
  }
}

// safeBottom : hauteur occupée par la barre d'accueil de l'iPhone, sous les repères.
export function drawKeyboard(ctx, top, width, height, active, view, safeBottom = 0) {
  const keys = visibleKeys(view, width);
  const felt = 6, y = top + felt, h = height - felt, bottom = top + height;
  ctx.fillStyle = '#0c0708';
  ctx.fillRect(0, top, width, height);
  const ivory = gradient(ctx, 0, y, 0, bottom, [[0, '#b9b2a6'], [0.14, '#f1ede4'], [1, '#fffdf8']]);
  const lit = gradient(ctx, 0, y, 0, bottom, [[0, '#ffd27a'], [1, '#fff1cf']]);
  ctx.textAlign = 'center';
  for (const k of keys) {
    if (k.black) continue;
    ctx.fillStyle = active.has(k.midi) ? lit : ivory;
    roundRect(ctx, k.x + 0.5, y, k.w - 1, h - (active.has(k.midi) ? 0 : 3), [0, 0, 4, 4]);
    if (k.midi % 12 === 0) { // repère sur chaque do
      ctx.fillStyle = '#6b5838';
      ctx.font = `600 ${Math.min(12, k.w * 0.5)}px system-ui, sans-serif`;
      ctx.fillText(`Do${k.midi / 12 - 1}`, k.x + k.w / 2, bottom - 12 - safeBottom);
    }
  }
  const bh = h * 0.62;
  for (const k of keys) {
    if (!k.black) continue;
    const on = active.has(k.midi);
    ctx.fillStyle = 'rgba(0,0,0,.4)';
    roundRect(ctx, k.x + k.w * 0.1, y, k.w, bh + 4, [0, 0, 3, 3]);
    ctx.fillStyle = gradient(ctx, k.x, 0, k.x + k.w, 0, on
      ? [[0, '#c98d35'], [0.4, '#ffdf97'], [1, '#b87f2c']]
      : [[0, '#050505'], [0.4, '#4a4446'], [1, '#0a0809']]);
    roundRect(ctx, k.x, y, k.w, bh, [0, 0, 3, 3]);
  }
  ctx.fillStyle = '#a01830'; // feutre au ras des touches
  ctx.fillRect(0, top, width, felt);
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
    const gap = Math.min(2, k.w * 0.1);
    ctx.fillStyle = gradient(ctx, k.x, 0, k.x + k.w, 0,
      [[0, '#a87430'], [0.35, on ? '#fff0c4' : '#f0cd8a'], [1, '#b98238']]);
    ctx.shadowColor = '#ffbf5e';
    ctx.shadowBlur = on ? 40 : 0;
    // 2 px de jour entre deux notes répétées
    roundRect(ctx, k.x + gap, yTop, k.w - 2 * gap, Math.max(4, yBot - yTop - 2), 3);
  }
  ctx.restore();
}
