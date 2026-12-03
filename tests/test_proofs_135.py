import base64,copy,hashlib,hmac,io,json,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from pypdf import PdfReader
from production_app import create_app,Failure
from email_delivery import Settings,Resend,canonical
from proof_response_api import review_link
from proof_data import validate_data
from proof_pdf import render_proof
from proof_rules import validate_proofs
from proof_email import render_proof_email
F=json.loads(Path('/tmp/proof135_fixture.json').read_text());D=json.loads(Path('/tmp/documents131_cases.json').read_text());ORIGIN='https://proof.example.invalid';SECRET='a'*64
class Provider:
    def __init__(self):self.row=copy.deepcopy(F['row']);self.images=[copy.deepcopy(F['image'])];self.role='admin';self.permissions={};self.claims={};self.fail_claim=False;self.tamper=False
    def login(self,*args):return {'access_token':'fixture','expires_in':3600}
    def access(self,*args):return {'user_id':D['admin'],'email':'admin@example.invalid','role':self.role,'permissions':self.permissions}
    def call(self,path,token,body,limit=0):
        if path.endswith('custom_u_document_sender_141'):return json.dumps({'user_id':D['admin'],'name':'Fixture Sender','title':'General Manager','email':'admin@example.invalid'}).encode()
        if path.endswith('custom_u_proof_staff_135'):
            p=body['p']
            if p['op']=='signed':
                assert hmac.compare_digest(p['signature'],hmac.new(bytes.fromhex(SECRET),('proof-staff135\n'+p['message']).encode(),hashlib.sha256).hexdigest());p=json.loads(p['message'])['payload']
            if p['op']=='get':return json.dumps({'data':self.row,'images':self.images,'current_version':self.row['version'],'emails':[],'responses':[],'revisions':[{'version':1}]}).encode()
            if p['op']=='save':self.images=copy.deepcopy(p['images']);self.row={**self.row,'data':p['data'],'version':self.row['version']+1};return json.dumps({'data':self.row}).encode()
            if p['op']=='claim_mail':
                if self.fail_claim:raise Failure('PROVIDER_UNAVAILABLE')
                if p['email_id'] in self.claims:return b'{"error":"EMAIL_ALREADY_ATTEMPTED"}'
                row={**p['packet'],'actor_id':D['admin'],'state':'attempted'};self.claims[p['email_id']]=row
                if self.tamper:row['subject']='Different'
                return json.dumps({'data':row}).encode()
            if p['op']=='settle_mail':self.claims[p['email_id']]['state']=p['state'];return b'{"ok":true}'
            return b'{"data":[],"unread":0}'
        if path.endswith('custom_u_proof_customer_135'):
            p=json.loads(body['envelope']['message']);assert token is None
            if p['op']=='view':return json.dumps({'data':{**F['packet'],'number':'DP-000001','proof_version':1,'can_respond':True,'is_test':False,'response':None,'reason':None}}).encode()
            if p['op']=='respond':return json.dumps({'ok':True,'id':F['row']['id']}).encode()
            if p['op']=='claim_alert':return b'{"data":null}'
        raise AssertionError(path)
class Mail:
    def __init__(self):self.sent=[]
    def send(self,row):self.sent.append(row);return 'accepted','fake-provider-135',None
