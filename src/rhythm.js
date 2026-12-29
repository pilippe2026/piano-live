// Notes jouées -> temps (pulsation) et mesures. Un musicien ne joue jamais au métronome :
// la pulsation est suivie de temps en temps, en laissant le tempo varier un peu.
const HOP = 0.02;                                  // pas de recherche, en secondes
const PERIODS = Array.from({ length: 32 }, (_, i) => 0.27 * 2 ** (i / 14)); // durée d'un temps : 0,27 à 1,25 s
const TOL = 0.03;                                  // écart toléré autour d'un temps

// Regroupe les notes attaquées ensemble : [{ t, w, notes }], w = poids de l'attaque.
export function clusters(notes, gap = 0.035) {
  const out = [];
  for (const n of [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi)) {
    const c = out[out.length - 1];
    if (c && n.start - c.notes[c.notes.length - 1].start < gap && n.start - c.notes[0].start < 0.08) c.notes.push(n);
    else out.push({ notes: [n] });
  }
  out.forEach((c, i) => {
    c.t = c.notes.reduce((s, n) => s + n.start, 0) / c.notes.length;
    const next = out[i + 1] ? out[i + 1].notes[0].start - c.t : 1;
    const low = Math.min(...c.notes.map((n) => n.midi));
    const vel = Math.max(...c.notes.map((n) => n.velocity ?? 64)) / 64;
    const long = Math.min(1, Math.max(...c.notes.map((n) => n.end - n.start)));
    c.w = vel * (0.6 + 0.25 * Math.min(4, c.notes.length - 1) + 0.6 * Math.min(1, next / 0.6) + 0.4 * long + (low < 52 ? 0.5 : 0));
  });
  // Poids ramené à la moyenne des 6 s alentour : un passage doux compte autant qu'un passage fort.
  const raw = out.map((c) => c.w);
  out.forEach((c, i) => {
    let s = 0, k = 0;
    for (let j = i; j >= 0 && c.t - out[j].t < 3; j--) { s += raw[j]; k++; }
    for (let j = i + 1; j < out.length && out[j].t - c.t < 3; j++) { s += raw[j]; k++; }
    c.w = Math.min(2.2, raw[i] / (s / k));
  });
  return out;
}

const SKIP = 4;                                    // coût d'une mesure irrégulière
const OPT = { off: 1.1, change: 9, empty: 0.25, center: 0.62, prior: 0.25, fine: 0.25, half: 0.1, third: 0.3, slip: 0.05 };

// Suite de temps la plus plausible (programmation dynamique sur l'instant et la durée du temps).
// speed : 1 = automatique, 2 = temps deux fois plus courts, 0.5 = deux fois plus longs.
export function trackBeats(cl, opt = OPT) {
  const o = { ...OPT, ...opt };
  const t0 = cl[0].t - 1.3, end = cl[cl.length - 1].t + 0.05;
  const F = Math.ceil((end - t0) / HOP) + 1, P = PERIODS.length;
  const near = new Float32Array(F);                // poids d'un temps placé là
  const first = new Int32Array(F + 1);             // première attaque à partir de cette image
  for (const c of cl) {
    const x = (c.t - t0) / HOP;
    for (let f = Math.max(0, Math.floor(x - 5)); f <= Math.min(F - 1, x + 5); f++) {
      near[f] = Math.max(near[f], c.w * Math.exp(-((((f - x) * HOP) / TOL) ** 2) / 2));
    }
  }
  for (let f = 0, i = 0; f <= F; f++) { while (i < cl.length && (cl[i].t - t0) / HOP < f) i++; first[f] = i; }
  const best = new Float32Array(F * P).fill(-1e9), from = new Int8Array(F * P).fill(-1);
  const prior = PERIODS.map((p) => -o.prior * Math.log2(p / o.center) ** 2);
  const startLimit = 1.4 / HOP;
  for (let f = 0; f < F; f++) for (let p = 0; p < P; p++) {
    const T = PERIODS[p], g = f - Math.round(T / HOP), at = f * P + p;
    let s = f < startLimit ? 0 : -1e9;
    if (g >= 0) {
      let top = -1e9, q0 = -1;
      for (let q = Math.max(0, p - 2); q <= Math.min(P - 1, p + 2); q++) {
        const v = best[g * P + q] - o.change * 0.01 * (q - p) ** 2;
        if (v > top) { top = v; q0 = q; }
      }
      // Attaques entre deux temps : elles doivent tomber sur une division par 4 ou par 3.
      let e4 = 0, e3 = 0, n = 0;
      for (let i = first[g]; i < first[f]; i++) {
        const x = ((cl[i].t - t0) / HOP - g) * HOP / T, w = cl[i].w;
        if (x < 0.06 || x > 0.94) continue;
        const d4 = Math.abs(x * 4 - Math.round(x * 4)) / 4, d3 = Math.abs(x * 3 - Math.round(x * 3)) / 3;
        // une double croche isolée est moins plausible qu'une croche : le temps est peut-être ailleurs
        const odd = Math.round(x * 4) % 2 ? o.fine : o.half;
        e4 += w * (Math.min(1, d4 * T / o.slip) * 0.6 + odd); e3 += w * (Math.min(1, d3 * T / o.slip) * 0.6 + o.third); n++;
      }
      const v = top + T * (near[f] - o.off * Math.min(1.5, Math.min(e4, e3)) - (near[f] < 0.1 ? o.empty : 0) + prior[p]);
      if (v > s) { s = v; from[at] = q0; }
    }
    best[at] = s;
  }
  let f = F - 1, p = 0;
  for (let g = F - 1; g > F - 1 - 1.3 / HOP && g >= 0; g--) for (let q = 0; q < P; q++) {
    if (best[g * P + q] > best[f * P + p]) { f = g; p = q; }
  }
  const beats = [t0 + f * HOP];
  while (from[f * P + p] >= 0) {
    const q = from[f * P + p];
    f -= Math.round(PERIODS[p] / HOP); p = q;
    beats.unshift(t0 + f * HOP);
  }
  // Chaque temps est recalé sur l'attaque la plus proche.
  const snapped = beats.map((b) => {
    let c = null;
    for (const k of cl) if (Math.abs(k.t - b) < 0.05 && (!c || Math.abs(k.t - b) < Math.abs(c.t - b))) c = k;
    return c ? c.t : b;
  }).filter((b, i, a) => !i || b - a[i - 1] > 0.1);
  while (snapped.length > 2 && snapped[1] <= cl[0].t + 0.03) snapped.shift(); // pas de temps avant la musique
  return snapped;
}

