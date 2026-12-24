// Apprentissage du piano de l'utilisateur, puis reconnaissance par NMF.
// 1) Apprentissage : on écoute chaque touche une fois et on garde son « timbre »
//    (spectre moyen, sur une échelle de 3 cases par demi-ton).
// 2) Écoute : à chaque image, on cherche quelles touches, en quelles quantités,
//    expliquent le spectre entendu (factorisation en matrices non négatives, NMF).
// Tout reste sur l'appareil ; seuls les timbres sont gardés, jamais le son.

export const FIRST = 21, LAST = 108, KEYS = LAST - FIRST + 1;
const PER_SEMI = 3, LOW = 20, HIGH = 120;       // de juste sous La0 à ~8,4 kHz
export const NB = (HIGH - LOW) * PER_SEMI;       // 300 cases
const STORE = 'pl-learn-v1';

// Case de l'échelle pour chaque case FFT (-1 = hors échelle).
export function makeBandMap(sampleRate, fftSize) {
  const map = new Int16Array(fftSize / 2).fill(-1);
  for (let i = 1; i < map.length; i++) {
    const f = (i * sampleRate) / fftSize;
    const b = Math.floor((69 + 12 * Math.log2(f / 440) - LOW) * PER_SEMI);
    if (b >= 0 && b < NB) map[i] = b;
  }
  return map;
}

// Spectre FFT (amplitudes linéaires) -> spectre sur l'échelle des notes.
export function toBands(mag, map, out = new Float32Array(NB)) {
  out.fill(0);
  for (let i = 0; i < map.length; i++) if (map[i] >= 0) out[map[i]] += mag[i];
  return out;
}

export function sum(v) { let s = 0; for (let i = 0; i < v.length; i++) s += v[i]; return s; }

// Ramène un timbre à une somme de 1.
export function unit(v) {
  const s = sum(v), o = new Float32Array(v.length);
  if (s > 0) for (let i = 0; i < v.length; i++) o[i] = v[i] / s;
  return o;
}

// Décale un timbre de quelques demi-tons (pour les touches non apprises).
export function shift(t, semis) {
  const o = new Float32Array(NB), d = semis * PER_SEMI;
  for (let i = 0; i < NB; i++) { const j = i - d; if (j >= 0 && j < NB) o[i] = t[j]; }
  return unit(o);
}

// Complète les touches passées à partir de la touche apprise la plus proche.
export function fillMissing(templates, refs) {
  const known = templates.map((t, k) => (t ? k : -1)).filter((k) => k >= 0);
  if (!known.length) return null;
  const W = [], R = [];
  for (let k = 0; k < KEYS; k++) {
    if (templates[k]) { W.push(templates[k]); R.push(refs[k]); continue; }
    const j = known.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a));
    W.push(shift(templates[j], k - j)); R.push(refs[j]);
  }
  return { W, R };
}

// NMF (divergence KL), timbres fixes, colonnes de somme 1.
// v : spectre entendu ; W : liste de timbres ; h : quantités (mises à jour sur place).
export function solve(v, W, h, iters = 20) {
  const K = W.length, wh = new Float32Array(NB);
  for (let it = 0; it < iters; it++) {
    wh.fill(1e-9);
    for (let k = 0; k < K; k++) { const w = W[k], a = h[k]; if (a > 0) for (let i = 0; i < NB; i++) wh[i] += w[i] * a; }
    for (let k = 0; k < K; k++) {
      const w = W[k]; let num = 0;
      for (let i = 0; i < NB; i++) if (w[i] > 0) num += (w[i] * v[i]) / wh[i];
      h[k] *= num;
    }
  }
  return h;
}

// Suivi des touches à partir des quantités : une note commence quand sa part
// dépasse « on » fois son niveau appris, et s'arrête sous « off ».
export function createTracker(R, sens = () => 0.4) {
  const state = new Array(KEYS).fill(null), prev = new Float32Array(KEYS), low = new Float32Array(KEYS);
  return function step(h, now, emit) {
    const on = 0.3 * Math.pow(0.3, sens()), off = on * 0.4;   // sensibilité 0 -> 0,3 ; 1 -> 0,09
    for (let k = 0; k < KEYS; k++) {
      const r = h[k] / R[k], n = state[k];
      if (!n && r > on && r > prev[k]) {
        state[k] = { midi: FIRST + k, start: now, end: null }; emit(state[k]); low[k] = r;
      } else if (n && r > on * 2 && r > low[k] * 2.5 && now - n.start > 0.12) {
        n.end = now; state[k] = { midi: FIRST + k, start: now, end: null }; emit(state[k]); low[k] = r; // même touche rejouée
      } else if (n && r < off) { n.end = now; state[k] = null; }
      else if (n) low[k] = Math.min(low[k], r);
      prev[k] = r;
    }
  };
}

