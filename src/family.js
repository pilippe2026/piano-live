// Partage des morceaux en famille : envoie les changements de cet appareil, puis reçoit ceux des autres.
// Le serveur est dans partage/ (Cloudflare Worker). Sans code de famille, rien n'est envoyé.
import { pending, sent, markAll, receive, missingSounds, getSound, putSound } from './store.js';

const SERVER = 'https://piano-live-famille.pilippe.workers.dev';
const KEY = 'pl-famille'; // { code, since } : since = dernier changement reçu
const MAX_SOUND = 25 * 1024 * 1024; // au-delà, seules les notes sont partagées

let state = null;
try { state = JSON.parse(localStorage.getItem(KEY)); } catch (_) {}
function setState(next) {
  state = next;
  if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY);
}

export const familyCode = () => state?.code || '';
export const showCode = (code) => code.replace(/(.{4})(?=.)/g, '$1-');
// Accepte un code tapé à la main ou un lien d'invitation entier. Renvoie '' si ce n'en est pas un.
export function readCode(text) {
  const code = text.replace(/^.*#famille=/s, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === 12 ? code : '';
}

async function call(path, { code = state?.code, ...options } = {}) {
  const res = await fetch(SERVER + path, { ...options, headers: { ...options.headers, ...(code && { Authorization: `Bearer ${code}` }) } });
  if (!res.ok) throw Object.assign(new Error(`partage : ${res.status}`), { status: res.status });
  return res;
}

// 'none' (service absent ou hors ligne), 'new' (famille à créer) ou 'ready'
export async function serverState() {
  try { return (await (await call('/etat')).json()).created ? 'ready' : 'new'; } catch (_) { return 'none'; }
}
export async function createFamily() {
  const { code } = await (await call('/famille', { method: 'POST' })).json();
  await enter(code);
}
export async function joinFamily(code) {
  await call('/morceaux?depuis=999999999', { code }); // code refusé : erreur 401
  await enter(code);
}
async function enter(code) {
  await markAll(); // les morceaux déjà sur l'appareil rejoignent ceux de la famille
  setState({ code, since: 0 });
}
export const leaveFamily = () => setState(null); // les morceaux reçus restent sur l'appareil

let running = null, again = false;
// Un seul échange à la fois ; un changement survenu pendant l'échange en relance un.
// onSongs() est appelé quand la liste a changé. Renvoie false si l'échange a échoué.
export function sync(onSongs) {
  if (!state) return Promise.resolve(true);
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do { again = false; await exchange(onSongs); } while (again && state);
      return true;
    } catch (e) { console.error(e); return false; }
    finally { running = null; }
  })();
  return running;
}

async function exchange(onSongs) {
  const mine = state?.code;
  const left = () => state?.code !== mine; // la famille a été quittée pendant l'échange
  for (const s of await pending()) {
    if (left()) return;
    const path = `/morceaux/${s.uid}`;
    if (s.deleted) { await call(path, { method: 'DELETE' }); await sent(s, 'song'); continue; }
    if (s.todo) {
      const { name, date, duration, mic, score, notes, folder = '', instrument } = s;
      try { await call(path, { method: 'PUT', body: JSON.stringify({ name, date, duration, mic, score, notes, folder, instrument }) }); }
      catch (e) { if (e.status !== 413 && e.status !== 400) throw e; } // trop long : il reste sur cet appareil
      await sent(s, 'song');
    }
  }
  for (let more = true; more;) {
    const page = await (await call(`/morceaux?depuis=${state.since}`)).json();
    if (left()) return;
    if (page.songs.length) {
      await receive(page.songs);
      setState({ ...state, since: page.songs.at(-1).rev });
      onSongs();
    }
    more = page.more;
  }
  // Les sons viennent en dernier : s'ils bloquent (place, réseau), les notes sont déjà partagées.
  for (const s of await pending()) {
    if (left()) return;
    if (s.soundTodo) {
      const sound = await getSound(s.id);
      if (sound && sound.size <= MAX_SOUND) {
        try { await call(`/morceaux/${s.uid}/son`, { method: 'PUT', body: sound, headers: { 'Content-Type': sound.type || 'audio/mpeg' } }); }
        catch (e) { if (e.status !== 404 && e.status !== 413) throw e; }
      }
      await sent(s, 'sound');
    }
  }
  for (const s of await missingSounds()) {
    if (left()) return;
    try { await putSound(s.id, await (await call(`/morceaux/${s.uid}/son`)).blob()); }
    catch (e) { if (e.status !== 404 && e.name !== 'QuotaExceededError') throw e; }
  }
}
