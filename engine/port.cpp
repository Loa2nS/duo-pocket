// Duo Pocket - pont entre le moteur DeSmuME et le navigateur.
// Derive du port WebAssembly de cell9 (github.com/44670/desmume-wasm). Licence GPL-2.0-or-later.
#include <emscripten.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <string>
#include <vector>

#include "utils/colorspacehandler/colorspacehandler.h"
#include "MMU.h"
#include "NDSSystem.h"
#include "SPU.h"
#include "GPU.h"
#include "cheatSystem.h"
#include "firmware.h"
#include "mc.h"
#include "mic.h"
#include "rasterize.h"
#include "render3D.h"
#include "gfx3d.h"
#include "saves.h"
#include "emufile.h"
#include "slot1.h"
#include "slot2.h"
#include "driver.h"

int DESMUME_SAMPLE_RATE = 48000;
extern double samples_per_hline;
volatile bool execute = true;
int emuLastError = 0;

// ---------------------------------------------------------------- Cartouche
// La ROM reste hors de la memoire WebAssembly : on lit des pages a la demande
// (OPFS ou Blob cote JavaScript) avec un petit cache LRU.
EM_JS(int, js_rom_read, (int pos, void *dst, int len), { return Module.romRead(pos, dst, len); });

int romLen = 0;
static const int PAGE_BITS = 16;
static const int PAGE_SIZE_ = 1 << PAGE_BITS;
static const int MAX_PAGES = 512;  // 32 Mo de cache au plus
struct RomPage { int index; u32 stamp; u8 *data; };
static std::vector<RomPage> romPages;
static std::vector<s16> romPageOf;
static u32 romStamp = 0;
static int lastPage = -1;
static u8 *lastPageData = NULL;

static u8 *rom_page(int p) {
  if (p == lastPage) return lastPageData;
  int slot = romPageOf[p];
  if (slot < 0) {
    if ((int)romPages.size() < MAX_PAGES) {
      RomPage np = {-1, 0, (u8 *)malloc(PAGE_SIZE_)};
      romPages.push_back(np);
      slot = (int)romPages.size() - 1;
    } else {
      u32 best = 0xFFFFFFFF;
      slot = 0;
      for (int i = 0; i < (int)romPages.size(); i++)
        if (romPages[i].stamp < best) { best = romPages[i].stamp; slot = i; }
      if (romPages[slot].index >= 0) romPageOf[romPages[slot].index] = -1;
    }
    int off = p << PAGE_BITS;
    int len = romLen - off < PAGE_SIZE_ ? romLen - off : PAGE_SIZE_;
    int got = js_rom_read(off, romPages[slot].data, len);
    if (got < len) memset(romPages[slot].data + (got > 0 ? got : 0), 0xFF, len - (got > 0 ? got : 0));
    romPages[slot].index = p;
    romPageOf[p] = (s16)slot;
  }
  romPages[slot].stamp = ++romStamp;
  lastPage = p;
  lastPageData = romPages[slot].data;
  return lastPageData;
}

int dp_rom_copy(u8 *dst, int pos, int size) {
  if (pos < 0 || pos >= romLen) return 0;
  if (pos + size > romLen) size = romLen - pos;
  int left = size;
  while (left > 0) {
    int p = pos >> PAGE_BITS, o = pos & (PAGE_SIZE_ - 1);
    int n = PAGE_SIZE_ - o < left ? PAGE_SIZE_ - o : left;
    memcpy(dst, rom_page(p) + o, n);
    dst += n; pos += n; left -= n;
  }
  return size;
}

// ---------------------------------------------------------------- Sauvegarde
EMUFILE_MEMORY *savFile = new EMUFILE_MEMORY();

// ---------------------------------------------------------------- Son
static const int AUDIO_CAP = 8192;
static s16 audioOut[AUDIO_CAP * 2];
static int audioLen = 0;
static u32 snd_space() { return 0; }
static int snd_init(int) { return 0; }
static void snd_nop() {}
static void snd_vol(int) {}
static void snd_update(s16 *, u32) {}
static void snd_fetch(s16 *buf, size_t n, ESynchMode, ISynchronizingAudioBuffer *) {
  if (audioLen + (int)n > AUDIO_CAP) n = AUDIO_CAP - audioLen;
  memcpy(audioOut + audioLen * 2, buf, n * 4);
  audioLen += (int)n;
}
SoundInterface_struct SndWeb = {1, "Web", snd_init, snd_nop, snd_update, snd_space, snd_nop, snd_nop, snd_vol, snd_nop, snd_fetch, NULL};
SoundInterface_struct *SNDCoreList[] = {&SNDDummy, &SndWeb, NULL};
GPU3DInterface *core3DList[] = {&gpu3DNull, &gpu3DRasterize, NULL};

