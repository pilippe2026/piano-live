// Notes jouées -> partition au format MusicXML : mesures, tonalité, rythme écrit, sur deux portées :
// les deux mains au piano ; la portée et la tablature à la guitare.
import { clusters, trackBeats, findMeter } from './rhythm.js';
import { arrange } from './tab.js';

const Q = 24;                    // tics par noire : divisible en quadruples croches, triolets et sextolets
export const METERS = {
  '2/4': { beats: 2, beat: Q }, '3/4': { beats: 3, beat: Q }, '4/4': { beats: 4, beat: Q },
  '6/8': { beats: 2, beat: Q * 1.5 }, '9/8': { beats: 3, beat: Q * 1.5 },
};

// ---------- Tonalité et orthographe ----------
// Poids de chaque degré, mesurés sur un grand corpus (Albrecht et Shanahan, 2013).
const MAJOR = [0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.08, 0.008, 0.081];
const MINOR = [0.22, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052];
const norm = (v) => {
  const m = v.reduce((a, x) => a + x, 0) / 12, d = Math.hypot(...v.map((x) => x - m)) || 1;
  return v.map((x) => (x - m) / d);
};

// Armure : nombre de dièses (positif) ou de bémols (négatif).
export function findKey(notes) {
  const pcs = new Array(12).fill(0);
  for (const n of notes) pcs[n.midi % 12] += Math.min(1, n.end - n.start) + 0.3;
  const h = norm(pcs);
  let top = -Infinity, fifths = 0;
  [[norm(MAJOR), 0], [norm(MINOR), -3]].forEach(([profile, offset]) => {
    for (let tonic = 0; tonic < 12; tonic++) {
      let r = 0;
      for (let i = 0; i < 12; i++) r += h[(i + tonic) % 12] * profile[i];
      if (r > top) { top = r; fifths = ((((tonic * 7) % 12) + offset + 17) % 12) - 5; } // de -5 à 6
    }
  });
  return fifths;
}

// Nom écrit d'une touche dans cette armure : { step, alter, octave }.
export function spell(midi, key) {
  let f = ((midi % 12) * 7) % 12;               // place sur le cycle des quintes, do = 0
  while (f < key - 3) f += 12;
  while (f > key + 8) f -= 12;
  const step = 'FCGDAEB'[(((f + 1) % 7) + 7) % 7], alter = Math.floor((f + 1) / 7);
  return { step, alter, octave: Math.floor((midi - alter) / 12) - 1 };
}

// ---------- Rythme ----------
// Écart moyen des attaques à une division régulière du temps (0 = parfaitement dessus).
function misfit(events, parts, length) {
  let s = 0;
  for (const e of events) s += Math.min(1, (Math.abs(e.x * parts - Math.round(e.x * parts)) / parts) * length / 0.05) ** 2;
  return s;
}
function hits(events, parts) { return events.length - new Set(events.map((e) => Math.round(e.x * parts))).size; }

