#!/bin/bash
# Toute la suite. Deux serveurs locaux : simple (8123), et avec isolation de la page comme le site en service (8126)
cd "$(dirname "$0")"
curl -s -o /dev/null http://127.0.0.1:8123/ || { python3 -m http.server 8123 --bind 127.0.0.1 --directory ../docs >/dev/null 2>&1 & }; curl -s -o /dev/null http://127.0.0.1:8126/ || { python3 serveur.py >/dev/null 2>&1 & }; sleep 1
 f='OK  \|ECHEC\|EXC\|ERR\|probleme\|visibles\|ouverture\|apres relance\|hors ligne\|apres rechargement\|reprise\|jeu \|ecran \|vitesse '
run() { echo "== $1"; shift; "$@" 2>&1 | grep "$f" | sed 's/^/  /'; }
run "bibliotheque, archives, points, .sav, copies" env PROF=func timeout 280 python3 t.py phone "$(cat func.txt)" --fresh
run "iPhone" env PROF=ios timeout 150 python3 t.py ios "$(cat ios.txt)" --fresh
run "encoche et barre d'accueil" env PROF=safe timeout 120 python3 t.py ios "$(cat safe.txt)" --fresh
run "110 dispositions de touches" env PROF=over timeout 120 python3 t.py ios "$(cat over.txt)" --fresh
run "pave tactile PS5" env PROF=hid timeout 120 python3 t.py mac "$(cat hid.txt)" --fresh
for e in phone ios mac tv; do run "fond anime, $e" env PROF=fond timeout 120 python3 t.py $e "$(cat fond.txt)" --fresh; done
for e in phone ios; do run "bandeau du jeu, $e" env PROF=bandeau timeout 170 python3 t.py $e "$(cat bandeau.txt)" --fresh; done
run "hors ligne et mise a jour" env SW=1 PROF=pwa timeout 140 python3 t.py phone "$(cat pwa.txt)" --fresh
run "fichier autonome" env URL="file://$PWD/../dist/Duo%20Pocket.html" PROF=file timeout 120 python3 t.py mac "$(cat file.txt)" --fresh
run "synchronisation a deux appareils" timeout 500 python3 sync.py
run "ecrans 30, 60, 120 Hz et irregulier" env PROF=cad timeout 170 python3 t.py mac "$(cat cadence.txt)" --fresh
for c in 18 26 40; do for p in 8123 8126; do run "machine lente, $c ms par image" env COUT=$c URL=http://127.0.0.1:$p/ PROF=lent timeout 60 python3 t.py mac "$(cat lent.txt)" --fresh; done; done
run "avance rapide" env PROF=vit timeout 100 python3 t.py mac "$(cat vitesse.txt)" --fresh