// ---------------------------------------------------------------- Micro (16 kHz, 7 bits non signes)
static const int MIC_CAP = 8192;
static u8 micRing[MIC_CAP];
static int micPos = 0, micCount = 0;
static int blowing = 0;
static u32 noiseSeed = 0x1234567;
static float noiseLp = 0;
u8 Mic_ReadSample() {
  if (blowing) {
    // souffle : bruit grave a forte amplitude, genere ici (aucun echantillon audio embarque)
    noiseSeed = noiseSeed * 1664525u + 1013904223u;
    float w = (float)((int)(noiseSeed >> 16) - 32768) / 32768.0f;
    noiseLp = noiseLp * 0.72f + w * 0.28f;
    float v = noiseLp * 2.4f + w * 0.25f;
    if (v > 1) v = 1;
    if (v < -1) v = -1;
    return (u8)(64 + v * 62);
  }
  if (micCount <= 0) return 64;
  u8 r = micRing[micPos];
  micPos = (micPos + 1) % MIC_CAP;
  micCount--;
  return r;
}

BOOL Mic_Init(void) { return TRUE; }
void Mic_DeInit(void) {}
void Mic_Reset(void) { micPos = micCount = 0; }
void mic_savestate(EMUFILE &os) { os.write_32LE(-1); }
bool mic_loadstate(EMUFILE &is, int size) { is.fseek(size, SEEK_CUR); return true; }

// ---------------------------------------------------------------- Etat de l'app
static CHEATSEXPORT *cheatsExport = NULL;
static EMUFILE_MEMORY *stateFile = NULL;
static std::vector<u32> frameBuf;
static int hdScale = 1;
static bool romLoaded = false;

static void set_rate(int r) {
  DESMUME_SAMPLE_RATE = r;
  samples_per_hline = (r / 59.8261f) / 263.0f;
}

