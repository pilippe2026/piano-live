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

// Sons : pour chaque son, chaque note a son enregistrement, à un demi-ton près
{
  const { pick, strum, enliven, letRing, SOUNDS } = await import('../src/sound.js');
  const { existsSync } = await import('node:fs');
  for (const sound of [...SOUNDS.piano, ...SOUNDS.guitar]) for (let m = sound.low; m <= sound.high; m++) for (const v of [1, 40, 64, 127]) {
    const p = pick(m, v, sound);
    assert.ok(existsSync(new URL(`../vendor/${p.key}.mp3`, import.meta.url)), p.key);
    assert.ok(Math.abs(Math.log2(p.rate) * 12) <= 1.001);
  }
  assert.equal(pick(69, 88).rate, 1);
  assert.equal(new Set([25, 45, 62, 85, 115].map((v) => pick(60, v).key)).size, 5); // cinq nuances de piano
  assert.ok(pick(60, 55).gain < pick(60, 62).gain);
  assert.ok(pick(60, 30, SOUNDS.piano[2]).cut < pick(60, 50, SOUNDS.piano[2]).cut); // plus doux, donc moins brillant
  for (let m = 21; m < 89; m += 3) assert.ok(existsSync(new URL(`../vendor/piano/r${m}.mp3`, import.meta.url)));
  // Toutes les notes à la même force : la mélodie ressort. Un vrai jeu n'est pas touché.
  const flat = Array.from({ length: 12 }, (_, i) => ({ midi: 48 + (i % 3) * 12, start: Math.floor(i / 3), end: Math.floor(i / 3) + 0.9, velocity: 80 }));
  const alive = enliven(flat);
  assert.ok(alive.every((n, i) => n.start === flat[i].start && (i % 3 ? true : alive[i + 2].velocity > n.velocity)));
  const played = flat.map((n, i) => ({ ...n, velocity: 50 + i }));
  assert.equal(enliven(played), played);
  // Une corde pincée résonne jusqu'à la note suivante de la même corde
  assert.deepEqual(letRing([{ string: 1, fret: 0, start: 0, end: 0.5 }, { string: 2, fret: 2, start: 0.5, end: 1 }, { string: 1, fret: 3, start: 1, end: 2 }]).map((n) => n.ring), [1, 1.35, 2.35]);
  const chord = [0, 2, 3].map((string) => ({ string, start: 1 }));
  assert.deepEqual(strum([...chord, { string: 1, start: 1.5 }]).map((n) => Math.round((n.delay || 0) * 1000)), [0, 13, 26, 0]);
  console.log('Sons des instruments OK');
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

// Pédale : le son dure jusqu'à ce qu'elle se lève, ou que la même touche soit rejouée. La batterie (canal 10) est ignorée.
{
  const track = [0, 0xb0, 64, 127, 0, 0x90, 60, 80, 0, 0x90, 64, 80, 0, 0x99, 38, 100, 96, 0x80, 60, 0, 0, 0x80, 64, 0, 0, 0x89, 38, 0,
    96, 0x90, 60, 80, 96, 0x80, 60, 0, 96, 0xb0, 64, 0, 0, 0xff, 0x2f, 0];
  const file = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length, ...track]);
  assert.deepEqual(parseMidi(file.buffer).map((n) => [n.midi, n.start, n.end, n.ring]), [[60, 0, 0.5, 1], [64, 0, 0.5, 2], [60, 1, 1.5, 2]]);
  console.log('Pédale OK');
}

// Fichier MIDI avec un message système avant la première note : le temps ne doit pas être décalé
{
  const track = [0, 0xf0, 3, 0x43, 0x10, 0xf7, 0, 0x90, 60, 80, 0x83, 0x60, 0x80, 60, 0, 0, 0xff, 0x2f, 0];
  const file = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length, ...track]);
  assert.deepEqual(parseMidi(file.buffer).map((n) => [n.midi, n.start, n.end]), [[60, 0, 0.5]]);
}

