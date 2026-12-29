#!/usr/bin/env python3
"""Scenes de controle du moteur 3D. Usage : scenes.py dossier"""
import sys, os, math, random; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from outils import *
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True); FAITES = []
def ecrire(nom, s): open(f'{OUT}/{nom}.nds', 'wb').write(cartouche(nom, s.octets())); FAITES.append(nom)
BL, RO, VE, BU, JA, GR = 0x7fff, rgb(31, 0, 0), rgb(0, 31, 0), rgb(4, 8, 31), rgb(31, 31, 0), rgb(16, 16, 16)
def scene(w=False, d=6, fov=40, **k): s = Scene(w=w, **k); s.proj(persp(fov, 4 / 3, .5, 100)); s.vue(trans(0, 0, -d)); return s
def carre(x, y, r, c=BL, uv=(16, 16), z=0, r2=None):
    q = r2 or r; u, v = uv; return [(x - r, y - q, z, c, 0, v), (x + r, y - q, z, c, u, v), (x + r, y + q, z, c, u, 0), (x - r, y + q, z, c, 0, 0)]
# ---- textures
rnd = random.Random(7); PAL = [rgb(rnd.randrange(32), rnd.randrange(32), rnd.randrange(32)) for _ in range(256)]; PAL[0] = rgb(31, 10, 25); PAL[1] = rgb(31, 31, 31); PAL[2] = rgb(31, 0, 0); PAL[3] = rgb(0, 20, 31)
def motif(w, h, n):   # dessin reconnaissable : cadre, diagonale, lettre
    def f(x, y):
        if x in (0, w - 1) or y in (0, h - 1): return 1 % n
        if abs(x * h - y * w) < max(w, h): return 2 % n
        return ((x * 8 // w) + (y * 8 // h) * 3) % n
    return f
def tex_i(w, h, bits, f):
    o = bytearray(); k = 8 // bits
    for y in range(h):
        for x in range(0, w, k): o.append(sum((f(x + i, y) & ((1 << bits) - 1)) << (i * bits) for i in range(k)))
    return bytes(o)
def tex_a(w, h, abits, f): return bytes(((min((1 << abits) - 1, (x * (1 << abits)) // w)) << (8 - abits)) | (f(x, y) & ((1 << (8 - abits)) - 1)) for y in range(h) for x in range(w))
def tex_d(w, h, f): return b''.join(struct.pack('<H', PAL[f(x, y) % 64] | (0x8000 if (x + y) % 5 else 0)) for y in range(h) for x in range(w))
FMT = {1: ('a3i5', lambda w, h: tex_a(w, h, 3, motif(w, h, 32)), 32), 2: ('i2', lambda w, h: tex_i(w, h, 2, motif(w, h, 4)), 4), 3: ('i4', lambda w, h: tex_i(w, h, 4, motif(w, h, 16)), 16), 4: ('i8', lambda w, h: tex_i(w, h, 8, motif(w, h, 200)), 256), 6: ('a5i3', lambda w, h: tex_a(w, h, 5, motif(w, h, 8)), 8), 7: ('direct', lambda w, h: tex_d(w, h, motif(w, h, 64)), 0)}
for f, (n, g, np) in FMT.items():
    for mode in (0, 1, 2):
        s = scene(d3=0x9); s.r(0x480, BL)
        for i in range(32): s.avant(0x380 + i * 2, rgb(min(31, i + 6), i, 31 - i), True)
        for i, (w, h) in enumerate(((16, 16), (32, 64), (128, 32))):
            t = s.texture(w, h, f, g(w, h), PAL[:np] if np else None, c0=(i != 1)); s.attr(mode=mode, idp=i + 1); s.tex(t); s.faces(1, [(p[0], p[1], p[2], (BL, rgb(20, 24, 31), rgb(31, 16, 8), BL)[j], p[4], p[5]) for j, p in enumerate(carre(-1.4 + i * 1.4, .7, .62, uv=(w, h)))])
            s.attr(mode=mode, idp=i + 5, alpha=16); s.faces(1, carre(-1.4 + i * 1.4, -.8, .62, rgb(24, 31, 20), uv=(w, h)))
        ecrire(f'tex_{n}_mode{mode}', s)
# compressee 4x4 : quatre modes de blocs
def tex4x4(w, h):
    a = bytearray(); b = bytearray()
    for by in range(h // 4):
        for bx in range(w // 4):
            a += struct.pack('<I', sum(((x + y * 2 + bx) & 3) << ((y * 4 + x) * 2) for y in range(4) for x in range(4))); b += struct.pack('<H', ((bx + by) % 4) << 14 | ((bx % 8) * 2))
    return bytes(a), bytes(b)
s = scene(); a, b = tex4x4(64, 64); t = s.texture(64, 64, 5, a, PAL[:64]); s.dt = s.dt.ljust(0x20000, b'\0') + b   # index dans l'emplacement 1
s.x4 = True; s.attr(); s.tex(t); s.faces(1, carre(0, 0, 1.6, uv=(64, 64))); X4 = s
# repetitions et symetries
for rep in range(16):
    s = scene(); t = s.texture(16, 16, 3, FMT[3][1](16, 16), PAL[:16], rep=rep, c0=True); s.attr(); s.tex(t); s.faces(1, [(p[0], p[1], p[2], BL, p[4] - 20, p[5] - 20) for p in carre(0, 0, 1.7, uv=(56, 56))]); ecrire(f'tex_rep{rep:02d}', s)
# generation de coordonnees : 1 coordonnee, 2 normale, 3 sommet, avec matrice de texture
def norm(x, y, z): L = math.sqrt(x * x + y * y + z * z); f = lambda v: max(-512, min(511, int(round(v / L * 511)))) & 1023; return f(x) | f(y) << 10 | f(z) << 20
def globe(s, r=1.3, n=10, m=7, coul=None, normale=True, uv=(32, 32), pos=(0, 0, 0)):
    P = lambda i, j: (r * math.sin(math.pi * j / m) * math.cos(2 * math.pi * i / n), r * math.cos(math.pi * j / m), r * math.sin(math.pi * j / m) * math.sin(2 * math.pi * i / n))
    for j in range(m):
        s.r(0x500, 3)
        for i in range(n + 1):
            for k in (j, j + 1):
                x, y, z = P(i, k)
                s.r(0x488, (int(i * uv[0] * 16 / n) & 0xffff) | (int(k * uv[1] * 16 / m) & 0xffff) << 16)
                if normale: s.r(0x484, norm(x, y, z))
                if coul is not None: s.r(0x480, coul)   # apres la normale, qui recalcule la couleur
                X, Y, Z = (int(round(v * 4096)) & 0xffff for v in (x + pos[0], y + pos[1], z + pos[2])); s.r(0x48c, X | Y << 16, Z)
        s.r(0x504, 0)
MT = {'ident': ident(), 'ech': ech(.5, 2, 1), 'rot': mul(rot('z', 30), trans(4, 2, 0)), 'neg': mul(ech(-1, 1, 1), trans(32, 0, 0))}
for mode in (1, 2, 3):
    for n, m in MT.items():
        s = scene(d=5); t = s.texture(32, 32, 3, FMT[3][1](32, 32), PAL[:16], rep=3); s.r(0x480, BL)
        k = 1 if mode == 1 else 8 if mode == 2 else 8
        s.r(0x440, 3); s.r(0x458, *[fx(m[i][j] * (k if (mode > 1 and i < 3) else 1)) for i in range(4) for j in range(4)]); s.r(0x440, 2); s.attr(); s.tex((t[0] | mode << 30, t[1])); globe(s, coul=BL); ecrire(f'texgen{mode}_{n}', s)
for n, cmds in {'scale': [(0x46c, [fx(2), fx(.5), fx(1)])], 'mult43': [(0x464, [fx(v) for v in (1, .5, 0, -.5, 1, 0, 0, 0, 1, 6, 3, 0)])], 'mult33': [(0x468, [fx(v) for v in (0, 1, 0, -1, 0, 0, 0, 0, 1)])], 'trans': [(0x470, [fx(8), fx(-5), 0])], 'load43': [(0x45c, [fx(v) for v in (1, 0, 0, 0, 1, 0, 0, 0, 1, 12, 7, 0)])], 'push': [(0x46c, [fx(2), fx(2), fx(1)]), (0x444, [0]), (0x454, [0]), (0x448, [1])], 'store': [(0x46c, [fx(3), fx(1), fx(1)]), (0x44c, [0]), (0x454, [0]), (0x450, [0])]}.items():
    s = scene(d=5); t = s.texture(32, 32, 3, FMT[3][1](32, 32), PAL[:16], rep=3); s.r(0x440, 3); s.r(0x454, 0)
    for a, v in cmds: s.r(a, *v)
    s.r(0x440, 2); s.attr(); s.tex((t[0] | 1 << 30, t[1])); globe(s, coul=BL); ecrire(f'texmat_{n}', s)
# ---- eclairage
LUM = lambda s, i, v, c: (s.r(0x4c8, i << 30 | norm(*v)), s.r(0x4cc, i << 30 | c))
for n, (dif, spe, tab) in {'diffus': (rgb(24, 20, 10) | rgb(6, 6, 8) << 16, 0, 0), 'speculaire': (rgb(16, 4, 4) | rgb(4, 4, 4) << 16, rgb(31, 31, 31) | rgb(0, 0, 4) << 16, 0), 'brillance': (rgb(10, 10, 20) | rgb(2, 2, 2) << 16, rgb(31, 28, 10) | 1 << 15, 1), 'sommet': (rgb(28, 20, 6) | 1 << 15 | rgb(8, 4, 4) << 16, 0, 0)}.items():
    for tex in (0, 1):
        s = scene(d=5); s.mat(2, trans(0, 0, 0)); LUM(s, 0, (-.4, -.6, -.7), BL); LUM(s, 1, (.8, .1, -.3), rgb(8, 12, 31)); s.r(0x4c0, dif); s.r(0x4c4, spe)
        if tab: s.r(0x4d0, *[sum(min(255, int(((i * 4 + k) / 127) ** 3 * 255)) << (8 * k) for k in range(4)) for i in range(32)])
        s.mat(2, mul(rot('y', 25), trans(0, 0, -5))); t = s.texture(32, 32, 3, FMT[3][1](32, 32), PAL[:16], rep=3); s.attr(lum=3); s.tex(t if tex else None); globe(s); ecrire(f'lum_{n}_{tex}', s)
# ---- transparence, identifiants, ordre
def base_tr(s): s.attr(idp=1); s.tex(); s.faces(1, carre(0, 0, 1.2, rgb(26, 8, 6), z=-1))
for n, k in {'simple': {}, 'profondeur': dict(profT=1), 'memeid': dict(idp2=3)}.items():
    for man in (0, 1):
        s = scene(manuel=bool(man)); base_tr(s); s.attr(alpha=12, idp=3, profT=k.get('profT', 0)); s.faces(1, carre(-.4, .3, .9, BU)); s.attr(alpha=20, idp=k.get('idp2', 4), profT=k.get('profT', 0)); s.faces(1, carre(.4, -.3, .9, VE, z=-.5)); ecrire(f'trans_{n}_{"manuel" if man else "auto"}', s)
s = scene(d3=0x1); base_tr(s); s.attr(alpha=12, idp=3); s.faces(1, carre(-.4, .3, .9, BU)); ecrire('trans_sans_melange', s)
for ref in (0, 8, 15, 16, 24):
    s = scene(d3=0xd); s.avant(0x340, ref, True); base_tr(s); t = s.texture(32, 32, 6, FMT[6][1](32, 32), PAL[:8]); s.attr(idp=3); s.tex(t); s.faces(1, carre(0, 0, 1.4, uv=(32, 32))); ecrire(f'alphatest_{ref:02d}', s)
s = scene(); base_tr(s); s.attr(alpha=0, idp=4); s.faces(1, carre(0, 0, 1.4, JA)); s.faces(0, [(-1.5, -1.2, 0, VE), (1.5, -1.0, 0, VE), (.2, 1.5, 0, VE)]); ecrire('filaire', s)
# opaque dans un polygone transparent, puis transparent de meme identifiant par-dessus
s = scene(); base_tr(s); t = s.texture(32, 32, 1, FMT[1][1](32, 32), PAL[:32]); s.attr(idp=3); s.tex(t); s.faces(1, carre(-.2, .1, 1.0, uv=(32, 32))); s.attr(alpha=14, idp=3); s.tex(); s.faces(1, carre(.3, -.2, .9, VE, z=.4)); ecrire('trans_opaque_puis_meme', s)
s = scene(); base_tr(s); s.attr(alpha=14, idp=3); s.tex(); s.faces(1, carre(-.2, .1, 1.0, VE)); t = s.texture(32, 32, 1, FMT[1][1](32, 32), PAL[:32]); s.attr(idp=5); s.tex(t); s.faces(1, carre(.1, .1, .8, uv=(32, 32), z=.3)); s.attr(alpha=14, idp=3); s.tex(); s.faces(1, carre(.4, -.2, .9, BU, z=.5)); ecrire('trans_opaque_efface_id', s)
# ---- ombres
def cube(s, x, y, z, r, c=None, h=None):
    h = h or r; V = [(x + a * r, y + b * h, z + d * r) for a in (-1, 1) for b in (-1, 1) for d in (-1, 1)]
    F = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]; C = [RO, VE, BU, JA, GR, BL]
    for i, f in enumerate(F): s.faces(1, [V[k] + (c if c is not None else C[i],) for k in f])
for n, k in {'simple': dict(ids=6, alpha=14), 'memeid': dict(ids=2, alpha=14), 'dense': dict(ids=6, alpha=30), 'texture': dict(ids=6, alpha=20, tex=1), 'double': dict(ids=6, alpha=14, deux=1)}.items():
    for w in (0, 1):
        s = scene(w=bool(w), d=7); s.vue(mul(rot('x', 28), trans(0, 0, -7))); s.attr(idp=2); s.tex(); s.faces(1, [(-2.5, -.8, 2, rgb(20, 22, 14)), (2.5, -.8, 2, rgb(20, 22, 14)), (2.5, -.8, -2.5, rgb(14, 18, 12)), (-2.5, -.8, -2.5, rgb(14, 18, 12))]); s.attr(idp=3); cube(s, 0, .3, 0, .5)
        for q in range(2 if k.get('deux') else 1):
            s.attr(mode=3, alpha=k['alpha'], face=1, idp=0); cube(s, .5 + q * .5, -.6, .3, .7, 0, .5); s.attr(mode=3, alpha=k['alpha'], face=2, idp=k['ids'])
            if k.get('tex'): t = s.texture(32, 32, 1, FMT[1][1](32, 32), PAL[:32], rep=3); s.tex(t)
            s.r(0x488, 0); cube(s, .5 + q * .5, -.6, .3, .7, 0 if not k.get('tex') else BL, .5); s.tex()
        ecrire(f'ombre_{n}_{"W" if w else "Z"}', s)
# ---- profondeur
for w in (0, 1):
    p = 'W' if w else 'Z'; s = scene(w=bool(w)); s.vue(mul(rot('y', 35), trans(0, 0, -6))); s.attr(idp=1); cube(s, 0, 0, 0, .9); s.attr(idp=2); cube(s, .8, .4, .3, .6); ecrire(f'prof_cubes_{p}', s)
    s = scene(w=bool(w)); s.attr(face=1, idp=1); s.faces(1, carre(0, 0, 1.2, RO)); s.attr(face=2, idp=2); s.faces(1, carre(.3, .3, 1, VE)); s.attr(face=1, idp=3); s.faces(1, carre(-.3, -.3, 1, BU)); s.attr(face=3, idp=4); s.faces(1, list(reversed(carre(-.6, .6, .8, JA)))); s.faces(1, carre(.6, -.6, .8, GR)); ecrire(f'prof_faces_{p}', s)
    s = scene(w=bool(w)); s.attr(face=1, idp=1); s.faces(1, list(reversed(carre(0, 0, 1.2, RO)))); s.attr(face=2, idp=2); s.faces(1, carre(.3, .3, 1, VE)); s.attr(face=3, idp=3); s.faces(1, carre(-.4, -.4, 1, BU)); ecrire(f'prof_dos_puis_face_{p}', s)
    for pr in (0x1000, 0x4000, 0x7000): s = scene(w=bool(w), prof=pr); s.vue(mul(rot('x', -75), trans(0, 0, -6))); s.attr(); s.faces(1, carre(0, 0, 2.5, JA)); ecrire(f'prof_effacement_{p}_{pr:x}', s)
# ---- contours et brouillard
def decor(s, br=0): s.vue(mul(mul(rot('y', 30), rot('x', 25)), trans(0, 0, -7))); s.attr(idp=8, brouillard=br); cube(s, -1, 0, 0, .7, GR); s.attr(idp=16, brouillard=br); cube(s, 1, 0, 0, .7, JA); s.attr(idp=17, brouillard=br); cube(s, .4, .7, .4, .4, BL); s.attr(idp=40, alpha=16, brouillard=br); s.faces(1, carre(0, -.3, 1, BU, z=1.2))
for w in (0, 1):
    p = 'W' if w else 'Z'; s = scene(w=bool(w), d3=0x29)
    for i in range(8): s.avant(0x330 + i * 2, [RO, VE, BU, JA, rgb(31, 0, 31), rgb(0, 31, 31), BL, rgb(31, 16, 0)][i], True)
    decor(s); ecrire(f'contours_{p}', s)
    for n, al in (('couleur', 0), ('alpha', 0x40)):
        for sh in (3, 6):
            s = scene(w=bool(w), d3=0x89 | al | sh << 8); s.avant(0x358, rgb(28, 28, 31) | 31 << 16); s.avant(0x35c, 0x7000 if not w else 0x0004, True)
            for i in range(8): s.avant(0x360 + i * 4, sum(min(127, (i * 4 + k) * 4) << (8 * k) for k in range(4)))
            decor(s, 1); ecrire(f'brouillard_{n}_{sh}_{p}', s)
# ---- geometrie : decoupe, bandes, formats de sommets, cadrage, piles
for n, v in {'gauche': (-3, 0, -5), 'droite': (3, 0, -5), 'haut': (0, 2.4, -5), 'bas': (0, -2.4, -5), 'proche': (0, -.4, -1.1), 'loin': (0, 0, -99.6)}.items():
    s = scene(); s.vue(mul(rot('y', 40), trans(*v))); t = s.texture(32, 32, 3, FMT[3][1](32, 32), PAL[:16], rep=3); s.attr(loin=int(n == 'loin')); s.tex(t); cube(s, 0, 0, 0, .9 if n != 'loin' else 7.5); s.faces(1, [(x, y, z, c, u, w_) for x, y, z, c, u, w_ in carre(0, 0, 1.4 if n != 'loin' else 7.9, BL, uv=(64, 64), z=.95 if n != 'loin' else 7.6)]); ecrire(f'decoupe_{n}', s)
s = scene(); s.attr(); s.faces(2, [(-1.5 + i * .5, (.6 if i % 2 else -.6) + math.sin(i) * .2, 0, [RO, VE, BU, JA][i % 4]) for i in range(8)]); s.faces(3, [(-1.5 + (i // 2) * .75, (-1.5 if i % 2 else -.9), 0, [BL, GR, RO, BU][i % 4]) for i in range(10)]); ecrire('bandes', s)
s = scene(); s.attr(); c = lambda v: int(round(v * 64)) & 1023; h = lambda v: int(round(v * 4096)) & 0xffff
s.r(0x500, 1)
for q, (x, y, z) in enumerate([(-1.5, -1, 0), (-.2, -1, 0), (-.2, .8, 0), (-1.5, .8, 0)]): s.r(0x480, [RO, VE, BU, JA][q]); s.r(0x490, c(x) | c(y) << 10 | c(z) << 20)
s.r(0x480, BL); s.r(0x48c, h(.2) | h(-1) << 16, 0); s.r(0x480, RO); s.r(0x494, h(1.4) | h(-1) << 16); s.r(0x480, VE); s.r(0x49c, h(1) | h(.4) << 16); s.r(0x480, BU); s.r(0x498, h(.2) | h(.2) << 16); s.r(0x504, 0)
s.r(0x500, 1); s.r(0x480, JA); s.r(0x48c, h(-.6) | h(1.1) << 16, 0); d = lambda v: int(round(v * 4096)) & 1023
for a, b in ((.12, 0), (0, .12), (-.12, 0)): s.r(0x4a0, d(a) | d(b) << 10)
s.r(0x504, 0); ecrire('formats_sommets', s)
s = scene(); s.r(0x580, 20 | 30 << 8 | 180 << 16 | 150 << 24); s.vue(mul(rot('y', 35), trans(0, 0, -6))); s.attr(); cube(s, 0, 0, 0, 1.2); ecrire('cadrage', s)
s = scene(); s.r(0x440, 1); s.vue(trans(0, 0, -6)); s.r(0x444, 0); s.r(0x470, fx(-1), 0, 0); s.attr(); s.faces(1, carre(0, 0, .5, RO)); s.r(0x44c, 5); s.r(0x448, 1); s.faces(1, carre(0, 0, .5, VE)); s.r(0x450, 5); s.r(0x470, 0, fx(1.1), 0); s.faces(1, carre(0, 0, .4, BU)); s.r(0x454, 0); s.r(0x45c, *[fx(v) for v in (1, 0, 0, 0, 1, 0, 0, 0, 1, 1.2, 0, -6)]); s.r(0x468, *[fx(v) for v in (.7, .7, 0, -.7, .7, 0, 0, 0, 1)]); s.faces(1, carre(0, 0, .5, JA)); ecrire('piles', s)
s = Scene(); s.proj(ortho(-128, 128, -96, 96, -100, 100)); s.vue(ech(16, 16, 16)); s.attr(); t = s.texture(64, 64, 4, FMT[4][1](64, 64), PAL); s.tex(t); s.faces(1, carre(-3, 0, 2, uv=(64, 64))); s.faces(1, carre(3, 0, 2, uv=(64, 64), z=1)); s.tex(); s.faces(0, [(-1, -5, 0, RO), (1, -5, 0, VE), (0, -3, 0, BU)]); ecrire('ortho', s)
# ---- autocollants : image posee sur une surface avec le test "meme profondeur", comme les emblemes des karts (camera de l'ecran de choix du kart)
def rond16(n=32):
    v = lambda x, y: 0 if math.hypot(x - 15.5, y - 15.5) > 13.5 else 2 if abs(x - y * .3 - 10) < 3 or abs(x + y * .3 - 21) < 2.5 else 1
    return bytes(v(x, y) | v(x + 1, y) << 4 for y in range(n) for x in range(0, n, 2))
CAPOT = [(-.10, .10, .42), (.10, .10, .42), (.13, .22, .05), (-.13, .22, .05)]; AVANT = [(-.12, -.02, .46), (.12, -.02, .46), (.10, .10, .42), (-.10, .10, .42)]; COTE = [(.10, .10, .42), (.12, -.02, .46), (.2, .02, .05), (.13, .22, .05)]
def capot(w, decal, tour, alpha=31, ide=3):
    s = Scene(w=bool(w)); s.proj(persp(40, 4 / 3, .125, 100)); s.vue(mul(mul(mul(ech(2, 2, 2), rot('y', tour)), rot('x', 24)), trans(0, 0, -5))); t = s.texture(32, 32, 3, rond16(), [0, BL, RO] + [0] * 13, c0=True)
    s.attr(idp=3, face=2); s.tex()
    for f, c in ((CAPOT, rgb(28, 27, 20)), (AVANT, rgb(25, 24, 17)), (COTE, rgb(22, 21, 15))): s.faces(1, [q + (c,) for q in f])
    s.attr(idp=ide, egal=1, face=2, alpha=alpha); s.tex(t); s.faces(1, [(x, y + .94 * decal, z + .34 * decal, BL) + uv for (x, y, z), uv in zip(CAPOT, ((-6, 40), (38, 40), (38, -8), (-6, -8)))]); return s
for w in (0, 1):
    for h in (0, 1, 2, 4):
        for i, a in enumerate((-47, -18, 9, 38)): ecrire(f'colle_{"W" if w else "Z"}_{h}_{i}', capot(w, h / 4096, a))
    ecrire(f'colle_{"W" if w else "Z"}_translucide', capot(w, 4 / 4096, 25, alpha=30))
# ---- lignes fines : cables, poteaux, traits
def fils(s, ep, tex=None, seg=False):
    for k in range(12):
        a = math.radians(k * 15 + 4); dx, dy = math.cos(a), math.sin(a); cx, cy = -1.5 + (k % 4), 1.0 - (k // 4); c = [RO, VE, JA, BL][k % 4]; A, B = (cx - dx * .45, cy - dy * .45, 0, c), (cx + dx * .45, cy + dy * .45, 0, c)
        if seg: s.faces(0, [A, B, B]); continue
        nx, ny = -dy * ep, dx * ep; s.faces(1, [(A[0], A[1], 0, c, 0, 0), (B[0], B[1], 0, c, 16, 0), (B[0] + nx, B[1] + ny, 0, c, 16, 16), (A[0] + nx, A[1] + ny, 0, c, 0, 16)])
for n, ep in (('fins', .010), ('moyens', .022), ('larges', .05)): s = scene(); s.attr(); fils(s, ep); ecrire(f'fils_{n}', s)
s = scene(); s.attr(); fils(s, 0, seg=True); ecrire('fils_segments', s); s = scene(); s.attr(alpha=16); fils(s, .010); ecrire('fils_translucides', s)
# ---- couches d'interface separees de moins d'un pas de profondeur
def couches(s, z, dz, k=1, x=0):
    for i, c in enumerate((RO, VE, BU, JA, BL)): s.attr(idp=i + 1); s.tex(); s.faces(1, carre(x + (-1.2 + i * .6) * k, (.5 - i * .25) * k, .7 * k, c, z=z + dz * i))
s = Scene(); s.proj(ortho(-2.4, 2.4, -1.8, 1.8, -100, 100)); s.vue(ident()); couches(s, 0, 5 / 4096); ecrire('couches_ortho_devant', s); s = Scene(); s.proj(ortho(-2.4, 2.4, -1.8, 1.8, -100, 100)); s.vue(ident()); couches(s, 0, -5 / 4096); ecrire('couches_ortho_derriere', s)
for w in (0, 1): s = scene(w=bool(w), d=0); s.proj(persp(8, 4 / 3, .5, 200)); s.vue(trans(0, 0, -30)); couches(s, 0, 3 / 4096); ecrire(f'couches_loin_{"W" if w else "Z"}', s)
# ---- compressee 4x4, puis textures et palettes envoyees en cours de jeu
ecrire('tex_x4', X4)
for mode in (0, 3, 6):
    for quoi in (0, 8): s = scene(); t = s.texture(32, 32, 3, FMT[3][1](32, 32), PAL[:16]); s.attr(); s.tex(t); s.faces(1, carre(0, 0, 1.5, uv=(32, 32))); s.tard = (5, mode | quoi, 0, 8 if quoi else 128); ecrire(f'tard_{"palette" if quoi else "texture"}_{mode}', s)
# ---- fil de fer
s = scene(); s.vue(mul(mul(rot('y', 30), rot('x', 20)), trans(0, 0, -6))); s.attr(alpha=0, idp=2); cube(s, 0, 0, 0, 1.1); ecrire('filaire_cube', s)
s = scene(); s.attr(idp=1); s.faces(1, carre(-.5, 0, .8, GR)); s.attr(alpha=0, idp=2); s.faces(1, carre(0, 0, 1.2, VE)); t = s.texture(32, 32, 3, FMT[3][1](32, 32), PAL[:16]); s.tex(t); s.faces(0, [(-1, -1.2, .2, BL, 0, 32), (1.2, -1, .2, BL, 32, 32), (.3, 1.3, .2, BL, 16, 0)]); ecrire('filaire_devant', s)
# ---- superposition de la 3D sur la 2D : fond transparent, melange 3D actif ou non, melanges et fondus 2D
def pose(s):
    s.attr(idp=1); s.tex(); s.faces(1, carre(-1, .7, .6, RO)); s.attr(idp=2, alpha=16); s.faces(1, carre(-.4, .3, .7, VE)); s.attr(idp=3, alpha=5); s.faces(1, carre(.9, .6, .6, BL))
    s.attr(idp=4, alpha=20); s.faces(1, [(-1.8, -.4, .1, BU), (1.8, -.4, .1, BU), (1.8, -1.6, .1, BU), (-1.8, -1.6, .1, BU)][::-1]); s.attr(idp=5); s.faces(1, carre(.2, -1, .45, JA, z=.2)); s.attr(idp=6, alpha=13); s.faces(1, carre(.8, -1, .5, 0, z=.4)); s.faces(1, carre(-1.1, -1, .4, 0, z=.4))
for n, (d3, bld, al, y) in {'melange': (9, 0x3f00, 0, 0), 'sans_melange': (1, 0x3f00, 0, 0), 'eva': (9, 0x2041, 0x0a06, 0), 'eva_sans': (1, 0x2041, 0x0a06, 0), 'clair': (9, 0x3f81, 0, 7), 'sombre': (9, 0x3fc1, 0, 7), 'rien': (9, 0, 0, 0)}.items():
    for ca in (0, 12, 31): s = scene(d3=d3, clair=rgb(3, 4, 8) | ca << 16 | 63 << 24, fond=rgb(8, 26, 14)); s.avant(0x50, bld, True); s.avant(0x52, al, True); s.avant(0x54, y, True); pose(s); ecrire(f'pose_{n}_{ca}', s)
for n, d3 in (('melange', 9), ('sans', 1)):
    for alpha in (31, 20):
        s = scene(w=True, d3=d3, clair=rgb(3, 4, 8) | 63 << 24, fond=rgb(8, 26, 14)); s.avant(0x50, 0x3f00, True); s.vue(mul(rot('x', 28), trans(0, 0, -7))); s.attr(idp=2, alpha=alpha, profT=1); s.tex(); s.faces(1, [(-2.5, -.8, 2, BU), (2.5, -.8, 2, BU), (2.5, -.8, -2.5, BU), (-2.5, -.8, -2.5, BU)])
        for f_, i_ in ((1, 0), (2, 3)): s.attr(mode=3, alpha=13, face=f_, idp=i_); cube(s, 0, -.8, .3, 1, 0, .3)
        s.attr(idp=3); cube(s, 0, .3, 0, .5); ecrire(f'ombre_socle_{n}_{alpha}', s)
# ---- surfaces reduites a un point : cachees au-dela d'une distance, sauf demande contraire
for n, (lim, bit) in {'defaut': (None, 0), 'proche': (0x30, 0), 'proche_garde': (0x30, 1), 'loin': (0x7fff, 0)}.items():
    s = scene(d=0); s.vue(ech(4, 4, 4))   # les sommets ne depassent pas 8
    if lim is not None: s.avant(0x610, lim, True)
    for k in range(40): z = -1 - k * .125; s.r(0x4a4, 0xc0 | bit << 13 | 31 << 16 | 1 << 24); x = (k % 8 - 3.5) * .11 * -z; y = (k // 8 - 2) * .11 * -z; s.faces(0, [(x, y, z, [RO, VE, JA, BL][k % 4]), (x + .003, y, z, BL), (x, y + .003, z, BL)])
    ecrire(f'points_{n}', s)
print(len(FAITES), 'scenes')