// Place chaque attaque sur la division la plus simple qui convient. Renvoie [{ tick, end, midi }].
function quantize(cl, beats, compound) {
  const B = compound ? Q * 1.5 : Q;
  const grids = compound ? [[1, 0], [3, 0.2], [6, 0.8], [12, 2.6]] : [[1, 0], [2, 0.2], [4, 0.7], [3, 0.9], [8, 2.6], [6, 2.4]];
  const inBeat = beats.map(() => []);
  let b = 0;
  for (const c of cl) {
    while (b + 2 < beats.length && beats[b + 1] <= c.t) b++;
    inBeat[b].push({ c, x: Math.max(0, (c.t - beats[b]) / (beats[b + 1] - beats[b])) });
  }
  const placed = [];
  inBeat.forEach((events, i) => {
    if (!events.length) return;
    const length = beats[i + 1] - beats[i];
    let top = null;
    for (const [parts, cost] of grids) {
      const alone = parts === 3 && !compound && events.filter((e) => e.x > 0.1 && e.x < 0.9).length < 2 ? 0.8 : 0; // un triolet se joue à plusieurs
      const v = cost + alone + misfit(events, parts, length) + 1.5 * hits(events, parts);
      if (!top || v < top.v) top = { v, parts };
    }
    for (const e of events) placed.push({ tick: i * B + Math.round(e.x * top.parts) * (B / top.parts), notes: e.c.notes });
  });
  const tickAt = (t) => {
    let i = 0;
    while (i + 2 < beats.length && beats[i + 1] <= t) i++;
    return (i + (t - beats[i]) / (beats[i + 1] - beats[i])) * B;
  };
  const out = new Map();                         // une seule note par touche et par instant
  for (const p of placed) for (const n of p.notes) {
    const id = `${p.tick}/${n.midi}`, end = tickAt(n.end);
    if (!out.has(id) || out.get(id).end < end) out.set(id, { tick: p.tick, midi: n.midi, end, string: n.string, fret: n.fret });
  }
  return [...out.values()].sort((x, y) => x.tick - y.tick || x.midi - y.midi);
}

// ---------- Deux mains ----------
// Cherche, attaque par attaque, la séparation qui garde chaque main dans son étendue sans sauts inutiles.
export function splitHands(notes) {
  const groups = [];
  for (const n of notes) {
    const g = groups[groups.length - 1];
    if (g && g.tick === n.tick) g.notes.push(n); else groups.push({ tick: n.tick, notes: [n] });
  }
  const LOW = 43, SPLITS = 36;                   // séparations essayées : de sol2 à fa#5
  let best = new Float32Array(SPLITS);
  const back = [];
  for (const g of groups) {
    const next = new Float32Array(SPLITS), from = new Uint8Array(SPLITS);
    for (let s = 0; s < SPLITS; s++) {
      const at = LOW + s, left = [], right = [];
      for (const n of g.notes) (n.midi < at ? left : right).push(n.midi);
      const span = (v) => Math.max(0, v[v.length - 1] - v[0] - 12) * 1.5 + Math.max(0, v.length - 5) * 3 || 0;
      const close = Math.max(0, 4 - Math.min(...g.notes.map((n) => Math.abs(n.midi + 0.5 - at)))) * 0.25; // coupe au milieu d'un groupe
      let q = s, top = Infinity;
      for (let p = 0; p < SPLITS; p++) { const v = best[p] + Math.abs(p - s) * 0.35; if (v < top) { top = v; q = p; } }
      next[s] = top + span(left) + span(right) + close + Math.abs(at - 60) * 0.06;
      from[s] = q;
    }
    best = next; back.push(from);
  }
  let s = best.indexOf(Math.min(...best));
  const hands = [[], []];                        // [main droite, main gauche]
  for (let i = groups.length - 1; i >= 0; i--) {
    for (const n of groups[i].notes) hands[n.midi < LOW + s ? 1 : 0].push(n);
    s = back[i][s];
  }
  return hands.map((h) => h.sort((x, y) => x.tick - y.tick || x.midi - y.midi));
}

// Guitare : deux attaques ramenées au même instant peuvent tomber sur la même corde ; on cherche alors un autre doigté.
function oneNotePerString(notes) {
  const groups = new Map();
  for (const n of notes) groups.set(n.tick, [...(groups.get(n.tick) || []), n]);
  return [...groups.values()].flatMap((g) => (new Set(g.map((n) => n.string)).size === g.length ? g
    : arrange(g.map((n) => ({ ...n, stop: n.end, start: 0, end: 1 }))).map((n) => ({ ...n, end: n.stop })).sort((x, y) => x.midi - y.midi)));
}

