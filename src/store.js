// Morceaux enregistrés sur l'appareil (IndexedDB). L'envoi à la famille est dans family.js.
// « songs » : { id, name, date, duration, notes, mic, score, folder, opened (dernière ouverture sur cet appareil) } et, pour le partage :
// uid (le même sur tous les appareils), todo et soundTodo (à envoyer), edit (compte les changements),
// remoteSound (son disponible en ligne), deleted (supprimé ici, pas encore ailleurs). « sounds » : le son d'origine, rangé à part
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
    const req = songs.add({ ...song, uid: crypto.randomUUID(), todo: true, soundTodo: !!copy, edit: 0 });
    req.onsuccess = () => { if (copy) sounds.put(copy, req.result); };
    return req;
  });
}
const all = () => run('readonly', (s) => s.getAll());
export const listSongs = async () => (await all()).filter((s) => !s.deleted).sort((a, b) => b.date - a.date);
export const getSound = (id) => run('readonly', (_, sounds) => sounds.get(id));
export const putSound = (id, sound) => run('readwrite', (_, sounds) => { sounds.put(sound, id); });
// Remplace un morceau par change(morceau), s'il existe encore.
const edit = (id, change) => run('readwrite', (songs) => {
  songs.get(id).onsuccess = (e) => { if (e.target.result) songs.put(change(e.target.result)); };
});
// Change une partie d'un morceau : son nom, ou ses réglages de partition.
export const updateSong = (id, change) => edit(id, (s) => ({ ...s, ...change, todo: true, edit: (s.edit || 0) + 1 }));
// Retient quand un morceau a été ouvert sur cet appareil. Rien n'est à envoyer à la famille.
export const markOpened = (id) => edit(id, (s) => (s.deleted ? s : { ...s, opened: Date.now() }));
// Range des morceaux dans un dossier ('' : aucun), tous ou aucun.
export const moveSongs = (ids, folder) => run('readwrite', (songs) => {
  for (const id of ids) songs.get(id).onsuccess = (e) => {
    const s = e.target.result;
    if (s && !s.deleted) songs.put({ ...s, folder, todo: true, edit: (s.edit || 0) + 1 });
  };
});
// shared : garde une trace de la suppression, pour la transmettre à la famille.
export const deleteSong = (id, shared) => run('readwrite', (songs, sounds) => {
  sounds.delete(id);
  if (!shared) { songs.delete(id); return; }
  songs.get(id).onsuccess = (e) => {
    const s = e.target.result;
    if (s?.uid) songs.put({ id, uid: s.uid, deleted: true, todo: true }); else songs.delete(id);
  };
});

// ---------- Partage ----------
export const pending = async () => (await all()).filter((s) => s.uid && (s.todo || s.soundTodo));
// what ('song' ou 'sound') est envoyé ; un changement fait pendant l'envoi reste à envoyer.
export const sent = (s, what) => (s.deleted ? run('readwrite', (songs) => { songs.delete(s.id); })
  : edit(s.id, (now) => (now.deleted ? now
    : what === 'sound' ? { ...now, soundTodo: false } : { ...now, todo: now.edit !== s.edit })));
// Arrivée dans la famille : tout ce qui est sur l'appareil est à envoyer.
export const markAll = () => run('readwrite', (songs, sounds) => {
  songs.openCursor().onsuccess = (e) => {
    const c = e.target.result;
    if (!c) return;
    const s = c.value;
    sounds.getKey(s.id).onsuccess = (k) => {
      c.update(s.deleted ? s : { ...s, uid: s.uid || crypto.randomUUID(), todo: true, edit: s.edit || 0, soundTodo: k.target.result !== undefined });
      c.continue();
    };
  };
});
// Range les changements reçus : [{ uid, deleted, sound, song }]
export const receive = (changes) => run('readwrite', (songs, sounds) => {
  songs.getAll().onsuccess = (e) => {
    const known = new Map(e.target.result.map((s) => [s.uid, s]));
    for (const { uid, deleted, sound, song } of changes) {
      const s = known.get(uid);
      if (deleted) { if (s) { songs.delete(s.id); sounds.delete(s.id); } }
      else if (s?.deleted) continue;                                   // supprimé ici : la suppression va partir
      else if (s?.todo) songs.put({ ...s, remoteSound: sound });       // changé ici : notre version va partir
      // Une ancienne version de l'application renvoie le morceau sans son dossier : on garde le nôtre, et on le renvoie.
      else songs.put({ ...s, ...song, uid, remoteSound: sound, todo: !!s?.folder && song.folder === undefined });
    }
  };
});
export async function missingSounds() {
  const have = new Set(await run('readonly', (_, sounds) => sounds.getAllKeys()));
  return (await all()).filter((s) => s.remoteSound && !s.deleted && !have.has(s.id));
}
