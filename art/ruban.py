#!/usr/bin/env python3
"""Fabrique soie-haut.mp4, la boucle du telephone tenu droit, a partir de la video 4K d'origine (3840 x 2160, 60 images/s, 10 s).

L'image d'origine finit dans le noir et la vague ne la traverse qu'une fois : etiree sur un ecran haut, elle laisserait le bas vide.
On la prolonge en ruban : trois passages superposes, celui du milieu en miroir, pour que la vague reparte la ou elle sort.
style.css (« #bg .w b ») refait le meme montage avec l'image fixe, et lib.js (CUT.haut) donne ces mesures au lecteur.

Usage : python3 art/ruban.py video-4K.mp4        (ffmpeg et numpy)"""
import os, subprocess, sys
import numpy as np
AXE, X0, LARG, PAS = 2478, 1400, 2000, 1240   # dans l'image d'origine : axe du miroir, debut et largeur de la partie gardee, distance entre deux passages
W, HP, H, N = 1000, 1080, 2000, 300           # sortie : largeur, hauteur d'un passage, hauteur totale, nombre d'images
X1 = 2 * AXE - X0 - LARG; L0, L1 = min(X0, X1), max(X0, X1) + LARG; w = (L1 - L0) // 2
src = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', sys.argv[1], '-frames:v', str(N), '-vf', f'fps=30,crop={L1 - L0}:2160:{L0}:0,scale={w}:{HP}:flags=lanczos,format=rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
# Qualite constante du debut a la fin (no-mbtree, ipratio) : sinon la premiere image est plus nette que la derniere et la reprise de la boucle se voit.
x264 = 'aq-mode=3:aq-strength=1.10:ref=4:me=umh:subme=8:trellis=2:bframes=3:rc-lookahead=50:keyint=300:min-keyint=150:scenecut=0:8x8dct=1:no-mbtree=1:ipratio=1.1:pbratio=1.1'
out = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', f'{W}x{H}', '-r', '30', '-i', '-', '-vf', 'setparams=range=tv', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-x264-params', x264, '-profile:v', 'high',
                        '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', '-an', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'soie-haut.mp4')], stdin=subprocess.PIPE)
g = np.random.default_rng(7); grain = (g.random((H, W), np.float32) + g.random((H, W), np.float32) - 1) * .75 / 255   # grain fixe, invisible : evite les paliers dans le noir
gris = np.array([.2126, .7152, .0722], np.float32); neutre = bytes([128]) * (W * H // 2)
t = np.linspace(0, 1, int(HP * .30), dtype=np.float32); bord = np.ones(HP, np.float32); bord[:len(t)] = t * t * (3 - 2 * t); bord = bord[:, None]   # haut adouci des passages 2 et 3
a, b = (X0 - L0) // 2, (X1 - L0) // 2
for i in range(N):
    f = np.frombuffer(src.stdout.read(w * HP * 3), np.uint8).reshape(HP, w, 3).astype(np.float32) @ gris / 255
    droit, miroir = f[:, a:a + W], f[:, b:b + W][:, ::-1]; o = np.zeros((H, W), np.float32)
    for y, c in ((0, droit), (PAS // 2, miroir * bord), (PAS, droit * bord)):
        h = min(HP, H - y); o[y:y + h] = 1 - (1 - o[y:y + h]) * (1 - c[:h])   # meme calcul que « mix-blend-mode: screen »
    out.stdin.write((16 + np.clip(o + grain, 0, 1) * 219 + .5).astype(np.uint8).tobytes() + neutre)
out.stdin.close(); sys.exit(out.wait())
