"""Fabrique une cartouche de test 3D a partir d'une scene. Compilateur : clang, lld, llvm-objcopy."""
import math, os, struct, subprocess, tempfile
ICI = os.path.dirname(os.path.abspath(__file__)); _bin = {}
def cpu(src, mcpu, addr):
    if src in _bin: return _bin[src]
    d = tempfile.mkdtemp(); L = d + '/l.ld'; S = d + '/s.s'
    open(L, 'w').write('ENTRY(_start)\nSECTIONS{ . = %s; .text : { *(.start) *(.text .text.*) } .rodata : { *(.rodata .rodata.*) } .data : { *(.data .data.*) } .bss : { *(.bss .bss.* COMMON) } /DISCARD/ : { *(.ARM.exidx*) *(.ARM.extab*) *(.comment) *(.ARM.attributes) *(.note*) } }' % addr)
    open(S, 'w').write('.section .start,"ax"\n.arm\n.global _start\n_start:\n ldr sp,=%s\n bl main\n1: b 1b\n.ltorg\n' % ('0x023a0000' if mcpu != 'arm7tdmi' else '0x0380ff00'))
    f = ['clang', '--target=armv5te-none-eabi' if mcpu != 'arm7tdmi' else '--target=armv4t-none-eabi', '-mcpu=' + mcpu, '-marm', '-ffreestanding', '-fno-pic', '-O2', '-fno-builtin']
    subprocess.check_call(f + ['-c', S, '-o', d + '/s.o']); subprocess.check_call(f + ['-c', ICI + '/' + src, '-o', d + '/m.o'])
    subprocess.check_call(['ld.lld', '-T', L, d + '/s.o', d + '/m.o', '-o', d + '/o.elf']); subprocess.check_call(['llvm-objcopy', '-O', 'binary', d + '/o.elf', d + '/o.bin']); _bin[src] = open(d + '/o.bin', 'rb').read(); return _bin[src]
def crc16(b):
    c = 0xffff
    for x in b:
        c ^= x
        for _ in range(8): c = (c >> 1) ^ 0xa001 if c & 1 else c >> 1
    return c
def cartouche(nom, scene):
    a9 = cpu('arm9.c', 'arm946e-s', '0x02000000'); assert len(a9) < 0x10000; a9 = a9.ljust(0x10000, b'\0') + scene; a7 = cpu('arm7.c', 'arm7tdmi', '0x03800000')
    o9 = 0x200; o7 = (o9 + len(a9) + 511) & ~511; ban = (o7 + len(a7) + 511) & ~511; fin = ban + 0x840; t = max(131072, 1 << math.ceil(math.log2(fin))); r = bytearray(t)
    r[0:12] = b'DUORENDU\0\0\0\0'; r[12:16] = b'####'; r[16:18] = b'01'; r[0x14] = int(math.log2(t)) - 17
    for p, o, a, b in ((0x20, o9, 0x02000000, a9), (0x30, o7, 0x03800000, a7)): struct.pack_into('<4I', r, p, o, a, a, len(b)); r[o:o + len(b)] = b
    struct.pack_into('<I', r, 0x68, ban); struct.pack_into('<2I', r, 0x80, fin, 0x200); b = bytearray(0x840); b[0:2] = b'\1\0'; b[0x20:0x220] = b'\x11' * 512; struct.pack_into('<H', b, 0x222, 0x7fff)
    for l in range(6): s = nom.encode('utf-16le'); b[0x240 + l * 256:0x240 + l * 256 + len(s)] = s
    struct.pack_into('<H', b, 2, crc16(b[0x20:0x840])); r[ban:ban + 0x840] = b; struct.pack_into('<H', r, 0x15c, crc16(r[0xc0:0x15c])); struct.pack_into('<H', r, 0x15e, crc16(r[0:0x15e])); return bytes(r)

