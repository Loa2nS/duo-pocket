#!/bin/bash
# Verifie que la preprod et la version utilisee ne se touchent pas. Demande docs/ et dist/preprod assembles.
cd "$(dirname "$0")"; d=$(mktemp -d); export SITE="$d/duo-pocket"; cp -r ../docs "$SITE"; rm -rf "$SITE/preprod"; cp -r ../dist/preprod "$SITE/preprod"
python3 -m http.server 8125 --bind 127.0.0.1 --directory "$d" >/dev/null 2>&1 & s=$!; trap 'kill $s; rm -rf "$d"' EXIT; sleep 1
SW=1 URL=http://127.0.0.1:8125/duo-pocket/ PROF=preprod timeout 200 python3 -u t.py mac "$(cat preprod.txt)" --fresh 2>&1 | tee /tmp/preprod.log | grep -v "agent-proxy\|accounts.google\|GL Driver"
grep -q "reussis$" /tmp/preprod.log
