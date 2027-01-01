// Sons des instruments : de vrais enregistrements, une note sur trois (les voisines sont décalées d'un demi-ton),
// ou toutes les notes pour les guitares acoustique et classique (step: 1).
// Origine et licences : vendor/piano/LICENSE et vendor/sounds/LICENSE.
//   id      nom gardé dans les réglages de l'appareil et, sans dir, dossier dans vendor/sounds
//   layers  nuances enregistrées : { nom du fichier : vélocité jouée }
//   level   volume, pour que tous les sons paraissent aussi forts
const PIANO = { low: 21, high: 108 }, GUITAR = { low: 40, high: 88, guitar: true };
const BOTH = { p: 45, f: 100 }, ONE = { f: 80 };
export const SOUNDS = {
  piano: [
    { id: 'concert', name: 'Concert', about: 'Piano à queue', dir: 'piano', release: true, layers: { pp: 30, p: 45, m: 60, f: 85, ff: 109 }, ...PIANO },
    { id: 'doux', name: 'Doux', about: 'Piano à queue, plus feutré', layers: BOTH, ...PIANO },
    { id: 'rhodes', name: 'Électrique', about: 'Piano électrique des années 70', level: 0.65, layers: ONE, ...PIANO },
    { id: 'bastringue', name: 'Bastringue', about: 'Vieux piano de saloon', level: 0.8, layers: ONE, ...PIANO },
  ],
  guitar: [
    { id: 'folk', name: 'Acoustique', about: 'Guitare folk, cordes en acier', level: 1.5, dir: 'sounds/acier', step: 1, layers: { f: 100 }, ...GUITAR },
    { id: 'classique', name: 'Classique', about: 'Guitare espagnole, cordes en nylon', level: 1.35, dir: 'sounds/nylon', step: 1, layers: { p: 35, m: 64, f: 100 }, ...GUITAR },
    { id: 'electrique', name: 'Électrique', about: 'Son clair', level: 0.75, layers: ONE, ...GUITAR },
    { id: 'saturee', name: 'Saturée', about: 'Électrique, son rock', level: 0.7, layers: ONE, ...GUITAR },
  ],
};
const DAMPER_TOP = 89;            // au-dessus, un vrai piano n'a pas d'étouffoirs : la note résonne
const VOLUME = 0.6;
const KNOCK = 0.03;               // discret : on ne doit le remarquer que s'il manque
const STRUM = 0.013;              // d'une corde à la suivante, quand un accord est gratté

// Enregistrement à utiliser pour une note : la nuance la plus proche, vitesse de lecture et volume.
// cut : une corde jouée doucement est aussi moins brillante (Hz), quand la nuance n'a pas été enregistrée.
export function pick(midi, velocity = 64, sound = SOUNDS.piano[0]) {
  const v = Math.max(8, Math.min(127, velocity)), ratio = ([, ref]) => Math.abs(Math.log(v / ref));
  const [layer, ref] = Object.entries(sound.layers).reduce((a, b) => (ratio(b) < ratio(a) ? b : a));
  const step = sound.step || 3, root = Math.max(sound.low, Math.min(sound.high, sound.low + Math.round((midi - sound.low) / step) * step));
  return {
    key: `${sound.dir || `sounds/${sound.id}`}/${layer}${root}`, rate: 2 ** ((midi - root) / 12), gain: (sound.level || 1) * (v / ref) ** 0.9,
    cut: v < ref * 0.8 ? Math.max(1800, 16000 * (v / ref) ** 2) : 0,
  };
}
const releaseKey = (midi) => `piano/r${21 + Math.round((midi - 21) / 3) * 3}`;

const bank = new Map(); // nom du fichier -> AudioBuffer
const SLOWEST = 0.5, TAIL = 1;
const ringEnd = (n) => Math.max(n.end, n.ring || 0);