class ProofTests(unittest.TestCase):
    def setup_app(self,test=False):
        p=Provider()
        with patch.dict('os.environ',{'RESEND_API_KEY':'re_fixture_never_send','CUSTOMU_EMAIL_SIGNING_SECRET':SECRET,'CUSTOMU_EMAIL_TEST_MODE':'1' if test else '0'}):
            a=create_app(p,ORIGIN,'',True,enforce_devices=False);config=Settings()
        mail=Mail();a.extensions['proof_email_transport']=mail;c=a.test_client();return p,a,c,mail,config
    def post(self,c,path,data):return c.post(path,json=data,headers={'Origin':ORIGIN},base_url=ORIGIN)
    def login(self,c):self.assertEqual(self.post(c,'/api/login',{'email':'admin@example.invalid','password':'fixture'}).status_code,200)
    def preview(self,c):
        r=self.post(c,'/api/proofs/email-preview',{'id':F['row']['id'],'version':1,'recipient':'client@example.invalid','subject':'Your proof','message':'Please review <script> & logo'});self.assertEqual(r.status_code,200,r.data);return r.json
    def test_pdf_layout_phone_dimensions_images_and_size(self):
        for n in [1,2,3,8]:
            d=copy.deepcopy(F['row']);d['data']['items']*=n;raw=render_proof(d,[F['image']]);self.assertEqual(raw,render_proof(d,[F['image']]));self.assertLess(len(raw),1500000);reader=PdfReader(io.BytesIO(raw));self.assertEqual(len(reader.pages),(n+1)//2)
            text=' '.join(x.extract_text() for x in reader.pages);self.assertIn('242-676-2328',text);self.assertNotIn('OLD-PHONE',text);self.assertIn('Width: 33.5 in',text);self.assertIn('Height: 81 in',text);self.assertIn('Width: 33.5 inches',text);self.assertIn('Height: 81 inches',text);self.assertEqual(text.count('Retractable banner, with hardware'),n)
        d=copy.deepcopy(F['row']);d['data']['items']*=3;d['data']['layout']='one';self.assertEqual(len(PdfReader(io.BytesIO(render_proof(d,[F['image']]))).pages),3)
        for v in ['0','-1','NaN','Infinity','0.0001']:
            d=copy.deepcopy(F['row']['data']);d['items'][0]['width']=v
            with self.assertRaises(ValueError):validate_data(d,[F['image']])
        bad=copy.deepcopy(F['image']);bad['sha256']='0'*64
        with self.assertRaises(ValueError):validate_data(F['row']['data'],[bad])
    def test_permissions_and_upload_and_pdf(self):
        p,a,c,mail,config=self.setup_app();self.assertEqual(c.get('/api/proofs',base_url=ORIGIN).status_code,401);self.login(c)
        self.assertEqual(c.get('/proofs/new',base_url=ORIGIN).status_code,200);r=c.get('/api/proofs/'+F['row']['id']+'/pdf',base_url=ORIGIN);self.assertEqual(r.status_code,200,r.data);self.assertTrue(r.headers['Content-Disposition'].startswith('inline'))
        self.assertTrue(c.get('/api/proofs/'+F['row']['id']+'/pdf?download=1',base_url=ORIGIN).headers['Content-Disposition'].startswith('attachment'))
        p.role='office';p.permissions={'products.view':True,'customers.view':True};self.assertEqual(self.post(c,'/api/proofs/image',{'content_base64':F['image']['content_base64']}).status_code,403);p.permissions['products.edit']=True
        self.assertEqual(self.post(c,'/api/proofs/image',{'content_base64':F['image']['content_base64']}).status_code,200)
        self.assertEqual(self.post(c,'/api/proofs/image',{'content_base64':base64.b64encode(b'<svg><script/></svg>').decode()}).status_code,400)
        self.assertEqual(c.post('/api/proofs/image',json={},base_url=ORIGIN).status_code,403)
    def test_upload_save_readback_and_pdf_dimensions(self):
        p,a,c,mail,config=self.setup_app();self.login(c)
        uploaded=self.post(c,'/api/proofs/image',{'content_base64':F['image']['content_base64']});self.assertEqual(uploaded.status_code,200,uploaded.data)
        image=uploaded.json['image'];data=copy.deepcopy(F['row']['data']);data['items'][0].update(image=image['sha256'],width='24',height='36')
        body={'id':F['row']['id'],'version':1,'customer_id':F['row']['id'],'data':data,'images':[image]}
        saved=self.post(c,'/api/proofs/save',body);self.assertEqual(saved.status_code,200,saved.data);self.assertEqual(saved.json['data']['data']['items'][0]['height'],'36')
        read=c.get('/api/proofs/'+F['row']['id'],base_url=ORIGIN);self.assertEqual(read.json['data']['version'],2)
        pdf=c.get('/api/proofs/'+F['row']['id']+'/pdf',base_url=ORIGIN);self.assertEqual(pdf.status_code,200)
        text=' '.join(x.extract_text() for x in PdfReader(io.BytesIO(pdf.data)).pages);self.assertIn('Width: 24 inches',text);self.assertIn('Height: 36 inches',text)
        body['data']['items'][0]['height']='';self.assertEqual(self.post(c,'/api/proofs/save',body).status_code,400);self.assertEqual(p.row['version'],2);self.assertEqual(len(mail.sent),0)
    def test_eight_distinct_images_with_optional_dimensions(self):
        _,_,c,mail,_=self.setup_app();self.login(c)
        data=copy.deepcopy(F['row']['data']);data['items']=[]
        images=[]
        for i in range(8):
            raw=io.BytesIO()
            Image.new('RGB',(250+i,420),(30*i,50,100)).save(raw,format='PNG')
            res=self.post(c,'/api/proofs/image',{'content_base64':base64.b64encode(raw.getvalue()).decode()})
            self.assertEqual(res.status_code,200,res.data)
            im=res.json['image'];images.append(im)
            data['items'].append(dict(image=im['sha256'],caption='Example image '+str(i+1),width='24' if i==1 else '',height='36' if i==1 else '',quantity=1,units='in'))
        self.assertEqual(len({x['sha256'] for x in images}),8)
        body=dict(id=F['row']['id'],version=1,customer_id=F['row']['id'],data=data,images=images)
        saved=self.post(c,'/api/proofs/save',body);self.assertEqual(saved.status_code,200,saved.data)
        read=c.get('/api/proofs/'+F['row']['id'],base_url=ORIGIN)
        self.assertEqual(read.json['data']['data']['items'],data['items'])
        pdf=c.get('/api/proofs/'+F['row']['id']+'/pdf',base_url=ORIGIN);self.assertEqual(pdf.status_code,200)
        pages=PdfReader(io.BytesIO(pdf.data)).pages;self.assertEqual(len(pages),4)
        for j,page in enumerate(pages):
            t=page.extract_text()
            self.assertIn('Example image '+str(2*j+1),t);self.assertIn('Example image '+str(2*j+2),t)
            self.assertEqual(t.count('Width:'),2 if j==0 else 0)
            self.assertEqual(t.count('Height:'),2 if j==0 else 0)
        self.assertEqual(len(mail.sent),0)
        body['data']['items'].append(data['items'][0])
        body['version']=2
        self.assertEqual(self.post(c,'/api/proofs/save',body).status_code,400)
    def test_photo_upload_and_save_exceed_default_body_limit(self):
        import random
        p,a,c,mail,config=self.setup_app();self.login(c)
        raw=io.BytesIO();Image.frombytes('RGB',(640,640),random.Random(136).randbytes(640*640*3)).save(raw,format='PNG')
        upload={'content_base64':base64.b64encode(raw.getvalue()).decode()};self.assertGreater(len(json.dumps(upload)),4096)
        result=self.post(c,'/api/proofs/image',upload);self.assertEqual(result.status_code,200,result.data);image=result.json['image']
        data=copy.deepcopy(F['row']['data']);data['items'][0]['image']=image['sha256']
        body={'id':F['row']['id'],'version':1,'customer_id':F['row']['id'],'data':data,'images':[image]};self.assertGreater(len(json.dumps(body)),4096)
        saved=self.post(c,'/api/proofs/save',body);self.assertEqual(saved.status_code,200,saved.data)
        self.assertEqual(c.get('/api/proofs/'+F['row']['id']+'/pdf',base_url=ORIGIN).status_code,200);self.assertEqual(len(mail.sent),0)
    def test_review_send_exact_packet_and_no_duplicate(self):
        p,a,c,mail,config=self.setup_app();self.login(c);d=self.preview(c);self.assertEqual(len(mail.sent),0);html=render_proof_email(d['packet']);self.assertIn('&lt;script&gt;',html);self.assertIn('Approve proof',html);self.assertIn('Request changes',html);self.assertIn('Decline proof',html);self.assertEqual(len(d['email_preview']['actions']),3)
        body={'review_token':d['review_token'],'confirm':False};self.assertEqual(self.post(c,'/api/proofs/email-send',body).status_code,400);body['confirm']=True;r=self.post(c,'/api/proofs/email-send',body);self.assertEqual(r.status_code,200,r.data);self.assertEqual(len(mail.sent),1);self.assertEqual(mail.sent[0]['pdf_base64'],d['packet']['pdf_base64']);self.assertEqual(self.post(c,'/api/proofs/email-send',body).status_code,409);self.assertEqual(len(mail.sent),1)
        d=self.preview(c);p.row['version']=2;self.assertEqual(self.post(c,'/api/proofs/email-send',{'review_token':d['review_token'],'confirm':True}).status_code,409);self.assertEqual(len(mail.sent),1)
    def test_uncertain_claim_and_tampered_readback_never_send(self):
        for field in ['fail_claim','tamper']:
            p,a,c,mail,config=self.setup_app();self.login(c);d=self.preview(c);setattr(p,field,True);r=self.post(c,'/api/proofs/email-send',{'review_token':d['review_token'],'confirm':True});self.assertIn(r.status_code,(409,503));self.assertEqual(len(mail.sent),0)
    def test_public_view_is_readonly_and_test_redirect(self):
        p,a,c,mail,config=self.setup_app(True);token=review_link(config,ORIGIN,F['row']['id']).split('#')[1];r=c.get('/proof-review?response=approved',base_url=ORIGIN);self.assertNotIn(b'workspace-shell',r.data);self.assertEqual(self.post(c,'/api/proof-review/view',{'token':token}).status_code,200);self.assertEqual(len(mail.sent),0);self.assertEqual(self.post(c,'/api/proof-review/view',{'token':'bad'}).status_code,404);self.login(c);d=self.preview(c);self.assertTrue(d['packet']['test_delivery']);self.assertEqual(d['packet']['recipient'],config.test_to)
    def test_backup_crossrefs(self):
        s=json.loads(Path('/tmp/proof135_snapshot.json').read_text());validate_proofs(s,True)
        for mutate in [lambda v:v['versions'].pop(),lambda v:v['assets'][0]['data'].update(sha256='0'*64),lambda v:v['emails'][0].update(pdf_sha256='0'*64),lambda v:v['responses'][0].update(sender_id=F['row']['id']),lambda v:v['mail'].clear()]:
            bad=copy.deepcopy(s);mutate(bad['digital_proofs'])
            with self.assertRaises((ValueError,KeyError)):validate_proofs(bad,True)
if __name__=='__main__':unittest.main()
