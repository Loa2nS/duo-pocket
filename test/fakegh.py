# Faux GitHub (en memoire) pour tester la synchronisation : memes routes, codes d'erreur et ETag que l'API reelle.
import hashlib,json,base64,re,time
sha=lambda b:hashlib.sha1(b).hexdigest()
class GH:
    def __init__(s,private=True,push=True,token='github_pat_TESTTESTTESTTESTTESTTEST'):
        s.private,s.push,s.token=private,push,token; s.blobs={}; s.trees={}; s.commits={}; s.refs={}; s.log=[]; s.down=False; s.n=0; s.delay=0; s.ro=False
    def blob(s,b): h=sha(b'blob %d\0'%len(b)+b); s.blobs[h]=b; return h
    def tree(s,d): h=sha(json.dumps(d,sort_keys=True).encode()); s.trees[h]=dict(d); return h
    def commit(s,t,par,msg): s.n+=1; h=sha(f'{t}{par}{msg}{s.n}'.encode()); s.commits[h]={'tree':t,'parents':par,'message':msg}; return h
    def files(s,br): return s.trees[s.commits[s.refs[br]]['tree']] if br in s.refs else {}
    def read(s,br,p): return s.blobs[s.files(br)[p]]
    def write(s,br,p,b,msg='x'): t=dict(s.files(br)); t[p]=s.blob(b); s.refs[br]=s.commit(s.tree(t),[s.refs[br]] if br in s.refs else [],msg)
    def handle(s,m,url,h,body):
        p=url.split('api.github.com')[1].split('?'); path=p[0]; J=lambda c,o,**k:(c,json.dumps(o).encode(),{'content-type':'application/json; charset=utf-8',**k}); E=lambda c,t:J(c,{'message':t})
        if h.get('authorization')!='Bearer '+s.token: return E(401,'Bad credentials')
        r=re.match(r'^/repos/([\w.-]+/[\w.-]+)(/.*)?$',path)
        if not r or r[1].lower()!='loa2ns/duo-pocket-sauvegardes': return E(404,'Not Found')
        q=r[2] or ''; o=json.loads(body) if body else {}
        if m=='GET' and not q: return J(200,{'private':s.private,'default_branch':'main','permissions':{'push':s.push}})
        if m!='GET' and s.ro: return E(403,'Resource not accessible by personal access token')
        empty=not s.refs
        x=re.match(r'^/git/trees/([\w-]+)$',q)
        if x and m=='GET':
            if empty: return E(409,'Git Repository is empty.')
            if x[1] not in s.refs: return E(404,'Not Found')
            c=s.commits[s.refs[x[1]]]; et='W/"'+c['tree']+'"'
            if h.get('if-none-match')==et: return 304,b'',{'etag':et}
            return J(200,{'sha':c['tree'],'truncated':False,'tree':[{'path':k,'type':'blob','mode':'100644','sha':v,'size':len(s.blobs[v])} for k,v in sorted(s.trees[c['tree']].items())]},etag=et)
        x=re.match(r'^/git/blobs/(\w+)$',q)
        if x and m=='GET':
            if x[1] not in s.blobs: return E(404,'Not Found')
            assert 'raw' in h.get('accept',''); return 200,s.blobs[x[1]],{'content-type':'application/octet-stream'}
        x=re.match(r'^/contents/(.+)$',q)
        if x and m=='PUT':
            br=o.get('branch','main'); 
            if br not in s.refs and not(empty and br=='main'): return E(404,f'Branch {br} not found')
            cur=s.files(br).get(x[1])
            if cur and not o.get('sha'): return E(422,'Invalid request.\n\n"sha" wasn\'t supplied.')
            if cur and o['sha']!=cur or (not cur and o.get('sha')): return E(409,f'{x[1]} does not match {o.get("sha")}')
            b=base64.b64decode(o['content'],validate=True); s.write(br,x[1],b,o['message']); return J(200 if cur else 201,{'content':{'path':x[1],'sha':s.files(br)[x[1]]},'commit':{'sha':s.refs[br]}})
        x=re.match(r'^/git/ref/heads/([\w-]+)$',q)
        if x and m=='GET':
            if empty: return E(409,'Git Repository is empty.')
            return J(200,{'ref':'refs/heads/'+x[1],'object':{'sha':s.refs[x[1]],'type':'commit'}}) if x[1] in s.refs else E(404,'Not Found')
        if q=='/git/trees' and m=='POST': return J(201,{'sha':s.tree({e['path']:s.blob(e['content'].encode()) for e in o['tree']})})
        if q=='/git/commits' and m=='POST': return J(201,{'sha':s.commit(o['tree'],o['parents'],o['message'])}) if o['tree'] in s.trees else E(422,'Tree SHA does not exist')
        x=re.match(r'^/git/commits/(\w+)$',q)
        if x and m=='GET': return J(200,{'sha':x[1],'tree':{'sha':s.commits[x[1]]['tree']}})
        if q=='/git/refs' and m=='POST':
            n=o['ref'].split('refs/heads/')[1]
            if n in s.refs: return E(422,'Reference already exists')
            s.refs[n]=o['sha']; return J(201,{'ref':o['ref']})
        x=re.match(r'^/git/refs/heads/([\w-]+)$',q)
        if x and m=='PATCH':
            if s.commits[o['sha']]['parents']!=[s.refs[x[1]]] and not o.get('force'): return E(422,'Update is not a fast forward')
            s.refs[x[1]]=o['sha']; return J(200,{})
        return E(404,'Not Found')
    def route(s,name):
        def f(route,rq):
            if s.down: return route.abort('internetdisconnected')
            if s.delay: time.sleep(s.delay)
            c,b,h=s.handle(rq.method,rq.url,rq.headers,rq.post_data_buffer); s.log.append((name,rq.method,rq.url.split('duo-pocket-sauvegardes')[-1][:90],c,len(rq.post_data_buffer or b'')))
            route.fulfill(status=c,body=b,headers={**h,'access-control-allow-origin':'*','access-control-expose-headers':'ETag, Link'})
        return f