extern "C" {

// Memoire des points de reprise, reservee au chargement et gardee : agrandir la memoire en pleine partie coupait le son.
static std::vector<u8> stateMem;

EMSCRIPTEN_KEEPALIVE int dp_init(int sampleRate) {
  stateMem.reserve(12 << 20);
  srand((unsigned)time(NULL));
  set_rate(sampleRate);
  CommonSettings.spuInterpolationMode = 1;
  CommonSettings.micMode = TCommonSettings::Physical;
  CommonSettings.loadToMemory = false;
  if (!driver) driver = new BaseDriver();
  NDS_Init();
  SPU_ChangeSoundCore(1, 4096);
  SPU_SetSynchMode(ESynchMode_Synchronous, ESynchMethod_N);
  SPU_SetVolume(100);
  GPU->Change3DRendererByID(RENDERID_SOFTRASTERIZER);
  cheatsExport = new CHEATSEXPORT();
  frameBuf.resize(256 * 384);
  return 1;
}

EMSCRIPTEN_KEEPALIVE void dp_rate(int r) { set_rate(r); }

EMSCRIPTEN_KEEPALIVE void *dp_alloc(int n) { return malloc(n); }
EMSCRIPTEN_KEEPALIVE void dp_free(void *p) { free(p); }

// A appeler avant dp_load : copie la sauvegarde (.sav brute ou .dsv).
EMSCRIPTEN_KEEPALIVE void *dp_save_prepare(int size) {
  savFile->truncate(size);
  savFile->fseek(0, SEEK_SET);
  return size > 0 ? savFile->buf() : NULL;
}
EMSCRIPTEN_KEEPALIVE int dp_save_size() { return (int)savFile->size(); }
EMSCRIPTEN_KEEPALIVE void *dp_save_ptr() { return savFile->size() ? savFile->buf() : NULL; }
EMSCRIPTEN_KEEPALIVE int dp_save_changed() {
  int c = savFile->changed ? 1 : 0;
  savFile->changed = false;
  return c;
}

// Taille utile de la sauvegarde, sans le pied de page .dsv : c'est le format .sav standard.
static const char *DSV_COOKIE = "|-DESMUME SAVE-|";
static bool sav_has_footer() {
  const int n = savFile->size();
  return n >= 122 && memcmp(savFile->buf() + n - 16, DSV_COOKIE, 16) == 0;
}
EMSCRIPTEN_KEEPALIVE int dp_save_raw_size() {
  const int n = savFile->size();
  return sav_has_footer() ? n - 122 : n;
}
// Une sauvegarde .sav brute recoit le pied de page qui indique son type au moteur.
static void sav_wrap() {
  const int n = savFile->size();
  if (n < 512 || sav_has_footer()) return;
  int best = 0;  // taille exacte d'abord (la FRAM de 32 Ko est rangee apres l'EEPROM de 64 Ko), sinon la plus petite puce qui suffit
  for (int i = 1; i <= 13; i++)
    if ((int)save_types[i].size == n) { best = i; break; }
  for (int i = 1; !best && i <= 13; i++)
    if ((int)save_types[i].size >= n) best = i;
  if (!best) return;
  const u32 full = save_types[best].size;
  savFile->fseek(n, SEEK_SET);
  for (u32 i = n; i < full; i++) savFile->fputc(0xFF);
  savFile->fseek(full, SEEK_SET);
  savFile->fprintf("|<--Snip above here to create a raw sav by excluding this DeSmuME savedata footer:");
  savFile->write_32LE(full);
  savFile->write_32LE(full);
  savFile->write_32LE((u32)best);
  savFile->write_32LE((u32)save_types[best].addr_size);
  savFile->write_32LE(full);
  savFile->write_32LE((u32)0);
  savFile->fprintf("%s", DSV_COOKIE);
}

EMSCRIPTEN_KEEPALIVE int dp_load(int size) {
  sav_wrap();
  for (size_t i = 0; i < romPages.size(); i++) free(romPages[i].data);
  romPages.clear();
  lastPage = -1;
  lastPageData = NULL;
  romStamp = 0;
  romLen = size;
  romPageOf.assign((size >> PAGE_BITS) + 2, -1);
  emuLastError = -2;
  romLoaded = false;
  int r = NDS_LoadROM("rom.nds");
  if (r <= 0) return emuLastError;
  SPU_SetSynchMode(ESynchMode_Synchronous, ESynchMethod_N);
  romLoaded = true;
  savFile->changed = false;
  audioLen = 0;
  return 1;
}

EMSCRIPTEN_KEEPALIVE void dp_reset() { NDS_Reset(); audioLen = 0; }

// k : 0 langue, 1 echelle 3D, 2 interpolation du son, 3 couleur favorite, 4 jour, 5 mois,
//     6 bords marques, 7 brouillard, 8 lissage des textures, 9 horloges avancees
EMSCRIPTEN_KEEPALIVE void dp_opt(int k, int v) {
  switch (k) {
    case 0: CommonSettings.fwConfig.language = v; break;
    case 1:
      if (v < 1) v = 1;
      if (v > 4) v = 4;
      if (v != hdScale) {
        hdScale = v;
        GPU->SetCustomFramebufferSize(256 * v, 192 * v);
        frameBuf.assign((size_t)256 * v * 384 * v, 0);
      }
      break;
    case 2: CommonSettings.spuInterpolationMode = v; break;
    case 3: CommonSettings.fwConfig.favoriteColor = v; break;
    case 4: CommonSettings.fwConfig.birthdayDay = v; break;
    case 5: CommonSettings.fwConfig.birthdayMonth = v; break;
    case 6: CommonSettings.GFX3D_EdgeMark = v != 0; break;
    case 7: CommonSettings.GFX3D_Fog = v != 0; break;
    case 8: CommonSettings.GFX3D_Renderer_TextureSmoothing = v != 0; break;
    case 9: CommonSettings.advanced_timing = v != 0; break;
  }
}

EMSCRIPTEN_KEEPALIVE void dp_nickname(const u16 *txt, int len) {
  if (len > MAX_FW_NICKNAME_LENGTH) len = MAX_FW_NICKNAME_LENGTH;
  memset(CommonSettings.fwConfig.nickname, 0, sizeof(CommonSettings.fwConfig.nickname));
  for (int i = 0; i < len; i++) CommonSettings.fwConfig.nickname[i] = txt[i];
  CommonSettings.fwConfig.nicknameLength = len;
}

EMSCRIPTEN_KEEPALIVE void dp_mic(const u8 *src, int n) {
  for (int i = 0; i < n; i++) {
    micRing[(micPos + micCount) % MIC_CAP] = src[i];
    if (micCount < MIC_CAP) micCount++;
    else micPos = (micPos + 1) % MIC_CAP;
  }
}

// Avance d'une image. Renvoie le nombre d'echantillons stereo produits.
// keys : bits dans l'ordre droite gauche bas haut select start B A Y X L R debug capot, bit 14 souffle
EMSCRIPTEN_KEEPALIVE int dp_frame(int draw, u32 keys, int touch, int x, int y) {
  if (!romLoaded) return 0;
  audioLen = 0;
  if (!draw) NDS_SkipNextFrame();
  if (touch) NDS_setTouchPos((u16)x, (u16)y);
  else NDS_releaseTouch();
  NDS_setPad(keys & 1, keys & 2, keys & 4, keys & 8, keys & 16, keys & 32, keys & 64, keys & 128,
             keys & 256, keys & 512, keys & 1024, keys & 2048, keys & 4096, keys & 8192);
  blowing = (keys >> 14) & 1;
  NDS_beginProcessingInput();
  NDS_endProcessingInput();
  NDS_exec<false>();
  return audioLen;
}

EMSCRIPTEN_KEEPALIVE void *dp_audio() { return audioOut; }

EMSCRIPTEN_KEEPALIVE void *dp_video() {
  const NDSDisplayInfo &info = GPU->GetDisplayInfo();
  const bool custom = hdScale > 1 && (info.didPerformCustomRender[NDSDisplayID_Main] || info.didPerformCustomRender[NDSDisplayID_Touch]);
  if (hdScale == 1) {
    ColorspaceConvertBuffer555To8888Opaque<false, false>((const u16 *)info.masterNativeBuffer, frameBuf.data(), 256 * 384);
  } else {
    const size_t n = (size_t)256 * hdScale * 192 * hdScale;
    for (int d = 0; d < 2; d++) {
      if (info.didPerformCustomRender[d]) {
        ColorspaceConvertBuffer555To8888Opaque<false, false>((const u16 *)info.customBuffer[d], frameBuf.data() + d * n, n);
      } else {
        const u16 *src = (const u16 *)info.nativeBuffer[d];
        u32 *dst = frameBuf.data() + d * n;
        static u32 line[256];
        for (int yy = 0; yy < 192; yy++) {
          ColorspaceConvertBuffer555To8888Opaque<false, false>(src + yy * 256, line, 256);
          u32 *row = dst + (size_t)yy * hdScale * 256 * hdScale;
          for (int xx = 0; xx < 256; xx++)
            for (int s = 0; s < hdScale; s++) row[xx * hdScale + s] = line[xx];
          for (int s = 1; s < hdScale; s++) memcpy(row + (size_t)s * 256 * hdScale, row, (size_t)256 * hdScale * 4);
        }
      }
    }
  }
  (void)custom;
  return frameBuf.data();
}

// Nombre de polygones de la derniere scene 3D (sert au reglage automatique de la qualite).
EMSCRIPTEN_KEEPALIVE int dp_polys() { return (int)gfx3d.polylist->count; }

EMSCRIPTEN_KEEPALIVE int dp_state_save(int level) {
  delete stateFile;
  stateMem.clear();
  stateFile = new EMUFILE_MEMORY(&stateMem);
  if (!savestate_save(*stateFile, level)) return 0;
  return (int)stateFile->size();
}
EMSCRIPTEN_KEEPALIVE void *dp_state_ptr() { return stateFile ? stateFile->buf() : NULL; }
EMSCRIPTEN_KEEPALIVE void dp_state_free() { delete stateFile; stateFile = NULL; }
EMSCRIPTEN_KEEPALIVE int dp_state_load(u8 *p, int n) {
  EMUFILE_MEMORY f(p, n);
  bool ok = savestate_load(f);
  audioLen = 0;
  return ok ? 1 : 0;
}

// Codes Action Replay : une ligne par code, format "XXXXXXXX YYYYYYYY ...".
EMSCRIPTEN_KEEPALIVE void dp_cheats_clear() { if (cheats) cheats->clear(); }
EMSCRIPTEN_KEEPALIVE int dp_cheats_add(char *code) {
  static char desc[2] = {'-', 0};
  if (!cheats) return 0;
  return cheats->add_AR(code, desc, 1) ? 1 : 0;
}

int main() { return 0; }
}
