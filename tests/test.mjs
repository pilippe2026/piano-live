import assert from 'node:assert/strict';
import { midiToName, midiToKey } from '../src/names.js';
import { parseMidi, writeMidi } from '../src/midi.js';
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
  const { tidy, findChords } = await import('../src/transcribe.js');
  const t = tidy([{ midi: 60, start: 1, end: 2 }, { midi: 60, start: 0, end: 1.5 }, { midi: 60, start: 1.03, end: 2.2 }]);
  assert.deepEqual(t.map((n) => [n.start, n.end]), [[0, 1], [1, 2.2]]);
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

// Écoute au micro : le morceau et son enregistrement commencent au même endroit
{
  const { trimTake } = await import('../src/transcribe.js');
  const { SR } = await import('../src/engine.js');
  const sound = Array.from({ length: 10 }, (_, i) => new Int16Array(SR).fill(i * 100)); // 10 s, une valeur par seconde
  const take = trimTake({ notes: [{ midi: 60, start: 3.15, end: 4 }, { midi: 62, start: 5, end: 6 }], sound });
  assert.ok(Math.abs(take.notes[0].start - 0.15) < 1e-3 && Math.abs(take.notes[1].start - 2) < 1e-3);
  const file = new DataView(await take.sound.arrayBuffer());
  assert.equal(file.getUint32(40, true), file.byteLength - 44);
  assert.ok(Math.abs((file.byteLength - 44) / 2 / SR - 5) < 1e-3, 'de 3 s à 8 s');
  assert.equal(file.getInt16(44 + 2 * SR, true) / file.getInt16(44, true), 4 / 3);
  assert.equal(trimTake({ notes: [], sound }).sound, null);
  console.log('Écoute au micro : coupe du morceau et du son OK');
}

// Son du piano : chaque touche a son enregistrement, à un demi-ton près
{
  const { pick } = await import('../src/sound.js');
  const { existsSync } = await import('node:fs');
  for (let m = FIRST; m <= LAST; m++) for (const v of [1, 40, 64, 127]) {
    const p = pick(m, v);
    assert.ok(existsSync(new URL(`../vendor/piano/${p.key}.mp3`, import.meta.url)), p.key);
    assert.ok(Math.abs(Math.log2(p.rate) * 12) <= 1.001);
  }
  assert.equal(pick(69, 88).rate, 1);
  assert.ok(pick(60, 30).gain < pick(60, 60).gain);
  console.log('Son du piano OK');
}

// Export MIDI : relu, le fichier redonne les mêmes notes, même répétées sans silence
{
  const notes = [{ midi: 60, start: 0.15, end: 1, velocity: 77.4 }, { midi: 60, start: 1, end: 1.5, velocity: 40 },
    { midi: 21, start: 200, end: 230.25, velocity: 127 }, { midi: 108, start: 200, end: 201, velocity: 0.2 }];
  const back = parseMidi(writeMidi(notes, 'Été à la mer').buffer);
  const key = (n) => [n.midi, n.start.toFixed(2), n.end.toFixed(2), Math.max(1, Math.round(n.velocity))].join();
  assert.deepEqual(back.map(key).sort(), notes.map(key).sort());
  console.log('Export MIDI OK');
}
