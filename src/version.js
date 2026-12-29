// Version affichée à l'accueil, et mise à jour de l'application.
// À chaque version : changer VERSION ici et CACHE dans sw.js (un test vérifie qu'ils vont ensemble).
export const VERSION = '0.23';

// Suit les mises à jour. show(texte, prête) affiche l'état ; free() dit si l'on peut recharger sans gêner.
// Renvoie { check, apply } : vérifier maintenant, passer à la nouvelle version.
export function followUpdates(show, free) {
  const KEY = 'pl-maj';
  let latest = null, ready = false, busy = false;

  async function check() {
    if (busy || ready) { reloadIfFree(); return; }
    busy = true;
    show('vérification…');
    try {
      const res = await fetch('sw.js', { cache: 'no-store' });
      latest = res.ok && (await res.text()).match(/piano-live-v([\d.]+)/)?.[1];
      if (!latest) throw new Error('version introuvable');
      if (latest === VERSION) show('à jour');
      else await install();
    } catch (e) {
      console.warn(e);
      show(!navigator.onLine || !latest ? 'hors ligne' : 'mise à jour à réessayer');
    }
    busy = false;
  }

  async function install() {
    show(`installation de la ${latest}…`);
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    const worker = reg?.installing || reg?.waiting;
    if (worker) await new Promise((ok, ko) => {
      const look = () => {
        if (worker.state === 'activated') ok();
        if (worker.state === 'redundant') ko(new Error('installation interrompue'));
      };
      worker.addEventListener('statechange', look);
      look();
    });
    ready = true;
    show(`passer à la ${latest}`, true);
    reloadIfFree();
  }

  const tried = () => { try { return sessionStorage.getItem(KEY) === latest; } catch (_) { return true; } };

  // Une seule fois par version : jamais de rechargement en boucle.
  function reloadIfFree() { if (ready && !tried() && free()) apply(); }

  async function apply() {
    if (!ready) return;
    if (tried()) { // déjà rechargé sans effet : le cache contient d'anciens fichiers, on les reprend
      try {
        const cache = await caches.open(`piano-live-v${latest}`);
        await Promise.all((await cache.keys()).map((r) => cache.add(new Request(r.url, { cache: 'reload' }))));
      } catch (e) { console.warn(e); }
    }
    try { sessionStorage.setItem(KEY, latest); } catch (_) {}
    location.reload();
  }
  return { check, apply: () => (ready ? apply() : check()) };
}
