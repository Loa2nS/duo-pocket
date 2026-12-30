#!/bin/bash
# Met la branche « preprod » en ligne a son adresse d'essai : https://loa2ns.github.io/duo-pocket/preprod/
# N'ecrit que dans docs/preprod de la branche main. S'arrete si le moindre fichier de la version utilisee changeait.
# Usage : app/preprod.sh "ce qui est a essayer"      (augmenter d'abord NUMERO dans app/build.py)
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(git branch --show-current)" = preprod ] || { echo "Se placer d'abord sur la branche preprod."; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Enregistrer d'abord les changements (git commit)."; exit 1; }
python3 app/build.py --preprod
intrus=$(find dist/preprod -type f | grep -Ev '^dist/preprod/(\.nojekyll|index\.html|manifest\.webmanifest|sw\.js|version\.json|icons/[a-z0-9-]+\.png|fond/soie-(large|haut)-[0-9a-f]{8}\.mp4)$' || true)
[ -z "$intrus" ] || { echo "Arret : fichiers etrangers dans dist/preprod : $intrus"; exit 1; }
git fetch -q origin main
d=$(mktemp -d); trap 'git worktree remove --force "$d" >/dev/null 2>&1 || true' EXIT
git worktree add -q --detach "$d" origin/main
rm -rf "$d/docs/preprod"; cp -r dist/preprod "$d/docs/preprod"; git -C "$d" add -A -f docs/preprod
if git -C "$d" status --porcelain | cut -c4- | grep -v '^"\?docs/preprod/'; then echo "Arret : ces fichiers ne sont pas ceux de la preprod."; exit 1; fi
if git -C "$d" diff --cached --quiet; then echo "Rien de nouveau a mettre en ligne."; else
  git -C "$d" commit -q -m "Préprod : ${1:-mise à jour}"
  # Derniere verification : hors docs/preprod, main reste identique a ce qui est en ligne
  [ -z "$(git -C "$d" diff --name-only origin/main HEAD -- . ':!docs/preprod')" ] || { echo "Arret : la version utilisee changerait."; exit 1; }
  git -C "$d" push -q origin HEAD:main; echo "Preprod en ligne d'ici une minute."
fi
git push -q origin preprod
