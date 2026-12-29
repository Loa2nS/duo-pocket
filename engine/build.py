#!/usr/bin/env python3
"""Compile le moteur DS en WebAssembly. Usage : python3 build.py [st|mt] (emscripten 4.x requis)."""
import os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
here = os.path.dirname(os.path.abspath(__file__))
variant = sys.argv[1] if len(sys.argv) > 1 else 'st'
prof = '--prof' in sys.argv
out = os.path.join(here, 'build', variant + ('-prof' if prof else ''))
web = os.path.join(here, 'dist')  # version utilisee par app/build.py
C = os.path.join(here, 'core')
src = '''armcpu.cpp arm_instructions.cpp bios.cpp cp15.cpp common.cpp debug.cpp driver.cpp Database.cpp emufile.cpp encrypt.cpp
FIFO.cpp firmware.cpp GPU.cpp mc.cpp path.cpp readwrite.cpp wifi.cpp MMU.cpp NDSSystem.cpp ROMReader.cpp render3D.cpp rtc.cpp
saves.cpp slot1.cpp slot2.cpp SPU.cpp matrix.cpp gfx3d.cpp thumb_instructions.cpp movie.cpp cheatSystem.cpp texcache.cpp
rasterize.cpp version.cpp filter/xbrz.cpp filter/deposterize.cpp metaspu/metaspu.cpp frontend/modules/Disassembler.cpp utils/advanscene.cpp utils/datetime.cpp
utils/guid.cpp utils/emufat.cpp utils/fsnitro.cpp utils/xstring.cpp utils/decrypt/crc.cpp utils/decrypt/decrypt.cpp
utils/decrypt/header.cpp utils/vfat.cpp utils/dlditool.cpp utils/libfat/cache.cpp utils/libfat/directory.cpp
utils/libfat/disc.cpp utils/libfat/fatdir.cpp utils/libfat/fatfile.cpp utils/libfat/filetime.cpp
utils/libfat/file_allocation_table.cpp utils/libfat/libfat.cpp utils/libfat/libfat_public_api.cpp utils/libfat/lock.cpp
utils/libfat/partition.cpp utils/tinyxml/tinystr.cpp utils/tinyxml/tinyxml.cpp utils/tinyxml/tinyxmlerror.cpp
utils/tinyxml/tinyxmlparser.cpp utils/colorspacehandler/colorspacehandler.cpp addons/slot2_auto.cpp addons/slot2_mpcf.cpp
addons/slot2_paddle.cpp addons/slot2_gbagame.cpp addons/slot2_none.cpp addons/slot2_rumblepak.cpp addons/slot2_guitarGrip.cpp
addons/slot2_expMemory.cpp addons/slot2_piano.cpp addons/slot2_passme.cpp addons/slot1_none.cpp addons/slot1_r4.cpp
addons/slot1_retail_nand.cpp addons/slot1_retail_auto.cpp addons/slot1_retail_mcrom.cpp addons/slot1_retail_mcrom_debug.cpp
addons/slot1comp_mc.cpp addons/slot1comp_rom.cpp addons/slot1comp_protocol.cpp libretro-common/file/file_path.c
libretro-common/compat/compat_strl.c libretro-common/file/retro_dirent.c libretro-common/file/retro_stat.c
libretro-common/rthreads/rthreads.c libretro-common/rthreads/rsemaphore.c libretro-common/encodings/encoding_utf.c'''.split()
opt = ['-O3', '-flto', '-ffast-math', '-fno-rtti', '-msimd128', '-msse', '-msse2', '-msse3', '-mssse3', '-msse4.1']
inc = ['-I' + C, '-I' + C + '/libretro-common/include', '-I' + C + '/frontend', '-sUSE_ZLIB=1']
defs = ['-DHAVE_LIBZ', '-DNDEBUG', '-DDUO_WEB', '-Wno-everything']
thr = ['-pthread', '-DDUO_THREADS'] if variant == 'mt' else []
os.makedirs(out, exist_ok=True)
def comp(f):
    path = os.path.join(here, f) if f == 'port.cpp' else os.path.join(C, f)
    o = os.path.join(out, f.replace('/', '_') + '.o')
    if os.path.exists(o) and os.path.getmtime(o) > os.path.getmtime(path) and '--force' not in sys.argv:
        return o, ''
    cc = ['emcc', '-std=gnu11'] if f.endswith('.c') else ['em++', '-std=gnu++17']
    o2 = [x for x in opt if not (f.endswith('.c') and x in ('-fno-rtti',))]
    r = subprocess.run(cc + o2 + thr + defs + inc + ['-c', path, '-o', o], capture_output=True, text=True)
    return (o, '') if r.returncode == 0 else (o, f'### {f}\n' + r.stderr[-3000:])
with ThreadPoolExecutor(int(os.environ.get('JOBS', os.cpu_count()))) as ex:
    res = list(ex.map(comp, src + ['port.cpp']))
err = [e for _, e in res if e]
if err:
    print('\n'.join(err)); sys.exit(1)
os.makedirs(web, exist_ok=True)
name = os.path.join(out if '--node' in sys.argv or prof or variant == 'mt' else web, 'dsengine.js')
link = ['em++'] + opt + thr + [o for o, _ in res] + ['-o', name, '-sUSE_ZLIB=1', '-sMODULARIZE=1', '-sEXPORT_NAME=DuoEngine',
    '-sENVIRONMENT=' + ('worker,node' if '--node' in sys.argv else 'worker'), '-sALLOW_MEMORY_GROWTH=1', '-sINITIAL_MEMORY=201326592', '-sSTACK_SIZE=1048576',
    '-sMAXIMUM_MEMORY=1073741824', '-sFILESYSTEM=1', '-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16,HEAPU16,HEAPU32',
    '-sEXPORTED_FUNCTIONS=_main,_malloc,_free', '-sINVOKE_RUN=0', '-sASSERTIONS=0', '-sSUPPORT_LONGJMP=0', '-sMALLOC=emmalloc']
if prof: link += ['--profiling-funcs']
if variant == 'mt': link += ['-sPTHREAD_POOL_SIZE=3']
r = subprocess.run(link, capture_output=True, text=True)
open(os.path.join(out,'link.log'),'w').write(r.stderr)
print('\n'.join(l[:400] for l in r.stderr.splitlines()[:40]))
if r.returncode: sys.exit(1)
d = os.path.dirname(name)
for f in sorted(os.listdir(d)):
    if f.startswith('dsengine'): print(f, os.path.getsize(os.path.join(d, f)))
