// Cartouche de test 3D : rejoue une scene (liste d'ecritures de registres) produite par scenes.py.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32;
#define H(a) (*(volatile u16*)(a))
#define W(a) (*(volatile u32*)(a))
#define B(a) (*(volatile u8*)(a))
// tard : image ou l'envoi differe a lieu (0 : jamais), mode (1 a chaque image, 2 par DMA, 4 pendant le retour vertical, 8 palette), debut et longueur en mots
struct scene { u32 magic, dispcnt, disp3dcnt, clear, depth, ntex, npal, npre, nlist, bg, tard, mode, debut, longueur; u32 data[]; };
static void envoi(const struct scene *s) {
  int pal = (s->mode & 8) != 0; volatile u8 *cnt = (volatile u8 *)(pal ? 0x04000244 : 0x04000240); volatile u32 *d = (volatile u32 *)(pal ? 0x06880000 : 0x06800000) + s->debut; const u32 *src = s->data + (pal ? s->ntex : 0) + s->debut; u32 i;
  *cnt = 0x80;
  if (s->mode & 2) { W(0x040000d4) = (u32)src; W(0x040000d8) = (u32)d; W(0x040000dc) = s->longueur | 0x84000000; while (W(0x040000dc) & 0x80000000) { } } else for (i = 0; i < s->longueur; i++) *d++ = *src++;
  *cnt = 0x83;
}
int main(void) {
  const struct scene *s = (const struct scene *)0x02010000; const u32 *p = s->data; volatile u32 *d; u32 i, f = 0;
#define CACHE(i, pal) (s->tard && !!(s->mode & 8) == pal && i >= s->debut && i < s->debut + s->longueur)
  H(0x04000304) = 0x820f; for (i = 0; i < 100000; i++) __asm__ volatile("nop");
  B(0x04000240) = 0x80; B(0x04000241) = 0x80; for (i = 0; i < s->ntex; i++) W(0x06800000 + i * 4) = CACHE(i, 0) ? 0 : p[i]; p += s->ntex; B(0x04000240) = 0x83; B(0x04000241) = 0x8b;   // banques A et B : textures
  B(0x04000244) = 0x80; for (i = 0; i < s->npal; i++) W(0x06880000 + i * 4) = CACHE(i, 1) ? 0x7c007c00 : p[i]; p += s->npal; B(0x04000244) = 0x83;   // banque E : palettes
  B(0x04000242) = 0x84; W(0x04001000) = 0x10000;   // ecran du bas vide
  H(0x05000000) = s->bg; W(0x04000000) = s->dispcnt; H(0x04000008) = 0; H(0x04000060) = s->disp3dcnt; W(0x04000350) = s->clear; H(0x04000354) = s->depth;
  W(0x04000600) = 0x8000; for (i = 0; i < s->npre; i++) { u32 a = *p++, v = *p++; if (a & 0x10000) H(0x04000000 + (a & 0xffff)) = v; else W(0x04000000 + a) = v; }
  for (;; f++) {
    const u32 *q = p; int va = s->tard && (f == s->tard || ((s->mode & 1) && f > s->tard)); while (W(0x04000600) & (1 << 27)) { }
    if (va && !(s->mode & 4)) envoi(s);
    for (i = 0; i < s->nlist; i++) { u32 a = *q++, v = *q++; while (W(0x04000600) & (1 << 24)) { } W(0x04000000 + a) = v; }
    while (H(0x04000006) >= 192) { } while (H(0x04000006) < 192) { }
    if (va && (s->mode & 4)) envoi(s);
  }
}
