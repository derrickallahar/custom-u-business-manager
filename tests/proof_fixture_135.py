import io,json,base64,hashlib
from pathlib import Path
from PIL import Image,ImageDraw
from proof_pdf import render_proof
from product_images import encode_image
raw=io.BytesIO();im=Image.new('RGB',(335,810),'#d9bc70');d=ImageDraw.Draw(im);d.rectangle((24,24,310,600),fill='#354b5d');d.text((70,650),'CUSTOM U / PROOF',fill='black');im.save(raw,format='PNG');image=encode_image(raw.getvalue())
data={'title':'Retractable banner artwork','prepared_by':'Handran Miller','prepared_title':'Graphic Artist | Sales Representative','prepared_email':'handran@custom-u.com','date':'2026-11-29','layout':'two','notes':'Please check the dimensions and artwork.','items':[{'image':image['sha256'],'width':'33.5','height':'81','units':'in','caption':'Retractable banner, with hardware','quantity':1}]}
row={'id':'11111111-1111-1111-1111-111111111111','number':'DP-000001','version':1,'customer_snapshot':{'name':'Example Customer','email':'customer@example.invalid','phone':'OLD-PHONE-NOT-FOR-PROOF'},'data':data}
pdf=render_proof(row,[image]);packet={'pdf_filename':'CustomU_DP-000001_r1.pdf','pdf_base64':base64.b64encode(pdf).decode(),'pdf_sha256':hashlib.sha256(pdf).hexdigest()}
Path('/tmp/proof135_fixture.json').write_text(json.dumps({'row':row,'image':image,'packet':packet}))
Path('tmp/pdfs').mkdir(parents=True,exist_ok=True);Path('tmp/pdfs/proof135-single.pdf').write_bytes(pdf)
for n in (2,3,8):
 row['data']['items']=[{**data['items'][0],'caption':'Proof image '+str(i+1)} for i in range(n)];Path('tmp/pdfs/proof135-'+str(n)+'.pdf').write_bytes(render_proof(row,[image]))
