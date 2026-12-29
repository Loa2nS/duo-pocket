// Lecture d'archives pour Duo Pocket : la source est lue par tranches et chaque fichier ressort par
// morceaux, sans jamais charger l'archive ou la ROM entieres en memoire.
#include <archive.h>
#include <archive_entry.h>
#include <emscripten.h>
#include <stdlib.h>
#include <string.h>
EM_JS(int, js_read, (double pos, void *dst, int len), { return Module.src(pos, dst, len); });
EM_JS(int, js_entry, (const char *name, double size), { return Module.entry(UTF8ToString(name), size); });
EM_JS(int, js_data, (const void *p, int len), { return Module.data(p, len); });
EM_JS(int, js_end, (int ok), { return Module.end(ok); });
typedef struct { double pos, size; unsigned char buf[262144]; } Src;
static la_ssize_t rd(struct archive *a, void *u, const void **out) {
  Src *s = u; *out = s->buf;
  double left = s->size - s->pos; int n = left > sizeof s->buf ? (int)sizeof s->buf : (int)left;
  if (n <= 0) return 0;
  n = js_read(s->pos, s->buf, n); if (n < 0) return -1;
  s->pos += n; return n;
}
static la_int64_t sk(struct archive *a, void *u, la_int64_t n) {
  Src *s = u; double t = s->pos + (double)n; if (t > s->size) t = s->size;
  la_int64_t d = (la_int64_t)(t - s->pos); s->pos = t; return d;
}
static la_int64_t se(struct archive *a, void *u, la_int64_t o, int w) {
  Src *s = u; double t = w == SEEK_SET ? (double)o : w == SEEK_CUR ? s->pos + o : s->size + o;
  if (t < 0 || t > s->size) return ARCHIVE_FATAL; s->pos = t; return (la_int64_t)t;
}
static char err[256];
EMSCRIPTEN_KEEPALIVE const char *up_error(void) { return err; }
EMSCRIPTEN_KEEPALIVE int up_run(double size) {
  static unsigned char out[262144];
  Src *s = calloc(1, sizeof(Src)); if (!s) return -1; s->size = size; err[0] = 0;
  struct archive *a = archive_read_new();
  archive_read_support_format_zip(a); archive_read_support_format_rar(a);
  archive_read_support_format_rar5(a); archive_read_support_format_7zip(a);
  archive_read_set_callback_data(a, s); archive_read_set_read_callback(a, rd);
  archive_read_set_skip_callback(a, sk); archive_read_set_seek_callback(a, se);
  int rc = archive_read_open1(a), n = 0;
  while (rc == ARCHIVE_OK || rc == ARCHIVE_WARN) {
    struct archive_entry *e; rc = archive_read_next_header(a, &e);
    if (rc != ARCHIVE_OK && rc != ARCHIVE_WARN) break;
    if (archive_entry_filetype(e) != AE_IFREG) continue;
    const char *nm = archive_entry_pathname_utf8(e); if (!nm) nm = archive_entry_pathname(e); if (!nm) nm = "jeu.nds";
    if (!js_entry(nm, (double)archive_entry_size(e))) { archive_read_data_skip(a); continue; }
    int ok = 1; la_ssize_t k;
    if (archive_entry_is_encrypted(e)) { ok = 0; strcpy(err, "chiffre"); }
    else while ((k = archive_read_data(a, out, sizeof out)) != 0) {
      if (k < 0) { if (k == ARCHIVE_RETRY || k == ARCHIVE_WARN) continue; ok = 0; break; }
      if (!js_data(out, (int)k)) { ok = 0; break; }
    }
    if (!ok && !err[0]) { const char *m = archive_error_string(a); strncpy(err, m ? m : "lecture impossible", 255); }
    js_end(ok); n++;
    if (!ok) { rc = ARCHIVE_OK; }
  }
  if (rc != ARCHIVE_EOF) { const char *m = archive_error_string(a); if (!err[0]) strncpy(err, m ? m : "archive illisible", 255); n = -(n + 1); }
  archive_read_free(a); free(s); return n;
}
