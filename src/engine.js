// Reconnaissance des notes de piano : modèle Transkun v2 (Yujia Yan, licence MIT).
// Ce fichier contient les calculs autour du réseau : spectre, choix des notes
// (Viterbi) et raccord des fenêtres. Il ne dépend ni de la page ni du micro.
//
// Le modèle a été entraîné sur des fenêtres de 16 s exactement : une fenêtre plus
// courte fait perdre la moitié des notes, il faut donc toujours la compléter.
export const SR = 22050;        // le modèle n'utilise rien au-dessus de 8 kHz
const HOP = 512, WIN = 2048;    // équivaut à 1024 / 4096 à 44,1 kHz
export const SEG = SR * 16;     // taille d'une fenêtre d'analyse
export const T = 691;           // images par fenêtre
export const MELS = 229, CH = 6; // bandes de fréquence, formes de fenêtre
export const D = 256;           // valeurs par image et par touche
export const SYMS = 90, PEDALS = 2; // les 2 premières lignes sont les pédales
export const BATCH = 8;         // touches traitées ensemble par score.onnx
const STEP_FRAMES = 560;        // avance entre deux fenêtres (13 s, 3 s en commun)
const STEP = STEP_FRAMES * HOP;
const FRAME_SEC = HOP / SR;
const SILENCE = 3e-4;           // fenêtre sans aucun son : pas d'analyse

// ---------- Spectre ----------
// Fenêtres apprises par le modèle (gaussiennes) : largeur et centre.
const SIGMA = [0.23673050, 0.30765897, 0.65133113, 0.33603144, 0.22925055];
const CENTER = [0.34276253, 0.44638017, 0.49210235, 0.58285451, 0.72003359];

const windows = [];
for (let c = 0; c < CH; c++) {
  const w = new Float32Array(WIN), N = WIN * 2;
  for (let i = 0; i < WIN; i++) {
    const x = i * 2;
    w[i] = c === 0 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * x) / N)
      : Math.exp(-0.5 * ((x - N * CENTER[c - 1]) / ((SIGMA[c - 1] * N) / 2)) ** 2);
  }
  windows.push(w);
}

// Filtres triangulaires sur l'échelle mel : [{ première case, poids }…]
const mel = (f) => 2595 * Math.log10(1 + f / 700);
export function melFilters(rate, low, high, sameArea = false) {
  const lo = mel(low), hi = mel(high), pts = [], out = [];
  for (let i = 0; i < MELS + 2; i++) pts.push(700 * (10 ** ((lo + ((hi - lo) * i) / (MELS + 1)) / 2595) - 1));
  for (let m = 0; m < MELS; m++) {
    const [a, b, c] = [pts[m], pts[m + 1], pts[m + 2]], w = [], k0 = sameArea ? 2 / (c - a) : 1;
    let first = 0;
    for (let k = 0; k <= WIN / 2; k++) {
      const f = (k * rate) / WIN, v = Math.min((f - a) / (b - a), (c - f) / (c - b));
      if (v > 0) { if (!w.length) first = k; w.push(v * k0); }
    }
    out.push({ first, w: Float32Array.from(w) });
  }
  return out;
}
const filters = melFilters(SR, 30, 8000);

const COS = new Float64Array(WIN / 2), SIN = new Float64Array(WIN / 2), REV = new Uint16Array(WIN);
for (let i = 0; i < WIN / 2; i++) { COS[i] = Math.cos((2 * Math.PI * i) / WIN); SIN[i] = Math.sin((2 * Math.PI * i) / WIN); }
for (let i = 1; i < WIN; i++) REV[i] = (REV[i >> 1] >> 1) | (i & 1 ? WIN >> 1 : 0);

