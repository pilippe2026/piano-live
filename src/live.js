// Micro -> touches frappées, en direct. onHeard(onsets, t) est appelé toutes les 32 ms environ :
// probabilité que chaque touche vienne d'être frappée, à l'instant t (s depuis le début). Rien n'est enregistré.
import { RATE } from './live-engine.js';

export async function startLive(stream, onHeard, onError) {
  const worker = new Worker(new URL('./live-worker.js', import.meta.url), { type: 'module' });
  try {
    await new Promise((ok, ko) => {
      worker.onerror = (e) => ko(new Error(e.message || 'moteur indisponible'));
      worker.onmessage = ({ data: m }) => { if (m.type === 'ready') ok(); if (m.type === 'error') ko(new Error(m.message)); };
      worker.postMessage({ type: 'load' });
    });
  } catch (e) { worker.terminate(); throw e; }
  worker.onerror = (e) => onError(new Error(e.message));
  worker.onmessage = ({ data: m }) => {
    if (m.type === 'heard') for (const h of m.heard) onHeard(h.onsets, h.t);
    if (m.type === 'error') onError(new Error(m.message));
  };

  const ctx = new AudioContext({ sampleRate: RATE });
  const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(1024, 1, 1);
  proc.onaudioprocess = (e) => {
    const samples = e.inputBuffer.getChannelData(0).slice();
    worker.postMessage({ samples }, [samples.buffer]);
  };
  src.connect(proc).connect(ctx.destination); // nécessaire pour que Safari appelle onaudioprocess
  await ctx.resume();
  const wake = () => { if (!document.hidden) ctx.resume().catch(() => {}); }; // retour dans l'application
  document.addEventListener('visibilitychange', wake);
  return () => { document.removeEventListener('visibilitychange', wake); proc.onaudioprocess = null; proc.disconnect(); src.disconnect(); ctx.close(); worker.terminate(); };
}
