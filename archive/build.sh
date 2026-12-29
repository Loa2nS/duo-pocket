#!/bin/bash
# Compile la lecture d'archives (ZIP, RAR4, RAR5, 7z) en WebAssembly. Emscripten 4.x requis.
set -e
cd "$(dirname "$0")"; R=$PWD
prendre() { # adresse, somme SHA-256, dossier
 [ -d "$3" ] && return; curl -fsSL -o "$3.tar.gz" "$1"; echo "$2  $3.tar.gz" | sha256sum -c -; tar xzf "$3.tar.gz"
}
prendre https://github.com/libarchive/libarchive/releases/download/v3.8.1/libarchive-3.8.1.tar.gz bde832a5e3344dc723cfe9cc37f8e54bde04565bfe6f136bc1bd31ab352e9fab libarchive-3.8.1
prendre https://github.com/tukaani-project/xz/releases/download/v5.8.1/xz-5.8.1.tar.gz 507825b599356c10dca1cd720c9d0d0c9d5400b9de300af00e4d1ea150795543 xz-5.8.1
F="-O3 -msimd128"
if [ ! -f xzb/liblzma.a ]; then
 emcmake cmake -S xz-5.8.1 -B xzb -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS="$F" -DBUILD_SHARED_LIBS=OFF -DXZ_THREADS=no -DXZ_ENCODERS= -DXZ_MICROLZMA_ENCODER=OFF -DXZ_MICROLZMA_DECODER=OFF -DXZ_DOC=OFF -DXZ_NLS=OFF -DXZ_TOOL_XZ=OFF -DXZ_TOOL_XZDEC=OFF -DXZ_TOOL_LZMADEC=OFF -DXZ_TOOL_LZMAINFO=OFF -DXZ_TOOL_SCRIPTS=OFF > /dev/null
 ninja -C xzb liblzma.a | tail -1
fi
Z=$(em-config CACHE)/sysroot
if [ ! -f lab/libarchive/libarchive.a ]; then
 emcmake cmake -S libarchive-3.8.1 -B lab -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS="$F -sUSE_ZLIB=1" -DBUILD_SHARED_LIBS=OFF -DENABLE_TEST=OFF -DENABLE_TAR=OFF -DENABLE_CPIO=OFF -DENABLE_CAT=OFF -DENABLE_UNZIP=OFF -DENABLE_OPENSSL=OFF -DENABLE_MBEDTLS=OFF -DENABLE_NETTLE=OFF -DENABLE_LIBB2=OFF -DENABLE_LZ4=OFF -DENABLE_LZO=OFF -DENABLE_ZSTD=OFF -DENABLE_BZip2=OFF -DENABLE_LIBXML2=OFF -DENABLE_EXPAT=OFF -DENABLE_PCREPOSIX=OFF -DENABLE_PCRE2POSIX=OFF -DENABLE_LIBGCC=OFF -DENABLE_CNG=OFF -DENABLE_ICONV=OFF -DENABLE_ACL=OFF -DENABLE_XATTR=OFF -DENABLE_WERROR=OFF -DENABLE_INSTALL=OFF -DPOSIX_REGEX_LIB=NONE -DENABLE_ZLIB=ON -DZLIB_INCLUDE_DIR=$Z/include -DZLIB_LIBRARY=$Z/lib/wasm32-emscripten/libz.a -DENABLE_LZMA=ON -DLIBLZMA_INCLUDE_DIR=$R/xz-5.8.1/src/liblzma/api -DLIBLZMA_LIBRARY=$R/xzb/liblzma.a -DLIBLZMA_HAS_AUTO_DECODER=1 -DLIBLZMA_HAS_EASY_ENCODER=1 -DLIBLZMA_HAS_LZMA_PRESET=1 > lab.log 2>&1 || { tail -30 lab.log; exit 1; }
 ninja -C lab archive_static | tail -1
fi
emcc $F unpack.c lab/libarchive/libarchive.a xzb/liblzma.a -Ilibarchive-3.8.1/libarchive -sUSE_ZLIB=1 -o unpack.js -sMODULARIZE=1 -sEXPORT_NAME=DuoUnpack -sENVIRONMENT=worker${NODE:+,node} -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=1073741824 -sFILESYSTEM=0 -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString -sEXPORTED_FUNCTIONS=_malloc,_free -sINVOKE_RUN=0 --no-entry -flto
ls -la unpack.js unpack.wasm
