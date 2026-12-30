# Composants et licences

| Composant | Rôle | Licence | Où |
| --- | --- | --- | --- |
| DeSmuME | Moteur Nintendo DS | GPL-2.0 ou ultérieure | `engine/core/`, auteurs dans `engine/AUTHORS`, texte dans `LICENSE` |
| desmume-wasm, de cell9 | Portage WebAssembly d'origine | GPL-2.0 ou ultérieure | https://github.com/44670/desmume-wasm, version `1015846` |
| libretro-common | Fonctions de fichiers utilisées par DeSmuME | MIT | `engine/core/libretro-common/` |
| libarchive 3.8.1 | Lecture des archives | BSD | `archive/licences/libarchive.txt` |
| liblzma, XZ Utils 5.8.1 | Décompression 7z et xz | 0BSD | `archive/licences/xz.txt`, `archive/licences/xz-0BSD.txt` |
| zlib | Décompression zip | zlib | https://zlib.net, intégrée par Emscripten |
| Emscripten, musl, libc++ | Bibliothèques de base du code compilé | MIT, MIT, Apache-2.0 avec exceptions LLVM | https://emscripten.org |
| Electron, avec Chromium et Node.js | Fenêtre de l'application Mac et Windows | MIT, BSD et autres | https://github.com/electron/electron, licences complètes dans l'application installée |
| Starfall, de Luis Montes | Démo intégrée | MIT | `art/Starfall-MIT.txt` |
| DM Sans | Police | OFL 1.1 | `fonts/OFL-DMSans.txt` |
| Space Grotesk | Police | OFL 1.1 | `fonts/OFL-SpaceGrotesk.txt` |

## Modifications du moteur

Faites pour Duo Pocket en décembre 2026, détaillées dans `engine/duo-pocket.patch` :

- `ROMReader.cpp` : la cartouche est lue par morceaux depuis le stockage du navigateur, au lieu d'être chargée en mémoire.
- `NDSSystem.cpp`, `MMU.h`, `MMU_timing.h` : boucle principale et accès mémoire plus rapides pour WebAssembly.
- `mc.cpp` : la sauvegarde appartient au pont web ; un point de reprise fait avant la première sauvegarde d'un jeu ne bloque plus le moteur.
- `slot1.cpp` : types de cartouche absents ignorés.
- `cheatSystem.h` : remise à zéro des codes accessible au pont web.
- `utils/decrypt/decrypt.cpp` : seules les ROM déjà déchiffrées sont acceptées ; aucune clé de console n'est utilisée.
- `gfx3d.cpp` : les surfaces 3D sont triées par ligne d'écran entière, comme sur la console, et non par position à virgule. C'est ce qui rend visibles les images posées sur une surface, comme les emblèmes des karts. Pas de reflet sur une face tournée dos à la lumière.
- `rasterize.cpp`, `rasterize.h`, `render3D.h` : rendu 3D aligné sur la console, contrôlé avec les scènes de `test/rendu`. Mêmes pixels et mêmes textures en ×1, objets calés sur les couches 2D en ×2, marges du test « même profondeur », ordre des couches très proches, seuil de transparence, opacité sans mélange, identifiants des surfaces translucides, lignes fines continues, surfaces en fil de fer, points lointains. Quand le jeu le demande, les bords sont lissés comme sur la console, d'après la part exacte de chaque pixel couverte par la surface. Contours colorés posés sur le bord des objets, dernière ligne et dernière colonne de l'image dessinées en ×2, arrondi des couleurs de la console. L'intérieur des surfaces est tracé par groupes de quatre pixels.
- `texcache.cpp` : les couleurs intermédiaires des textures compressées sont mélangées sur 5 bits, comme sur la console.
- `matrix.h` : conversions de nombres faites directement par WebAssembly, bien plus rapides.
- `port.cpp` remplace `main.cpp` du portage d'origine.
