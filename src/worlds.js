// Les univers : décor, couleurs du clavier et forme des notes. Les couleurs des boutons sont dans index.html (html[data-world]).
// Tout mouvement se calcule à partir de l'heure du morceau : il s'arrête en pause et suit le curseur.
//   tones  couleur des notes, des graves (à gauche) aux aigus (à droite)
//   note   dessine une note k = { x, w, cx, yTop, h, c (couleur « r,v,b »), on (jouée), label, start (y du début) }
//   keys   clavier : bed (fond), white (du haut au bord de la touche), lip (face avant), black (reflet, dessus, face avant)
//   tab    lignes de la tablature (« r,v,b ») ; tag : étiquette du nom des cordes
//   neck   manche : wood (bord, milieu), grain (veines), head (tête), fret (ombre, reflet), string, pearl (repères), number
//   sky    derrière les notes ; air : devant les notes ; over : par-dessus le clavier
// air et over reçoivent les notes jouées depuis peu : { cx, w, c, n }

import { gradient, roundRect } from './piano.js';

// Hasard toujours identique pour un même nombre
const rnd = (n) => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };

function halo(ctx, cx, top, c, r, alpha, below = false) {
  const g = ctx.createRadialGradient(cx, top, 0, cx, top, r);
  g.addColorStop(0, `rgba(${c},${alpha})`);
  g.addColorStop(1, `rgba(${c},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(cx - r, below ? top : top - r, 2 * r, r);
}

// Nom de la note, quand la place suffit ; renvoie false sinon
function label(ctx, k, y, room, color) {
  const size = Math.min(13, room / (k.label.length * 0.62));
  if (size < 8) return false;
  ctx.fillStyle = color;
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(k.label, k.cx, y);
  return true;
}

// Ligne de collines, de la hauteur y, jusqu'en bas
function hills(ctx, W, H, y, amp, seed, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W + 8; x += 8) {
    const u = x / 260 + seed;
    ctx.lineTo(x, y - amp * (0.55 * Math.sin(u) + 0.3 * Math.sin(u * 2.3 + seed) + 0.15 * Math.sin(u * 5.1)));
  }
  ctx.lineTo(W + 8, H);
  ctx.fill();
}

// ---------- Nuit lumineuse ----------
const nuit = {
  id: 'nuit', name: 'Nuit lumineuse', bar: '#0d1127',
  tones: [[63, 208, 255], [139, 141, 255], [255, 143, 184]],
  keys: { bed: '#080a18', white: ['#8b95c2', '#cfd6ef', '#e6eafa'], lip: '#8d97c4', black: ['#5a659c', '#1b2145', '#0a0d20'], mark: '#4a548a', markOn: '#10142c', glow: 50 },
  tab: '201,209,245', tag: '#1a2042',
  neck: { wood: ['#1c1420', '#46323b'], grain: '12,6,16', head: '#191222', fret: ['#5d6382', '#e8ecff'], string: ['#8d94b8', '#f2f4ff'], pearl: ['#f4f3ff', '#a9b0d6'], number: '#a9b2dc' },
  backdrop(ctx, W, H) {
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0, '#0d1127'], [1, '#1c2350']]);
    ctx.fillRect(0, 0, W, H);
  },
  note(ctx, k, top) {
    if (k.on) halo(ctx, k.cx, top, k.c, 150, 0.42); // la note jouée éclaire le fond au-dessus de sa touche
    ctx.fillStyle = gradient(ctx, 0, k.yTop, 0, k.yTop + k.h, [[0, `rgba(${k.c},.55)`], [1, k.on ? '#fff' : `rgb(${k.c})`]]);
    ctx.shadowColor = `rgb(${k.c})`;
    ctx.shadowBlur = k.on ? 50 : 0; // réservé aux notes jouées : coûteux sur téléphone
    roundRect(ctx, k.x, k.yTop, k.w, k.h, Math.min(k.w / 2, 8));
    ctx.shadowBlur = 0;
    if (k.h >= 16) label(ctx, k, k.yTop + k.h - 5, k.w - 2, '#10142c');
  },
};

// ---------- Matin de pluie ----------
// Chaque note est une goutte : sa pointe marque la fin de la note. Elle s'écoule dans l'eau tant que la note dure.
const pluie = {
  id: 'pluie', name: 'Matin de pluie', bar: '#dfe9e8',
  tones: [[14, 74, 104], [10, 116, 126], [78, 92, 176]],
  keys: { bed: '#8fb0b3', white: ['#c3d2d1', '#f3f8f6', '#ffffff'], lip: '#a9bfc0', black: ['#5d7f88', '#20404a', '#0f262d'], mark: '#3c626b', markOn: '#ffffff', glow: 0 },
  tab: '16,51,61', tag: '#f3f8f6',
  neck: { wood: ['#b98f5e', '#e6c898'], grain: '120,78,38', head: '#a87f50', fret: ['#7d8587', '#ffffff'], string: ['#5c6668', '#e9eeee'], pearl: ['#5a4030', '#33231a'], number: '#10333d' },
  backdrop(ctx, W, H) {
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0, '#dfe9e8'], [0.6, '#d3e2e1'], [1, '#b4cfd0']]);
    ctx.fillRect(0, 0, W, H);
    // Collines dans la brume, puis le lac
    hills(ctx, W, H, H * 0.66, H * 0.07, 1.2, '#c6d9d9');
    hills(ctx, W, H, H * 0.74, H * 0.06, 4.1, '#b7cfd0');
    hills(ctx, W, H, H * 0.81, H * 0.035, 7.7, '#a5c3c5');
    const lake = H * 0.85;
    ctx.fillStyle = gradient(ctx, 0, lake, 0, H, [[0, '#d2e2e1'], [1, '#a9c8ca']]);
    ctx.fillRect(0, lake, W, H - lake);
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.lineWidth = 1;
    for (let i = 0; i < W / 14; i++) { // ronds de pluie au loin
      const d = rnd(i + 50), r = 3 + d * 13;
      ctx.beginPath();
      ctx.ellipse(rnd(i) * W, lake + 4 + d * (H - lake), r, r * 0.26, 0, 0, 7);
      ctx.stroke();
    }
  },
  sky(ctx, now, W, top) { // pluie fine
    ctx.strokeStyle = 'rgba(70,120,130,.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < Math.min(90, W / 9); i++) {
      const len = 14 + rnd(i) * 22, speed = 420 + rnd(i + 200) * 260;
      const y = (((rnd(i + 400) * (top + len) + now * speed) % (top + len)) + top + len) % (top + len) - len;
      const x = rnd(i + 600) * W;
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + len);
    }
    ctx.stroke();
  },
  note(ctx, k) {
    k = { ...k, w: k.w * 1.25 }; // plus large qu'un trait, car elle s'affine
    const r = k.w / 2, bottom = k.yTop + k.h, tip = Math.min(k.yTop, bottom - k.w * 1.35);
    const cy = bottom - r, L = cy - tip, bend = Math.min(L * 0.55, k.w * 1.6);
    ctx.beginPath();
    ctx.moveTo(k.cx, tip);
    ctx.bezierCurveTo(k.cx + r * 0.45, tip + L * 0.3, k.cx + r, cy - bend, k.cx + r, cy);
    ctx.arc(k.cx, cy, r, 0, Math.PI);
    ctx.bezierCurveTo(k.cx - r, cy - bend, k.cx - r * 0.45, tip + L * 0.3, k.cx, tip);
    ctx.fillStyle = gradient(ctx, 0, tip, 0, bottom, [[0, `rgba(${k.c},.5)`], [Math.max(0, 1 - (k.w * 2) / (bottom - tip)), `rgba(${k.c},.82)`], [1, `rgb(${k.c})`]]);
    ctx.fill();
    if (label(ctx, k, cy + 4, k.w - 5, '#fff')) return;
    // Reflets de l'eau, sans le nom : un trait de lumière à gauche, une lueur au fond
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, k.w * 0.09);
    ctx.strokeStyle = 'rgba(255,255,255,.75)';
    ctx.beginPath();
    ctx.arc(k.cx, cy, r * 0.72, Math.PI * 0.95, Math.PI * 1.22);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.beginPath();
    ctx.arc(k.cx, cy, r * 0.74, Math.PI * 0.18, Math.PI * 0.42);
    ctx.stroke();
  },
  air(ctx, played, now, top) { // éclaboussures
    for (const { cx, w, c, n } of played) {
      const age = now - n.start;
      if (age > 0.6) continue;
      ctx.fillStyle = `rgba(${c},${0.9 - age * 1.4})`;
      for (let i = 0; i < 7; i++) {
        const s = n.midi * 13 + n.start * 7 + i;
        const x = cx + (i - 3 + rnd(s) - 0.5) * 34 * age * 1.4;
        const y = top - (110 + rnd(s + 9) * 110) * age + 420 * age * age;
        ctx.beginPath();
        ctx.arc(x, y, Math.min(3.2, w * 0.13) * (0.6 + rnd(s + 5) * 0.7), 0, 7);
        ctx.fill();
      }
    }
  },
  over(ctx, played, now, top) { // ronds dans l'eau, jusque sur les touches
    for (const { cx, w, c, n } of played) {
      const last = Math.min(Math.floor((now - n.start) / 0.45), Math.floor((n.end - n.start) / 0.45), 60);
      for (let i = Math.max(0, last - 3); i <= last; i++) {
        const age = now - n.start - i * 0.45;
        if (age < 0 || age > 1.3) continue;
        const r = w * 0.5 + age * 62, a = (1 - age / 1.3) * (i ? 0.55 : 0.9);
        for (const [color, dy] of [[`rgba(255,255,255,${a})`, 1.5], [`rgba(${c},${a})`, 0]]) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2 - age;
          ctx.beginPath();
          ctx.ellipse(cx, top + dy, r, r * 0.3, 0, 0, 7);
          ctx.stroke();
        }
      }
    }
  },
};

// ---------- Fête des lanternes ----------
// Chaque note est une lanterne de papier, éteinte, qui s'allume quand on la joue. Un cerceau tous les 1/14 s environ.
const lanternes = {
  id: 'lanternes', name: 'Fête des lanternes', bar: '#1d1030',
  tones: [[232, 62, 44], [247, 148, 44], [255, 206, 122]],
  keys: { bed: '#12060f', white: ['#b98a68', '#f0d3ab', '#fff0d6'], lip: '#b98a62', black: ['#8a5148', '#2c1118', '#12060b'], mark: '#7a4030', markOn: '#3a0f14', glow: 40 },
  tab: '255,225,195', tag: '#4a1c28',
  neck: { wood: ['#2a0f10', '#63301f'], grain: '24,6,6', head: '#220b10', fret: ['#7d5a3c', '#ffe3b5'], string: ['#a98660', '#fff0d8'], pearl: ['#fff3dc', '#d3a878'], number: '#ffd9ae' },
  backdrop(ctx, W, H) {
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [[0, '#1d1030'], [0.42, '#4a1d48'], [0.72, '#96383f'], [0.86, '#c95f38']]);
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(255,232,205,${0.15 + rnd(i) * 0.5})`;
      ctx.fillRect(rnd(i + 70) * W, rnd(i + 140) ** 1.6 * H * 0.5, 1.4, 1.4);
    }
    hills(ctx, W, H, H * 0.73, H * 0.06, 2.6, '#6c2a43');
    hills(ctx, W, H, H * 0.79, H * 0.04, 5.3, '#471b38');
    // Toits du village, fenêtres allumées
    const base = H * 0.9;
    for (let x = -20, i = 0; x < W; i++) {
      const w = 46 + rnd(i + 30) * 44, y = base - H * 0.05 * rnd(i + 31), rise = 12 + rnd(i + 33) * 8;
      ctx.fillStyle = '#230f24';
      ctx.fillRect(x, y, w, H - y);
      ctx.beginPath();
      ctx.moveTo(x - 5, y + 3);
      ctx.quadraticCurveTo(x + w * 0.24, y - 2, x + w * 0.34, y - rise);
      ctx.lineTo(x + w * 0.66, y - rise);
      ctx.quadraticCurveTo(x + w * 0.76, y - 2, x + w + 5, y + 3);
      ctx.fill();
      for (let j = 0; j < 2; j++) if (rnd(i * 3 + j) > 0.35) {
        ctx.fillStyle = `rgba(255,190,96,${0.5 + rnd(i + j) * 0.4})`;
        ctx.fillRect(x + w * (0.3 + j * 0.28), y + 9, 6, 8);
      }
      x += w * 0.94;
    }
  },
  note(ctx, k, top) {
    const { x, w, yTop, h, c, on } = k, cap = Math.min(4, h * 0.2), r = Math.min(w * 0.38, h / 3, 9);
    const [red, green, blue] = c.split(',');
    const shade = (f) => `rgb(${red * f | 0},${green * f | 0},${blue * f | 0})`;
    if (on) halo(ctx, k.cx, top, c, 170, 0.5);
    ctx.shadowColor = `rgb(${c})`;
    ctx.shadowBlur = on ? 45 : 0;
    ctx.fillStyle = gradient(ctx, x, 0, x + w, 0, on
      ? [[0, `rgb(${c})`], [0.5, '#fff3cf'], [1, `rgb(${c})`]]
      : [[0, shade(0.62)], [0.45, shade(0.92)], [1, shade(0.55)]]);
    roundRect(ctx, x, yTop, w, h, r);
    ctx.shadowBlur = 0;
    // Cerceaux de bambou, comptés depuis le début de la note
    ctx.strokeStyle = on ? 'rgba(150,50,10,.3)' : 'rgba(45,8,18,.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = k.start - 3 - cap - 10; y > yTop + cap + 3; y -= 10) {
      if (y < 0 || y > top) continue;
      ctx.moveTo(x + 0.5, y);
      ctx.quadraticCurveTo(k.cx, y + 2.5, x + w - 0.5, y);
    }
    ctx.stroke();
    // Anneaux de bois aux deux bouts
    ctx.fillStyle = '#2a0f1c';
    roundRect(ctx, x + w * 0.18, yTop - 1, w * 0.64, cap, 1);
    roundRect(ctx, x + w * 0.18, yTop + h - cap + 1, w * 0.64, cap, 1);
    if (h >= 24) label(ctx, k, yTop + h - cap - 5, w - 2, '#2a0a12');
  },
  air(ctx, played, now, top) { // étincelles qui montent
    for (const { cx, w, c, n } of played) {
      const lastBorn = Math.min(now, n.end) - n.start;
      for (let i = Math.max(0, Math.floor((now - n.start - 1.7) / 0.13)); i * 0.13 <= lastBorn; i++) {
        const age = now - n.start - i * 0.13, s = n.midi * 17 + i * 3 + n.start;
        if (age > 1.7) continue;
        const x = cx + (rnd(s) - 0.5) * w + Math.sin(age * 3 + rnd(s + 1) * 6) * 12 * age;
        ctx.fillStyle = `rgba(${i % 3 ? c : '255,240,200'},${1 - age / 1.7})`;
        ctx.beginPath();
        ctx.arc(x, top - age * (70 + rnd(s + 2) * 90), 1 + rnd(s + 3) * 1.4, 0, 7);
        ctx.fill();
      }
    }
  },
  over(ctx, played, now, top) { // la lumière tombe sur les touches voisines
    ctx.globalCompositeOperation = 'lighter';
    for (const { cx, c, n } of played) if (now < n.end) halo(ctx, cx, top, c, 110, 0.3, true);
    ctx.globalCompositeOperation = 'source-over';
  },
};

export const WORLDS = [nuit, pluie, lanternes];