// Mesure : { beats: temps par mesure, downs: numéros des temps forts }. Une mesure de longueur
// différente reste possible quand la musique (ou la recherche des temps) saute un temps.
export function findMeter(notes, beats, choices = [2, 3, 4], skip = SKIP) {
  const n = beats.length;
  const chroma = Array.from({ length: n }, () => new Float32Array(12));
  const accent = new Float32Array(n);
  let b = 0;
  for (const k of clusters(notes)) {
    while (b + 1 < n && beats[b + 1] <= k.t + 0.04) b++;
    const on = Math.abs(k.t - beats[b]) < 0.07;
    for (const x of k.notes) chroma[b][x.midi % 12] += Math.min(1, x.end - x.start) * (x.midi < 55 ? 2 : 1);
    if (!on) continue;
    const low = Math.min(...k.notes.map((x) => x.midi));
    const len = Math.max(...k.notes.map((x) => x.end - x.start)) / ((beats[b + 1] ?? beats[b] + 0.6) - beats[b]);
    accent[b] = k.w * 0.6 + Math.max(0, Math.min(1.5, (60 - low) / 14)) + 0.35 * Math.min(3, len);
  }
  const x = accent.map((a, i) => {
    if (!i) return a;
    let dot = 0, p = 0, q = 0;
    for (let c = 0; c < 12; c++) { dot += chroma[i][c] * chroma[i - 1][c]; p += chroma[i][c] ** 2; q += chroma[i - 1][c] ** 2; }
    return a + (p && q ? 1.6 * (1 - dot / Math.sqrt(p * q)) : 0);
  });
  const mean = x.reduce((a, v) => a + v, 0) / n, sd = Math.sqrt(x.reduce((a, v) => a + (v - mean) ** 2, 0) / n) || 1;
  let top = null;
  for (const m of choices) {
    const total = new Float32Array(n), from = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      let best = i < m ? 0 : -Infinity;          // levée : moins d'une mesure avant le premier temps fort
      for (let l = 1; l <= m + 1 && l <= i; l++) {
        const v = total[i - l] - (l === m ? 0 : skip);
        if (v > best) { best = v; from[i] = i - l; }
      }
      total[i] = best + (x[i] - mean) / sd;
    }
    let at = n - 1;
    for (let i = Math.max(0, n - m); i < n; i++) if (total[i] > total[at]) at = i;
    const score = (total[at] / Math.sqrt(n / m)) * Math.sqrt(m / (m - 1)) / Math.sqrt(n) + (m === 4 ? 0.02 : 0);
    if (top && score <= top.score) continue;
    const downs = [];
    for (let i = at; i >= 0; i = from[i]) downs.unshift(i);
    top = { beats: m, downs, score };
  }
  return top;
}
