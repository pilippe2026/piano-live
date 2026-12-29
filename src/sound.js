// Son de piano : enregistrements d'un vrai piano à queue (Salamander Grand Piano, Alexander Holm, CC BY 3.0).
// Une note sur trois est enregistrée, en deux nuances ; les voisines sont décalées d'un demi-ton.
const LAYERS = { p: 40, f: 88 };  // vélocité à laquelle chaque nuance a été jouée
const SPLIT = 64;                 // à partir de cette vélocité : nuance forte
const DAMPER_TOP = 89;            // au-dessus, un vrai piano n'a pas d'étouffoirs : la note résonne
const VOLUME = 0.7;
// Guitare folk : vrais enregistrements aussi (tonejs-instruments, CC BY 3.0), une note sur trois, une seule nuance.
const GUITAR = { low: 40, high: 73, velocity: 88, damp: 0.05 };

// Enregistrement à utiliser pour une note, vitesse de lecture et volume.
export function pick(midi, velocity = 64, guitar = false) {
  const v = Math.max(8, Math.min(127, velocity));
  if (guitar) {
    const root = Math.max(GUITAR.low, Math.min(GUITAR.high, GUITAR.low + Math.round((midi - GUITAR.low) / 3) * 3));
    return { key: `guitar/g${root}`, rate: 2 ** ((midi - root) / 12), gain: (v / GUITAR.velocity) ** 0.9 };
  }
  const layer = v < SPLIT ? 'p' : 'f';
  const root = Math.max(21, Math.min(108, Math.round(midi / 3) * 3));
  return { key: `piano/${layer}${root}`, rate: 2 ** ((midi - root) / 12), gain: (v / LAYERS[layer]) ** 0.9 };
}

const bank = new Map(); // nom du fichier -> AudioBuffer

// Charge les enregistrements utiles à ces notes ; ceux du morceau précédent sont oubliés.
export async function loadSound(notes, guitar) {
  const keys = new Set(notes.map((n) => pick(n.midi, n.velocity, guitar).key));
  for (const k of bank.keys()) if (!keys.has(k)) bank.delete(k);
  const ctx = new OfflineAudioContext(2, 1, 44100);
  await Promise.all([...keys].filter((k) => !bank.has(k)).map(async (k) => {
    const r = await fetch(new URL(`../vendor/${k}.mp3`, import.meta.url));
    if (!r.ok) throw new Error(`son ${k} : ${r.status}`);
    bank.set(k, await ctx.decodeAudioData(await r.arrayBuffer()));
  }));
}

// Sortie commune : évite la saturation quand beaucoup de notes sonnent ensemble.
export function createOutput(ctx) {
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -8; limit.knee.value = 6; limit.ratio.value = 8;
  limit.attack.value = 0.003; limit.release.value = 0.2;
  const out = ctx.createGain();
  out.gain.value = VOLUME;
  out.connect(limit).connect(ctx.destination);
  return out;
}

// Joue une note de l'instant a à l'instant b (horloge de ctx). Renvoie de quoi l'arrêter.
export function playNote(ctx, out, note, a, b, onended, guitar) {
  const { key, rate, gain } = pick(note.midi, note.velocity, guitar);
  const buffer = bank.get(key);
  if (!buffer) return null;
  const src = ctx.createBufferSource(), env = ctx.createGain();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  env.gain.setValueAtTime(gain, a);
  src.connect(env).connect(out);
  src.start(a);
  if (guitar || note.midi < DAMPER_TOP) {
    env.gain.setTargetAtTime(0, b, guitar ? GUITAR.damp : 0.09); // l'étouffoir retombe sur la corde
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
