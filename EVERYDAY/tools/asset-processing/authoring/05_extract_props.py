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
R=REFDIR; SHEETS={2:'props_household',3:'furniture_kit',4:'exterior_kit',5:'evidence_kit'}
BOX={5:dict(journal=(12,12,178,218),notepad=(192,12,368,212),crumpled_note=(368,12,524,198),folded_letter=(528,18,674,192),torn_page=(688,12,814,182),
 polaroids_house=(818,12,1062,188),family_photo=(1076,12,1280,184),polaroid_swing=(1288,8,1512,192),airmail=(26,230,214,364),sealed_letter=(222,232,398,358),
 open_envelope=(402,196,578,364),dossier=(588,193,782,372),case_folder=(783,193,1002,392),bag_cloth=(1008,193,1144,377),bag_knife=(1148,198,1282,377),
 bag_stone=(1280,198,1397,372),bag_hair=(1398,198,1517,372),newspaper=(12,368,264,567),clipping_face=(276,378,430,542),clipping_small=(438,383,557,537),
 clipboard=(573,363,744,557),calendar=(763,393,977,557),map=(993,383,1312,567),polaroid_mailbox=(1326,378,1530,582),flashlight=(12,563,227,667),
 walkie=(398,561,477,692),phone=(486,551,582,692),cordless=(590,556,694,694),keys=(718,563,882,692),padlock=(898,568,980,682),chain_lock=(1298,588,1452,692),
 receipts=(12,673,227,837),groceries=(238,663,394,842),pills=(828,713,1012,837),coffee=(1026,668,1160,822),teacup_blood=(1193,733,1387,837),wine_blood=(1416,676,1502,837),
 tv_news=(12,846,292,1014),tv_house=(303,846,567,1014),clock=(940,846,1077,980),table_blood=(1083,866,1327,1022),chair_blood=(1328,838,1527,1022)),
 2:dict(police_tape=(18,356,228,434),boxes_blood=(122,356,404,524),photos_blood=(1028,212,1164,324),cassette_blood=(1170,248,1306,344),kitchen_knife=(1310,222,1522,314),
 police_car=(830,676,1044,784)),
 4:dict(for_sale_sign=(878,660,998,778),moving_truck=(1232,540,1498,668),sedan=(830,580,1020,655),mailbox_dark=(1475,435,1560,545))}
out={}; tiles=[]
for sheet,boxes in BOX.items():
    src=np.asarray(Image.open(R+SHEETS[sheet]+'.webp').convert('RGB')).astype(np.float32)
    for name,(x0,y0,x1,y1) in boxes.items():
        c=src[y0:y1,x0:x1]
        ring=np.concatenate([c[:3].reshape(-1,3),c[-3:].reshape(-1,3),c[:,:3].reshape(-1,3),c[:,-3:].reshape(-1,3)])
        bgc=np.median(ring,0)
        D=nd.gaussian_filter(np.sqrt(((c-bgc)**2).sum(-1)),0.7)
        core=D>26
        core=nd.binary_opening(core,iterations=1)
        lab,n=nd.label(nd.binary_dilation(core,iterations=3))
        if n==0: continue
        sz=nd.sum(np.ones_like(D),lab,range(1,n+1)); keep=np.isin(lab,[k+1 for k in range(n) if sz[k]>=0.04*sz.max()])
        solid=nd.binary_fill_holes(nd.binary_closing(core&keep,iterations=3))
        a=np.clip((D-10)/16,0,1)*nd.binary_dilation(solid,iterations=2)
        a[nd.binary_erosion(solid,iterations=2)]=1
        a=nd.gaussian_filter(a,0.6)
        aa=a[...,None]; fg=np.clip((c-(1-aa)*bgc)/np.maximum(aa,0.08),0,255)
        im=Image.fromarray(np.dstack([fg,a*255]).astype(np.uint8),'RGBA'); bb=im.getbbox(); im=im.crop(bb)
        im.save(f'obj/{name}.png'); out[name]=dict(sheet=sheet,box=[x0+bb[0],y0+bb[1],x0+bb[2],y0+bb[3]])
        tiles.append((name,im))
json.dump(out,open('obj/objects.json','w'),indent=1)
from PIL import ImageDraw
cols=8; cw,ch=200,190; o=Image.new('RGB',(cols*cw,((len(tiles)+cols-1)//cols)*ch),(60,70,90)); d=ImageDraw.Draw(o)
for j,(n,im) in enumerate(tiles):
    t=im.copy(); t.thumbnail((cw-10,ch-24)); x,y=(j%cols)*cw,(j//cols)*ch; o.paste(t,(x+5,y+5),t); d.text((x+5,y+ch-16),n,fill=(255,255,255))
o.save('objects_contact.png'); print(len(tiles))
