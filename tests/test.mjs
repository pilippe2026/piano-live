import assert from 'node:assert/strict';
import { detectPitch, freqToMidi, midiToName, midiToKey } from '../src/yin.js';
import { parseMidi } from '../src/midi.js';
import { keyGeometry, isBlack, viewFor, FULL_VIEW, FIRST, LAST } from '../src/piano.js';

// --- Détection YIN sur sinus synthétiques (La0 à Do8) ---
const SR = 44100;
function sine(freq, n = 4096, harmonics = [1, 0.5, 0.25]) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    harmonics.forEach((a, h) => { v += a * Math.sin(2 * Math.PI * freq * (h + 1) * i / SR); });
    b[i] = v * 0.3;
  }
  return b;
}
let worstCents = 0;
for (let midi = 21; midi <= 108; midi++) {
  const f = 440 * Math.pow(2, (midi - 69) / 12);
  const p = detectPitch(sine(f), SR);
  assert.ok(p, `aucune détection pour MIDI ${midi}`);
  const got = Math.round(freqToMidi(p.freq));
  assert.equal(got, midi, `MIDI ${midi} (${f.toFixed(1)} Hz) détecté comme ${got}`);
  worstCents = Math.max(worstCents, Math.abs(100 * (freqToMidi(p.freq) - midi)));
}
console.log(`YIN : 88/88 touches correctes, erreur max ${worstCents.toFixed(1)} cents`);

// Silence / bruit blanc : pas de note
assert.equal(detectPitch(new Float32Array(4096), SR), null);
console.log('YIN : silence ignoré');

// --- Noms et numéros de touche ---
assert.equal(midiToName(69), 'La4');
assert.equal(midiToName(60), 'Do4');
assert.equal(midiToKey(21), 1);
assert.equal(midiToKey(108), 88);

// --- Clavier : 88 touches, 52 blanches, géométrie dans les bornes ---
let whites = 0, blacks = 0;
for (let m = FIRST; m <= LAST; m++) {
  isBlack(m) ? blacks++ : whites++;
  const g = keyGeometry(m, 1040);
  assert.ok(g.x >= -10 && g.x + g.w <= 1050);
}
assert.equal(whites, 52);
assert.equal(blacks, 36);
console.log('Clavier : 52 blanches + 36 noires');

// --- Zoom : octaves entières, trois au minimum, jamais hors du clavier ---
assert.deepEqual(viewFor(FIRST, LAST), FULL_VIEW);
for (let a = FIRST; a <= LAST; a++) for (let b = a; b <= LAST; b++) {
  const v = viewFor(a, b), g1 = keyGeometry(a, 52), g2 = keyGeometry(b, 52);
  assert.ok(v.x0 >= 0 && v.x1 <= 52 && v.x1 - v.x0 >= 22, `vue ${a}-${b}`);
  assert.ok(g1.x >= v.x0 - 0.31 && g2.x + g2.w <= v.x1 + 0.31, `notes visibles ${a}-${b}`);
}
console.log('Zoom : toutes les plages de notes restent visibles');

// --- Parseur MIDI : fichier construit à la main (Do4, Mi4, Sol4 à 120 bpm, noires) ---
const bytes = [
  0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, // MThd, format 0, 1 piste, 480 ppq
];
const track = [
  0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,   // tempo 500000 us/noire (120 bpm)
  0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, // Do4 : 480 ticks = 0,5 s
  0x00, 0x90, 64, 100, 0x83, 0x60, 0x80, 64, 0, // Mi4
  0x00, 0x90, 67, 100, 0x83, 0x60, 0x80, 67, 0, // Sol4
  0x00, 0xff, 0x2f, 0x00,
];
const full = new Uint8Array([...bytes, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length, ...track]);
const notes = parseMidi(full.buffer);
assert.equal(notes.length, 3);
assert.deepEqual(notes.map((n) => n.midi), [60, 64, 67]);
assert.ok(Math.abs(notes[1].start - 0.5) < 1e-9 && Math.abs(notes[1].end - 1.0) < 1e-9);
console.log('MIDI : 3 notes lues avec les bons temps');

