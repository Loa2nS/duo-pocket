#!/usr/bin/env python3
"""Sert docs/ avec les en-tetes d'isolation, comme le fait l'app installee : serveur.py [port]"""
import http.server, os, sys
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/docs', **k)
    def end_headers(s): s.send_header('Cross-Origin-Opener-Policy', 'same-origin'); s.send_header('Cross-Origin-Embedder-Policy', 'require-corp'); super().end_headers()
    def log_message(s, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 8126), H).serve_forever()