// Partition : temps, mesures, mains, tonalité et durées
{
  const { buildScore, spell, findKey } = await import('../src/score.js');
  const { clusters, trackBeats } = await import('../src/rhythm.js');
  assert.deepEqual(spell(66, 1), { step: 'F', alter: 1, octave: 4 });
  assert.deepEqual(spell(70, -1), { step: 'B', alter: -1, octave: 4 });
  assert.deepEqual(spell(71, -6), { step: 'C', alter: -1, octave: 5 });
  assert.deepEqual(spell(60, 7), { step: 'B', alter: 1, octave: 3 });
  // Valse en sol : basse, accord, accord ; mélodie en noires et croches ; jeu un peu irrégulier.
  let seed = 7; const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.03;
  const notes = [], beat = 0.5, add = (midi, at, len, velocity = 70) => {
    const start = 1 + at * beat + jitter(); notes.push({ midi, start, end: start + len * beat * 0.95, velocity });
  };
  const bars = [[43, [59, 62], [74, 71, 74, 79]], [50, [57, 60], [78, 76, 74, 72]], [43, [59, 62], [71, 72, 74, 71]], [38, [54, 60], [69, 71, 72, 69]]];
  for (let r = 0; r < 4; r++) bars.forEach(([bass, chord, tune], i) => {
    const at = (r * 4 + i) * 3;
    add(bass, at, 1, 85); for (const b of [1, 2]) for (const m of chord) add(m, at + b, 0.8, 50);
    add(tune[0], at, 1, 90); add(tune[1], at + 1, 0.5, 80); add(tune[2], at + 1.5, 0.5, 80); add(tune[3], at + 2, 1, 80);
  });
  notes.sort((a, b) => a.start - b.start);
  const beats = trackBeats(clusters(notes));
  const steps = beats.slice(1).map((b, i) => b - beats[i]);
  assert.ok(steps.every((s) => Math.abs(s - beat) < 0.06), 'un temps toutes les 0,5 s');
  assert.equal(findKey(notes), 1);
  const s = buildScore(notes, { title: 'Valse <1> & "2"' });
  assert.equal(s.meter, '3/4');
  assert.ok(Math.abs(s.bpm - 120) <= 3);
  assert.equal(s.bars, 16);
  assert.ok(s.xml.includes('Valse &#60;1&#62; &#38; &#34;2&#34;'));
  assert.ok(!/undefined|NaN/.test(s.xml));
  const first = s.xml.match(/<measure number="1">.*?<\/measure>/)[0];
  const staff = (n) => [...first.matchAll(/<note>.*?<\/note>/g)].map((m) => m[0]).filter((x) => x.includes(`<staff>${n}</staff>`));
  assert.deepEqual(staff(1).map((x) => x.match(/<type>(.*?)</)[1]), ['quarter', 'eighth', 'eighth', 'quarter']);
  assert.equal(staff(2).filter((x) => !x.includes('<chord/>')).length, 3);
  // Quels que soient les réglages, chaque portée remplit exactement sa mesure.
  for (const meter of ['auto', '2/4', '3/4', '4/4', '6/8', '9/8']) for (const speed of [0.5, 1, 2]) for (const shift of [0, 1, 2]) {
    const { xml } = buildScore(notes, { meter, speed, shift });
    assert.ok(!/undefined|NaN/.test(xml));
    for (const m of xml.match(/<measure[\s\S]*?<\/measure>/g)) {
      const [, right, size, left] = m.match(/([\s\S]*)<backup><duration>(\d+)<\/duration><\/backup>([\s\S]*)/);
      for (const part of [right, left]) {
        const sum = [...part.matchAll(/<note>(<chord\/>)?.*?<duration>(\d+)/g)].reduce((t, x) => t + (x[1] ? 0 : Number(x[2])), 0);
        assert.equal(sum, Number(size), `${meter} ${speed} ${shift}`);
      }
    }
  }
  buildScore([{ midi: 60, start: 0, end: 1, velocity: 60 }]); // une seule note suffit
  console.log('Partition : temps, mesures, mains et tonalité OK');
}

// --- Version : la même à l'accueil et dans le cache, et tout le code est mis en cache ---
{
  const { readFileSync, readdirSync } = await import('node:fs');
  const { VERSION } = await import('../src/version.js');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.equal(sw.match(/piano-live-v([\d.]+)/)[1], VERSION, 'src/version.js et sw.js : même version');
  for (const f of readdirSync(new URL('../src/', import.meta.url))) assert.ok(sw.includes(`./src/${f}`), `${f} absent du cache`);
  console.log(`Version ${VERSION} : cohérente`);
  // Chaque univers a ses couleurs dans index.html, et son code marche hors ligne
  const { WORLDS } = await import('../src/worlds.js');
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const w of WORLDS.slice(1)) assert.ok(page.includes(`:root[data-world="${w.id}"]`), w.id);
  for (const w of WORLDS) assert.ok(page.includes(`[data-id="${w.id}"]`), w.id);
  assert.ok(sw.includes('./src/worlds.js'));
}
// --- Dossiers et recherche ---
{
  const { foldersOf, matches, sameName } = await import('../src/folders.js');
  assert.ok(matches('Prélude à l’après-midi', "apres-midi prelude"));
  assert.ok(matches('Chœur des esclaves', 'choeur') && matches('Tout', ''));
  assert.ok(!matches('Clair de lune', 'lune soleil'));
  assert.ok(sameName('Été', 'ete'));
  assert.deepEqual(foldersOf([{ folder: 'Noël' }, { folder: 'Bach' }, { folder: 'Noël' }, { folder: '' }, {}], ['Écoles', 'Bach']),
    [{ name: 'Bach', count: 1 }, { name: 'Écoles', count: 0 }, { name: 'Noël', count: 2 }]);
  console.log('Dossiers et recherche : corrects');
}