// Une main -> suite d'accords { tick, dur, midis }, sans silences minuscules.
function chain(notes, B) {
  const out = [];
  for (const n of notes) {
    const g = out[out.length - 1];
    if (g && g.tick === n.tick) { g.midis.push(n.midi); g.at.push(n); g.end = Math.max(g.end, n.end); }
    else out.push({ tick: n.tick, end: n.end, midis: [n.midi], at: [n] });
  }
  out.forEach((g, i) => {
    const next = out[i + 1] ? out[i + 1].tick : Infinity;
    const stop = Math.max(g.tick + 1, g.end - B * 0.3);
    let end = Math.ceil(stop / B) * B;           // la note va jusqu'au temps suivant…
    if (next - end < B) end = next;              // …ou jusqu'à la prochaine
    g.dur = Math.min(end, next) - g.tick;
  });
  return out;
}

// ---------- MusicXML ----------
const TYPES = { 96: ['whole', 0], 72: ['half', 1], 48: ['half', 0], 36: ['quarter', 1], 24: ['quarter', 0], 18: ['eighth', 1],
  12: ['eighth', 0], 9: ['16th', 1], 6: ['16th', 0], 3: ['32nd', 0] };
const TRIPLET = { 16: ['quarter', 0], 8: ['eighth', 0], 4: ['16th', 0] };
const FLAGS = { eighth: 1, '16th': 2, '32nd': 3 };
const SIGNS = { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' };
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u001f]/g, ' ');

// Découpe [a, b[ (tics dans la mesure) en valeurs écrites, sans cacher les temps.
function pieces(a, b, B, triplet) {
  const out = [];
  while (a < b) {
    const start = a % B, left = b - a;
    let d;
    if (!start && left >= B) {
      const whole = B === Q ? [96, 72, 48, 24] : [72, 36];
      d = left === 36 && B === Q ? 36 : whole.find((v) => v <= left);
    } else {
      const room = Math.min(left, B - start);
      if (triplet(Math.floor(a / B))) d = [16, 8, 4].find((v) => v <= room);
      else d = TYPES[room] ? room : [24, 12, 6, 3].find((v) => v <= room);
    }
    if (!d) d = b - a;                           // ne doit pas arriver ; évite une boucle sans fin
    out.push([a, d]); a += d;
  }
  return out;
}