console.log('Tous les tests passent.');

// Spectre : la note jouée est retrouvée à partir de ses harmoniques (Do3 à Do6)
{
  const { spectralPitch } = await import('../src/yin.js');
  const N = 4096, SR2 = 48000;
  for (let m = 48; m <= 84; m++) {
    const mag = new Float32Array(N / 2), f = 440 * 2 ** ((m - 69) / 12);
    [0.4, 1, 0.6, 0.5, 0.3].forEach((a, k) => {
      const b = Math.round(f * (k + 1) * Math.sqrt(1 + 0.0004 * (k + 1) ** 2) / (SR2 / N));
      if (b < mag.length) mag[b] = a;
    });
    assert.equal(spectralPitch(mag, SR2, N).midi, m);
  }
  console.log('Spectre : notes du centre retrouvées');
}

// IA : volume, fantômes, raccord des notes
{
  const { normalize, removeGhosts, findSame } = await import('../src/precise.js');
  const b = Float32Array.from([0.01, -0.02, 0.005]);
  normalize(b); assert.ok(Math.abs(Math.max(...b.map(Math.abs)) - 0.16) < 1e-6); // gain plafonné x8
  const silence = Float32Array.from([0.001, -0.001]); normalize(silence); assert.equal(silence[0], Math.fround(0.001));
  const ns = [
    { pitchMidi: 60, startTimeSeconds: 0.1, amplitude: 0.9 },
    { pitchMidi: 72, startTimeSeconds: 0.12, amplitude: 0.4 },  // fantôme
    { pitchMidi: 64, startTimeSeconds: 0.1, amplitude: 0.5 },   // vraie note (accord)
    { pitchMidi: 84, startTimeSeconds: 0.1, amplitude: 0.95 },  // forte : gardée
  ];
  assert.deepEqual(removeGhosts(ns).map((n) => n.pitchMidi), [60, 64, 84]);
  assert.ok(findSame([{ midi: 60, start: 1.0, end: 1.5 }], 60, 1.1));
  assert.equal(findSame([{ midi: 60, start: 1.0, end: 1.5 }], 61, 1.0), undefined);
  console.log('IA : volume, fantômes et raccord OK');
}

// Bruit de la pièce : seuils et filtre
{
  const { thresholds, isLoud } = await import('../src/precise.js');
  const lo = thresholds(0), hi = thresholds(1), mid = thresholds(0.4);
  assert.ok(lo.ratio > mid.ratio && mid.ratio > hi.ratio && lo.minAmp > hi.minAmp);
  const chunks = [{ t: 1.0, rms: 0.002 }, { t: 1.2, rms: 0.03 }];
  assert.ok(isLoud(chunks, 1.1, 0.002, mid.ratio));        // vraie note jouée
  assert.ok(!isLoud(chunks, 0.5, 0.002, mid.ratio));       // rien de fort à ce moment
  assert.ok(!isLoud([{ t: 1, rms: 0.004 }], 1, 0.002, mid.ratio)); // bruit à peine au-dessus du fond
  console.log('Bruit : seuils et filtre OK');
}

// Extrêmes du clavier
{
  const { isExtreme } = await import('../src/precise.js');
  assert.ok(isExtreme(30) && isExtreme(90) && !isExtreme(36) && !isExtreme(60) && !isExtreme(84));
  console.log('Extrêmes du clavier OK');
}