// Guitare : doigtés connus, notes toujours jouables, son et tablature écrite
{
  const { arrange, OPEN } = await import('../src/tab.js');
  const { buildScore } = await import('../src/score.js');
  const strum = (midis, start) => midis.map((midi, i) => ({ midi, start: start + i * 0.01, end: start + 0.9, velocity: 80 }));
  const shape = (midis) => { const s = Array(6).fill('x'); for (const n of arrange(strum(midis, 0))) s[n.string] = n.fret; return s.join(''); };
  assert.equal(shape([43, 47, 50, 55, 59, 67]), '320003'); // Sol
  assert.equal(shape([48, 52, 55, 60, 64]), 'x32010');     // Do
  assert.equal(shape([41, 48, 53, 57, 60, 65]), '133211'); // Fa, avec barré
  // Morceau quelconque, même hors de l'étendue : une note par corde à la fois, cases existantes, main raisonnable
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const any = Array.from({ length: 900 }, (_, i) => ({ midi: 21 + Math.floor(rnd() * 88), start: Math.floor(i / 3) * 0.3, end: Math.floor(i / 3) * 0.3 + rnd() * 2 + 0.1, velocity: 40 + rnd() * 80 }));
  const tab = arrange(any);
  for (const n of tab) assert.ok(n.fret >= 0 && n.fret <= 24 && OPEN[n.string] + n.fret === n.midi && n.end > n.start);
  for (let s = 0; s < 6; s++) tab.filter((n) => n.string === s).forEach((n, i, a) => assert.ok(!i || a[i - 1].end <= n.start + 1e-9));
  assert.deepEqual(arrange([]), []);
  const { xml } = buildScore([...strum([43, 47, 50, 55, 59, 67], 0), ...strum([48, 52, 55, 60, 64], 1), ...strum([43, 47, 50, 55, 59, 67], 2)], { guitar: true });
  assert.ok(xml.includes('<sign>TAB</sign>') && xml.includes('<string>6</string><fret>3</fret>') && !/undefined|NaN/.test(xml));
  buildScore(any, { guitar: true });
  console.log('Guitare : doigtés, son et tablature OK');
}

// Apprentissage : mains, passages, et écoute qui attend la bonne note
{
  const { handsOf, passagesOf, faster } = await import('../src/practice.js');
  const { toSteps, createFollower } = await import('../src/follow.js');
  const song = [];
  for (let i = 0; i < 80; i++) {
    song.push({ midi: 72 + (i % 5), start: i * 0.5, end: i * 0.5 + 0.4 });
    if (i % 2 === 0) song.push({ midi: 43 + (i % 3), start: i * 0.5 + 0.01, end: i * 0.5 + 0.9 });
  }
  const { right, left } = handsOf(song);
  assert.ok(song.every((n) => (n.midi > 60 ? right : left).has(n)) && right.size === 80 && left.size === 40);
  for (const size of [5, 10, 20]) {
    const p = passagesOf(song, 40, size);
    assert.ok(p[0].from === 0 && p[p.length - 1].to === 40 && p.every((x, i) => x.to - x.from <= size * 1.5 && (!i || p[i - 1].to === x.from)));
  }
  assert.equal(passagesOf([{ midi: 60, start: 0, end: 1 }, { midi: 60, start: 90, end: 91 }], 91, 5).length, 2); // long silence
  assert.deepEqual(passagesOf([], 0, 5), []);
  assert.deepEqual([faster(0.5), faster(0.95), faster(1)], [0.6, 1, 1]);

  const steps = toSteps([[60, 0], [64, 0.01], [67, 0.02], [72, 1], [72, 2], [74, 3], [76, 4]].map(([midi, start]) => ({ midi, start })));
  assert.deepEqual(steps.map((s) => s.keys), [[60, 64, 67], [72], [72], [74], [76]]);
  let t = 0;
  const quiet = (f, n = 5) => { for (let i = 0; i < n; i++) f.hear(new Float32Array(88), t += 0.032); };
  const play = (f, ...keys) => { const p = new Float32Array(88); for (const k of keys) p[k - 21] = 0.8; f.hear(p, t += 0.032); quiet(f); };
  const f = createFollower(steps);
  play(f, 61, 65); assert.equal(f.index, 0);             // fausses notes
  play(f, 60); assert.deepEqual([...f.found], [60]);     // accord joué note par note
  play(f, 64); play(f, 67); assert.equal(f.index, 1);
  play(f, 72); quiet(f, 40); assert.equal(f.index, 2);   // une note répétée doit être rejouée
  play(f, 72); assert.equal(f.index, 3);
  play(f, 76); assert.equal(f.index, 3);                 // note sautée : l'app attend
  play(f, 74); play(f, 76); assert.ok(f.done && f.missed === 0);
  const g = createFollower(steps, 1);                    // note jouée mais pas entendue : rattrapée par les deux suivantes
  play(g, 74); assert.equal(g.index, 1);
  const h = createFollower([{ start: 0, keys: [60] }, { start: 1, keys: [62] }, { start: 2, keys: [64] }, { start: 3, keys: [65] }]);
  play(h, 62); play(h, 64); assert.ok(h.index === 3 && h.missed === 1);
  h.skip(t); assert.ok(h.done && h.missed === 2);
  console.log('Apprentissage : mains, passages et écoute OK');
}
