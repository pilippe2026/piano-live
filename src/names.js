// Noms des notes et numéros de touche (La0 = MIDI 21 = touche 1).
export const NOTE_NAMES = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];

export function midiToName(midi) {
  return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
}

// Numéro de touche de piano (1 à 88) : La0 = 1, Do8 = 88.
export function midiToKey(midi) {
  return midi - 20;
}