// tab : écrit les cordes et les cases
function staffMeasure(list, start, size, B, staff, key, tab = false) {
  const end = start + size, voice = staff === 1 ? 1 : 5;
  const items = [];
  let at = 0;
  const rest = (to) => { if (to > at) items.push({ a: at, b: to, midis: null }); };
  for (const g of list) {
    if (g.tick >= end || g.tick + g.dur <= start) continue;
    const a = Math.max(0, g.tick - start), b = Math.min(size, g.tick + g.dur - start);
    rest(a);
    items.push({ a, b, midis: g.midis, at: g.at, tieIn: g.tick < start, tieOut: g.tick + g.dur > end });
    at = b;
  }
  if (!items.length) return `<note><rest measure="yes"/><duration>${size}</duration><voice>${voice}</voice><staff>${staff}</staff></note>`;
  rest(size);
  const ternary = new Set();                     // temps en triolets
  if (B === Q) for (const i of items) for (const x of [i.a, i.b]) if (x % 3) ternary.add(Math.floor(x / B));
  const seq = [];
  for (const i of items) {
    const parts = pieces(i.a, i.b, B, (b) => ternary.has(b));
    parts.forEach(([a, d], k) => seq.push({ a, d, midis: i.midis, at: i.at,
      tieIn: !!i.midis && (k > 0 || i.tieIn), tieOut: !!i.midis && (k < parts.length - 1 || i.tieOut) }));
  }
  for (const s of seq) {
    s.beat = Math.floor(s.a / B);
    s.triplet = ternary.has(s.beat) && s.d < B;
    [s.type, s.dot] = (s.triplet ? TRIPLET : TYPES)[s.d] || ['quarter', 0];
    s.flags = s.midis ? FLAGS[s.type] || 0 : 0;
  }
  const same = (x, y) => x && y && x.beat === y.beat;
  const state = new Map();                       // altérations déjà écrites dans la mesure
  return seq.map((s, i) => {
    const prev = same(seq[i - 1], s) ? seq[i - 1] : null, next = same(seq[i + 1], s) ? seq[i + 1] : null;
    let beams = '';
    for (let l = 1; l <= s.flags; l++) {
      const before = (prev?.flags || 0) >= l, after = (next?.flags || 0) >= l;
      const kind = before && after ? 'continue' : before ? 'end' : after ? 'begin'
        : l === 1 ? '' : (prev?.flags ? 'backward hook' : next?.flags ? 'forward hook' : '');
      if (kind) beams += `<beam number="${l}">${kind}</beam>`;
    }
    const tuplet = s.triplet
      ? (prev?.triplet ? '' : '<tuplet type="start" bracket="yes"/>') + (next?.triplet ? '' : '<tuplet type="stop"/>') : '';
    const tail = `<voice>${voice}</voice><type>${s.type}</type>${'<dot/>'.repeat(s.dot)}`;
    const time = s.triplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '';
    if (!s.midis) {
      return `<note><rest/><duration>${s.d}</duration>${tail}${time}<staff>${staff}</staff>${tuplet && `<notations>${tuplet}</notations>`}</note>`;
    }
    return s.midis.map((midi, k) => {
      const { step, alter, octave } = spell(midi, key), id = step + octave;
      let sign = '';
      if (!s.tieIn) {
        const inKey = key > 0 ? ('FCGDAEB'.indexOf(step) < key ? 1 : 0) : ('BEADGCF'.indexOf(step) < -key ? -1 : 0);
        if ((state.get(id) ?? inKey) !== alter) { sign = `<accidental>${SIGNS[alter]}</accidental>`; state.set(id, alter); }
      }
      const ties = (s.tieIn ? '<tie type="stop"/>' : '') + (s.tieOut ? '<tie type="start"/>' : '');
      const place = tab ? `<technical><string>${6 - s.at[k].string}</string><fret>${s.at[k].fret}</fret></technical>` : '';
      const marks = ties.replace(/<tie /g, '<tied ') + (k ? '' : tuplet) + place;
      return `<note>${k ? '<chord/>' : ''}<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`
        + `<duration>${s.d}</duration>${ties}${tail}`.replace(/(<type>[^<]*<\/type>(?:<dot\/>)?)/, `$1${sign}`)
        + `${time}<staff>${staff}</staff>${k ? '' : beams}${marks && `<notations>${marks}</notations>`}</note>`;
    }).join('');
  }).join('');
}

const TUNING = `<staff-details number="2"><staff-lines>6</staff-lines>${['E2', 'A2', 'D3', 'G3', 'B3', 'E4'].map((n, i) =>
  `<staff-tuning line="${i + 1}"><tuning-step>${n[0]}</tuning-step><tuning-octave>${n[1]}</tuning-octave></staff-tuning>`).join('')}</staff-details>`;