// Transformée de Fourier sur place, 2048 points.
export function fft(re, im) {
  for (let i = 0; i < WIN; i++) {
    const j = REV[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let half = 1; half < WIN; half *= 2) {
    const stride = WIN / 2 / half;
    for (let s = 0; s < WIN; s += half * 2) for (let k = 0; k < half; k++) {
      const c = COS[k * stride], d = SIN[k * stride], a = s + k, b = a + half;
      const x = re[b] * c + im[b] * d, y = im[b] * c - re[b] * d;
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
  }
}

// Fenêtre de son (SEG échantillons) -> entrée du réseau [T, MELS, CH].
export function features(seg) {
  const out = new Float32Array(T * MELS * CH), re = new Float64Array(WIN), im = new Float64Array(WIN);
  const at = (i) => (i >= 0 && i < seg.length ? seg[i] : 0);
  // Volume ramené à une valeur fixe (moyenne et écart type sur toutes les images)
  let s = 0, s2 = 0;
  for (let t = 0; t < T; t++) for (let i = 0, p = t * HOP - WIN / 2; i < WIN; i++, p++) { const v = at(p); s += v; s2 += v * v; }
  const mean = s / (T * WIN), std = Math.sqrt(s2 / (T * WIN) - mean * mean) + 1e-8;
  const EPS = 1e-5, LOG = -Math.log(EPS);
  const pa = new Float32Array(WIN / 2 + 1), pb = new Float32Array(WIN / 2 + 1);
  for (let t = 0; t < T; t++) {
    for (let c = 0; c < CH; c += 2) { // deux spectres réels par transformée
      const wa = windows[c], wb = windows[c + 1];
      for (let i = 0, p = t * HOP - WIN / 2; i < WIN; i++, p++) { const v = (at(p) - mean) / std; re[i] = v * wa[i]; im[i] = v * wb[i]; }
      fft(re, im);
      for (let k = 0; k <= WIN / 2; k++) {
        const j = (WIN - k) % WIN;
        const ar = re[k] + re[j], ai = im[k] - im[j], br = im[k] + im[j], bi = re[j] - re[k];
        pa[k] = (ar * ar + ai * ai) / (WIN * 2);
        pb[k] = (br * br + bi * bi) / (WIN * 2);
      }
      for (let m = 0; m < MELS; m++) {
        const { first, w } = filters[m];
        let a = 0, b = 0;
        for (let i = 0; i < w.length; i++) { a += w[i] * pa[first + i]; b += w[i] * pb[first + i]; }
        const o = (t * MELS + m) * CH + c;
        out[o] = Math.log(a + EPS) / LOG + 1;
        out[o + 1] = Math.log(b + EPS) / LOG + 1;
      }
    }
  }
  return out;
}

// ---------- Choix des notes ----------
// score[début * n + fin] : vraisemblance qu'une note dure de « début » à « fin ».
// Renvoie la meilleure suite de notes sans chevauchement, à partir de l'image « from ».
export function bestIntervals(score, n, from = 0, offset = 0) {
  const q = new Float32Array(n), next = new Int16Array(n).fill(-1);
  const diag = (i) => score[offset + i * n + i];
  q[n - 1] = Math.max(0, diag(n - 1));
  for (let b = n - 2; b >= 0; b--) {
    let best = q[b + 1], sel = -1;
    const row = offset + b * n;
    for (let e = b + 1; e < n; e++) { const v = q[e] + score[row + e]; if (v > best) { best = v; sel = e; } }
    next[b] = sel;
    q[b] = best + Math.max(0, diag(b));
  }
  const out = [];
  let j = from;
  while (j < n - 1) {
    if (diag(j) > 0) out.push([j, j]);
    if (next[j] < 0) j++; else { out.push([j, next[j]]); j = next[j]; }
  }
  if (diag(n - 1) > 0) out.push([n - 1, n - 1]);
  return out;
}

// Position fine dans l'image, de -0,5 à 0,5 (moyenne d'une loi de Bernoulli continue).
export function fine(logit) {
  const mean = Math.abs(logit) < 1e-2 ? 0.5 + logit / 12 : 1 / (1 - Math.exp(-logit)) - 1 / logit;
  return Math.min(0.5, Math.max(-0.5, (mean - 0.5) / 0.99));
}

// Sans musique, le modèle « entend » dans le bruit un bloc de dizaines de notes longues
// qui commencent ensemble. Deux mains n'en jouent pas autant : on retire ce bloc, et toute
// la fenêtre s'il en fait l'essentiel. found : [[ligne, début, fin]…] en images.
const WALL = 13, LONG = Math.round(3 / FRAME_SEC), TOGETHER = Math.round(0.15 / FRAME_SEC);
export function dropWalls(found) {
  const long = found.filter(([, s, e]) => e - s > LONG);
  const wall = new Set();
  for (const [, s] of long) {
    const group = long.filter((n) => n[1] >= s && n[1] <= s + TOGETHER);
    if (group.length >= WALL) group.forEach((n) => wall.add(n));
  }
  if (!wall.size) return found;
  return wall.size * 2 > found.length ? [] : found.filter((n) => !wall.has(n));
}

// Retire les notes « entendues » pendant que la pièce est silencieuse (avant la musique,
// par exemple). levels : volume du son par blocs de BLOCK échantillons.
export const BLOCK = 2205;       // 0,1 s
export function dropQuiet(notes, levels) {
  const sorted = Float32Array.from(levels).sort();
  const at = (p) => sorted[Math.floor(p * (sorted.length - 1))] || 0;
  const floor = at(0.05);
  if (at(0.95) < floor * 1.3) return [];    // volume parfaitement constant : un souffle, pas une musique
  if (floor * 6 > at(0.9)) return notes;    // pas de vrai silence : rien à trier
  return notes.filter((n) => {
    const i = Math.floor((n.start * SR) / BLOCK);
    return Math.max(levels[i] || 0, levels[i + 1] || 0, levels[i + 2] || 0) > floor * 1.6;
  });
}

// ---------- Analyse au fil de l'eau ----------
// run : { net(x) -> ctx, score(ctx de 8 touches) -> s, heads(a, b, n) -> { vel, of } }
// add() reçoit le son par morceaux ; finish() termine et renvoie toutes les notes.
export function createTranscriber(run) {
  const PAD = SEG - STEP;                     // silence ajouté avant le début
  let buf = new Float32Array(SEG), have = PAD; // son en attente d'analyse
  let index = 0, received = 0;
  const levels = [];
  let power = 0;                              // volume du bloc en cours
  let from = new Array(SYMS).fill(Math.floor(PAD / HOP));
  const byKey = Array.from({ length: SYMS }, () => []);

  async function analyseWindow() {
    const begin = (index * STEP - PAD) / SR;
    index++;
    let peak = 0;
    for (let i = 0; i < SEG; i++) { const a = Math.abs(buf[i]); if (a > peak) peak = a; }
    if (peak < SILENCE) { from.fill(0); return; }
    const ctx = await run.net(features(buf));
    let found = [];                            // [ligne, début, fin]
    for (let p = PEDALS; p < SYMS; p += BATCH) {
      const s = await run.score(ctx.subarray(p * T * D, (p + BATCH) * T * D));
      for (let i = 0; i < BATCH; i++) {
        for (const [b, e] of bestIntervals(s, T, from[p + i], i * T * T)) found.push([p + i, b, e]);
      }
    }
    found = dropWalls(found);
    from.fill(0);
    if (!found.length) return;
    const n = found.length, a = new Float32Array(n * D), b = new Float32Array(n * D);
    found.forEach(([p, s, e], i) => {
      a.set(ctx.subarray((p * T + s) * D, (p * T + s + 1) * D), i * D);
      b.set(ctx.subarray((p * T + e) * D, (p * T + e + 1) * D), i * D);
    });
    const { vel, of } = await run.heads(a, b, n);
    const lastEnd = new Array(SYMS).fill(-Infinity);
    found.forEach(([p, s, e], i) => {
      const hasOnset = s > 0 || of[i * 4 + 2] > 0, hasOffset = e < T - 1 || of[i * 4 + 3] > 0;
      const start = Math.max(begin + (s + fine(of[i * 4])) * FRAME_SEC, lastEnd[p], 0);
      const end = Math.max(begin + (e + fine(of[i * 4 + 1])) * FRAME_SEC, start);
      lastEnd[p] = end;
      if (hasOffset) from[p] = Math.max(0, e - STEP_FRAMES); // la fenêtre suivante reprend après cette note
      const note = { midi: p - PEDALS + 21, start, end, velocity: vel[i], open: !hasOffset };
      const list = byKey[p], last = list[list.length - 1];
      if (last && start < last.end) {           // même note vue par deux fenêtres
        if (hasOnset) list[list.length - 1] = note;
        else { last.end = Math.max(last.end, end); last.open = note.open; }
      } else if (hasOnset) list.push(note);
    });
  }

  async function add(samples) {
    for (let i = 0; i < samples.length; i++) {
      power += samples[i] * samples[i];
      if (++received % BLOCK === 0) { levels.push(Math.sqrt(power / BLOCK)); power = 0; }
    }
    for (let i = 0; i < samples.length;) {
      const n = Math.min(SEG - have, samples.length - i);
      buf.set(samples.subarray(i, i + n), have);
      have += n; i += n;
      if (have === SEG) {
        await analyseWindow();
        buf.copyWithin(0, STEP);
        have = SEG - STEP;
        buf.fill(0, have);
      }
    }
  }
  const notes = () => byKey.flat().sort((x, y) => x.start - y.start || x.midi - y.midi);
  return {
    add, notes,
    async finish() {
      buf.fill(0, have);
      await analyseWindow();
      const end = received / SR;
      return dropQuiet(notes(), levels).filter((n) => n.start < end)
        .map(({ midi, start, end: e, velocity }) => ({ midi, start, end: Math.min(Math.max(e, start + 0.05), end), velocity }));
    },
  };
}
