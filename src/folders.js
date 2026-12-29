// Dossiers et recherche de « Mes morceaux ». Le dossier est un simple nom gardé avec chaque morceau
// (song.folder, vide = non rangé) : il suit donc le morceau chez les proches, sans rien changer au serveur.
// Un dossier encore vide n'existe que sur cet appareil ; il est partagé avec son premier morceau.

// Texte comparable : sans accents ni majuscules
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/[’`]/g, "'");
export const sameName = (a, b) => plain(a) === plain(b);

// Vrai si chaque mot cherché se trouve dans le nom, dans n'importe quel ordre
export function matches(name, query) {
  const text = plain(name);
  return plain(query).split(/\s+/).every((word) => text.includes(word));
}

// Dossiers des morceaux et dossiers vides, par ordre alphabétique : [{ name, count }]
export function foldersOf(songs, empty = []) {
  const counts = new Map(empty.map((name) => [name, 0]));
  for (const { folder } of songs) if (folder) counts.set(folder, (counts.get(folder) || 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
}
