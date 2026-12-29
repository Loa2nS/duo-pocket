#!/usr/bin/env python3
"""Refait duo-pocket.patch : patch.py dossier/desmume/src (version d'origine citee dans NOTICES.md)."""
import difflib, os, sys
ICI = os.path.dirname(os.path.abspath(__file__)); SRC = sys.argv[1]; out = []
def lire(p): t = open(p, encoding='latin-1', newline='').read().split('\n'); return [x + '\n' for x in t[:-1]] + ([t[-1]] if t[-1] else [])   # fins de ligne d'origine gardees

for d, _, fs in sorted(os.walk(ICI + '/core')):
    for f in sorted(fs):
        r = os.path.relpath(os.path.join(d, f), ICI + '/core'); o = os.path.join(SRC, r)
        if not f.endswith(('.cpp', '.h', '.c')) or not os.path.exists(o): continue
        a, b = lire(o), lire(os.path.join(d, f))
        if a != b: out += difflib.unified_diff(a, b, 'a/' + r, 'b/' + r); print(r)
open(ICI + '/duo-pocket.patch', 'w', encoding='latin-1', newline='').write(''.join(x if x.endswith('\n') else x + '\n\\ No newline at end of file\n' for x in out))
