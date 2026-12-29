// Morceaux enregistrés sur l'appareil (IndexedDB). Rien n'est envoyé ailleurs.
// « songs » : { id, name, date, duration, notes, mic, score } ; « sounds » : le son d'origine, rangé à part
// pour que la liste s'ouvre sans le charger.
let opening = null;
function open() {
  opening ??= new Promise((ok, ko) => {
    const r = indexedDB.open('piano-live', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('songs', { keyPath: 'id', autoIncrement: true });
      r.result.createObjectStore('sounds');
    };
    r.onsuccess = () => { r.result.onclose = () => { opening = null; }; ok(r.result); };
    r.onerror = () => { opening = null; ko(r.error); };
  });
  return opening;
}

// Exécute work(songs, sounds) d'un bloc : tout est enregistré, ou rien.
async function run(mode, work) {
  const db = await open();
  return new Promise((ok, ko) => {
    const t = db.transaction(['songs', 'sounds'], mode);
    const req = work(t.objectStore('songs'), t.objectStore('sounds'));
    t.oncomplete = () => ok(req?.result);
    t.onabort = t.onerror = () => ko(t.error || new Error('enregistrement impossible'));
  });
}

export async function saveSong(song, sound) {
  navigator.storage?.persist?.().catch(() => {}); // demande au navigateur de ne pas faire le ménage
  // Copie complète : un fichier choisi par l'utilisateur peut être déplacé ou supprimé ensuite.
  const copy = sound && new Blob([await sound.arrayBuffer()], { type: sound.type });
  return run('readwrite', (songs, sounds) => {
    const req = songs.add(song);
    req.onsuccess = () => { if (copy) sounds.put(copy, req.result); };
    return req;
  });
}
export const listSongs = async () => (await run('readonly', (s) => s.getAll())).sort((a, b) => b.date - a.date);
export const getSound = (id) => run('readonly', (_, sounds) => sounds.get(id));
// Change une partie d'un morceau : son nom, ou ses réglages de partition.
export const updateSong = (id, change) => run('readwrite', (songs) => {
  songs.get(id).onsuccess = (e) => { if (e.target.result) songs.put({ ...e.target.result, ...change }); };
});
export const deleteSong = (id) => run('readwrite', (songs, sounds) => { songs.delete(id); sounds.delete(id); });
