// Détection par IA : Basic Pitch (Spotify, licence Apache 2.0), polyphonique.
// Le son du micro est analysé sur l'appareil, par fenêtres de 2 s glissantes.
const BP_URL = 'https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/+esm';
const MODEL_URL = new URL('../vendor/basic-pitch/model.json', import.meta.url).href;
const SR = 22050;                 // fréquence attendue par le modèle
const WIN = SR * 2 - 256;         // taille de la fenêtre analysée
const STEP = Math.round(SR * 0.4); // nouvelle analyse toutes les 0,4 s
const EDGE = 0.25;                // fin de fenêtre ignorée (notes encore incomplètes)

const MIN_HZ = 27.5, MAX_HZ = 4186; // les 88 touches du piano

// Sensibilité du micro, de 0 (seulement les notes nettes) à 1 (tout capter).
// Gardée sur l'appareil. 0,4 par défaut : le bruit de la pièce est ignoré.
let sens = Number(globalThis.localStorage?.getItem('pl-sens') ?? 0.4);
if (!(sens >= 0 && sens <= 1)) sens = 0.4;
export function getSensitivity() { return sens; }
export function setSensitivity(v) {
  sens = Math.min(1, Math.max(0, v));
  try { localStorage.setItem('pl-sens', String(sens)); } catch (_) {}
}
// Seuils tirés de la sensibilité : écart minimal au-dessus du bruit de fond
// (x8 à x2), confiance minimale d'une note (0,45 à 0,2), seuil d'attaque.
export function thresholds(s = sens) {
  return { ratio: 8 * Math.pow(0.25, s), minAmp: 0.45 - 0.25 * s, onset: 0.65 - 0.3 * s };
}

// Une note est gardée si le son, au moment où elle commence, dépasse nettement
// le bruit de fond. chunks : [{ t, rms }] du plus ancien au plus récent.
export function isLoud(chunks, start, floor, ratio) {
  const need = Math.max(floor * ratio, 0.002);
  return chunks.some((c) => c.t >= start - 0.05 && c.t <= start + 0.3 && c.rms >= need);
}

let lib = null, model = null;

// Monte le volume des sons faibles (micro iPhone) : crête ramenée à 0,9,
// gain limité à x8 pour ne pas amplifier le simple bruit de la pièce.
export function normalize(buf) {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > peak) peak = a; }
  if (peak < 0.002) return buf;
  const g = Math.min(0.9 / peak, 8);
  for (let i = 0; i < buf.length; i++) buf[i] *= g;
  return buf;
}

// Retire les « fantômes » : une note qui démarre en même temps qu'une note plus
// forte située une octave, une octave et une quinte, ou deux octaves plus bas.
export function removeGhosts(notes) {
  return notes.filter((n) => !notes.some((m) =>
    [12, 19, 24].includes(n.pitchMidi - m.pitchMidi) &&
    Math.abs(m.startTimeSeconds - n.startTimeSeconds) < 0.1 &&
    n.amplitude < 0.8 * m.amplitude));
}

// Note déjà connue de même hauteur, commencée à peu près au même moment.
export function findSame(list, midi, start, tol = 0.15) {
  return list.find((o) => o.midi === midi && Math.abs(o.start - start) < tol);
}

export async function loadModel() {
  if (!lib) lib = await import(BP_URL);
  if (!model) {
    model = new lib.BasicPitch(MODEL_URL);
    // Premier passage à vide : compile le modèle (plusieurs secondes la 1re fois).
    await model.evaluateModel(new Float32Array(WIN), () => {}, () => {});
  }
  return model;
}

// Démarre l'écoute. onNotes reçoit des notes { midi, start, end } en secondes
// (horloge performance.now()/1000). Renvoie une fonction d'arrêt.
export async function startPrecise(stream, onNotes, onLevel) {
  await loadModel();
  const ctx = new AudioContext({ sampleRate: SR });
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const ring = new Float32Array(WIN);
  let filled = 0, sinceLast = 0, busy = false, acceptedUntil = 0, endTime = 0;
  const recent = [];               // notes déjà envoyées, encore dans la fenêtre
  const chunks = [];               // niveau de chaque bloc de son des 2,5 dernières s
  let floor = null;                // bruit de fond estimé (monte lentement, descend vite)

  proc.onaudioprocess = (e) => {
    const x = e.inputBuffer.getChannelData(0);
    ring.copyWithin(0, x.length);
    ring.set(x, WIN - x.length);
    filled = Math.min(WIN, filled + x.length);
    sinceLast += x.length;
    endTime = performance.now() / 1000;
    let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    const r = Math.sqrt(s / x.length);
    floor = floor === null || r < floor ? r : Math.min(floor * 1.01, r);
    chunks.push({ t: endTime - x.length / SR / 2, rms: r });
    while (chunks.length && chunks[0].t < endTime - 2.5) chunks.shift();
    onLevel(r);
    if (sinceLast >= STEP && filled === WIN && !busy) { sinceLast = 0; run(ring.slice(), endTime); }
  };
  src.connect(proc);
  proc.connect(ctx.destination); // nécessaire pour que Safari appelle onaudioprocess

  async function run(buf, tEnd) {
    busy = true;
    const tStart = tEnd - WIN / SR;
    const frames = [], onsets = [];
    const th = thresholds();
    // Rien de plus fort que le bruit de fond dans la fenêtre : pas d'analyse.
    if (!chunks.some((c) => c.rms >= Math.max(floor * th.ratio, 0.002))) {
      acceptedUntil = Math.max(acceptedUntil, tEnd - EDGE);
      busy = false; return;
    }
    try {
      normalize(buf);
      await model.evaluateModel(buf, (f, o) => { frames.push(...f); onsets.push(...o); }, () => {});
      const notes = removeGhosts(lib.noteFramesToTime(
        lib.outputToNotesPoly(frames, onsets, th.onset, 0.3, 5, true, MAX_HZ, MIN_HZ, true, 11)));
      const cut = tEnd - EDGE;
      const fresh = [];
      for (const n of notes) {
        const start = tStart + n.startTimeSeconds, end = start + n.durationSeconds;
        if (start >= cut) continue;              // trop près du bord : à la prochaine analyse
        if (start < acceptedUntil) {             // déjà vue : on la prolonge si elle dure encore
          const old = findSame(recent, n.pitchMidi, start);
          if (old && end > old.end) old.end = end;
          continue;
        }
        if (n.amplitude < th.minAmp || !isLoud(chunks, start, floor, th.ratio)) continue; // bruit
        const note = { midi: n.pitchMidi, start, end };
        fresh.push(note); recent.push(note);
      }
      while (recent.length && recent[0].end < tStart) recent.shift();
      acceptedUntil = Math.max(acceptedUntil, cut);
      if (fresh.length) onNotes(fresh);
    } catch (err) { console.error(err); }
    busy = false;
  }

  return () => { proc.disconnect(); src.disconnect(); ctx.close(); };
}
