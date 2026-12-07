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
import numpy as np, onnxruntime as ort
from PIL import Image
from scipy import ndimage as nd
REF=REFDIR+'cast_fullbody.webp'
OUT=WORK+'seg/'
sess=ort.InferenceSession(MODEL,providers=['CPUExecutionProvider'])
def mask(img):
    s=1024; w,h=img.size; r=s/max(w,h); nw,nh=int(w*r),int(h*r)
    a=np.zeros((s,s,3),np.float32); px,py=(s-nw)//2,(s-nh)//2
    a[py:py+nh,px:px+nw]=np.asarray(img.resize((nw,nh),Image.LANCZOS),np.float32)/255
    o=sess.run(None,{sess.get_inputs()[0].name:a.transpose(2,0,1)[None]})[0][0,0][py:py+nh,px:px+nw]
    return np.asarray(Image.fromarray((np.clip(o,0,1)*255).astype(np.uint8)).resize((w,h),Image.LANCZOS),np.float32)/255
src=Image.open(REF).convert('RGB'); W,H=src.size
acc=np.zeros((H,W),np.float32); cnt=np.zeros((H,W),np.float32)
for r0 in (0,443):
  h=444 if r0 else 443
  for x0 in list(range(0,W-h,150))+[W-h]:
    m=mask(src.crop((x0,r0,x0+h,r0+h)))
    # weight: center of window weighted more
    wx=np.hanning(h)[None,:]*0.9+0.1
    acc[r0:r0+h,x0:x0+h]+=m*wx; cnt[r0:r0+h,x0:x0+h]+=wx
M=acc/np.maximum(cnt,1e-6)
np.save(OUT+'fullmask.npy',M)
Image.fromarray((M*255).astype(np.uint8)).save(OUT+'fullmask.png')
lab,n=nd.label(M>0.5)
sizes=nd.sum(np.ones_like(M),lab,range(1,n+1))
order=np.argsort(-sizes)[:12]
objs=nd.find_objects(lab)
boxes=[]
for k in order:
    sl=objs[k]; boxes.append((sl[1].start,sl[0].start,sl[1].stop,sl[0].stop,k+1,int(sizes[k])))
boxes.sort(key=lambda b:(b[1]>400,b[0]))
for i,b in enumerate(boxes): print(i+1,b)
np.save(OUT+'labels.npy',lab); 
import json; json.dump([list(map(int,b)) for b in boxes],open(OUT+'boxes.json','w'))
