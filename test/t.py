# Outil de test : navigateur persistant par profil, exemple : t.py phone "code python utilisant pg"
import sys,time,glob,os,shutil
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright
W=sys.argv[1]; code=(sys.argv[2] if len(sys.argv)>2 else '').replace('@/',ROOT+'/'); prof=os.environ.get('PROF',W)
V={'ios':dict(viewport={'width':390,'height':797},screen={'width':390,'height':844},device_scale_factor=2,has_touch=True,is_mobile=True,user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'),'phone':dict(viewport={'width':390,'height':844},device_scale_factor=2,has_touch=True,is_mobile=True,user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36'),'land':dict(viewport={'width':844,'height':390},device_scale_factor=2,has_touch=True,is_mobile=True,user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36'),'mac':dict(viewport={'width':1440,'height':900},device_scale_factor=1),'tv':dict(viewport={'width':1920,'height':1080},device_scale_factor=1)}[W]
D='/tmp/prof-'+prof
if '--fresh' in sys.argv: shutil.rmtree(D,ignore_errors=True)
URL=os.environ.get('URL','http://127.0.0.1:8123/')
with sync_playwright() as p:
    c=p.chromium.launch_persistent_context(D,executable_path='/usr/bin/google-chrome',args=['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking','--disable-component-update',]+(['--allow-file-access-from-files'] if os.environ.get('FA') else []),locale='fr-FR',timezone_id='Europe/Paris',service_workers='allow' if os.environ.get('SW') else 'block',**V)
    pg=c.pages[0] if c.pages else c.new_page();log=[]
    pg.on('console',lambda m:log.append(m.type+': '+m.text[:400]));pg.on('pageerror',lambda e:log.append('ERR '+str(e)[:900]))
    pg.goto(URL if os.environ.get('SW') or URL.startswith('file') else URL+'?v=%d'%time.time());pg.wait_for_timeout(900)
    if pg.evaluate("!!(typeof Pwa!=='undefined'&&Pwa.wait)"): pg.evaluate("Pwa.apply()");pg.wait_for_timeout(1500)
    w=lambda ms:pg.wait_for_timeout(ms)
    def shot(n): pg.screenshot(path=f'/tmp/{n}.png')
    def imp(files):
        with pg.expect_file_chooser() as fc: pg.evaluate("void Lib.import()")
        fc.value.set_files(files)
        pg.wait_for_function("!Lib.importing",timeout=60000)
    ev=pg.evaluate
    try: exec(code)
    except Exception as e: print('EXC',str(e)[:1500])
    if log: print('LOG',*log[:15],sep='\n ')
    c.close()