// Partition complète. Réglages : meter ('auto' ou une clé de METERS), speed (0.5, 1 ou 2 : temps plus
// longs, tels quels ou plus courts), shift (décale le premier temps de la mesure), guitar (portée et tablature).
export function buildScore(notes, { title = '', meter = 'auto', speed = 1, shift = 0, guitar = false } = {}) {
  if (guitar) notes = arrange(notes);
  const cl = clusters(notes);
  let beats = trackBeats(cl);
  if (beats.length < 2) beats = [cl[0].t, cl[0].t + 0.6];
  if (speed === 2) beats = beats.flatMap((b, i) => (i + 1 < beats.length ? [b, (b + beats[i + 1]) / 2] : [b]));
  const last = cl[cl.length - 1].t;
  const extend = () => { const n = beats.length; beats.push(2 * beats[n - 1] - beats[n - 2]); };
  if (speed === 0.5) { if (beats.length % 2 === 0) extend(); beats = beats.filter((_, i) => i % 2 === 0); }
  while (beats[beats.length - 1] <= last + 0.05) extend();
  extend();

  let name = meter;
  if (!METERS[name]) {
    // Temps divisés en trois presque partout : mesure à 6/8 ou 9/8.
    let three = 0, two = 0;
    for (let i = 0; i + 1 < beats.length; i++) {
      const T = beats[i + 1] - beats[i];
      const inside = cl.map((c) => ({ x: (c.t - beats[i]) / T })).filter((e) => e.x > 0.1 && e.x < 0.9);
      if (inside.length) { if (misfit(inside, 3, T) < misfit(inside, 4, T)) three++; else two++; }
    }
    const m = findMeter(notes, beats);
    name = three > 2 * two ? (m.beats === 3 ? '9/8' : '6/8') : `${m.beats}/4`;
  }
  const { beats: count, beat: B } = METERS[name];
  const { downs } = findMeter(notes, beats, [count]);
  const placed = quantize(cl, beats, B !== Q);
  const line = guitar && chain(oneNotePerString(placed), B);
  const hands = guitar ? [line, line] : splitHands(placed).map((h) => chain(h, B));
  const key = findKey(notes.filter((n) => n.start < cl[0].t + 60)); // l'armure est celle du début, avant les modulations
  const size = count * B;
  const from = Math.floor(Math.min(...placed.map((n) => n.tick)) / B) * B; // pas de temps vides au début
  const stop = Math.max(...hands.flat().map((g) => g.tick + g.dur));
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).sort((x, y) => x - y);
  const bpm = Math.round(60 / gaps[gaps.length >> 1]);
  const unit = B === Q ? '<beat-unit>quarter</beat-unit>' : '<beat-unit>quarter</beat-unit><beat-unit-dot/>';

  // Débuts de mesure, en tics, de la première note à la fin.
  const lines = downs.map((d) => (d + (shift % count)) * B);
  while (lines[0] > from) lines.unshift(lines[0] - size);
  while (lines.length > 1 && lines[1] <= from) lines.shift();
  while (lines[lines.length - 1] < stop) lines.push(lines[lines.length - 1] + size);
  const lead = from > lines[0];                  // levée : la première mesure est incomplète
  lines[0] = from;
  const [, low] = name.split('/').map(Number);
  const time = (len) => `<time><beats>${(len / Q) * (low / 4)}</beats><beat-type>${low}</beat-type></time>`;
  const bars = [];
  let shown = size;                              // chiffrage en vigueur
  for (let i = 0; i + 1 < lines.length && (lines[i] < stop || !i); i++) {
    const s0 = lines[i], len = lines[i + 1] - s0, n = i + (lead ? 0 : 1), pickup = lead && !i;
    let head = '';
    if (!i) {
      head = `<attributes><divisions>${Q}</divisions><key><fifths>${key}</fifths></key>${time(size)}<staves>2</staves>`
        + (guitar ? `<clef number="1"><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef><clef number="2"><sign>TAB</sign><line>5</line></clef>${TUNING}`
          : '<clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>') + '</attributes>'
        + `<direction placement="above"><direction-type><metronome>${unit}<per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff></direction>`;
    }
    if (!pickup && len !== shown) { head += `<attributes>${time(len)}</attributes>`; shown = len; }
    bars.push(`<measure number="${n}"${pickup ? ' implicit="yes"' : ''}>${head}${staffMeasure(hands[0], s0, len, B, 1, key)}`
      + `<backup><duration>${len}</duration></backup>${staffMeasure(hands[1], s0, len, B, 2, key, guitar)}`
      + `${lines[i + 1] >= stop ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : ''}</measure>`);
  }
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">'
    + `<work><work-title>${esc(title)}</work-title></work><movement-title>${esc(title)}</movement-title>`
    + '<identification><encoding><software>Piano Live</software></encoding></identification>'
    + `<part-list><score-part id="P1"><part-name print-object="no">${guitar ? 'Guitare' : 'Piano'}</part-name></score-part></part-list>`
    + `<part id="P1">${bars.join('\n')}</part></score-partwise>`;
  return { xml, meter: name, bpm, key, bars: bars.length };
}
