// Dessin de la guitare : la tablature qui défile vers la gauche, et le manche en bas de l'écran.
// Comme sur une tablature imprimée, la corde aiguë est en haut. Les notes viennent de tab.js (string, fret).
import { gradient, roundRect } from './piano.js';

const NAMES = ['Mi', 'La', 'Ré', 'Sol', 'Si', 'Mi']; // du grave à l'aigu
const MARKS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];   // repères du manche

// Une couleur par corde, tirée de celles de l'univers
function tone(string, tones) {
  const p = Math.min(1.999, (string / 5) * 2), i = Math.floor(p), f = p - i;
  return tones[i].map((v, j) => Math.round(v + (tones[i + 1][j] - v) * f)).join();
}

// Nombre de cases à montrer pour ce morceau
export const fretsFor = (notes) => Math.min(24, Math.max(5, 1 + notes.reduce((m, n) => Math.max(m, n.fret), 0)));

// Tablature entre ceiling (bas du bandeau) et top (haut du manche). chords : accords écrits au-dessus des cordes.
export function drawTab(ctx, world, notes, chords, now, ceiling, top, width, pxPerSec, calm) {
  const area = top - ceiling, gap = Math.min(46, area / 7.5);
  const first = ceiling + (area - gap * 5) / 2 + gap * 0.3;     // hauteur de la corde aiguë
  const y = (string) => first + (5 - string) * gap;
  const head = Math.max(66, Math.min(180, width * 0.2));        // place de l'instant joué
  const x = (t) => head + (t - now) * pxPerSec;
  const size = gap * 0.74, { string: line, wood } = world.neck;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, ceiling, width, area);
  ctx.clip();
  if (!calm) world.sky?.(ctx, now, width, top);

  ctx.textBaseline = 'middle';
  ctx.strokeStyle = `rgba(${world.tab},.5)`;
  for (let s = 0; s < 6; s++) {
    ctx.lineWidth = 1 + (5 - s) * 0.25;
    ctx.beginPath();
    ctx.moveTo(38, y(s));
    ctx.lineTo(width, y(s));
    ctx.stroke();
  }
  ctx.fillStyle = gradient(ctx, head - 14, 0, head + 14, 0, [[0, `rgba(${world.tab},0)`], [0.5, `rgba(${world.tab},.4)`], [1, `rgba(${world.tab},0)`]]);
  ctx.fillRect(head - 14, first - gap * 0.6, 28, gap * 6.2);

  ctx.textAlign = 'left';
  ctx.font = `600 ${Math.min(17, gap * 0.6)}px system-ui, sans-serif`;
  ctx.fillStyle = `rgb(${world.tab})`;
  let free = -Infinity;                                         // deux noms ne se chevauchent pas
  for (const c of chords) {
    const at = x(c.start);
    if (at > width) break;
    if (x(c.end) < 38 || at < free) continue;
    ctx.globalAlpha = c.start <= now && now < c.end ? 1 : 0.7;
    ctx.fillText(c.name, Math.max(38, at), first - gap * 0.95);
    free = Math.max(38, at) + ctx.measureText(c.name).width + 10;
  }

  for (const n of notes) {
    const a = x(n.start), b = x(n.end);
    if (a - size > width) break;
    if (Math.max(b, a + size) < 0) continue;
    const on = n.start <= now && now < n.end, c = tone(n.string, world.tones), cy = y(n.string);
    const text = String(n.fret), w = text.length > 1 ? size * 1.25 : size;
    ctx.globalAlpha = n.end <= now ? 0.35 : 1;
    if (b - 2 > a + w / 2) {                                    // la traîne montre combien de temps la corde sonne
      ctx.fillStyle = `rgba(${c},${on ? 0.6 : 0.32})`;
      roundRect(ctx, a, cy - size * 0.2, b - a - 2, size * 0.4, size * 0.2);
    }
    ctx.fillStyle = `rgb(${c})`;
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = on ? 26 : 0;
    roundRect(ctx, a - w / 2, cy - size / 2, w, size, size * 0.36);
    ctx.shadowBlur = 0;
    ctx.fillStyle = world.keys.markOn;
    ctx.font = `700 ${size * 0.68}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(text, a, cy + size * 0.04);
  }
  ctx.globalAlpha = 1;

  // Nom des cordes, toujours lisible à gauche
  ctx.font = `600 ${Math.min(14, gap * 0.5)}px system-ui, sans-serif`;
  for (let s = 0; s < 6; s++) {
    ctx.fillStyle = wood;
    roundRect(ctx, 4, y(s) - gap * 0.36, 32, gap * 0.72, 7);
    ctx.fillStyle = line;
    ctx.textAlign = 'center';
    ctx.fillText(NAMES[s], 20, y(s) + 1);
  }
  ctx.restore();
}

// Manche : played = notes qui sonnent (doigts posés), next = prochaines notes (cercles), frets = cases visibles.
export function drawNeck(ctx, world, top, width, height, played, next, frets, safeBottom = 0) {
  const { wood, fret: metal, string: line } = world.neck;
  const foot = 17 + safeBottom, h = height - foot, gap = h / 6;
  const nut = 34, cell = (width - nut) / frets;
  const y = (string) => top + (5 - string + 0.5) * gap;
  const x = (fret) => (fret ? nut + (fret - 0.5) * cell : nut / 2 - 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, width, height);
  ctx.clip();
  ctx.fillStyle = world.keys.bed;
  ctx.fillRect(0, top, width, height);
  ctx.fillStyle = wood;
  ctx.fillRect(nut, top, width - nut, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 11px system-ui, sans-serif';
  for (const f of MARKS) {
    if (f > frets) break;
    ctx.fillStyle = metal;
    for (const dy of f % 12 ? [0] : [-gap, gap]) {
      ctx.beginPath();
      ctx.arc(x(f), top + h / 2 + dy, Math.min(5, cell * 0.2), 0, 7);
      ctx.fill();
    }
    ctx.fillStyle = world.neck.number;
    ctx.fillText(f, x(f), top + h + 9);
  }
  ctx.fillStyle = metal;
  for (let f = 1; f <= frets; f++) ctx.fillRect(nut + f * cell - 1, top, 2, h);
  ctx.fillStyle = line;
  ctx.fillRect(nut - 3, top, 4, h);                             // sillet
  for (let s = 0; s < 6; s++) {
    const t = 1 + (5 - s) * 0.4;
    ctx.globalAlpha = 0.75;
    ctx.fillRect(0, y(s) - t / 2, width, t);
  }
  ctx.globalAlpha = 1;
  const r = Math.min(gap * 0.46, 15), rx = Math.min(r, cell * 0.46);
  for (const n of next) {
    ctx.strokeStyle = `rgb(${tone(n.string, world.tones)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x(n.fret), y(n.string), rx - 1, r - 1, 0, 0, 7);
    ctx.stroke();
  }
  for (const n of played) {
    ctx.fillStyle = `rgb(${tone(n.string, world.tones)})`;
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.ellipse(x(n.fret), y(n.string), rx, r, 0, 0, 7);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (rx < 7) continue;
    ctx.fillStyle = world.keys.markOn;
    ctx.font = `700 ${r * (n.fret > 9 ? 0.95 : 1.15)}px system-ui, sans-serif`;
    ctx.fillText(n.fret, x(n.fret), y(n.string) + 1);
  }
  ctx.restore();
}
