// Micro -> notes en direct. onNote reçoit { midi, start, end } (horloge performance.now()/1000) ;
// end vaut null tant que la touche est tenue. Le son n'est jamais enregistré.
import { RATE } from './live-engine.js';

export async function startLive(stream, sens, onNote, onLevel) {
  const worker = new Worker(new URL('./live-worker.js', import.meta.url), { type: 'module' });
  const held = new Map();
  let origin = Infinity, sent = 0, ready, failed;
  const loaded = new Promise((ok, ko) => { ready = ok; failed = ko; });
  worker.onerror = (e) => failed(new Error(e.message || 'moteur indisponible'));
  worker.onmessage = ({ data: m }) => {
    if (m.type === 'ready') ready();
    if (m.type === 'error') { console.error(m.message); failed(new Error(m.message)); }
    if (m.type !== 'events') return;
    const now = performance.now() / 1000;
    for (const e of m.events) {
      if (e.on) {
        const note = { midi: e.midi, start: origin + e.t, end: null, seen: now };
        held.set(e.midi, note); onNote(note);
      } else {
        const note = held.get(e.midi);
        // Une note très brève reste allumée assez longtemps pour être vue.
        if (note) { note.end = Math.max(origin + e.t, note.seen + 0.12); held.delete(e.midi); }
      }
    }
  };
  worker.postMessage({ type: 'load' });
  try { await loaded; } catch (e) { worker.terminate(); throw e; }

  const ctx = new AudioContext({ sampleRate: RATE });
  const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(1024, 1, 1);
  proc.onaudioprocess = (e) => {
    const x = e.inputBuffer.getChannelData(0).slice();
    let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    onLevel(Math.sqrt(s / x.length));
    sent += x.length;
    origin = Math.min(origin, performance.now() / 1000 - sent / RATE); // instant du début de l'écoute
    worker.postMessage({ samples: x, sens: sens() }, [x.buffer]);
  };
  src.connect(proc).connect(ctx.destination); // nécessaire pour que Safari appelle onaudioprocess
  return () => { proc.onaudioprocess = null; proc.disconnect(); src.disconnect(); ctx.close(); worker.terminate(); };
}
