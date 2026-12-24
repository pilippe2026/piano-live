# Piano Live

Clavier de piano 88 touches en bas de l'écran, notes qui défilent au-dessus, en direct avec le son écouté.
Application web installable (PWA), hébergée gratuitement sur GitHub Pages, sans App Store.

## Modes

| Mode | État | Principe |
|---|---|---|
| Micro en direct | Prototype fonctionnel | Détection monophonique YIN, notes qui montent depuis le clavier |
| Morceau MIDI | Fonctionnel | Notes et accords à jouer, pause, retour de 5 s, vitesse 100 / 75 / 50 % |
| Morceau audio (MP3, M4A, WAV) | Fonctionnel | Le fichier est transcrit sur l'appareil (Basic Pitch), puis joué comme un MIDI, avec le son d'origine ou un son de piano |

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
- `src/yin.js` : détection de hauteur, conversion fréquence / note / touche
- `src/midi.js` : lecteur de fichiers MIDI
- `src/transcribe.js` : fichier audio vers notes, puis reconnaissance des accords
- `src/piano.js` : géométrie et dessin du clavier et des notes
- `src/app.js` : micro, lecture, boucle d'affichage

## Nouvelle version

Changer le nom du cache dans `sw.js` (`CACHE`), sinon les appareils gardent l'ancienne version.

## Limites connues

- Le mode micro ne détecte qu'une note à la fois. Les accords demandent un modèle polyphonique.
- Pas de contenu Spotify : son flux audio est protégé et ses conditions interdisent l'analyse. Sources possibles : micro, fichiers de l'utilisateur, fichiers MIDI.
- Lecture de l'analyseur à chaque image (60 Hz) : suffisant pour un prototype. Pour moins de latence, passer à un AudioWorklet.

## Pistes

1. Séparer les instruments (Demucs) avant la transcription des morceaux avec voix et batterie.
2. Mode apprentissage qui attend la bonne note, avec score.
