# layers -> small web pictures. Light is stored as x/(1+x) with gamma 2.2; the lamps' and windows' glow is blurred here once.
import sys, json, os, numpy as np; from PIL import Image
d,o = sys.argv[1:3]; os.makedirs(o,exist_ok=True); m = json.load(open(d+'/meta.json')); w,h,n = m['w'],m['h'],m['spp']
L = np.fromfile(d+'/layers.f32',np.float32).reshape(8,h,w,4)[...,:3]/n; A = np.fromfile(d+'/aux.f32',np.float32).reshape(h,w,4)/n
rng = np.random.default_rng(1)
def despike(x):  # a lone bright pixel is noise: hold it to its brightest neighbours' level
    p = np.pad(x,((1,1),(1,1),(0,0)),'edge'); nb = np.stack([p[1+a:h+1+a,1+b:w+1+b] for a in(-1,0,1) for b in(-1,0,1) if a or b]); s = np.sort(nb,0); return np.minimum(x,s[-2]*1.15+0.002)
glass = A[...,3] < -0.02; idz = A[...,0]/np.maximum(A[...,1],1e-4); guide = np.log(L[0].mean(-1)+0.01); guide = np.where(glass,9.0,guide)
def smooth(x,skip,steps=(1,2,4)):  # grain only: a neighbour counts when it is the same surface (same daylight, same distance)
    y = np.log1p(np.maximum(x,0)*8)
    for st in steps:
        acc = y*1.0; W = np.ones((h,w,1))
        for a,b in ((0,1),(1,0),(1,1),(1,-1),(0,-1),(-1,0),(-1,-1),(-1,1)):
            sh = lambda v: np.roll(v,(a*st,b*st),(0,1)); k = np.exp(-((sh(guide)-guide)/0.20)**2-((sh(idz)-idz)/(idz*0.012+1e-6))**2-(np.abs(sh(y)-y).mean(-1)/(0.55/st**0.5))**2)[...,None]*(0.75 if a*b == 0 else 0.5); acc += sh(y)*k; W += k
        y = np.where(skip[...,None],y,acc/W)
    return np.expm1(y)/8
def enc(x): x = np.maximum(x,0); y = (x/(1+x))**(1/2.2); return np.clip(y*255+rng.random(x.shape)-0.5,0,255).round().astype('uint8')
def blur(x,s):
    r = int(s*3); k = np.exp(-0.5*(np.arange(-r,r+1)/s)**2); k /= k.sum(); f = lambda v: np.convolve(np.pad(v,r),k,'valid'); return np.apply_along_axis(f,1,np.apply_along_axis(f,0,x))
names = ['sky','indoors','lamps','lantern']; size = 0
for i in range(8):
    x = L[i] if i == 0 else smooth(despike(L[i]),glass) if i < 4 else smooth(despike(L[i]),glass,(1,)); f = f"{o}/{names[i%4]}{'_wet' if i > 3 else ''}.webp"; Image.fromarray(enc(x)).save(f,quality=90,method=6); size += os.path.getsize(f)
a = np.zeros((h,w,3)); a[...,0] = np.clip(A[...,0]/np.maximum(A[...,1],1e-4)*10,0,1); a[...,1] = A[...,1]; a[...,2] = np.clip(A[...,2]*0.45+np.maximum(A[...,3],0)*0.55,0,1); Image.fromarray((a*255).round().astype('uint8')).save(o+'/shape.webp',lossless=True,exact=True,method=6)
from PIL import ImageFilter
# for looking around: near things carry a margin of their own distance with them, so thin ones move whole
nr = Image.fromarray((a[...,0]*a[...,1]*255).round().astype('uint8')).filter(ImageFilter.MaxFilter(21)).filter(ImageFilter.GaussianBlur(5)); nr.resize((w//3,h//3),Image.BOX).convert('RGB').save(o+'/near.webp',lossless=True,method=6)
s = 6; lo = lambda x: x[:h//s*s,:w//s*s].reshape(h//s,s,w//s,s,3).mean((1,3)); g = []
for i in (1,2,3):
    x = lo(np.minimum(L[i],9)); p = m['scale']/s; g.append(sum(np.stack([blur(x[...,c],q*p) for c in range(3)],-1)*k for q,k in ((5,0.55),(16,0.75),(44,0.9))))
Image.fromarray(enc((g[0]+g[1])*2)).save(o+'/glow.webp',quality=95,method=6); Image.fromarray(enc(g[2]*2)).save(o+'/glow_lantern.webp',quality=95,method=6)
json.dump(m,open(o+'/meta.json','w')); print('KB',(size+sum(os.path.getsize(o+'/'+f) for f in ('shape.webp','glow.webp','glow_lantern.webp')))//1024)
