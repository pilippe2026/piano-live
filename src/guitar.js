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
  const size = gap * 0.74;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, ceiling, width, area);
  ctx.clip();
  if (!calm) world.sky?.(ctx, now, width, top);

  ctx.textBaseline = 'middle';
  ctx.strokeStyle = `rgba(${world.tab},.5)`;
  for (let s = 0; s < 6; s++) {
    ctx.lineWidth = 1 + (5 - s) * 0.35;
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
    ctx.fillStyle = gradient(ctx, 0, cy - size / 2, 0, cy + size / 2, [[0, 'rgba(255,255,255,.35)'], [0.5, 'rgba(255,255,255,0)'], [1, 'rgba(0,0,0,.14)']]);
    roundRect(ctx, a - w / 2, cy - size / 2, w, size, size * 0.36);
    ctx.fillStyle = world.keys.markOn;
    ctx.font = `700 ${size * 0.68}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(text, a, cy + size * 0.04);
  }
  ctx.globalAlpha = 1;

  // Nom des cordes, toujours lisible à gauche
  ctx.font = `600 ${Math.min(14, gap * 0.5)}px system-ui, sans-serif`;
  for (let s = 0; s < 6; s++) {
    ctx.fillStyle = world.tag;
    roundRect(ctx, 4, y(s) - gap * 0.36, 32, gap * 0.72, 7);
    ctx.fillStyle = `rgb(${world.tab})`;
    ctx.textAlign = 'center';
    ctx.fillText(NAMES[s], 20, y(s) + 1);
  }
  ctx.restore();
}

// Bord droit de la case f, en part de la longueur visible : comme sur un vrai manche, les cases rétrécissent vers les aigus.
export function fretEdge(f, frets) {
  const per = frets > 12 ? 24 : 12; // moins marqué quand beaucoup de cases sont visibles
  return (1 - 2 ** (-f / per)) / (1 - 2 ** (-frets / per));
}

const NUT = 34;
function layout(top, width, height, frets, safeBottom) {
  const h = height - 17 - safeBottom, gap = h / 6, edge = (f) => NUT + fretEdge(f, frets) * (width - NUT);
  return { h, gap, edge, y: (string) => top + (5 - string + 0.5) * gap,
    x: (fret) => (fret ? (edge(fret - 1) + edge(fret)) / 2 : NUT / 2 - 2),
    cell: (fret) => (fret ? edge(fret) - edge(fret - 1) : NUT) };
}

// Bois, frettes, repères et cordes au repos : dessinés une fois, puis recopiés à chaque image.
let still = null, stillKey = '';
function drawStill(world, width, height, frets, safeBottom, scale) {
  const key = [world.id, width, height, frets, safeBottom, scale].join();
  if (key === stillKey) return still;
  still ??= document.createElement('canvas');
  stillKey = key;
  still.width = Math.round(width * scale); still.height = Math.round(height * scale);
  const ctx = still.getContext('2d'), look = world.neck;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const { h, gap, edge, x, y, cell } = layout(0, width, height, frets, safeBottom);
  ctx.fillStyle = world.keys.bed;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = look.head;
  ctx.fillRect(0, 0, NUT, h);
  // Bois bombé, avec ses veines
  ctx.fillStyle = gradient(ctx, 0, 0, 0, h, [[0, look.wood[0]], [0.22, look.wood[1]], [0.7, look.wood[1]], [1, look.wood[0]]]);
  ctx.fillRect(NUT, 0, width - NUT, h);
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < h * 0.9; i++) {
    const y0 = rnd() * h, x0 = NUT + (rnd() * 1.2 - 0.2) * (width - NUT), len = 40 + rnd() * width * 0.5;
    ctx.strokeStyle = `rgba(${look.grain},${0.05 + rnd() * 0.17})`;
    ctx.lineWidth = 0.5 + rnd() * 0.9;
    ctx.beginPath();
    ctx.moveTo(Math.max(NUT, x0), y0);
    ctx.quadraticCurveTo(Math.max(NUT, x0 + len / 2), y0 + (rnd() - 0.5) * 5, Math.max(NUT, x0 + len), y0 + (rnd() - 0.5) * 3);
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 11px system-ui, sans-serif';
  for (const f of MARKS) {
    if (f > frets) break;
    const r = Math.min(6.5, cell(f) * 0.24, gap * 0.3);
    for (const dy of f % 12 ? [0] : [-gap, gap]) { // nacre
      const cy = h / 2 + dy, g = ctx.createRadialGradient(x(f) - r * 0.4, cy - r * 0.4, 0, x(f), cy, r);
      g.addColorStop(0, look.pearl[0]); g.addColorStop(1, look.pearl[1]);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x(f), cy, r, 0, 7);
      ctx.fill();
    }
    ctx.fillStyle = look.number;
    ctx.fillText(f, x(f), h + 9);
  }
  // Frettes : barres de métal arrondies, avec leur ombre sur le bois
  for (let f = 1; f <= frets; f++) {
    const at = edge(f) - (f === frets ? 2 : 0);
    ctx.fillStyle = gradient(ctx, at, 0, at + 8, 0, [[0, 'rgba(0,0,0,.4)'], [1, 'rgba(0,0,0,0)']]);
    ctx.fillRect(at, 0, 8, h);
    ctx.fillStyle = gradient(ctx, at - 2, 0, at + 2, 0, [[0, look.fret[0]], [0.4, look.fret[1]], [1, look.fret[0]]]);
    ctx.fillRect(at - 2, 0, 4, h);
  }
  // Sillet en os
  ctx.fillStyle = gradient(ctx, NUT, 0, NUT + 9, 0, [[0, 'rgba(0,0,0,.45)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(NUT, 0, 9, h);
  ctx.fillStyle = gradient(ctx, NUT - 6, 0, NUT + 1, 0, [[0, '#b9ad97'], [0.45, '#fffaf0'], [1, '#cfc3ac']]);
  ctx.fillRect(NUT - 6, 0, 7, h);
  // Cordes : ombre, puis métal ; les trois graves sont filées
  for (let s = 0; s < 6; s++) {
    const t = 1.1 + (5 - s) * 0.5, cy = y(s);
    ctx.fillStyle = 'rgba(0,0,0,.33)';
    ctx.fillRect(0, cy + t / 2 + 1, width, t * 0.8 + 0.6);
    ctx.fillStyle = gradient(ctx, 0, cy - t / 2, 0, cy + t / 2, [[0, look.string[0]], [0.35, look.string[1]], [1, look.string[0]]]);
    ctx.fillRect(0, cy - t / 2, width, t);
    if (s > 2) continue;
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    for (let i = 0; i < width; i += 2.4) ctx.fillRect(i, cy - t / 2, 0.8, t);
  }
  // La lumière vient du haut, l'écran au-dessus fait un peu d'ombre
  ctx.fillStyle = gradient(ctx, 0, 0, 0, 12, [[0, 'rgba(0,0,0,.45)'], [1, 'rgba(0,0,0,0)']]);
  ctx.fillRect(0, 0, width, 12);
  return still;
}

// Manche : played = notes qui sonnent (doigts posés), next = prochaines notes (cercles), frets = cases visibles.
export function drawNeck(ctx, world, top, width, height, played, next, frets, safeBottom = 0) {
  const { gap, x, y, cell } = layout(top, width, height, frets, safeBottom);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, width, height);
  ctx.clip();
  ctx.drawImage(drawStill(world, width, height, frets, safeBottom, ctx.getTransform().a), 0, top, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const r = Math.min(gap * 0.47, 15);
  const wide = (fret) => Math.min(r, cell(fret) * 0.46);
  for (const n of played) {                                   // la corde vibre du doigt jusqu'au chevalet
    const from = n.fret ? x(n.fret) : NUT;
    ctx.fillStyle = `rgba(${tone(n.string, world.tones)},.75)`;
    ctx.fillRect(from, y(n.string) - 1.5, width - from, 3);
  }
  for (const n of next) {
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    ctx.strokeStyle = `rgb(${tone(n.string, world.tones)})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(x(n.fret), y(n.string), wide(n.fret) - 1, r - 1, 0, 0, 7);
    ctx.fill();
    ctx.stroke();
  }
  for (const n of played) {
    const cx = x(n.fret), cy = y(n.string), rx = wide(n.fret), c = tone(n.string, world.tones);
    ctx.fillStyle = 'rgba(0,0,0,.4)';
    ctx.beginPath();
    ctx.ellipse(cx + 1, cy + 2.5, rx, r, 0, 0, 7);
    ctx.fill();
    ctx.fillStyle = ctx.shadowColor = `rgb(${c})`;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, r, 0, 0, 7);
    ctx.fill();
    ctx.shadowBlur = 0;
    const g = ctx.createRadialGradient(cx - rx * 0.35, cy - r * 0.45, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,.5)'); g.addColorStop(0.6, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.16)');
    ctx.fillStyle = g;
    ctx.fill();
    if (rx < 7) continue;
    ctx.fillStyle = world.keys.markOn;
    ctx.font = `700 ${r * (n.fret > 9 ? 0.95 : 1.15)}px system-ui, sans-serif`;
    ctx.fillText(n.fret, cx, cy + 1);
  }
  ctx.restore();
}