// Morceau : doublons, début et accords
{
  const { tidy, trimStart, findChords } = await import('../src/transcribe.js');
  const t = tidy([{ midi: 60, start: 1, end: 2 }, { midi: 60, start: 0, end: 1.5 }, { midi: 60, start: 1.03, end: 2.2 }]);
  assert.deepEqual(t.map((n) => [n.start, n.end]), [[0, 1], [1, 2.2]]);
  assert.deepEqual(trimStart([{ midi: 60, start: 3, end: 4 }, { midi: 62, start: 5, end: 6 }]).map((n) => [n.start, n.end]), [[0, 1], [2, 3]]);
  const chord = (pcs, start) => pcs.map((midi) => ({ midi, start, end: start + 1.9, velocity: 80 }));
  const song = [...chord([48, 60, 64, 67], 0), ...chord([43, 59, 62, 67], 2), ...chord([45, 60, 64, 69], 4)];
  const found = findChords(song, 6);
  assert.deepEqual(found.map((c) => c.name), ['Do', 'Sol', 'La m']);
  assert.ok(Math.abs(found[1].start - 2) <= 0.5 && Math.abs(found[2].start - 4) <= 0.5);
  const arpeggio = [48, 52, 55, 60, 48, 52, 55, 60].map((midi, i) => ({ midi, start: i * 0.25, end: i * 0.25 + 0.25 }));
  assert.deepEqual(findChords(arpeggio, 2).map((c) => c.name), ['Do']);
  assert.deepEqual(findChords([{ midi: 60, start: 0, end: 2 }], 2), []); // une note seule n'est pas un accord
  console.log('Morceau : doublons, début et accords OK');
}

// Apprentissage (NMF) : un accord est retrouvé grâce aux timbres appris
{
  const L = await import('../src/learn.js');
  const SRx = 48000, F = 8192, map = L.makeBandMap(SRx, F);
  const spec = (midi, amp = 1, seed = 0) => {
    const mag = new Float32Array(F / 2), f = 440 * 2 ** ((midi - 69) / 12);
    [1, 0.7, 0.5, 0.35, 0.25, 0.15].forEach((a, h) => {
      const b = Math.round((f * (h + 1) * Math.sqrt(1 + 0.0004 * (h + 1) ** 2)) / (SRx / F));
      if (b < mag.length) mag[b] += a * amp * (1 + 0.05 * Math.sin(seed + h));
    });
    return L.toBands(mag, map, new Float32Array(L.NB));
  };
  const LEARN_EVERY = 1; // toutes les touches apprises (le cas normal)
  const templates = [], refs = [];
  for (let k = 0; k < L.KEYS; k++) {
    const v = spec(L.FIRST + k);
    templates.push(k % LEARN_EVERY === 0 ? L.unit(v) : null); refs.push(L.sum(v));
  }
  const { W, R } = L.fillMissing(templates, refs);
  W.push(L.unit(new Float32Array(L.NB).fill(1)));               // bruit
  let ok = 0, tries = 0;
  for (const chord of [[48, 52, 55], [60, 64, 67], [72, 76, 79], [36, 43], [84, 88, 91]]) {
    const v = new Float32Array(L.NB);
    chord.forEach((m, i) => spec(m, 0.6, i + 1).forEach((x, j) => (v[j] += x)));
    const h = L.solve(v, W, new Float32Array(W.length).fill(0.01), 40);
    const top = [...h.slice(0, L.KEYS)].map((x, k) => [x / R[k], L.FIRST + k]).sort((a, b) => b[0] - a[0])
      .slice(0, chord.length).map((x) => x[1]).sort((a, b) => a - b);
    tries++; if (top.join() === chord.join()) ok++; else console.log("raté", chord.join(), "->", top.join());
  }
  assert.ok(ok >= 4, `accords retrouvés : ${ok}/${tries}`);
  // suivi : la touche s'allume puis s'éteint
  const notes = [], step = L.createTracker(R, () => 0.4), h = new Float32Array(L.KEYS);
  h[60 - L.FIRST] = R[60 - L.FIRST] * 0.8; step(h, 1, (n) => notes.push(n));
  h[60 - L.FIRST] = 0; step(h, 1.5, () => {});
  assert.equal(notes.length, 1); assert.equal(notes[0].midi, 60); assert.equal(notes[0].end, 1.5);
  console.log(`Apprentissage : ${ok}/${tries} accords retrouvés, suivi OK`);
}

