# Piano Live

Piano ou guitare, au choix à l'accueil. Au piano : clavier 88 touches en bas de l'écran, notes qui défilent au-dessus. À la guitare : tablature qui défile et manche en bas de l'écran.
Application web installable (PWA), hébergée gratuitement sur GitHub Pages, sans App Store.

## Modes

| Mode | Principe |
|---|---|
| Écouter | Le micro écoute une musique jouée dans la pièce ou votre piano, puis ses notes et accords s'affichent, prêts à jouer |
| Ouvrir un fichier (MP3, M4A, WAV, MIDI) | Même résultat à partir d'un fichier, avec le son d'origine ou un son de piano |
| Mes morceaux | Les morceaux enregistrés sur l'appareil : ranger dans des dossiers, rechercher, ouvrir, renommer, exporter en partition (PDF) ou en MIDI, supprimer |

Les morceaux se lisent avec pause, retour de 5 s et vitesse 100 / 75 / 50 %. Toucher les notes lance la lecture ou la met en pause (espace et flèche gauche sur ordinateur).

## Apprendre un morceau

Le bouton « Apprendre » du lecteur propose deux façons de travailler, sur un passage répété en boucle ou sur tout le morceau, à deux mains ou une seule :

- **Avec l'app** : la musique défile et l'app joue les deux mains, la vôtre ou l'autre. Le tempo peut monter de 50 à 100 %, par pas de 10 % à chaque tour.
- **L'app m'écoute** (piano seulement) : le morceau s'arrête sur chaque note ou accord et n'avance que lorsqu'il l'entend au micro. Les bonnes touches passent au vert ; « Passer cette note » avance à la main.

La séparation des mains est estimée (`splitHands` de `src/score.js`) : elle peut se tromper quand les mains se croisent.

L'écoute utilise Onsets and Frames (Google Magenta, licence Apache 2.0, 20 Mo téléchargés à la première utilisation). Ce modèle se trompait trop quand il devait deviner les notes ; ici, `src/follow.js` ne lui demande que les notes attendues.
Mesure sur 70 s de 8 enregistrements de concert (jeu de test MAESTRO), son de micro de téléphone simulé, deux niveaux de bruit :

| Mesure | Peu de bruit | Plus de bruit |
|---|---|---|
| Notes attendues entendues | 97 % | 96 % |
| Étapes bloquées alors que la note est jouée, hors étude la plus rapide | 5 % | 7 % |
| Étape à un ou deux demi-tons près acceptée à tort | 3 sur 773 | 5 sur 773 |

Une note à l'octave est plus souvent confondue (3 à 6 %). Dans un passage très rapide (Schubert, op. 90 n° 4), une étape sur trois bloque au tempo de concert. Pas encore mesuré : un vrai téléphone, un débutant, un piano désaccordé.
Une note jouée mais pas entendue est rattrapée quand les deux étapes suivantes le sont.

## Reconnaissance des notes

Les musiques écoutées et les fichiers sont transcrits sur l'appareil par Transkun v2 (Yujia Yan, licence MIT), un modèle spécialisé dans le piano, exécuté par ONNX Runtime Web.
Mesure sur 8 extraits de 40 s de vrais enregistrements (jeu de test MAESTRO), son de micro de téléphone simulé, note juste à 50 ms près :

| Moteur | Piano seul (F1) | Avec voix, basse et batterie synthétiques (F1) |
|---|---|---|
| Basic Pitch (jusqu'à la v0.11) | 69 % | 45 % |
| Transkun (v0.12) | 98 % | 88 % |

- Le moteur pèse environ 35 Mo. Il est téléchargé à sa première utilisation, puis gardé sur l'appareil.
- L'affichage pendant le jeu (v0.13, Onsets and Frames, F1 86 %) a été retiré en v0.14 : trop de fausses notes.
- `net.onnx` et `heads.onnx` sont les poids `2.0.pt` du paquet PyPI `transkun` 2.0.1 convertis en ONNX, avec les multiplications de matrices en 8 bits. `score.onnx` est la partie qui note chaque durée possible.
- `sw.js` ajoute les en-têtes COOP et COEP, sans lesquels le navigateur limite le calcul à un seul cœur.

## Guitare

Le choix fait à l'accueil s'applique à tous les morceaux, nouveaux ou enregistrés : le même s'ouvre au clavier ou en tablature.
`src/tab.js` choisit la corde et la case de chaque note (accordage standard, sans capodastre) : la suite de doigtés la plus confortable pour la main. Les notes hors de l'étendue de la guitare changent d'octave, celles qu'aucun doigté ne permet sont retirées.

Transkun, entraîné sur du piano, reconnaît aussi la guitare. Mesure sur 12 extraits de 24 s composés avec de vraies notes de guitare folk et nylon, son de micro de téléphone simulé, à 50 ms près :

| Moteur | Mélodie | Arpèges | Accords grattés | Ensemble (F1) |
|---|---|---|---|---|
| Transkun (gardé) | 97 % | 98 % | 94 % | 96 % |
| Basic Pitch | 84 % | 78 % | 82 % | 81 % |

Ce ne sont pas des enregistrements de guitaristes : les glissés, tirés, bends et la guitare électrique ne sont pas mesurés.

## Sons

Piano de concert, le son par défaut : Salamander Grand Piano V3, d'Alexander Holm, licence CC BY 3.0 (détails et modifications dans `vendor/piano/LICENSE`).
L'auteur doit rester cité dans l'application (bas de « Mes morceaux »).

Le bouton « Son » du lecteur propose quatre sons par instrument, listés dans `src/sound.js` ; le choix est gardé sur l'appareil.
La guitare acoustique vient de FreePats (licence GPL 3, à garder avec les fichiers de `vendor/sounds/acier`) et la classique de l'université de l'Iowa (sans restriction). Les autres sons viennent de MuseScore General (licence MIT). Détails dans `vendor/sounds/LICENSE`, tous à citer. Ils pèsent de 0,6 à 5,6 Mo et sont téléchargés quand on les choisit, sauf la guitare acoustique, gardée d'office.

## Partition

`src/rhythm.js` retrouve les temps et les mesures, `src/score.js` écrit le MusicXML (rythme, deux mains, tonalité), Verovio (licence LGPL 3.0, `vendor/verovio`) le grave et `src/pdf.js` en fait un PDF A4.
Mesure sur 37 enregistrements de pianistes (jeu ASAP, répertoire classique difficile), une minute environ par morceau : temps justes à 60 % (F1, à 70 ms près), 72 % en acceptant une notation deux ou trois fois plus lente ou plus rapide ; mesure à trois temps ou non : juste 31 fois sur 37 ; armure juste 27 fois sur 37.
L'utilisateur peut corriger la mesure, la longueur des notes et le premier temps ; ses réglages sont gardés avec le morceau.
À la guitare, la partition a une portée et une tablature.
Une seule voix par main : une note tenue sous une mélodie est raccourcie.

## Partage en famille

Dossier `partage/` : un petit service Cloudflare (Worker, base D1, stockage KV), gratuit dans la limite de 1 Go de sons et 500 Mo de notes.
Installation : bouton ci-dessous, sans changer le nom `piano-live-famille`, puis dans l'application « Mes morceaux » > « Partager » > « Créer le partage ».

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/pilippe2026/piano-live/tree/main/partage)

