#!/usr/bin/env python3
"""Compare deux rendus : compare.py dossier reference essai [seuil %]. Un pixel est juste si une couleur proche existe a un pixel pres dans l'autre image."""
import sys, os, numpy as np
D, A, B = sys.argv[1:4]; S = float(sys.argv[4]) if len(sys.argv) > 4 else 0.0
def lire(f, e): z = 2 if e.endswith('2') else 1; p = np.frombuffer(open(f'{D}/{f}.{e}', 'rb').read(), np.uint8).reshape(192 * z, 256 * z, 3).astype(np.int16); return p[::z, ::z] if z > 1 else p
def manque(a, b, tol=44):   # pixels de a sans equivalent dans b
    ok = np.zeros(a.shape[:2], bool); q = np.pad(b, ((1, 1), (1, 1), (0, 0)), 'edge')
    for dy in range(3):
        for dx in range(3): ok |= np.abs(a - q[dy:dy + 192, dx:dx + 256]).max(2) <= tol
    return ~ok
R = []
for f in sorted(x[:-4] for x in os.listdir(D) if x.endswith('.nds')):
    a, b = lire(f, A), lire(f, B); fond = np.abs(a - a[0, 0]).max(2) > 12; m = manque(a, b) | manque(b, a); n = max(300, int((fond | (np.abs(b - b[0, 0]).max(2) > 12)).sum())); R.append((100 * m.sum() / n, f))
R.sort(reverse=True); print(len([r for r in R if r[0] <= S]), 'scenes sous', S, '% /', len(R))
for p, f in R:
    if p > S: print(f'{p:6.2f} %  {f}')