// Moteur : spectre, choix des notes et raccord des fenêtres (réseau remplacé par un faux)
{
  const E = await import('../src/engine.js');
  const seg = new Float32Array(E.SEG);
  for (let i = 0; i < seg.length; i++) seg[i] = 0.1 * Math.sin((2 * Math.PI * 440 * i) / E.SR);
  const f = E.features(seg);
  assert.equal(f.length, E.T * E.MELS * E.CH);
  assert.ok(f.every(Number.isFinite));
  const row = Array.from({ length: E.MELS }, (_, m) => f[(300 * E.MELS + m) * E.CH]);
  const melOf = (hz) => 2595 * Math.log10(1 + hz / 700);
  const want = ((melOf(440) - melOf(30)) / (melOf(8000) - melOf(30))) * (E.MELS + 1) - 1;
  assert.ok(Math.abs(row.indexOf(Math.max(...row)) - want) <= 1, 'La4 dans la bonne bande');

  const n = 10, s = new Float32Array(n * n).fill(-1);
  s[1 * n + 4] = 3; s[2 * n + 8] = 2; s[4 * n + 6] = 1; s[8 * n + 8] = 5; // [2,8] chevauche deux meilleures notes
  assert.deepEqual(E.bestIntervals(s, n), [[1, 4], [4, 6], [8, 8]]);
  assert.deepEqual(E.bestIntervals(s, n, 5), [[8, 8]]);
  assert.equal(E.fine(0), 0);
  assert.ok(E.fine(3) > 0 && E.fine(-3) < 0 && E.fine(500) === 0.5);

  // Bruit pris pour un bloc de notes : retiré ; un vrai accord de dix notes reste.
  const chordOf = (k, len) => Array.from({ length: k }, (_, i) => [10 + i, 5, 5 + len]);
  assert.equal(E.dropWalls(chordOf(40, 400)).length, 0);
  assert.equal(E.dropWalls(chordOf(10, 400)).length, 10);
  const played = Array.from({ length: 50 }, (_, i) => [30, i * 10, i * 10 + 8]);
  assert.deepEqual(E.dropWalls([...chordOf(20, 400), ...played]), played);

  const levels = [...new Array(20).fill(0.001), ...new Array(80).fill(0.1)]; // 2 s de silence, puis la musique
  const heard = [{ midi: 60, start: 1 }, { midi: 62, start: 3 }];
  assert.deepEqual(E.dropQuiet(heard, levels), [heard[1]]);
  assert.equal(E.dropQuiet(heard, Array.from({ length: 100 }, (_, i) => 0.1 + (i % 10) * 0.02)).length, 2);
  assert.equal(E.dropQuiet(heard, new Array(100).fill(0.01)).length, 0); // souffle constant

  // Une note tenue de 11 s à 15 s : vue par deux fenêtres, elle ne doit sortir qu'une fois.
  let win = 0;
  const run = {
    net: async () => { win++; return new Float32Array(E.SYMS * E.T * E.D); },
    score: (() => { let call = 0; return async () => {
      const out = new Float32Array(E.BATCH * E.T * E.T).fill(-1);
      if (call++ % 11 === 0) { // touches 21 à 28 : la note est sur la première
        const at = (sec) => Math.round(((sec + 3 - 13 * (win - 1)) * E.SR) / 512);
        const a = Math.max(0, at(11)), b = Math.min(E.T - 1, at(15));
        if (b > a) out[a * E.T + b] = 50;
      }
      return out;
    }; })(),
    heads: async (a, b, k) => ({ vel: new Float32Array(k).fill(80), of: Float32Array.from({ length: k * 4 }, (_, i) => (i % 4 < 2 ? 0 : -1)) }),
  };
  const tr = E.createTranscriber(run);
  for (let i = 0; i < 20; i++) await tr.add(new Float32Array(E.SR).fill(i % 2 ? 0.1 : 0.2));
  const got = await tr.finish();
  assert.equal(got.length, 1);
  assert.ok(got[0].midi === 21 && Math.abs(got[0].start - 11) < 0.1 && Math.abs(got[0].end - 15) < 0.1, JSON.stringify(got));
  console.log('Moteur : spectre, choix des notes et raccord OK');
}