- L'adresse de l'application est publique : c'est le code de famille (12 caractères, tiré au sort, seule son empreinte est gardée en ligne) qui protège les morceaux.
- Une seule famille par installation. Code perdu : vider la table `family` de la base, puis recréer le partage ; les morceaux restent.
- Un son de plus de 25 Mo (environ 10 min au micro) n'est pas partagé, ses notes le sont.
- Deux changements en même temps sur un morceau : le dernier envoyé gagne. Une suppression l'emporte toujours.

## Mettre en ligne (GitHub Pages)

1. Dépôt public, branche `main`.
2. Sur GitHub : Settings > Pages > Source « Deploy from a branch », branche `main`, dossier `/ (root)`.
3. L'adresse est `https://<compte>.github.io/<nom-du-dépôt>/`. Le micro fonctionne, car l'adresse est en HTTPS.

## Installer sur iPhone, iPad, Android ou ordinateur

Ouvrir l'adresse dans Safari (iPhone, iPad) ou Chrome (Android, ordinateur), puis « Ajouter à l'écran d'accueil » ou « Installer ».
Le son du micro est analysé sur l'appareil. Il n'est gardé que si l'on enregistre le morceau, et n'est envoyé en ligne que si l'on a rejoint le partage en famille.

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
- `src/sound.js` : sons des pianos et des guitares
- `src/rhythm.js`, `src/score.js`, `src/score-worker.js`, `src/pdf.js` : partition
- `src/version.js` : version affichée et mises à jour
- `src/store.js` : morceaux enregistrés sur l'appareil (IndexedDB)
- `src/folders.js` : dossiers et recherche de « Mes morceaux »
- `src/family.js`, `partage/` : partage en famille, côté application et côté serveur
- `src/midi.js` : lecture et écriture de fichiers MIDI
- `src/transcribe.js` : fichier audio ou micro vers notes, puis reconnaissance des accords
- `src/engine.js`, `src/ai-worker.js` : calculs autour du modèle, exécutés dans un fil séparé
- `src/practice.js` : mains et passages à répéter
- `src/follow.js`, `src/live.js`, `src/live-engine.js`, `src/live-worker.js` : écoute qui attend la bonne note
- `src/piano.js` : géométrie et dessin du clavier et des notes
- `src/tab.js`, `src/guitar.js` : doigtés de guitare ; dessin de la tablature et du manche
- `src/worlds.js` : univers visuels (nuit, pluie, lanternes) ; leurs couleurs de boutons sont dans `index.html`
- `src/app.js` : micro, lecture, boucle d'affichage

## Nouvelle version

Changer `VERSION` dans `src/version.js` et le nom du cache dans `sw.js` (`CACHE`), sinon les appareils gardent l'ancienne version. Un test vérifie que les deux vont ensemble.
L'accueil affiche la version et la compare à celle en ligne. Une nouvelle version s'installe seule ; l'écran se recharge si personne ne s'en sert, sinon un bouton le propose.

## Limites connues

- Le modèle ne connaît que le piano : avec une voix, une basse ou une batterie, des notes sont fausses ou manquent.
- « Écouter » donne les notes à la fin, pas pendant le jeu : le modèle a besoin de fenêtres de 16 s.
- Guitare : accordage standard seulement, sans capodastre ni effets (glissés, bends).
- Pas de contenu Spotify : son flux audio est protégé et ses conditions interdisent l'analyse. Sources possibles : micro, fichiers de l'utilisateur, fichiers MIDI.

## Pistes

1. Séparer les instruments (Demucs) avant la transcription des morceaux avec voix et batterie.
2. Mode « L'app m'écoute » à la guitare.
