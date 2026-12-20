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

export function drawKeyboard(ctx, top, width, height, active) {
  // Touches blanches d'abord, puis noires par-dessus
  for (let m = FIRST; m <= LAST; m++) {
    if (isBlack(m)) continue;
    const g = keyGeometry(m, width);
    ctx.fillStyle = active.has(m) ? '#4aa8ff' : '#f4f4f4';
    ctx.fillRect(g.x, top, g.w, height);
    ctx.strokeStyle = '#555';
    ctx.strokeRect(g.x, top, g.w, height);
  }
  for (let m = FIRST; m <= LAST; m++) {
    if (!isBlack(m)) continue;
    const g = keyGeometry(m, width);
    ctx.fillStyle = active.has(m) ? '#1f7ad6' : '#111';
    ctx.fillRect(g.x, top, g.w, height * 0.62);
  }
}

// Dessine les notes au-dessus du clavier.
// mode 'live' : les notes passées montent depuis le clavier.
// mode 'play' : les notes futures descendent vers le clavier.
export function drawNotes(ctx, notes, now, top, width, pxPerSec, mode) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, top);
  ctx.clip();
  for (const n of notes) {
    const end = n.end ?? now;
    const dStart = mode === 'live' ? now - n.start : n.start - now;
    const dEnd = mode === 'live' ? now - end : end - now;
    const y1 = top - dStart * pxPerSec;
    const y2 = top - dEnd * pxPerSec;
    const yTop = Math.min(y1, y2), yBot = Math.max(y1, y2);
    if (yBot < 0 || yTop > top) continue;
    const g = keyGeometry(n.midi, width);
    ctx.fillStyle = g.black ? '#1f7ad6' : '#4aa8ff';
    ctx.fillRect(g.x + 1, yTop, g.w - 2, Math.max(3, yBot - yTop));
  }
  ctx.restore();
}
