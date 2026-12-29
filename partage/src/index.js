// Partage des morceaux en famille (Cloudflare Worker). Une seule famille par installation.
// Le premier appareil qui crée la famille reçoit un code ; sans ce code, rien n'est lisible ni modifiable.
// Base DB : les morceaux (nom, notes, réglages). Stockage SOUNDS : le son d'origine.
const ORIGINS = [/^https:\/\/pilippe2026\.github\.io$/, /^http:\/\/localhost(:\d+)?$/];
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // sans 0/O, 1/I/L
const MAX_SONG = 1_900_000;         // une ligne de la base est limitée à 2 Mo
const MAX_SOUND = 25 * 1024 * 1024; // limite du stockage
const PAGE = 10;

let tables = null;
const prepare = (db) => (tables ??= db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS family (id INTEGER PRIMARY KEY CHECK (id = 1), hash TEXT NOT NULL)'),
  db.prepare(`CREATE TABLE IF NOT EXISTS songs (uid TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL,
    sound TEXT NOT NULL DEFAULT '', deleted INTEGER NOT NULL DEFAULT 0)`),
  db.prepare('CREATE INDEX IF NOT EXISTS songs_rev ON songs (rev)'),
]).catch((e) => { tables = null; throw e; }));

const hash = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');

function newCode() {
  let code = '';
  while (code.length < 12) {
    const [b] = crypto.getRandomValues(new Uint8Array(1));
    if (b < 248) code += ALPHABET[b % 31]; // 248 = 8 x 31 : tirage équitable
  }
  return code;
}

const NEXT = '(SELECT COALESCE(MAX(rev), 0) + 1 FROM songs)'; // numéro du prochain changement

async function answer(req, env) {
  const url = new URL(req.url), db = env.DB;
  const json = (data, status = 200) => Response.json(data, { status });
  await prepare(db);

  if (url.pathname === '/etat' && req.method === 'GET') {
    return json({ created: !!(await db.prepare('SELECT id FROM family').first()) });
  }
  if (url.pathname === '/famille' && req.method === 'POST') {
    const code = newCode();
    const { meta } = await db.prepare('INSERT OR IGNORE INTO family (id, hash) VALUES (1, ?)').bind(await hash(code)).run();
    return meta.changes ? json({ code }) : json({ error: 'déjà créée' }, 409);
  }

  const code = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const family = await db.prepare('SELECT hash FROM family').first();
  if (!family || family.hash !== await hash(code)) return json({ error: 'code inconnu' }, 401);

  if (url.pathname === '/morceaux' && req.method === 'GET') {
    const since = Number(url.searchParams.get('depuis')) || 0;
    const { results } = await db.prepare('SELECT * FROM songs WHERE rev > ? ORDER BY rev LIMIT ?').bind(since, PAGE).all();
    // data est déjà du JSON : on l'insère tel quel.
    const songs = results.map((r) => `{"uid":"${r.uid}","rev":${r.rev},"deleted":${!!r.deleted},"sound":${!!r.sound},"song":${r.data}}`);
    return new Response(`{"songs":[${songs}],"more":${results.length === PAGE}}`, { headers: { 'Content-Type': 'application/json' } });
  }

  const [, uid, sound] = url.pathname.match(/^\/morceaux\/([0-9a-f-]{36})(\/son)?$/) || [];
  if (!uid) return json({ error: 'adresse inconnue' }, 404);

  if (!sound && req.method === 'PUT') {
    const data = await req.text();
    if (new TextEncoder().encode(data).length > MAX_SONG) return json({ error: 'trop long' }, 413);
    let song = null;
    try { song = JSON.parse(data); } catch (_) {}
    if (typeof song?.name !== 'string' || !Array.isArray(song.notes)) return json({ error: 'morceau illisible' }, 400);
    // Un morceau supprimé le reste, même si un appareil resté hors ligne le renvoie.
    await db.prepare(`INSERT INTO songs (uid, rev, data) VALUES (?1, ${NEXT}, ?2)
      ON CONFLICT (uid) DO UPDATE SET rev = excluded.rev, data = excluded.data WHERE deleted = 0`).bind(uid, data).run();
    return json({ ok: true });
  }
  if (!sound && req.method === 'DELETE') {
    await db.prepare(`INSERT INTO songs (uid, rev, data, deleted) VALUES (?1, ${NEXT}, 'null', 1)
      ON CONFLICT (uid) DO UPDATE SET rev = excluded.rev, data = 'null', sound = '', deleted = 1`).bind(uid).run();
    await env.SOUNDS.delete(uid);
    return json({ ok: true });
  }
  if (sound && req.method === 'PUT') {
    const row = await db.prepare('SELECT deleted FROM songs WHERE uid = ?').bind(uid).first();
    if (!row || row.deleted) return json({ error: 'morceau inconnu' }, 404);
    if (Number(req.headers.get('Content-Length')) > MAX_SOUND) return json({ error: 'trop lourd' }, 413);
    const body = await req.arrayBuffer();
    if (body.byteLength > MAX_SOUND) return json({ error: 'trop lourd' }, 413);
    const type = req.headers.get('Content-Type') || 'audio/mpeg';
    await env.SOUNDS.put(uid, body);
    await db.prepare(`UPDATE songs SET rev = ${NEXT}, sound = ? WHERE uid = ? AND deleted = 0`).bind(type, uid).run();
    return json({ ok: true });
  }
  if (sound && req.method === 'GET') {
    const row = await db.prepare("SELECT sound FROM songs WHERE uid = ? AND sound <> ''").bind(uid).first();
    const body = row && await env.SOUNDS.get(uid, 'stream');
    if (!body) return json({ error: 'son inconnu' }, 404);
    return new Response(body, { headers: { 'Content-Type': row.sound, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox' } });
  }
  return json({ error: 'non prévu' }, 405);
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    let res;
    if (req.method === 'OPTIONS') res = new Response(null, { status: 204 });
    else {
      try { res = await answer(req, env); }
      catch (e) { console.error(e); res = Response.json({ error: 'panne' }, { status: 500 }); }
    }
    res = new Response(res.body, res);
    res.headers.set('Vary', 'Origin');
    res.headers.set('Cache-Control', 'no-store');
    if (ORIGINS.some((o) => o.test(origin))) {
      res.headers.set('Access-Control-Allow-Origin', origin);
      res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
      res.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.headers.set('Access-Control-Max-Age', '86400');
    }
    return res;
  },
};
