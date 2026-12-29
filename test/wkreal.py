# WebKit en session normale (fichiers prives actifs) : la page se teste elle-meme et renvoie ses resultats.
import http.server,threading,subprocess,os,sys,time,shutil,json
T=os.path.dirname(os.path.abspath(__file__)); SITE=os.path.dirname(T)+'/docs'; js=open(sys.argv[1]).read(); done=threading.Event(); LOG=[]
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a,**k): super().__init__(*a,directory=SITE,**k)
    def log_message(s,*a): pass
    def do_POST(s):
        b=s.rfile.read(int(s.headers['Content-Length'])).decode(); LOG.append(b); print(b[:1500],flush=True)
        s.send_response(200); s.end_headers()
        if b.startswith('FIN'): done.set()
    def do_GET(s):
        p=s.path.split('?')[0]
        if p in('/','/index.html'):
            b=open(SITE+'/index.html','rb').read().replace(b'</body>',b'<script src="/__t.js"></script></body>'); ct='text/html; charset=utf-8'
        elif p=='/__t.js': b=js.encode(); ct='text/javascript; charset=utf-8'
        elif p.startswith('/__f/'): b=open(T+'/'+p[5:],'rb').read(); ct='application/octet-stream'
        else: return super().do_GET()
        s.send_response(200); s.send_header('Content-Type',ct); s.send_header('Content-Length',str(len(b))); s.send_header('Cache-Control','no-store'); s.end_headers(); s.wfile.write(b)
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8124),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
if '--fresh' in sys.argv: shutil.rmtree('/tmp/wkreal',ignore_errors=True)
os.makedirs('/tmp/wkreal',exist_ok=True)
env={k:v for k,v in os.environ.items() if 'proxy' not in k.lower()}; env.update(DISPLAY=':79',LIBGL_ALWAYS_SOFTWARE='1',HOME='/tmp/wkreal',XDG_DATA_HOME='/tmp/wkreal/data',XDG_CACHE_HOME='/tmp/wkreal/cache',WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS='1')
x=subprocess.Popen(['Xvfb',':79','-screen','0',os.environ.get('SCR','1280x900x24')],stdout=-3,stderr=-3); time.sleep(.8)
m=subprocess.Popen(['/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser','--autoplay-policy=allow','--features=+FileSystem,+StorageAPI,+StorageAPIEstimate,+FileSystemWritableStream','http://localhost:8124/'],env=env,stdout=-3,stderr=-3,start_new_session=True)
ok=done.wait(float(os.environ.get('T','120')))
if not ok: print('DELAI DEPASSE')
import signal
try: os.killpg(m.pid,signal.SIGTERM)
except Exception: pass
x.terminate()
