// Reconnaissance en direct, dans un fil séparé pour garder l'affichage fluide.
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { createLive, AROUND, MEMORY } from './live-engine.js';
import { MELS } from './engine.js';

const url = (p) => new URL(`../vendor/${p}`, import.meta.url).href;
ort.env.wasm.wasmPaths = url('ort/');
ort.env.wasm.numThreads = 1; // images trop courtes pour gagner à être partagées

async function load() {
  const r = await fetch(url('onsets-frames/live.onnx'));
  if (!r.ok) throw new Error(`live : ${r.status}`);
  const net = await ort.InferenceSession.create(new Uint8Array(await r.arrayBuffer()), { executionProviders: ['wasm'] });
  const zero = () => new ort.Tensor('float32', new Float32Array(MEMORY), [1, 1, MEMORY]);
  let m = { h1: zero(), c1: zero(), h2: zero(), c2: zero() };
  return createLive(async (x) => {
    const o = await net.run({ x: new ort.Tensor('float32', x, [1, 2 * AROUND + 1, MELS]), ...m });
    m = { h1: o.h1o, c1: o.c1o, h2: o.h2o, c2: o.c2o };
    return { onsets: o.onsets.data, frames: o.frames.data };
  });
}

let live = null, queue = Promise.resolve();
self.onmessage = ({ data: m }) => {
  queue = queue.then(async () => {
    if (m.type === 'load') { live = await load(); postMessage({ type: 'ready' }); return; }
    const events = await live.add(m.samples, m.sens);
    postMessage({ type: 'events', events });
  }).catch((e) => postMessage({ type: 'error', message: String(e?.message || e) }));
};
