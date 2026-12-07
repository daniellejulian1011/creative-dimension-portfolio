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
from PIL import Image, ImageDraw
from scipy import ndimage as nd
out={}; tiles=[]
for i in range(12):
    cid=f'C{i+1:02d}'
    im=np.asarray(Image.open(f'seg/c{i+1:02d}.png').convert('RGBA')).astype(np.float32)
    rgb=im[...,:3]; lum=rgb@np.array([.299,.587,.114]); r,g=rgb[...,0],rgb[...,1]
    top=62
    skin=(r>165)&(r>g+20)&(im[...,3]>200); skin[top:]=False
    hull=nd.binary_fill_holes(nd.binary_closing(skin,iterations=4))
    dark=(lum<100)&nd.binary_erosion(hull,iterations=1)
    dark[:18]=False
    dl,dn=nd.label(dark); blobs=[]
    for k in range(1,dn+1):
        yy,xx=np.where(dl==k)
        if 2<=len(yy)<=40: blobs.append(dict(n=len(blobs),x=round(float(xx.mean()),1),y=round(float(yy.mean()),1),w=int(np.ptp(xx)+1),h=int(np.ptp(yy)+1)))
    out[cid]=blobs
    S=8; x0=max(0,int(min([b['x'] for b in blobs]+[60])-18)); x1=x0+50; y0=15; y1=60
    vis=Image.new('RGBA',(im.shape[1],im.shape[0]),(235,235,225,255)); vis.alpha_composite(Image.fromarray(im.astype(np.uint8),'RGBA'))
    vis=vis.crop((x0,y0,x1,y1)).resize(((x1-x0)*S,(y1-y0)*S),Image.NEAREST); d=ImageDraw.Draw(vis)
    for b in blobs:
        cx,cy=(b['x']-x0+.5)*S,(b['y']-y0+.5)*S
        d.text((cx+6,cy-14),str(b['n']),fill=(0,90,255)); d.point((cx,cy),fill=(0,255,0))
        d.rectangle([cx-2,cy-2,cx+2,cy+2],outline=(0,255,0))
    for yy in range(y0,y1,5): d.text((0,(yy-y0)*S),str(yy),fill=(255,0,0))
    for xx in range(x0,x1,5): d.text(((xx-x0)*S,(y1-y0)*S-12),str(xx),fill=(255,0,0))
    d.text((4,(y1-y0)*S-28),cid,fill=(0,0,0))
    tiles.append(vis)
json.dump(out,open('blobs.json','w'))
for g in range(3):
    t=tiles[g*4:g*4+4]; W=sum(x.width for x in t)+30; o=Image.new('RGB',(W,360),(255,255,255)); x=0
    for v in t: o.paste(v,(x,0)); x+=v.width+10
    o.save(f'bl{g}.png')