// Charge les enregistrements utiles à ces notes ; ceux du son ou du morceau précédent sont oubliés.
// Chacun est coupé à la durée utile : un piano entier décodé dépasserait la mémoire d'un téléphone.
export async function loadSound(notes, sound) {
  const need = new Map();
  for (const n of notes) {
    const { key, rate } = pick(n.midi, n.velocity, sound);
    const long = !sound.guitar && n.midi >= DAMPER_TOP ? Infinity : ((ringEnd(n) - n.start) / SLOWEST + TAIL) * rate;
    need.set(key, Math.max(need.get(key) || 0, long));
    if (sound.release && n.midi < DAMPER_TOP) need.set(releaseKey(n.midi), Infinity);
  }
  for (const [k, b] of bank) if (!need.has(k) || (b.cutShort && b.duration < need.get(k))) bank.delete(k);
  const ctx = new OfflineAudioContext(2, 1, 44100);
  const todo = [...need.keys()].filter((k) => !bank.has(k));
  const work = async () => {
    for (let k; (k = todo.pop());) {
      const r = await fetch(new URL(`../vendor/${k}.mp3`, import.meta.url));
      if (!r.ok) throw new Error(`son ${k} : ${r.status}`);
      bank.set(k, shorten(ctx, await ctx.decodeAudioData(await r.arrayBuffer()), need.get(k)));
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
}

function shorten(ctx, b, seconds) {
  const n = Math.ceil(seconds * b.sampleRate);
  if (n >= b.length) return b;
  const out = ctx.createBuffer(b.numberOfChannels, n, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(0, n), c);
  out.cutShort = true;
  return out;
}

// Un fichier MIDI écrit à la souris a toutes ses notes à la même force : personne ne joue ainsi. On fait
// ressortir la note du haut de chaque accord, avec de petits écarts de force et de temps, toujours les mêmes.
export function enliven(notes) {
  if (notes.length < 8 || new Set(notes.map((n) => Math.round(n.velocity ?? 64))).size > 3) return notes;
  const chance = (i) => { const x = Math.sin(i * 78.233 + 1) * 43758.5453; return x - Math.floor(x); };
  let a = 0;
  return notes.map((n, i) => {
    while (notes[a].start < n.start - 0.004) a++;
    let top = true;
    for (let j = a; j < notes.length && notes[j].start - n.start < 0.004; j++) if (notes[j].midi > n.midi) top = false;
    return { ...n, velocity: Math.max(8, Math.min(120, (n.velocity ?? 64) + (top ? 3 : -8) + (chance(i) - 0.5) * 10)), delay: chance(i + 0.5) * 0.01 };
  });
}

// À la guitare, une corde pincée continue de sonner tant que rien ne l'arrête : la note suivante sur la même corde,
// ou le doigt qui se lève (une corde à vide, elle, sonne plus longtemps). notes : sortie de arrange(), triées.
export function letRing(notes) {
  const next = [], out = new Array(notes.length);
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    out[i] = { ...n, ring: Math.max(n.end, Math.min(next[n.string] ?? Infinity, n.end + (n.fret ? 0.35 : 1.2))) };
    next[n.string] = n.start;
  }
  return out;
}

// Une main ne touche pas toutes les cordes au même instant : retard de chaque note, de la grave à l'aiguë,
// quand le morceau (un fichier MIDI) les écrit exactement ensemble. notes : sortie de arrange(), triées.
export function strum(notes) {
  return notes.map((n, i) => {
    let below = 0;
    for (let j = i - 1; j >= 0 && n.start - notes[j].start < 0.004; j--) if (notes[j].string < n.string) below++;
    for (let j = i + 1; j < notes.length && notes[j].start - n.start < 0.004; j++) if (notes[j].string < n.string) below++;
    return below ? { ...n, delay: (n.delay || 0) + below * STRUM } : n;
  });
}

// La pièce autour de l'instrument : premiers rebonds sur les murs, puis un écho dont les aigus s'éteignent d'abord.
function room(ctx, seconds) {
  const sr = ctx.sampleRate, n = Math.round(sr * seconds), ir = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const x = ir.getChannelData(c);
    let soft = 0, dark = 0;
    for (let i = Math.round(sr * 0.018); i < n; i++) {
      const t = i / n, noise = Math.random() * 2 - 1;
      soft += (noise - soft) * 0.4;
      dark += (noise - dark) * 0.1;
      x[i] = (soft * Math.exp(-t * 11) + dark * 1.4 * Math.exp(-t * 6.5)) * Math.min(1, t * 25);
    }
    for (const [ms, g] of [[7, 0.5], [11, 0.4], [17, 0.35], [23, 0.28], [31, 0.2]]) x[Math.round(sr * (ms + c * 1.3) / 1000)] += g * (c && ms % 2 ? 0.7 : 1);
  }
  const echo = ctx.createConvolver();
  echo.buffer = ir;
  return echo;
}

// Sortie commune. Le limiteur n'agit que sur les passages les plus forts : trop présent, il écrase les nuances.
export function createOutput(ctx, guitar) {
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -6; limit.knee.value = 6; limit.ratio.value = 12;
  limit.attack.value = 0.002; limit.release.value = 0.25;
  const out = ctx.createGain(), wet = ctx.createGain();
  out.gain.value = VOLUME;
  wet.gain.value = guitar ? 0.25 : 0.14;
  out.connect(limit).connect(ctx.destination);
  out.connect(room(ctx, guitar ? 0.9 : 1.5)).connect(wet).connect(limit);
  return out;
}

// Joue une note de l'instant a à l'instant b (horloge de ctx). Renvoie de quoi l'arrêter.
export function playNote(ctx, out, note, a, b, onended, sound) {
  const { key, rate, gain, cut } = pick(note.midi, note.velocity, sound);
  const buffer = bank.get(key);
  if (!buffer) return null;
  const src = ctx.createBufferSource(), env = ctx.createGain();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  env.gain.setValueAtTime(gain, a);
  if (cut) {
    const soft = ctx.createBiquadFilter();
    soft.type = 'lowpass'; soft.frequency.value = cut; soft.Q.value = 0.5;
    src.connect(soft).connect(env);
  } else src.connect(env);
  env.connect(out);
  src.start(a);
  let knock = null;
  if (sound.guitar || note.midi < DAMPER_TOP) {
    // le doigt, ou l'étouffoir, arrête la corde ; une corde grave, plus lourde, met plus de temps
    const fade = sound.guitar ? 0.07 : 0.05 + 0.1 * Math.max(0, (76 - note.midi) / 55);
    env.gain.setTargetAtTime(0, b, fade);
    src.stop(b + fade * 8);
    const felt = sound.release && bank.get(releaseKey(note.midi));
    if (felt) { // petit bruit de la touche et de l'étouffoir qui retombent
      knock = ctx.createBufferSource();
      const g = ctx.createGain();
      knock.buffer = felt;
      g.gain.value = KNOCK * Math.min(1, gain);
      knock.connect(g).connect(out);
      knock.start(b);
    }
  }
  src.onended = onended;
  return { stop() {
    const now = ctx.currentTime;
    env.gain.cancelScheduledValues(now);
    env.gain.setTargetAtTime(0, now, 0.03);
    try { src.stop(now + 0.2); } catch (_) {}
    try { knock?.stop(now); } catch (_) {}
  } };
}
