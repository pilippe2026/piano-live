// Détection par IA : Basic Pitch (Spotify, licence Apache 2.0), polyphonique.
// Le son du micro est analysé sur l'appareil, par fenêtres de 2 s glissantes.
const BP_URL = 'https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/+esm';
const MODEL_URL = new URL('../vendor/basic-pitch/model.json', import.meta.url).href;
const SR = 22050;                 // fréquence attendue par le modèle
const WIN = SR * 2 - 256;         // taille de la fenêtre analysée
const STEP = Math.round(SR * 0.4); // nouvelle analyse toutes les 0,4 s
const EDGE = 0.25;                // fin de fenêtre ignorée (notes encore incomplètes)

let lib = null, model = null;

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

  proc.onaudioprocess = (e) => {
    const x = e.inputBuffer.getChannelData(0);
    ring.copyWithin(0, x.length);
    ring.set(x, WIN - x.length);
    filled = Math.min(WIN, filled + x.length);
    sinceLast += x.length;
    endTime = performance.now() / 1000;
    let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    onLevel(Math.sqrt(s / x.length));
    if (sinceLast >= STEP && filled === WIN && !busy) { sinceLast = 0; run(ring.slice(), endTime); }
  };
  src.connect(proc);
  proc.connect(ctx.destination); // nécessaire pour que Safari appelle onaudioprocess

  async function run(buf, tEnd) {
    busy = true;
    const tStart = tEnd - WIN / SR;
    const frames = [], onsets = [];
    try {
      await model.evaluateModel(buf, (f, o) => { frames.push(...f); onsets.push(...o); }, () => {});
      const notes = lib.noteFramesToTime(
        lib.outputToNotesPoly(frames, onsets, 0.5, 0.3, 5, true, null, null, true, 11));
      const cut = tEnd - EDGE;
      const fresh = [];
      for (const n of notes) {
        const start = tStart + n.startTimeSeconds;
        if (start < acceptedUntil || start >= cut) continue;
        fresh.push({ midi: n.pitchMidi, start, end: start + n.durationSeconds });
      }
      acceptedUntil = Math.max(acceptedUntil, cut);
      if (fresh.length) onNotes(fresh);
    } catch (err) { console.error(err); }
    busy = false;
  }

  return () => { proc.disconnect(); src.disconnect(); ctx.close(); };
}