# ---- petit langage de scene
fx = lambda v: int(round(v * 4096)) & 0xffffffff
rgb = lambda r, g, b: r | g << 5 | b << 10
def mul(a, b): return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]   # vecteurs lignes, comme la console
def ident(): return [[float(i == j) for j in range(4)] for i in range(4)]
def trans(x, y, z): m = ident(); m[3][:3] = [x, y, z]; return m
def ech(x, y, z): m = ident(); m[0][0], m[1][1], m[2][2] = x, y, z; return m
def rot(axe, deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg)); m = ident(); i, j = {'x': (1, 2), 'y': (2, 0), 'z': (0, 1)}[axe]; m[i][i] = c; m[i][j] = s; m[j][i] = -s; m[j][j] = c; return m
def persp(fov, asp, n, f):
    t = 1 / math.tan(math.radians(fov) / 2); return [[t / asp, 0, 0, 0], [0, t, 0, 0], [0, 0, (f + n) / (n - f), -1], [0, 0, 2 * f * n / (n - f), 0]]
def ortho(l, r, b, t, n, f): return [[2 / (r - l), 0, 0, 0], [0, 2 / (t - b), 0, 0], [0, 0, 2 / (n - f), 0], [(l + r) / (l - r), (b + t) / (b - t), (n + f) / (n - f), 1]]
class Scene:
    def __init__(s, w=False, manuel=True, d3=0x9, fond=0x7fff & rgb(4, 6, 12), clair=None, prof=0x7fff, aa=False):
        s.tard = (0, 0, 0, 0); s.L = []; s.pre = []; s.dt = bytearray(); s.dp = bytearray(); s.w = w; s.man = manuel; s.d3 = d3 | (0x10 if aa or os.environ.get('LISSAGE') else 0); s.fond = fond; s.clair = clair if clair is not None else (rgb(3, 4, 8) | 31 << 16 | 63 << 24); s.prof = prof; s.r(0x580, 0xbfff0000)
    def r(s, a, *v):
        for x in v: s.L.append((a, x & 0xffffffff))
        return s
    def avant(s, a, v, h=False): s.pre.append((a | (0x10000 if h else 0), v)); return s
    def mat(s, mode, m): s.r(0x440, mode); s.r(0x458, *[fx(m[i][j]) for i in range(4) for j in range(4)]); return s
    def proj(s, m): return s.mat(0, m)
    def vue(s, m): return s.mat(2, m)
    def texture(s, w, h, fmt, donnees, pal=None, c0=False, rep=0):   # renvoie (parametre, base de palette)
        while len(s.dt) % 8: s.dt.append(0)
        a = len(s.dt); s.dt += donnees; base = 0
        if pal is not None:
            pas = 8 if fmt == 2 else 16
            while len(s.dp) % 16: s.dp.append(0)
            base = len(s.dp) // pas; s.dp += b''.join(struct.pack('<H', c) for c in pal)
        return (a >> 3) | rep << 16 | int(math.log2(w) - 3) << 20 | int(math.log2(h) - 3) << 23 | fmt << 26 | int(c0) << 29, base
    def attr(s, alpha=31, mode=0, face=3, idp=0, egal=0, profT=0, brouillard=0, lum=0, loin=0): s.r(0x4a4, lum | mode << 4 | face << 6 | profT << 11 | loin << 12 | egal << 14 | brouillard << 15 | alpha << 16 | idp << 24); return s
    def tex(s, t=None): s.r(0x4a8, t[0] if t else 0); s.r(0x4ac, t[1] if t else 0); return s
    def faces(s, genre, pts):   # pts : (x, y, z, couleur, u, v) ; genre 0 triangles, 1 quads, 2 bande de triangles, 3 bande de quads
        s.r(0x500, genre)
        for p in pts:
            x, y, z = p[:3]; c = p[3] if len(p) > 3 else None
            if c is not None: s.r(0x480, c)
            if len(p) > 5: s.r(0x488, (int(round(p[4] * 16)) & 0xffff) | (int(round(p[5] * 16)) & 0xffff) << 16)
            X, Y, Z = (int(round(v * 4096)) & 0xffff for v in (x, y, z)); s.r(0x48c, X | Y << 16, Z)
        s.r(0x504, 0); return s
    def octets(s):
        L = s.L + [(0x540, int(s.man) | int(s.w) << 1)]
        while len(s.dt) % 4: s.dt.append(0)
        while len(s.dp) % 4: s.dp.append(0)
        o = struct.pack('<14I', 0x33443344, 0x00010108, s.d3, s.clair, s.prof, len(s.dt) // 4, len(s.dp) // 4, len(s.pre), len(L), s.fond, *s.tard) + bytes(s.dt) + bytes(s.dp)
        return o + b''.join(struct.pack('<2I', a, v & 0xffffffff) for a, v in s.pre + L)
