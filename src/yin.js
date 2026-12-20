// Détection de hauteur monophonique (algorithme YIN).
// detectPitch(buffer, sampleRate) -> { freq, prob } ou null si aucune note claire.

export function detectPitch(buf, sampleRate, threshold = 0.2) {
  const half = Math.floor(buf.length / 2);
  const d = new Float32Array(half);

  // 1) Fonction de différence
  for (let tau = 1; tau < half; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const delta = buf[i] - buf[i + tau];
      sum += delta * delta;
    }
    d[tau] = sum;
  }

  // 2) Différence cumulée normalisée
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau < half; tau++) {
    running += d[tau];
    d[tau] = running === 0 ? 1 : (d[tau] * tau) / running;
  }

  // 3) Premier minimum sous le seuil
  let tauEst = -1;
  for (let tau = 2; tau < half; tau++) {
    if (d[tau] < threshold) {
      while (tau + 1 < half && d[tau + 1] < d[tau]) tau++;
      tauEst = tau;
      break;
    }
  }
  // Aucun minimum sous le seuil (vrai piano, pièce bruyante) : on prend le
  // minimum global s'il reste assez net.
  if (tauEst === -1) {
    let best = 2;
    for (let tau = 3; tau < half; tau++) if (d[tau] < d[best]) best = tau;
    if (d[best] >= 0.5) return null;
    tauEst = best;
  }

  // 4) Interpolation parabolique pour affiner la période
  const x0 = tauEst > 1 ? tauEst - 1 : tauEst;
  const x2 = tauEst + 1 < half ? tauEst + 1 : tauEst;
  let better = tauEst;
  if (x0 !== tauEst && x2 !== tauEst) {
    const s0 = d[x0], s1 = d[tauEst], s2 = d[x2];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (denom !== 0) better = tauEst + (s2 - s0) / denom;
  }

  return { freq: sampleRate / better, prob: 1 - d[tauEst] };
}

export function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

// Fréquence -> numéro MIDI (flottant). La4 = 440 Hz = MIDI 69.
export function freqToMidi(freq, a4 = 440) {
  return 69 + 12 * Math.log2(freq / a4);
}

export const NOTE_NAMES = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];

export function midiToName(midi) {
  return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
}

// Numéro de touche de piano (1 à 88) : La0 = 1, Do8 = 88.
export function midiToKey(midi) {
  return midi - 20;
}

// Détection par spectre (somme des harmoniques), utile quand une note
// précédente résonne encore : on l'applique à la différence entre deux
// spectres successifs, qui ne contient que la note qui vient d'être jouée.
// mag : amplitudes linéaires (fftSize / 2 cases). Renvoie { midi, score } ou null.
export function spectralPitch(mag, sampleRate, fftSize, lo = 21, hi = 108) {
  const binHz = sampleRate / fftSize;
  const at = (f) => {
    const b = Math.round(f / binHz);
    if (b < 1 || b + 1 >= mag.length) return 0;
    return Math.max(mag[b - 1], mag[b], mag[b + 1]);
  };
  let best = null, total = 0;
  for (let i = 0; i < mag.length; i++) total += mag[i];
  if (total <= 0) return null;
  for (let m = lo; m <= hi; m++) {
    const f = 440 * 2 ** ((m - 69) / 12);
    let s = 0;
    for (let h = 1; h <= 6; h++) {
      // légère inharmonicité du piano : les harmoniques montent un peu
      s += at(f * h * Math.sqrt(1 + 0.0004 * h * h)) / Math.pow(h, 0.3);
    }
    if (!best || s > best.score) best = { midi: m, score: s };
  }
  return best;
}
