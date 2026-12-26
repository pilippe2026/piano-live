import assert from 'node:assert/strict';
import { midiToName, midiToKey } from '../src/names.js';
import { parseMidi } from '../src/midi.js';
import { keyGeometry, isBlack, viewFor, FULL_VIEW, FIRST, LAST } from '../src/piano.js';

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

// En direct : spectre, suivi des touches et découpage du son (réseau remplacé par un faux)
{
  const L = await import('../src/live-engine.js');
  const { MELS } = await import('../src/engine.js');
  const tone = Float32Array.from({ length: 2048 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / L.RATE));
  const out = new Float32Array(MELS);
  L.melFrame(tone, 1, out);
  const melOf = (hz) => 2595 * Math.log10(1 + hz / 700);
  const want = ((melOf(440) - melOf(30)) / (melOf(8000) - melOf(30))) * (MELS + 1) - 1;
  assert.ok(Math.abs(out.indexOf(Math.max(...out)) - want) <= 1, 'La4 dans la bonne bande');

  const step = L.createKeys(), seen = [], row = (v) => { const r = new Float32Array(88); r[39] = v; return r; }; // Do4
  // attaque, tenue, attaque répétée, relâchement
  [[0.9, 0.9], [0.8, 0.9], [0, 0.9], [0.9, 0.9], [0, 0.1]].forEach(([o, f], t) =>
    step(row(o), row(f), t, 0.3, true, (e) => seen.push([e.midi, e.on, e.t])));
  assert.deepEqual(seen, [[60, true, 0], [60, false, 3], [60, true, 3], [60, false, 4]]);
  step(row(0.9), row(0.9), 5, 0.3, false, () => assert.fail('note dans le silence'));
  assert.ok(L.onsetThreshold(0) > L.onsetThreshold(1) && L.onsetThreshold(1) > 0);

  // Le résultat ne dépend pas de la taille des blocs reçus, et l'attente reste courte.
  const sound = Float32Array.from({ length: L.RATE * 2 }, (_, i) => (i < L.RATE ? 0.0005 : 0.2) * Math.sin(i * 0.17));
  const play = async (block) => {
    let n = 0; const found = [];
    const live = L.createLive(async (x) => {
      assert.equal(x.length, L.INPUT);
      const on = n++ >= 31 ? 0.9 : 0;        // image 31 = 1 s
      return { onsets: row(on), frames: row(on) };
    });
    for (let i = 0; i < sound.length; i += block) {
      for (const e of await live.add(sound.slice(i, i + block))) found.push({ ...e, late: (i + block) / L.RATE - e.t });
    }
    return found;
  };
  const a = await play(1024), b = await play(777);
  assert.deepEqual(a.map((e) => [e.midi, e.on, e.t]), b.map((e) => [e.midi, e.on, e.t]));
  assert.equal(a.length, 1);
  assert.ok(Math.abs(a[0].t - 1) < 0.04 && a[0].late < 0.25);
  console.log(`En direct : spectre, touches et retard (${a[0].late.toFixed(2)} s) OK`);
}
