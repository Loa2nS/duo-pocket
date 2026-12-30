# Duo Pocket

Tes jeux Nintendo DS sur iPhone, Android, Mac, PC et TV. La même app existe en version web, qui s'installe et fonctionne sans connexion, et en application locale pour Mac et Windows.

- **Version web : https://loa2ns.github.io/duo-pocket/**
- **Application Mac et Windows : https://github.com/Loa2nS/duo-pocket/releases/latest**

Aucun jeu n'est fourni, à part la démo libre Starfall. Utilise des copies de tes propres cartouches.

## Installer

| Appareil | Comment faire |
| --- | --- |
| iPhone, iPad | Ouvre le lien dans Safari, touche Partager, puis « Sur l'écran d'accueil ». **Importe tes jeux depuis l'app installée** : Safari et l'app ne partagent pas leurs données. |
| Android | Ouvre le lien dans Chrome, puis « Installer l'application ». |
| Mac, Windows | Télécharge l'[application](https://github.com/Loa2nS/duo-pocket/releases/latest). La première ouverture demande une confirmation, expliquée sur cette page. |
| Mac, Windows, sans rien télécharger | Chrome ou Edge : icône d'installation dans la barre d'adresse. Safari : Fichier, « Ajouter au Dock ». |
| TV | Sur l'ordinateur relié à la télé : bouton « Mode TV », ou touche T. |

Versions minimales : iOS ou Safari 16.4, Chrome ou Edge 91. Application : macOS 12, Windows 10.

Sur Mac, l'application et Chrome font tourner les jeux nettement plus vite que Safari, et donnent accès au pavé tactile de la manette PS5.

Un fichier autonome, `Duo Pocket.html`, fait la même chose sans serveur ni installation : il s'ouvre d'un double-clic dans Chrome ou Edge.

## Ajouter des jeux

Bouton **+** ou « Importer », ou glisser-déposer sur ordinateur. Plusieurs fichiers à la fois.

- Formats : `.nds`, `.zip`, `.rar` (4 et 5), `.7z`, y compris une archive dans une archive.
- 512 Mo maximum par jeu. Les jeux réservés à la DSi et les ROM chiffrées sont refusés avec un message clair.
- Un jeu déjà présent est reconnu et n'est pas importé deux fois.

## Synchroniser les appareils

Les sauvegardes, points de reprise, favoris, noms, jaquettes et statistiques circulent seuls par un dépôt **privé** de ton compte GitHub. Les jeux ne sont jamais envoyés.

1. Dans l'app : Réglages, Synchronisation. Deux boutons ouvrent les pages GitHub déjà remplies : créer le dépôt, créer le jeton (« personal access token »).
2. Copie le texte qui commence par `github_pat_` et colle-le dans l'app. GitHub ne l'affiche qu'une fois. Il reste sur l'appareil et n'ouvre que ce dépôt.
3. Sur les autres appareils : « Copier le code » sur le premier, puis colle ce code.

| Moment | Ce qui se passe |
| --- | --- |
| Tu sauvegardes dans un jeu | La sauvegarde part dans la seconde. |
| Tu mets en pause ou tu quittes | Le point de reprise et les statistiques partent. |
| Tu lances un jeu ailleurs | La dernière progression est cherchée avant le démarrage. |
| L'app reste ouverte ailleurs | Elle se met à jour toutes les 10 secondes. |
| Pas de réseau | Tout attend sur l'appareil et part au retour du réseau. |
| Deux appareils ont avancé chacun de leur côté | La progression la plus récente est active, l'autre reste dans la fiche du jeu, « Versions précédentes ». |

## Commandes

| Nintendo DS | Clavier | Manette PS5 |
| --- | --- | --- |
| Croix | Flèches | Croix ou joystick gauche |
| A, B, X, Y | X, Z, S, A | ○, ✕, △, □ |
| L, R | Q, W | L1, R1 |
| Start, Select | Entrée, Maj | Options, Création |
| Stylet | Souris | Pavé tactile, ou joystick droit et R2 |
| Souffler | M | L2 |
| Vitesse rapide | 2 | L3 |
| Inverser les écrans | E | R2 quand le curseur est masqué |
| Menu | Échap | R3 ou PS |

Le **pavé tactile** de la manette PS5 passe par WebHID : Chrome ou Edge, sur ordinateur, après un accord unique dans Réglages, Manette. Safari, iPhone et Android n'y donnent pas accès. Le joystick droit y remplace le stylet.

## Où sont mes données

Dans le stockage du navigateur ou de l'app installée, sur chaque appareil. L'application Mac ou Windows a sa propre bibliothèque, à part de celle du navigateur. Supprimer l'icône de l'app sur iPhone efface tout : active la synchronisation, ou exporte une copie depuis Réglages. Une sauvegarde peut aussi sortir ou entrer au format `.sav` standard depuis la fiche du jeu.

