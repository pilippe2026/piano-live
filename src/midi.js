// Lecteur minimal de fichiers MIDI standard (SMF, formats 0 et 1).
// parseMidi(arrayBuffer) -> [{ midi, start, end, velocity, ring }] (temps en secondes)
// ring : fin du son quand la pédale le prolonge après que la touche est relâchée

export function parseMidi(arrayBuffer) {
  const data = new DataView(arrayBuffer);
  let pos = 0;

  const u8 = () => data.getUint8(pos++);
  const u16 = () => { const v = data.getUint16(pos); pos += 2; return v; };
  const u32 = () => { const v = data.getUint32(pos); pos += 4; return v; };
  const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(u8()); return s; };
  const vlq = () => {
    let v = 0, b;
    do { b = u8(); v = (v << 7) | (b & 0x7f); } while (b & 0x80);
    return v;
  };

  if (str(4) !== 'MThd') throw new Error('Fichier MIDI invalide');
  u32(); // longueur de l'en-tête (6)
  u16(); // format
  const nTracks = u16();
  const division = u16();
  if (division & 0x8000) throw new Error('Division SMPTE non gérée');

  const tempos = [{ tick: 0, usPerQuarter: 500000 }];
  const events = []; // { tick, type: 'on'|'off'|'pedal', midi, velocity, ch }

  for (let t = 0; t < nTracks; t++) {
    if (str(4) !== 'MTrk') throw new Error('Piste MIDI invalide');
    const len = u32();
    const endPos = pos + len;
    let tick = 0, running = 0;

    while (pos < endPos) {
      tick += vlq();
      let status = data.getUint8(pos);
      if (status < 0x80) status = running; else { pos++; if (status < 0xf0) running = status; }

      if (status === 0xff) {
        const type = u8();
        const mlen = vlq();
        if (type === 0x51 && mlen === 3) {
          tempos.push({ tick, usPerQuarter: (u8() << 16) | (u8() << 8) | u8() });
        } else {
          pos += mlen;
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const skip = vlq(); // à lire avant : vlq avance déjà pos
        pos += skip;
      } else {
        const kind = status & 0xf0, ch = status & 15;
        const a = u8();
        const b = (kind === 0xc0 || kind === 0xd0) ? 0 : u8();
        if (kind === 0x90 && b > 0) events.push({ tick, type: 'on', midi: a, velocity: b, ch });
        else if (kind === 0x80 || kind === 0x90) events.push({ tick, type: 'off', midi: a, ch });
        else if (kind === 0xb0 && a === 64) events.push({ tick, type: 'pedal', down: b >= 64, ch });
      }
    }
    pos = endPos;
  }

  tempos.sort((x, y) => x.tick - y.tick);
  const tickToSec = (tick) => {
    let sec = 0, lastTick = 0, us = tempos[0].usPerQuarter;
    for (let i = 1; i < tempos.length && tempos[i].tick < tick; i++) {
      sec += ((tempos[i].tick - lastTick) * us) / division / 1e6;
      lastTick = tempos[i].tick;
      us = tempos[i].usPerQuarter;
    }
    return sec + ((tick - lastTick) * us) / division / 1e6;
  };

  events.sort((x, y) => x.tick - y.tick);
  // Le canal 10 est la batterie : ses « notes » sont des tambours et des cymbales, pas des touches.
  const drums = events.some((e) => e.type === 'on' && e.ch !== 9) ? 9 : -1;
  const open = new Map(), held = new Map(); // held : par canal, notes relâchées que la pédale prolonge
  const notes = [];
  const lift = (ch, tick, only) => {
    held.set(ch, (held.get(ch) || []).filter((n) => {
      if (only !== undefined && n.midi !== only) return true;
      const ring = tickToSec(tick);
      if (ring > n.end) n.ring = ring;
      return false;
    }));
  };
  const pedal = new Set();
  for (const ev of events) {
    if (ev.ch === drums) continue;
    if (ev.type === 'pedal') {
      if (ev.down) pedal.add(ev.ch); else { pedal.delete(ev.ch); lift(ev.ch, ev.tick); }
    } else if (ev.type === 'on') {
      for (const ch of held.keys()) lift(ch, ev.tick, ev.midi); // la même corde, rejouée
      open.set(ev.midi, { tick: ev.tick, velocity: ev.velocity });
    } else if (open.has(ev.midi)) {
      const o = open.get(ev.midi);
      open.delete(ev.midi);
      const note = { midi: ev.midi, start: tickToSec(o.tick), end: tickToSec(ev.tick), velocity: o.velocity };
      notes.push(note);
      if (pedal.has(ev.ch)) held.set(ev.ch, [...(held.get(ev.ch) || []), note]);
    }
  }
  const last = events.length ? events[events.length - 1].tick : 0;
  for (const ch of held.keys()) lift(ch, last);
  return notes.sort((x, y) => x.start - y.start);
}

// Notes -> fichier MIDI (format 0, piano, 120 à la noire). L'inverse de parseMidi.
// program : son demandé au lecteur (0 = piano, 25 = guitare folk)
export function writeMidi(notes, name = '', program = 0) {
  const PPQ = 480, TICKS = PPQ * 2; // 120 à la noire : deux noires par seconde
  const events = [];
  for (const n of notes) {
    const a = Math.round(Math.max(0, n.start) * TICKS), b = Math.max(a + 1, Math.round(n.end * TICKS));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity ?? 64)));
    events.push([a, 0x90, n.midi, vel], [b, 0x80, n.midi, 0]);
  }
  events.sort((x, y) => x[0] - y[0] || x[1] - y[1]); // au même instant, on relâche avant de rejouer
  const varlen = (v) => {
    const out = [v & 127];
    while ((v >>= 7)) out.unshift((v & 127) | 128);
    return out;
  };
  const title = new TextEncoder().encode(name);
  const track = [0, 0xff, 3, ...varlen(title.length), ...title, 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xc0, program];
  let last = 0;
  for (const [t, ...bytes] of events) { track.push(...varlen(t - last), ...bytes); last = t; }
  track.push(0, 0xff, 0x2f, 0);
  const n = track.length;
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 255,
    0x4d, 0x54, 0x72, 0x6b, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...track]);
}
