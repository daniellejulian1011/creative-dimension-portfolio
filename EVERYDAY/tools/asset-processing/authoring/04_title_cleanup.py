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
import numpy as np
from PIL import Image
from scipy import ndimage as nd
SRC=REFDIR+'title_reference.webp'
im=np.asarray(Image.open(SRC).convert('RGB')).astype(np.float32)
H,W,_=im.shape
lum=im@np.array([0.299,0.587,0.114])
rng=np.random.default_rng(7)
def fill(img,mask,horiz=True,iters=150):
    out=img.copy()
    # horizontal interpolation per row
    ys,xs=np.where(mask)
    for y in np.unique(ys):
        row=mask[y]; xs_=np.where(row)[0]
        good=np.where(~row)[0]
        for c in range(3):
            out[y,xs_,c]=np.interp(xs_,good,img[y,good,c])
    # anisotropic smoothing inside mask
    for _ in range(iters):
        sm=(np.roll(out,1,1)*2+np.roll(out,-1,1)*2+np.roll(out,1,0)+np.roll(out,-1,0))/6
        out[mask]=sm[mask]
    return out
# dark planks: text bands (y0,y1,x0,x1)
bands=[(388,414,740,940),(446,472,750,925),(503,530,745,930),(561,587,750,925),(618,645,745,930),(675,701,750,925),(732,758,780,895)]
mask=np.zeros((H,W),bool)
for y0,y1,x0,x1 in bands:
    sub=lum[y0:y1,x0:x1]
    m=sub>95
    mask[y0:y1,x0:x1]|=m
mask=nd.binary_dilation(mask,iterations=4)
out=fill(im,mask)
# texture noise from plank stats
noise=rng.normal(0,3.0,out.shape); out[mask]+=noise[mask]
# --- ivory plate ---
py0,py1,px0,px1=300,372,648,1035
plate=out[py0:py1,px0:px1].copy(); pl=lum[py0:py1,px0:px1]
r,g,b=plate[...,0],plate[...,1],plate[...,2]
ivory=(pl>115)&(g>r*0.6)
ivory=nd.binary_closing(ivory,iterations=3)
ivory=nd.binary_fill_holes(ivory)
ivory_main=nd.binary_opening(ivory,iterations=2)
text=(pl<120)&ivory_main&~(g<r*0.45)   # dark glyphs, not blood
text=nd.binary_dilation(text,iterations=2)&nd.binary_erosion(ivory_main,iterations=1)
plate_clean=fill(plate,text,iters=200)
plate_clean[text]+=rng.normal(0,4,plate_clean.shape)[text]
# selection sprite (ivory plate, RGBA)
alpha=nd.gaussian_filter(nd.binary_dilation(ivory_main,iterations=1).astype(np.float32),0.8)
bloodish=(g<r*0.45)&(r>70)
alpha=np.maximum(alpha,nd.gaussian_filter(bloodish.astype(np.float32),0.6)*0.95)
sel=np.dstack([np.clip(plate_clean,0,255),np.clip(alpha*255,0,255)]).astype(np.uint8)
Image.fromarray(sel,'RGBA').save('sel_plate.png')
# dark version of ivory plate: real plank texture stretched over the plate silhouette
tex=out[384:422,712:960].copy()
th,tw=py1-py0,px1-px0
texI=np.asarray(Image.fromarray(np.clip(tex,0,255).astype(np.uint8)).resize((tw,th),Image.BICUBIC)).astype(np.float32)
light=(pl>100)&~(g<r*0.45)
shape=nd.binary_fill_holes(nd.binary_closing(nd.binary_dilation(ivory_main|light,iterations=2),iterations=4))
shape=nd.binary_opening(shape,iterations=2)
sa=nd.gaussian_filter(shape.astype(np.float32),0.9)
var=nd.gaussian_filter(pl,6); var=(var-var.mean())/(var.std()+1e-6)
darkplate=texI*(1+0.06*var[...,None])
rim=shape&~nd.binary_erosion(shape,iterations=2)
rimsoft=nd.gaussian_filter(rim.astype(np.float32),0.8)[...,None]
darkplate=darkplate*(1-rimsoft*0.7)+np.array([150,40,28.])*rimsoft*0.7
blood=bloodish[...,None].astype(np.float32)
a3=sa[...,None]*(1-blood)
region=out[py0:py1,px0:px1]
# also suppress leftover ivory specks outside the shape
spk=(light&~shape)[...,None]
region=np.where(spk,np.array([30,16,16.]),region)
out[py0:py1,px0:px1]=region*(1-a3)+darkplate*a3
res=np.clip(out,0,255).astype(np.uint8)
Image.fromarray(res).save('home_clean.png')
Image.fromarray(res).crop((630,290,1040,780)).resize((820,980),Image.LANCZOS).save('home_clean_zoom.png')
