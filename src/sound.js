// Sons des instruments : de vrais enregistrements, une note sur trois ; les voisines sont décalées d'un demi-ton.
// Origine et licences : vendor/piano/LICENSE et vendor/sounds/LICENSE.
//   id      nom gardé dans les réglages de l'appareil et, sauf pour le piano de concert, dossier dans vendor/sounds
//   layers  nuances enregistrées : { nom du fichier : vélocité jouée }
//   level   volume, pour que tous les sons paraissent aussi forts
const PIANO = { low: 21, high: 108 }, GUITAR = { low: 40, high: 88, guitar: true };
const BOTH = { p: 45, f: 100 }, ONE = { f: 80 };
export const SOUNDS = {
  piano: [
    { id: 'concert', name: 'Concert', about: 'Piano à queue', dir: 'piano', layers: { p: 40, f: 88 }, ...PIANO },
    { id: 'doux', name: 'Doux', about: 'Piano à queue, plus feutré', layers: BOTH, ...PIANO },
    { id: 'rhodes', name: 'Électrique', about: 'Piano électrique des années 70', level: 0.65, layers: ONE, ...PIANO },
    { id: 'bastringue', name: 'Bastringue', about: 'Vieux piano de saloon', level: 0.8, layers: ONE, ...PIANO },
  ],
  guitar: [
    { id: 'folk', name: 'Acoustique', about: 'Guitare folk, cordes en acier', layers: BOTH, ...GUITAR },
    { id: 'classique', name: 'Classique', about: 'Guitare espagnole, cordes en nylon', level: 0.9, layers: BOTH, ...GUITAR },
    { id: 'electrique', name: 'Électrique', about: 'Son clair', level: 0.75, layers: ONE, ...GUITAR },
    { id: 'saturee', name: 'Saturée', about: 'Électrique, son rock', level: 0.7, layers: ONE, ...GUITAR },
  ],
};
const DAMPER_TOP = 89;            // au-dessus, un vrai piano n'a pas d'étouffoirs : la note résonne
const VOLUME = 0.7;
const STRUM = 0.013;              // d'une corde à la suivante, quand un accord est gratté

// Enregistrement à utiliser pour une note, vitesse de lecture et volume.
export function pick(midi, velocity = 64, sound = SOUNDS.piano[0]) {
  const v = Math.max(8, Math.min(127, velocity)), names = Object.keys(sound.layers);
  const layer = names.length > 1 && v < 64 ? names[0] : names[names.length - 1];
  const root = Math.max(sound.low, Math.min(sound.high, sound.low + Math.round((midi - sound.low) / 3) * 3));
  return { key: `${sound.dir || `sounds/${sound.id}`}/${layer}${root}`, rate: 2 ** ((midi - root) / 12), gain: (sound.level || 1) * (v / sound.layers[layer]) ** 0.9 };
}

const bank = new Map(); // nom du fichier -> AudioBuffer

// Charge les enregistrements utiles à ces notes ; ceux du son ou du morceau précédent sont oubliés.
export async function loadSound(notes, sound) {
  const keys = new Set(notes.map((n) => pick(n.midi, n.velocity, sound).key));
  for (const k of bank.keys()) if (!keys.has(k)) bank.delete(k);
  const ctx = new OfflineAudioContext(2, 1, 44100);
  await Promise.all([...keys].filter((k) => !bank.has(k)).map(async (k) => {
    const r = await fetch(new URL(`../vendor/${k}.mp3`, import.meta.url));
    if (!r.ok) throw new Error(`son ${k} : ${r.status}`);
    bank.set(k, await ctx.decodeAudioData(await r.arrayBuffer()));
  }));
}

// Une main ne touche pas toutes les cordes au même instant : retard de chaque note, de la grave à l'aiguë,
// quand le morceau (un fichier MIDI) les écrit exactement ensemble. notes : sortie de arrange(), triées.
export function strum(notes) {
  return notes.map((n, i) => {
    let below = 0;
    for (let j = i - 1; j >= 0 && n.start - notes[j].start < 0.004; j--) if (notes[j].string < n.string) below++;
    for (let j = i + 1; j < notes.length && notes[j].start - n.start < 0.004; j++) if (notes[j].string < n.string) below++;
    return below ? { ...n, delay: below * STRUM } : n;
  });
}

// Petite pièce : les guitares ont été enregistrées sans aucun écho, ce qui sonne artificiel.
function room(ctx) {
  const n = Math.round(ctx.sampleRate * 0.7), ir = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const x = ir.getChannelData(c);
    let soft = 0;
    for (let i = Math.round(ctx.sampleRate * 0.008); i < n; i++) {
      soft += ((Math.random() * 2 - 1) - soft) * 0.35;     // les aigus s'éteignent dans la pièce
      x[i] = soft * Math.exp((-i / n) * 6);
    }
  }
  const echo = ctx.createConvolver();
  echo.buffer = ir;
  return echo;
}

// Sortie commune : évite la saturation quand beaucoup de notes sonnent ensemble.
export function createOutput(ctx, guitar) {
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -8; limit.knee.value = 6; limit.ratio.value = 8;
  limit.attack.value = 0.003; limit.release.value = 0.2;
  const out = ctx.createGain();
  out.gain.value = VOLUME;
  out.connect(limit).connect(ctx.destination);
  if (guitar) {
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    out.connect(room(ctx)).connect(wet).connect(limit);
  }
  return out;
}

// Joue une note de l'instant a à l'instant b (horloge de ctx). Renvoie de quoi l'arrêter.
export function playNote(ctx, out, note, a, b, onended, sound) {
  const { key, rate, gain } = pick(note.midi, note.velocity, sound);
  const buffer = bank.get(key);
  if (!buffer) return null;
  const src = ctx.createBufferSource(), env = ctx.createGain();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  env.gain.setValueAtTime(gain, a);
  src.connect(env).connect(out);
  src.start(a);
  if (sound.guitar || note.midi < DAMPER_TOP) {
    env.gain.setTargetAtTime(0, b, sound.guitar ? 0.06 : 0.09); // le doigt, ou l'étouffoir, arrête la corde
    src.stop(b + 0.8);
  }
  src.onended = onended;
  return { stop() {
    const now = ctx.currentTime;
    env.gain.cancelScheduledValues(now);
    env.gain.setTargetAtTime(0, now, 0.03);
    try { src.stop(now + 0.2); } catch (_) {}
  } };
}