// ---------- Mémoire de l'appareil ----------
const b64 = (f) => btoa(String.fromCharCode(...new Uint8Array(f.buffer)));
const unb64 = (s) => new Float32Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);

export function saveModel(m) {
  localStorage.setItem(STORE, JSON.stringify({
    templates: m.templates.map((t) => (t ? b64(t) : null)), refs: m.refs, noise: b64(m.noise), noiseRef: m.noiseRef,
  }));
}
export function loadModel() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE));
    if (!d) return null;
    const templates = d.templates.map((t) => (t ? unb64(t) : null));
    const filled = fillMissing(templates, d.refs);
    if (!filled) return null;
    return { W: [...filled.W, unb64(d.noise)], R: filled.R, noiseRef: d.noiseRef,
      learned: templates.filter(Boolean).length };
  } catch (_) { return null; }
}
export function hasModel() { return !!localStorage.getItem(STORE); }

// ---------- Micro ----------
export async function openAnalyser(stream) {
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 8192; an.smoothingTimeConstant = 0;
  src.connect(an);
  const db = new Float32Array(an.frequencyBinCount), mag = new Float32Array(an.frequencyBinCount);
  const map = makeBandMap(ctx.sampleRate, an.fftSize), v = new Float32Array(NB);
  return {
    ctx,
    read() { // spectre actuel sur l'échelle des notes
      an.getFloatFrequencyData(db);
      for (let i = 0; i < db.length; i++) mag[i] = db[i] > -160 ? Math.pow(10, db[i] / 20) : 0;
      return toBands(mag, map, v);
    },
    close() { if (ctx.state !== 'closed') { src.disconnect(); ctx.close(); } },
  };
}

// Écoute avec le modèle appris. onNote reçoit { midi, start, end } (end mis à jour
// quand la touche est relâchée). Renvoie { tick(now), stop() } : tick à chaque image.
export async function startLearned(stream, model, sens, onNote, onLevel) {
  const a = await openAnalyser(stream);
  const h = new Float32Array(model.W.length).fill(0.01);
  const track = createTracker(model.R, sens); // sens : fonction, lue à chaque image
  return {
    tick(now) {
      const v = a.read(), e = sum(v);
      onLevel(e / (model.noiseRef * 20 || 1));
      for (let k = 0; k < h.length; k++) h[k] = Math.max(h[k], 1e-4 * e); // jamais exactement zéro
      solve(v, model.W, h, 15);
      track(h, now, onNote);
    },
    stop() { a.close(); },
  };
}

// Séance d'apprentissage. ui({ step, midi, learned, text }) est appelée à chaque changement.
export async function startLearning(stream, ui) {
  const a = await openAnalyser(stream);
  const templates = new Array(KEYS).fill(null), refs = new Array(KEYS).fill(1);
  let noise = new Float32Array(NB), noiseN = 0, noiseRef = 0;
  let phase = 'noise', k = 0, t0 = performance.now() / 1000, acc = null, accN = 0, peak = 0, minE = Infinity;
  const say = (text) => ui({ phase, midi: FIRST + k, learned: templates.filter(Boolean).length, text });
  say('Silence, j’écoute la pièce…');

  function next(dk) {
    k = Math.min(KEYS - 1, Math.max(0, k + dk));
    phase = 'wait'; acc = null; accN = 0; peak = 0; minE = Infinity; say('');
  }
  return {
    tick(now) {
      const v = a.read(), e = sum(v);
      if (phase === 'noise') {
        for (let i = 0; i < NB; i++) noise[i] += v[i];
        noiseN++; noiseRef += e;
        if (now - t0 > 2) { noise = unit(noise); noiseRef /= noiseN; phase = 'wait'; minE = Infinity; say(''); }
      } else if (phase === 'wait') {
        minE = Math.min(minE, e);
        if (e > Math.max(noiseRef * 6, 1e-6) && e > minE * 3) { phase = 'attack'; t0 = now; }
      } else if (phase === 'attack') {
        if (now - t0 > 0.06) { phase = 'capture'; t0 = now; acc = new Float32Array(NB); }
      } else if (phase === 'capture') {
        for (let i = 0; i < NB; i++) acc[i] += v[i];
        accN++; peak = Math.max(peak, e);
        if (now - t0 > 0.5) {
          templates[k] = unit(acc); refs[k] = sum(acc) / accN;
          phase = 'release'; t0 = now; say('');
        }
      } else if (phase === 'release') {
        if (e < peak * 0.25 || now - t0 > 1.5) {
          if (k === KEYS - 1) { this.finish(); return; }
          next(1);
        }
      }
    },
    back() { next(-1); },
    skip() { if (k === KEYS - 1) this.finish(); else next(1); },
    finish() {
      a.close();
      if (!templates.some(Boolean)) { phase = 'cancel'; say('Aucune touche apprise.'); return false; }
      saveModel({ templates, refs, noise, noiseRef });
      phase = 'done'; say('');
      return true;
    },
    stop() { a.close(); },
  };
}
