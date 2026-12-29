#!/usr/bin/env python3
"""Prepare les fichiers de test : jeux inventes (copies de la cartouche de test, nom et icone changes) et archives.
Necessite 7z. Sorties : test/roms/*.nds et /tmp/arc/*."""
import os, shutil, struct, subprocess, zlib
T = os.path.dirname(os.path.abspath(__file__)); base = open(T + '/DuoTest.nds', 'rb').read(); off = struct.unpack_from('<I', base, 0x68)[0]
JEUX = [('Aurore Racer', 'Studio Boréal', 0x2d8fd8, 0xffe08a), ('Le Jardin des Énigmes', 'Atelier Lune', 0x0f5132, 0xffd166), ('Kart Néon', 'Pixel Marin', 0x3d1a78, 0x58e0ff), ('Phare 27', 'Nord Est', 0x0b3d91, 0xffffff), ('Tétro Bloc', 'Maison Carrée', 0x7a1f3d, 0x9ff0c0), ('Mine d’Or', 'Galerie 9', 0x40124a, 0xffc15e), ('Ping-Pong Club', 'Smash', 0x9a2a0f, 0xfff3c4), ('Ville Miniature', 'Petit Plan', 0x2a5d74, 0xc6ff6b), ('Zigzag', 'Studio Zeste', 0xa66a00, 0x222222), ('Bateau Ivre', 'Vague', 0x07274d, 0xe8543a), ('Orchestre de Poche', 'Do Majeur', 0x4c1d1d, 0xf7a8c4)]
os.makedirs(T + '/roms', exist_ok=True)
col = lambda c: (c >> 19 & 31) | (c >> 11 & 31) << 5 | (c >> 3 & 31) << 10
for n, (titre, studio, fond, forme) in enumerate(JEUX):
    b = bytearray(base); b[-32:] = bytes([n + 1]) * 32; icone = bytearray(512)
    for y in range(32):
        for x in range(32):
            d = ((x - 15.5) ** 2 + (y - 15.5) ** 2) ** .5; v = 3 if d < 6 else 2 if d < 11 else 1
            icone[((y >> 3) * 4 + (x >> 3)) * 32 + (y & 7) * 4 + ((x & 7) >> 1)] |= v << ((x & 1) * 4)
    b[off + 32:off + 544] = icone; struct.pack_into('<4H', b, off + 0x220, 0, col(fond), col(forme), 0x7fff)
    for l in range(6): s = f'{titre}\n{studio}'.encode('utf-16-le'); b[off + 0x240 + l * 256:off + 0x340 + l * 256] = s + b'\0' * (256 - len(s))
    open(f'{T}/roms/{n:02d}.nds', 'wb').write(b)
def vint(n):
    o = b''
    while True:
        b = n & 127; n >>= 7
        if n: o += bytes([b | 128])
        else: return o + bytes([b])
def bloc(c): b = vint(len(c)) + c; return struct.pack('<I', zlib.crc32(b)) + b
def rar5(fichiers):  # archive RAR5 sans compression, ecrite a la main
    o = b'Rar!\x1a\x07\x01\x00' + bloc(vint(1) + vint(0) + vint(0))
    for n, d in fichiers: n = n.encode(); o += bloc(vint(2) + vint(2) + vint(len(d)) + vint(4) + vint(len(d)) + vint(0o100644) + struct.pack('<I', zlib.crc32(d)) + vint(0) + vint(1) + vint(len(n)) + n) + d
    return o + bloc(vint(5) + vint(0) + vint(0))
A = '/tmp/arc'; shutil.rmtree(A, ignore_errors=True); os.makedirs(A + '/z/Dossier'); os.makedirs(A + '/s'); os.chdir(A); rom = lambda n: open(f'{T}/roms/{n}.nds', 'rb').read(); run = lambda *a: subprocess.run(a, check=True, capture_output=True)
open('c.rar', 'wb').write(rar5([('Jeux/0456 - Six (EU).nds', rom('06')), ('huit.nds', rom('08')), ('lisez.txt', b'bonjour')]))
shutil.copy(T + '/roms/01.nds', 'z/Dossier/Un jeu.nds'); open('z/notes.txt', 'w').write('x'); shutil.copy(T + '/roms/05.nds', 's/cinq.nds')
run('7z', 'a', 'z/dedans.7z', './s/cinq.nds'); run('7z', 'a', '-tzip', 'a.zip', './z/*'); run('7z', 'a', '-tzip', 'vide.zip', './z/notes.txt'); run('7z', 'a', '-tzip', '-psecret', 'code.zip', './s/cinq.nds')
b = open('a.zip', 'rb').read(); open('casse.zip', 'wb').write(b[:len(b) // 2]); open('truc.nds', 'wb').write(os.urandom(4096)); shutil.copy(T + '/DuoTest.nds', 'DuoTest.nds'); shutil.copy(T + '/DuoTest.nds', 'Copie de DuoTest.nds')
print(len(JEUX), 'jeux de test et', len([f for f in os.listdir(A) if os.path.isfile(f)]), 'fichiers dans', A)
