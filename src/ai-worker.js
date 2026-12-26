// Analyse des notes dans un fil séparé : la page reste fluide pendant le calcul.
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { createTranscriber, T, MELS, CH, D, BATCH } from './engine.js';

const url = (p) => new URL(`../vendor/${p}`, import.meta.url).href;
ort.env.wasm.wasmPaths = url('ort/');
// Plusieurs cœurs seulement si le navigateur l'autorise (voir les en-têtes de sw.js).
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;

let loading = null;
function load() {
  loading ??= (async () => {
    const open = async (f) => {
      const r = await fetch(url(`transkun/${f}.onnx`));
      if (!r.ok) throw new Error(`${f} : ${r.status}`);
      return ort.InferenceSession.create(new Uint8Array(await r.arrayBuffer()), { executionProviders: ['wasm'] });
    };
    const net = await open('net'), score = await open('score'), heads = await open('heads');
    const tensor = (data, dims) => new ort.Tensor('float32', data, dims);
    return {
      net: async (x) => (await net.run({ x: tensor(x, [1, T, MELS, CH]) })).ctx.data,
      score: async (c) => (await score.run({ ctx: tensor(c, [BATCH, T, D]) })).s.data,
      heads: async (a, b, n) => {
        const r = await heads.run({ a: tensor(a, [n, D]), b: tensor(b, [n, D]) });
        return { vel: r.vel.data, of: r.of.data };
      },
    };
  })();
  loading.catch(() => { loading = null; }); // hors ligne : on pourra réessayer
  return loading;
}

let job = null, jobId = 0, queue = Promise.resolve();
self.onmessage = ({ data: m }) => {
  if (m.type === 'start') { jobId = m.id; job = null; }
  // Les messages sont traités un par un, dans l'ordre d'arrivée.
  queue = queue.then(async () => {
    if (m.id !== jobId) return;                // travail annulé entre-temps
    if (m.type === 'start') { const run = await load(); job = createTranscriber(run); postMessage({ id: m.id, type: 'ready' }); }
    if (!job) return;
    if (m.type === 'add') {
      await job.add(m.samples);
      postMessage({ id: m.id, type: 'progress', samples: m.samples.length, count: job.notes().length });
    }
    if (m.type === 'finish') { const notes = await job.finish(); job = null; postMessage({ id: m.id, type: 'done', notes }); }
  }).catch((e) => { job = null; postMessage({ id: m.id, type: 'error', message: String(e?.message || e) }); });
};
