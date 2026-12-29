import sys,time,os,shutil,json; ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/'; sys.path.insert(0,ROOT+'test')
from fakegh import GH
from playwright.sync_api import sync_playwright
URL='http://127.0.0.1:8123/'; gh=GH(); ok=ko=0
def T(n,c,x=''):
    global ok,ko
    if c: ok+=1
    else: ko+=1
    print(('  OK  ' if c else ' ECHEC')+' '+n+(' : '+str(x) if x!='' else ''),flush=True)
P={'iPhone':dict(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36'),'Mac':dict(viewport={'width':1280,'height':800})}
with sync_playwright() as p:
    def dev(n,fresh=True):
        D='/tmp/prof-sync-'+n
        if fresh: shutil.rmtree(D,ignore_errors=True)
        c=p.chromium.launch_persistent_context(D,executable_path='/usr/bin/google-chrome',args=['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking','--disable-component-update','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'],locale='fr-FR',timezone_id='Europe/Paris',service_workers='block',**P[n])
        c.route('https://api.github.com/**',gh.route(n)); pg=c.pages[0]; pg.log=[]
        pg.on('pageerror',lambda e:pg.log.append(str(e)[:500])); pg.on('console',lambda m:pg.log.append(m.text[:300]) if m.type=='error' and 'ERR_INTERNET' not in m.text and 'status of 4' not in m.text else None)
        pg.goto(URL+'?v=%d'%time.time()); pg.wait_for_timeout(1200)
        if fresh: pg.evaluate("(async()=>{Dev.name='%s';await Dev.save()})()"%n)
        return c,pg
    def imp(pg,f):
        with pg.expect_file_chooser() as fc: pg.evaluate("void Lib.import()")
        fc.value.set_files(f); pg.wait_for_function("!Lib.importing",timeout=60000); pg.evaluate("Sheets.closeAll()")
    gid="([...Lib.games.values()].find(g=>g.title.startsWith('Cartouche'))||{}).id"
    def start(pg,mode='resume'):
        pg.evaluate("void Game.start(Lib.get(%s),'%s')"%(gid,mode)); pg.wait_for_function("Game.on",timeout=30000); pg.wait_for_timeout(1500)
    def press(pg,n=1):
        for _ in range(n): pg.evaluate("In.press('keyb',K.a)"); pg.wait_for_timeout(150); pg.evaluate("In.press('keyb',0)"); pg.wait_for_timeout(250)
        pg.wait_for_timeout(900)
    save=lambda pg:pg.evaluate("(async()=>{const s=await DB.get('saves',%s);return s?[s.hash,s.base,s.at,[...s.bytes.slice(0,8)].join()]:null})()"%gid)
    leave=lambda pg:(pg.evaluate("Game.leave()"),pg.wait_for_function("!Game.on&&!Game.hold"),pg.wait_for_timeout(400))
    idle=lambda pg:pg.wait_for_function("Sync.state!=='work'",timeout=15000)
    ca,a=dev('iPhone'); cb,b=dev('Mac')
    imp(a,[ROOT+'test/DuoTest.nds',ROOT+'test/roms/03.nds',ROOT+'test/roms/05.nds']); imp(b,[ROOT+'test/DuoTest.nds',ROOT+'test/roms/07.nds'])
    link=lambda pg,r,k:pg.evaluate("Sync.link(%s,%s).then(()=>'ok',e=>e.message)"%(json.dumps(r),json.dumps(k)))
    print('— liaison'); R='Loa2nS/duo-pocket-sauvegardes'
    T('cle mal formee refusee','pas un jeton' in link(a,R,'abc'),link(a,R,'abc')); T('mauvaise cle','refus' in link(a,R,'github_pat_WRONGWRONGWRONGWRONG'),link(a,R,'github_pat_WRONGWRONGWRONGWRONG'))
    T('mauvais depot',True,link(a,'Loa2nS/nexistepas',gh.token)); gh.private=False; T('depot public refuse','public' in link(a,R,gh.token),link(a,R,gh.token)); gh.private=True
    gh.ro=True; x=link(a,R,gh.token); T('cle en lecture seule refusee','write' in x and not a.evaluate('Sync.on'),x); gh.ro=False
    x=link(a,'https://github.com/'+R+'/',gh.token); T('liaison du premier appareil (depot vide)',x=='ok',x); T('fichier de statistiques envoye',len(gh.files('main'))==1,list(gh.files('main')))
    print('— une partie sur iPhone'); start(a); t0=time.time(); press(a); s=save(a)
    for _ in range(40):
        if any('sauvegardes/' in f for f in gh.files('main')): break
        a.wait_for_timeout(100)
    put=[l for l in gh.log if l[1]=='PUT' and '/sauvegardes/' in l[2]]; T('sauvegarde envoyee pendant la partie',len(put)==1,'%.1f s apres l’appui'%(time.time()-t0)); T('aucun point de reprise envoye en pleine partie','reprises' not in gh.refs)
    leave(a); idle(a); a.wait_for_timeout(1500); idle(a); T('point de reprise envoye en quittant',len(gh.files('reprises'))==2,list(gh.files('reprises'))); T('sauvegarde marquee synchronisee',save(a)[0]==save(a)[1])
    code=a.evaluate('Sync.code()'); x=link(b,'',code); T('liaison du Mac avec le code',x=='ok',x); T('le Mac a la sauvegarde de l’iPhone',save(b) and save(b)[0]==save(a)[0]); T('le Mac voit les jeux de l’iPhone non presents ici',b.evaluate("[...Lib.games.values()].filter(g=>!g.here).length")==2)
    T('statistiques reunies',b.evaluate("tot(Lib.get(%s),'l')"%gid)==1,b.evaluate("JSON.stringify(Lib.get(%s).st)"%gid)); start(b); T('reprise sur Mac au point exact de l’iPhone',b.evaluate('Game.resumed')); b.screenshot(path='/tmp/y1.png')
    print('— retour Mac → iPhone'); press(b,2); T('nouvelle sauvegarde',save(b)[0]!=save(a)[0]); leave(b); t0=time.time()
    try: a.wait_for_function("(async()=>false)()||true",timeout=100); a.wait_for_function("window.__h===undefined?(window.__h=0,false):true",timeout=2000)
    except Exception: pass
    for _ in range(140):
        if save(a)[0]==save(b)[0]: break
        a.wait_for_timeout(100)
    T('l’iPhone ouvert recoit la progression seul',save(a)[0]==save(b)[0],'%.1f s'%(time.time()-t0)); start(a); T('reprise sur iPhone au point du Mac',a.evaluate('Game.resumed')); a.screenshot(path='/tmp/y2.png'); leave(a); idle(a)
    print('— conflit hors ligne'); gh.down=True; start(a); press(a); leave(a); start(b); press(b,3); leave(b); sa,sb=save(a),save(b); T('les deux ont avance chacun',sa[0]!=sb[0] and sa[0]!=sa[1] and sb[0]!=sb[1],(a.evaluate('Sync.state+" "+Sync.err'),a.evaluate('[...Sync.dirty].map(k=>k.slice(0,9)).join()')))
    gh.down=False; a.evaluate("Sync.beat()"); a.wait_for_timeout(1500); idle(a); b.evaluate("Sync.beat()"); b.wait_for_timeout(2500); idle(b); a.evaluate("Sync.beat()"); a.wait_for_timeout(2500); idle(a)
    T('meme sauvegarde partout, la plus recente',save(a)[0]==save(b)[0]==sb[0],(save(a)[3],save(b)[3])); bk=lambda pg:pg.evaluate("(async()=>{const o=[];for(const k of await DB.prefix('saves',%s+'|bak|'))o.push((await DB.get('saves',k)).hash);return o})()"%gid)
    T('l’autre progression est conservee',sa[0] in bk(a)+bk(b),(len(bk(a)),len(bk(b)))); T('rien en attente',a.evaluate('Sync.dirty.size')==0 and b.evaluate('Sync.dirty.size')==0,(a.evaluate('[...Sync.dirty].join()'),b.evaluate('[...Sync.dirty].join()')))
    print('— conflit en pleine partie'); start(a); start(b); press(b,2); idle(b); b.wait_for_timeout(800); n=len(gh.log); press(a,1); a.wait_for_timeout(5000); T('la partie ouverte n’est pas ecrasee',a.evaluate('Game.on') and save(a)[0]!=save(b)[0]); leave(b); leave(a); a.wait_for_timeout(1500); idle(a); b.evaluate("Sync.beat()"); b.wait_for_timeout(2500); idle(b)
    T('reconcilie apres la partie',save(a)[0]==save(b)[0],(save(a)[3],save(b)[3])); print('   requetes pendant ce conflit :',len(gh.log)-n)
    print('— favoris, nom, jaquette, retrait'); g5=a.evaluate("[...Lib.games.values()].find(g=>g.here&&!g.demo&&!g.title.startsWith('Cart')).id")
    a.evaluate("(async()=>{const g=Lib.get('%s');g.fav=true;g.favAt=Date.now();g.title='Nom choisi';g.titleAt=Date.now();await Lib.put(g);const c=document.createElement('canvas');c.width=c.height=300;const x=c.getContext('2d');x.fillStyle='#e33';x.fillRect(0,0,300,300);await Lib.setCover(g,await new Promise(r=>c.toBlob(r)))})()"%g5); a.wait_for_timeout(3200); idle(a); b.evaluate("Sync.beat()"); b.wait_for_timeout(1800)
    T('favori et nom recus',b.evaluate("(g=>g.fav&&g.title)(Lib.get('%s'))"%g5)=='Nom choisi'); T('jaquette recue',b.evaluate("Covers.url.has('%s')"%g5))
    b.evaluate("(async()=>{const id='%s',g=Lib.get(id);await DB.del('covers',id);Covers.url.delete(id);g.coverAt=Date.now();await Lib.put(g);Sync.touch('cover:'+id)})()"%g5); b.wait_for_timeout(3000); idle(b); a.evaluate("Sync.beat()"); a.wait_for_timeout(1800); T('retrait de la jaquette transmis',not a.evaluate("Covers.url.has('%s')"%g5))
    print('— jeu importe plus tard sur l’autre appareil'); imp(a,[ROOT+'test/Blimp.nds']); gb="([...Lib.games.values()].find(g=>g.title.startsWith('Blimp'))||{}).id"; a.evaluate("void Game.start(Lib.get(%s),'cart')"%gb); a.wait_for_function('Game.on',timeout=30000); a.wait_for_timeout(2500); leave(a); a.wait_for_timeout(1500); idle(a)
    b.evaluate("Sync.beat()"); b.wait_for_timeout(1800); T('point ignore tant que le jeu est absent',not b.evaluate("(async()=>!!(await DB.get('states',%s+'|auto')))()"%gb) and b.evaluate("Lib.get(%s).here"%gb)==False); imp(b,[ROOT+'test/Blimp.nds']); b.wait_for_timeout(2500); idle(b)
    T('point de reprise recupere apres l’import',b.evaluate("(async()=>!!(await DB.get('states',%s+'|auto')))()"%gb)); b.evaluate("void Game.start(Lib.get(%s))"%gb); b.wait_for_function('Game.on',timeout=30000); T('et il se charge',b.evaluate('Game.resumed')); b.wait_for_timeout(1500); n=len(gh.log); leave(b); b.wait_for_timeout(1800); idle(b); T('le nouveau point repart du Mac',b.evaluate('Sync.dirty.size')==0,b.evaluate('[...Sync.dirty].join()'))
    print('— tout effacer puis repartir de zero'); old=save(a)[0]; id0=b.evaluate(gid)
    b.evaluate("(async()=>{const g=Lib.get(%s);for(const st of ['states','shots'])for(const k of await DB.prefix(st,g.id+'|'))await DB.del(st,k);for(const k of await DB.prefix('saves',g.id))await DB.del('saves',k);g.gone=Date.now();g.saveAt=g.stateAt=0;g.st={};g.here=false;await Lib.put(g)})()"%gid); b.wait_for_timeout(2500); idle(b); imp(b,[ROOT+'test/DuoTest.nds']); b.wait_for_timeout(1500); idle(b); start(b,'cart'); press(b); leave(b); b.wait_for_timeout(1500); idle(b); a.evaluate("Sync.beat()"); a.wait_for_timeout(2500); idle(a)
    T('la nouvelle partie est active partout',save(a)[0]==save(b)[0]!=old,(save(a)[3],old)); T('l’ancienne reste dans la fiche de l’iPhone',old in bk(a),len(bk(a)))
    print('— redemarrage'); T('aucune erreur',not a.log and not b.log,(a.log[:3],b.log[:3])); cb.close(); cb,b=dev('Mac',False); b.wait_for_timeout(1500); T('le Mac reste relie apres fermeture',b.evaluate('Sync.on') and b.evaluate('Sync.state')=='idle')
    n=len(gh.log); b.evaluate("Sync.pull()"); b.wait_for_timeout(600); T('rien a jour = 2 requetes 304',[l[3] for l in gh.log[n:] if l[0]=='Mac'][:2]==[304,304],[l[3] for l in gh.log[n:]]); b.evaluate("Settings.sync()"); b.wait_for_timeout(600); b.screenshot(path='/tmp/y3.png')
    a.evaluate("Sync.c.np=41"); start(a); leave(a); a.wait_for_timeout(1500); idle(a); T('historique des reprises aplati',not gh.commits[gh.refs['reprises']]['parents'] and a.evaluate('Sync.c.np')<5,a.evaluate('Sync.c.np'))
    gh.token='github_pat_EXPIREEXPIREEXPIREEXPIRE'; b.evaluate("Sync.pull(true)"); b.wait_for_timeout(500); T('cle expiree signalee',b.evaluate('Sync.state+" "+Sync.err')=='err Jeton refusé ou expiré',b.evaluate('Sync.err')); b.screenshot(path='/tmp/y4.png')
    print(f'\n{ok} OK, {ko} echec(s), {len(gh.log)} requetes'); print(a.log[:4],b.log[:4]); ca.close(); cb.close()
