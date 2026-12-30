// Touches frappées, pendant le jeu : modèle « Onsets and Frames » de Google Magenta
// (licence Apache 2.0), spécialisé piano. Il avance image par image (32 ms) et garde
// une mémoire de ce qu'il a entendu : une attaque est connue environ 0,2 s après.
// Seul, il se trompe trop (retiré en v0.14) ; follow.js ne lui demande que les notes attendues.
import { fft, melFilters, MELS } from './engine.js';

export const RATE = 16000, HOP = 512;
const WIN = 2048, KEYS = 88;
export const AROUND = 3;          // images nécessaires avant et après celle analysée
export const INPUT = (2 * AROUND + 1) * MELS;
export const MEMORY = 384;

const hann = Float64Array.from({ length: WIN }, (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * i) / (WIN - 1))));
const filters = melFilters(RATE, 30, 8000, true);

// Spectre d'une image, en décibels (80 dB au plus sous la bande la plus forte).
export function melFrame(x, gain, out) {
  const re = new Float64Array(WIN), im = new Float64Array(WIN);
  for (let i = 0; i < WIN; i++) re[i] = x[i] * gain * hann[i];
  fft(re, im);
  let top = -Infinity;
  for (let m = 0; m < MELS; m++) {
    const { first, w } = filters[m];
    let s = 0;
    for (let i = 0; i < w.length; i++) { const k = first + i; s += w[i] * (re[k] * re[k] + im[k] * im[k]); }
    out[m] = 10 * Math.log10(Math.max(1e-10, s));
    if (out[m] > top) top = out[m];
  }
  for (let m = 0; m < MELS; m++) out[m] = Math.max(out[m], top - 80);
}

// run(x) analyse 7 images et renvoie, pour celle du milieu, la probabilité que chaque touche vienne d'être frappée.
// add(samples) renvoie [{ t, onsets }], t en secondes depuis le début.
export function createLive(run) {
  const tail = new Float32Array(WIN);          // dernier son reçu (la 1re image est centrée sur 0)
  let wait = WIN / 2, count = 0;           // échantillons manquants avant la prochaine image
  let loud = 0, floor = null;
  const mels = Array.from({ length: 2 * AROUND + 1 }, () => new Float32Array(MELS));
  const levels = [];

  async function frame(out) {
    // Volume ramené près de celui des enregistrements d'apprentissage, sans à-coups.
    let peak = 0, power = 0;
    for (let i = WIN - HOP; i < WIN; i++) { const a = Math.abs(tail[i]); if (a > peak) peak = a; power += a * a; }
    loud = Math.max(peak, loud * 0.998);     // redescend de moitié en 11 s
    const level = Math.sqrt(power / HOP);
    floor = floor === null || level < floor ? level : Math.min(floor * 1.0005, level);
    const m = mels.shift();
    melFrame(tail, 0.3 / Math.max(loud, 0.02), m);
    mels.push(m);
    levels.push(level); if (levels.length > 2 * AROUND + 1) levels.shift();
    const index = count++ - AROUND;          // image du milieu
    if (index < 0) return;
    const x = new Float32Array(INPUT);
    mels.forEach((v, i) => x.set(v, i * MELS));
    const onsets = await run(x);
    const audible = Math.max(...levels) > Math.max(floor * 2, 0.0005);
    out.push({ t: (index * HOP) / RATE, onsets: audible ? onsets.slice() : new Float32Array(KEYS) });
  }

  return {
    async add(samples) {
      const out = [];
      for (let i = 0; i < samples.length;) {
        const n = Math.min(wait, samples.length - i);
        tail.copyWithin(0, n);
        tail.set(samples.subarray(i, i + n), WIN - n);
        wait -= n; i += n;
        if (!wait) { wait = HOP; await frame(out); }
      }
      return out;
    },
  };
}
