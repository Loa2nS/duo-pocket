# Fonds « vagues sombres » de Duo Pocket : nappes de lignes fines, calculees (aucune image tierce).
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
W,H=1920,824
rng=np.random.default_rng(7)
def splat(img,x,y,w):
    x=x.ravel();y=y.ravel();w=np.asarray(w).ravel() if np.ndim(w) else np.full(x.shape,w)
    m=(x>=0)&(x<W-1)&(y>=0)&(y<H-1);x,y,w=x[m],y[m],w[m]
    xi=x.astype(int);yi=y.astype(int);fx=x-xi;fy=y-yi
    f=img.ravel()
    for dx,dy,k in((0,0,(1-fx)*(1-fy)),(1,0,fx*(1-fy)),(0,1,(1-fx)*fy),(1,1,fx*fy)):
        f+=np.bincount((yi+dy)*W+xi+dx,weights=w*k,minlength=W*H)
def ribbon(img,c,amp,tw,lines,gain,fade,wob=0,samples=5200,jit=0):
    t=np.linspace(-.05,1.05,samples)[None,:];v=np.linspace(0,1,lines)[:,None]
    x=t*W
    y=c(t)+amp(t)*np.cos(np.pi*v+tw(t))+wob*np.sin(v*38+t*9)
    if jit: y=y+rng.normal(0,jit,(lines,1))
    a=gain*fade(t)*(.55+.45*np.sin(v*np.pi))
    splat(img,np.broadcast_to(x,y.shape),y,np.broadcast_to(a,y.shape))
s=np.sin;c_=np.cos;ex=np.exp
def tone(img,bloom=1.0,expo=1.0,vig=None):
    b=img+.55*bloom*gaussian_filter(img,3)+.5*bloom*gaussian_filter(img,14)+.45*bloom*gaussian_filter(img,46)
    b=1-ex(-b*expo)
    if vig is not None:b=b*vig
    b=b+rng.normal(0,.004,b.shape)
    return np.clip(b,0,1)
X,Y=np.meshgrid(np.linspace(0,1,W),np.linspace(0,1,H))
def save(b,n):
    im=Image.fromarray((np.clip(b,0,1)**.92*255).astype('uint8')).convert('RGB');im.save(n+'.webp',quality=70,method=6);im.resize((960,412)).save('/tmp/'+n+'.png');import os;print(n,os.path.getsize(n+'.webp'))
# Maree : nappes horizontales qui se croisent
g=np.zeros((H,W))
f=lambda t:np.clip((t+.05)*1.25,0,1)**1.7
ribbon(g,lambda t:H*(.60+.10*s(2.2*t*np.pi+.5)-.13*t),lambda t:H*(.05+.13*t+.04*s(5*t)),lambda t:2.3*t*np.pi+.4,230,.030,f)
ribbon(g,lambda t:H*(.72+.07*s(2.9*t*np.pi+2)-.17*t),lambda t:H*(.04+.10*t+.05*s(4*t+1)),lambda t:1.6*t*np.pi+2.1,190,.026,f)
ribbon(g,lambda t:H*(.50-.06*s(3.1*t*np.pi)-.10*t),lambda t:H*(.03+.08*t),lambda t:3.0*t*np.pi+1.2,120,.018,lambda t:f(t)**1.5)
ribbon(g,lambda t:H*(.60+.10*s(2.2*t*np.pi+.5)-.13*t),lambda t:H*(.05+.13*t+.04*s(5*t)),lambda t:2.3*t*np.pi+.4,64,.085,f)
ribbon(g,lambda t:H*(.72+.07*s(2.9*t*np.pi+2)-.17*t),lambda t:H*(.04+.10*t+.05*s(4*t+1)),lambda t:1.6*t*np.pi+2.1,52,.080,f)
save(tone(g,1,1.0,.35+.65*np.clip(X*1.3+.1,0,1)),'maree')
# Voile : grand pan de tissu qui retombe a droite
g=np.zeros((H,W))
t=np.linspace(-.1,1.1,5200)[None,:];v=np.linspace(0,1,330)[:,None]
for ph,cx,wd,gn,ln in((.2,.76,.17,.034,330),(2.4,.60,.13,.020,240),(4.1,.93,.12,.026,240),(.2,.76,.17,.10,74),(2.4,.60,.13,.075,58),(4.1,.93,.12,.085,54)):
    v=np.linspace(0,1,ln)[:,None]
    y=t*H
    x=W*(cx+.09*s(2.4*t*np.pi+ph)-.10*(t-.5))+W*wd*(.55+.45*s(1.7*t*np.pi+ph*1.3))*np.cos(np.pi*v+1.9*t*np.pi+ph)
    a=gn*(.35+.65*np.sin(np.clip(t,0,1)*np.pi)**.6)*(.5+.5*np.sin(v*np.pi))*.62
    splat(g,x,np.broadcast_to(y,x.shape),np.broadcast_to(a,x.shape))
save(tone(g,1.0,1.1,.25+.75*np.clip(X*1.5-.1,0,1)),'voile')
# Echo : ondes concentriques qui interferent
g=np.zeros((H,W));th=np.linspace(0,2*np.pi,9000)[None,:]
for (cx,cy,n,r0,dr,gn,sq,ph) in((.84,.36,74,20,11.5,.30,.62,.3),(.60,1.02,60,30,12.5,.17,.5,1.7)):
    r=(r0+dr*np.arange(n))[:,None]
    rr=r*(1+.055*s(3*th+ph+r*.006)+.035*s(5*th-ph+r*.011))
    x=W*cx+rr*c_(th)*1.25;y=H*cy+rr*s(th)*sq*1.25
    a=gn*ex(-r/(n*dr)*1.9)*(.35+.65*(.5+.5*c_(th-2.4+r*.0032))**2)*(r/380+.18)
    splat(g,x,y,a)
save(tone(g,1.1,1.5,.3+.7*np.clip(X*1.6-.15,0,1)),'echo')
