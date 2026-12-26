# Piano Live

Clavier de piano 88 touches en bas de l'écran, notes qui défilent au-dessus, en direct avec le son écouté.
Application web installable (PWA), hébergée gratuitement sur GitHub Pages, sans App Store.

## Modes

| Mode | Principe |
|---|---|
| Écouter une musique | Le micro écoute une musique jouée dans la pièce, puis ses notes et accords s'affichent, prêts à jouer |
| Ouvrir un fichier (MP3, M4A, WAV, MIDI) | Même résultat à partir d'un fichier, avec le son d'origine ou un son de piano |
| Jouer en direct | Les notes jouées s'affichent environ 0,2 s après l'attaque |

Les morceaux se lisent avec pause, retour de 5 s et vitesse 100 / 75 / 50 %.

## Reconnaissance des notes

Les musiques écoutées et les fichiers sont transcrits sur l'appareil par Transkun v2 (Yujia Yan, licence MIT), un modèle spécialisé dans le piano, exécuté par ONNX Runtime Web.
Mesure sur 8 extraits de 40 s de vrais enregistrements (jeu de test MAESTRO), son de micro de téléphone simulé, note juste à 50 ms près :

| Moteur | Piano seul (F1) | Avec voix, basse et batterie synthétiques (F1) |
|---|---|---|
| Basic Pitch (jusqu'à la v0.11) | 69 % | 45 % |
| Transkun (v0.12) | 98 % | 88 % |

- « Jouer en direct » utilise Onsets and Frames (Google Magenta, licence Apache 2.0), qui avance image par image. Sur les mêmes extraits au micro simulé : 86 % (F1) et 0,16 s de retard médian, contre 21 % et 1 s pour la détection de la v0.12.
- `vendor/onsets-frames/live.onnx` contient les poids `onsets_frames_uni` de Magenta.js, sans la partie vélocité, convertis en ONNX et en partie en 8 bits.
- Les moteurs pèsent environ 55 Mo en tout. Chacun est téléchargé à sa première utilisation, puis gardé sur l'appareil.
- `net.onnx` et `heads.onnx` sont les poids `2.0.pt` du paquet PyPI `transkun` 2.0.1 convertis en ONNX, avec les multiplications de matrices en 8 bits. `score.onnx` est la partie qui note chaque durée possible.
- `sw.js` ajoute les en-têtes COOP et COEP, sans lesquels le navigateur limite le calcul à un seul cœur.

## Mettre en ligne (GitHub Pages)

1. Dépôt public, branche `main`.
2. Sur GitHub : Settings > Pages > Source « Deploy from a branch », branche `main`, dossier `/ (root)`.
3. L'adresse est `https://<compte>.github.io/<nom-du-dépôt>/`. Le micro fonctionne, car l'adresse est en HTTPS.

## Installer sur iPhone, iPad, Android ou ordinateur

Ouvrir l'adresse dans Safari (iPhone, iPad) ou Chrome (Android, ordinateur), puis « Ajouter à l'écran d'accueil » ou « Installer ».
Rien n'est envoyé sur GitHub : le son du micro est analysé sur l'appareil et n'est jamais enregistré.

## Lancer en local

```
python3 -m http.server 8000
```

Ouvrir http://localhost:8000 (le micro exige localhost ou HTTPS).

## Tests

```
node tests/test.mjs
```

Ils tournent aussi à chaque envoi sur GitHub (onglet « Actions »).

## Structure

- `index.html`, `manifest.webmanifest`, `sw.js` : page, installation et mode hors ligne
- `src/names.js` : noms des notes et numéros de touche
- `src/live.js`, `src/live-engine.js`, `src/live-worker.js` : micro vers notes, en direct
- `src/midi.js` : lecteur de fichiers MIDI
- `src/transcribe.js` : fichier audio ou micro vers notes, puis reconnaissance des accords
- `src/engine.js`, `src/ai-worker.js` : calculs autour du modèle, exécutés dans un fil séparé
- `src/piano.js` : géométrie et dessin du clavier et des notes
- `src/app.js` : micro, lecture, boucle d'affichage

## Nouvelle version

Changer le nom du cache dans `sw.js` (`CACHE`), sinon les appareils gardent l'ancienne version.

## Limites connues

- Le modèle ne connaît que le piano : avec une voix, une basse ou une batterie, des notes sont fausses ou manquent.
- L'écoute d'une musique donne ses notes à la fin, pas en direct : le modèle a besoin de fenêtres de 16 s.
- Pas de contenu Spotify : son flux audio est protégé et ses conditions interdisent l'analyse. Sources possibles : micro, fichiers de l'utilisateur, fichiers MIDI.

## Pistes

1. Séparer les instruments (Demucs) avant la transcription des morceaux avec voix et batterie.
2. Mode apprentissage qui attend la bonne note, avec score.