## Limites connues

- Le moteur est DeSmuME, et non melonDS comme dans les versions précédentes. Les fichiers `.sav` passent de l'un à l'autre ; les points de reprise `.duo` des anciennes versions, non.
- Très peu de jeux du commerce ont été essayés pendant le développement. La compatibilité dépend de DeSmuME et peut varier d'un jeu à l'autre.
- Pas de Wi-Fi ni de jeu à plusieurs entre consoles.
- Le micro est simulé par une commande de souffle.

## Développer

| Dossier | Contenu |
| --- | --- |
| `docs/` | Le site publié par GitHub Pages. Produit par `app/build.py`, ne pas modifier à la main. |
| `app/src/` | L'app : bibliothèque (`lib.js`), bandeau du jeu choisi sur téléphone (`bandeau.js`), partie en cours (`play.js`), manettes (`pads.js`), synchronisation (`sync.js`), réglages (`settings.js`), moteur dans son propre fil (`engine.worker.js`), import (`import.worker.js`), styles (`style.css`). |
| `desktop/` | L'application Mac et Windows (Electron). Elle contient la même page que le site, avec sa fenêtre, ses autorisations et ses mises à jour (`main.js`). |
| `engine/` | Moteur DeSmuME modifié et son pont vers le navigateur (`port.cpp`). Les changements sont dans `duo-pocket.patch`. Version compilée dans `dist/`. |
| `archive/` | Lecture des archives : libarchive et liblzma. |
| `art/`, `fonts/` | Fonds, dont la boucle vidéo, icônes, démo, polices. |
| `test/` | Tests automatiques, dont une synchronisation à deux appareils contre un faux GitHub. |
| `test/rendu/` | Banc d'essai du rendu 3D : 200 scènes sur cartouche de test (`scenes.py`), rejouées dans le moteur (`moteurs.mjs`) et comparées à une référence (`compare.py`). `LISSAGE=1` produit les mêmes scènes avec les bords lissés. |

```sh
python3 app/build.py                        # assemble docs/ et dist/Duo Pocket.html
python3 engine/build.py st                  # recompile le moteur (Emscripten 4.x)
bash archive/build.sh                       # recompile la lecture d'archives (Emscripten 4.x, CMake, Ninja)

# tests : Chrome, Playwright pour Python et 7z
python3 test/prepare.py
bash test/all.sh
```

Quelques tests utilisent `test/Blimp.nds` (Blimp Chicken, un jeu amateur), à ajouter soi-même.

Pour publier une nouvelle version : modifier `app/src/`, lancer `python3 app/build.py`, envoyer sur `main`. Les appareils proposent la mise à jour à l'ouverture suivante, l'application Mac ou Windows aussi : elle lit `docs/version.json`, télécharge la nouvelle page et vérifie chaque fichier avant de la proposer.

L'application elle-même n'est à reconstruire que si `desktop/` change. GitHub s'en charge (`.github/workflows/app.yml`), sans refaire ce qui est déjà construit et essayé : augmenter `version` dans `desktop/package.json`, envoyer sur `main`, et les fichiers Mac et Windows arrivent dans « Releases » après avoir été essayés.

```sh
cd desktop && npm install
npm start                                   # lance l'application depuis les sources
npm test                                    # essai complet, mise à jour comprise
npm run mac                                 # ou npm run win : construit dans desktop/sortie/
```

## Préprod

Une version d'essai, à part : https://loa2ns.github.io/duo-pocket/preprod/

- Le code à essayer vit dans la branche `preprod`. La branche `main` reste la version utilisée.
- `app/preprod.sh "ce qui change"` la met en ligne (augmenter d'abord `NUMERO` dans `app/build.py`). Le script n'écrit que dans `docs/preprod` et s'arrête si un autre fichier devait changer.
- La préprod a sa propre bibliothèque, ses propres sauvegardes et son propre cache. Elle refuse le dépôt des vraies sauvegardes. L'assemblage s'arrête si le code utilise un stockage partagé avec la version utilisée (`A_PART` et `etanche` dans `app/build.py`).
- `test/preprod.sh` ouvre les deux versions dans le même navigateur et vérifie qu'elles ne se touchent pas.
- Essai validé : fusionner `preprod` dans `main`, augmenter `VERSION`, `python3 app/build.py`, publier.

## Licence

Duo Pocket est distribué sous licence GPL-2.0 ou ultérieure, celle de son moteur. Les composants et leurs licences sont listés dans [NOTICES.md](NOTICES.md).

Nintendo DS est une marque de Nintendo. Ce projet n'a aucun lien avec Nintendo.
