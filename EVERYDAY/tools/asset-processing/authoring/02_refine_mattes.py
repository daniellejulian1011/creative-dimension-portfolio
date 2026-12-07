# One-time art-preparation script (authoring stage, not part of the runtime build).
# Requires: Python 3, numpy, scipy, pillow (+ onnxruntime and the Apache-2.0 "isnetis.onnx"
# model from huggingface.co/skytnt/anime-seg for 01_segment_sheet.py). See docs/ASSET_PIPELINE.md.
import os, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[3]
REFDIR = str(ROOT / 'assets-src' / 'reference') + '/'
WORK = os.environ.get('EVERYDAY_WORK', str(ROOT / 'build-work' / 'authoring')) + '/'
MODEL = os.environ.get('EVERYDAY_SEG_MODEL', WORK + 'models/isnetis.onnx')
os.makedirs(WORK + 'seg', exist_ok=True); os.makedirs(WORK + 'obj', exist_ok=True)
os.chdir(WORK)
import numpy as np, json
from PIL import Image
from scipy import ndimage as nd
REF=REFDIR+'cast_fullbody.webp'
O=WORK+'seg/'
srcI=Image.open(REF).convert('RGB'); src=np.asarray(srcI).astype(np.float32)
M=np.load(O+'fullmask.npy'); lab=np.load(O+'labels.npy'); boxes=json.load(open(O+'boxes.json'))
# local background estimate: median-filter of pixels far from figures
far=~nd.binary_dilation(M>0.05,iterations=12)
bg=np.zeros_like(src)
for c in range(3):
    ch=np.where(far,src[...,c],np.nan)
    # fill with global median then smooth
    med=np.nanmedian(ch); f=np.where(far,src[...,c],med)
    bg[...,c]=nd.uniform_filter(nd.median_filter(f,size=9),size=41)
d=src-bg
std=d[far].std(axis=0); print('bg residual std',std)
D=np.sqrt(((d/np.maximum(std,1.0))**2).sum(-1))
Draw=D.copy()
D=nd.gaussian_filter(D,1.6)
print('D bg pct99', np.percentile(D[far],99.5))
np.save(O+'D.npy',D)
res={}
sheet=Image.new('RGB',(170*12,450),(90,200,120))
for i,(x0,y0,x1,y1,k,_) in enumerate(boxes):
    body=lab==k
    near=nd.binary_dilation(body,iterations=28)
    h=y1-y0; headzone=np.zeros_like(body); headzone[y0-10:y0+int(h*0.42),:]=True
    t0,t1=4.5,9.0
    hm=np.clip((D-t0)/(t1-t0),0,1)*near*headzone
    # keep only parts connected to the body
    cand=(hm>0.35)|(M>0.5)
    cl,_=nd.label(cand); keepid=np.unique(cl[body&cand]); keepid=keepid[keepid>0]
    conn=np.isin(cl,keepid)
    hm=hm*nd.binary_dilation(conn,iterations=2)
    A=np.maximum(M*nd.binary_dilation(body,iterations=4),hm)
    # fill small interior holes
    filled=nd.binary_fill_holes(A>0.5); holes=filled&~(A>0.5)
    hl,hn=nd.label(holes); hs=nd.sum(holes,hl,range(1,hn+1))
    for j,s in enumerate(hs):
        if s<40: A[hl==j+1]=1
    # contrast curve on alpha, solid interior, speck removal, anti-aliased edge
    A=np.clip((A-0.18)/(0.72-0.18),0,1); A=A*A*(3-2*A)
    core=nd.binary_erosion(A>0.5,iterations=2); A[core]=1
    sol=nd.binary_opening(A>0.5,iterations=2)
    cl,_=nd.label(sol); keep=np.unique(cl[body&sol]); keep=keep[keep>0]
    region=nd.binary_dilation(np.isin(cl,keep),iterations=2)
    A=A*region
    edge=~nd.binary_erosion(A>0.5,iterations=3)
    bgfade=np.clip((nd.gaussian_filter(Draw,0.8)-3.0)/5.0,0,1)
    A=np.where(edge,A*bgfade,A)
    A=nd.grey_erosion(A,size=(2,2))
    A=nd.gaussian_filter(A,0.7); A[nd.binary_erosion(core,iterations=1)]=1
    A[A<0.04]=0
    pad=8; X0,Y0=max(0,x0-pad-20),max(0,y0-pad-10); X1,Y1=min(src.shape[1],x1+pad+20),min(src.shape[0],y1+pad)
    a=A[Y0:Y1,X0:X1]
    # decontaminate edges: unblend bg from semi-transparent pixels
    s=src[Y0:Y1,X0:X1]; b=bg[Y0:Y1,X0:X1]; aa=a[...,None]
    fg=np.where(aa>0.05,(s-(1-aa)*b)/np.maximum(aa,0.05),s)
    fg=np.clip(fg,0,255)
    rgba=np.dstack([fg.astype(np.uint8),(a*255).astype(np.uint8)])
    im=Image.fromarray(rgba,'RGBA'); bb=im.getbbox(); im=im.crop(bb)
    im.save(O+f'c{i+1:02d}.png'); res[f'C{i+1:02d}']=dict(srcBox=[X0+bb[0],Y0+bb[1],X0+bb[2],Y0+bb[3]],size=im.size)
    sheet.paste(im,(i*170,0),im)
sheet.save(O+'../cutsheet2.png'); json.dump(res,open(O+'cuts.json','w'),indent=1); print(res)
