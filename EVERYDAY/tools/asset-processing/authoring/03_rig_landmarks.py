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
L=json.load(open('rig_landmarks.json'))
M={'C01':(75.0,46.1,9),'C02':(81.3,45.1,8),'C03':(70.5,48.1,8),'C04':(69.8,47.6,7),'C05':(73.0,54.9,8),'C06':(49.3,49.1,7),
   'C07':(85.0,47.1,8),'C08':(90.3,50.1,7),'C09':(70.4,45.5,8),'C10':(92.5,49.1,7),'C11':(88.0,46.5,8),'C12':(83.0,51.3,6)}
L['C04']['eyes'][1][1]=32.0; L['C04']['eyes'][1][3]=3
L['C08']['eyes'][0]=[86.5,33.2,6,3,[0,0,0]]
out={}; tiles=[]
for i in range(12):
    cid=f'C{i+1:02d}'
    im=np.asarray(Image.open(f'seg/c{i+1:02d}.png').convert('RGBA')).astype(np.float32)
    rgb=im[...,:3]; lum=rgb@np.array([.299,.587,.114])
    eyes=[]
    for (x,y,w,h,_) in L[cid]['eyes']:
        y0=int(y+h/2+1); x0=int(x-w/2)
        p=rgb[y0:y0+3,x0:int(x+w/2)+1].reshape(-1,3); pl=p@np.array([.299,.587,.114])
        p=p[pl>=np.percentile(pl,40)]
        lid=np.median(p,0)*0.94
        eyes.append(dict(x=x,y=y,w=w,h=h,lid=[int(v) for v in lid]))
    mx,my,mw=M[cid]
    # lip colour = darkest third of mouth row; inner mouth colour fixed deep
    row=rgb[int(my)-1:int(my)+2,int(mx-mw/2):int(mx+mw/2)+1].reshape(-1,3); rl=row@np.array([.299,.587,.114])
    lip=np.median(row[rl<=np.percentile(rl,40)],0)
    a=im[...,3]; ys=np.where(a.max(1)>128)[0]; xs=np.where(a.max(0)>128)[0]
    out[cid]=dict(eyes=eyes,mouth=dict(x=mx,y=my,w=mw,lip=[int(v) for v in lip]),size=[im.shape[1],im.shape[0]],feetY=int(ys.max()))
    # test render: blink + mouth open
    S=6; X0=int(min(e['x'] for e in eyes)-14); Y0=int(eyes[0]['y']-10); W,H=44,34
    base=Image.new('RGBA',(im.shape[1],im.shape[0]),(60,60,70,255)); base.alpha_composite(Image.fromarray(im.astype(np.uint8),'RGBA'))
    var=base.copy(); d=ImageDraw.Draw(var)
    for e in eyes:
        d.ellipse([e['x']-e['w']/2-0.6,e['y']-e['h']/2-0.8,e['x']+e['w']/2+0.6,e['y']+e['h']/2+0.4],fill=tuple(e['lid']))
        d.line([e['x']-e['w']/2,e['y']+e['h']/2-0.6,e['x']+e['w']/2,e['y']+e['h']/2-0.6],fill=(60,35,30),width=1)
    d.ellipse([mx-mw*0.28,my-0.35,mx+mw*0.28,my+1.0],fill=(105,48,44))
    a1=base.crop((X0,Y0,X0+W,Y0+H)).resize((W*S,H*S),Image.LANCZOS); a2=var.crop((X0,Y0,X0+W,Y0+H)).resize((W*S,H*S),Image.LANCZOS)
    t=Image.new('RGB',(W*S*2+6,H*S),(255,255,255)); t.paste(a1,(0,0)); t.paste(a2,(W*S+6,0)); tiles.append(t)
json.dump(out,open('rig_final.json','w'),indent=1)
o=Image.new('RGB',(3*(44*12+12),4*(34*6+6)),(255,255,255))
for j,t in enumerate(tiles): o.paste(t,((j%3)*(44*12+12),(j//3)*(34*6+6)))
o.save('blinktest.png')
