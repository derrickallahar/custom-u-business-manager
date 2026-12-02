import base64,copy,hashlib,hmac,io,json,unittest
from pathlib import Path
from unittest.mock import patch
from pypdf import PdfReader
from production_app import create_app,Failure
from quote_response_api import review_link,signature,AlertTransport
from email_delivery import Settings,canonical
from document_pdf import render_document
from quote_response_rules import validate_quote_responses
F=json.loads(Path('/tmp/documents131_cases.json').read_text());ORIGIN='https://review.example.invalid';SECRET='a'*64
class Provider:
    def __init__(self):self.calls=[];self.role='admin';self.permissions={};self.notified=False;self.response=None;self.fail_claim=False
    def login(self,*args):return {'access_token':'fixture','expires_in':3600}
    def access(self,*args):return {'user_id':F['admin'],'email':'admin@example.invalid','role':self.role,'permissions':self.permissions}
    def call(self,path,token,body,limit=0):
        if path.endswith('custom_u_document_sender_141'):return json.dumps({'user_id':F['admin'],'name':'Fixture Sender','title':'General Manager','email':'admin@example.invalid'}).encode()
        self.calls.append((path,body))
        if path.endswith('custom_u_quote_customer_133'):
            self.assert_anon=token is None;e=body['envelope'];assert hmac.compare_digest(e['signature'],hmac.new(bytes.fromhex(SECRET),('quote-rpc133\n'+e['message']).encode(),hashlib.sha256).hexdigest());p=json.loads(e['message'])
            if p['op']=='view':
                raw=render_document('quote',F['beforeQuote'],customer_review=True)
                return json.dumps({'data':{'number':'1868','quote_version':2,'is_test':False,'can_respond':True,'response':self.response,'pdf_filename':'CustomU_quote.pdf','pdf_base64':base64.b64encode(raw).decode(),'pdf_sha256':hashlib.sha256(raw).hexdigest()}}).encode()
            if p['op']=='respond':self.response=p;return json.dumps({'ok':True,'id':F['beforeQuote']['id']}).encode()
            if p['op']=='claim_alert':
                if self.fail_claim:raise Failure('PROVIDER_UNAVAILABLE')
                return json.dumps({'data':None if self.notified else {'id':F['beforeQuote']['id'],'recipients':[{'email':'admin@example.invalid'}]}}).encode()
            if p['op']=='settle_alert':self.notified=True;return b'{"ok":true}'
        if path.endswith('custom_u_quote_staff_133'):return json.dumps({'data':[],'unread':0}).encode()
        p=body['payload']
        if 'custom_u_quotes_097' in path:return json.dumps({'data':F['beforeQuote']}).encode()
        if path.endswith(('custom_u_email_109','custom_u_email_159')):
            if p['op']=='signed':p=json.loads(p['message'])['payload']
            if p['op']=='health':return b'{"ready":true}'
            if p['op']=='list':return b'{"data":[]}'
        raise AssertionError((path,body))
class FakeMail:
    def __init__(self):self.sent=[]
    def send(self,row):self.sent.append(row);return 'accepted','test-provider-133',None
class QuoteResponseTest(unittest.TestCase):
    def setup_app(self):
        p=Provider()
        with patch.dict('os.environ',{'RESEND_API_KEY':'re_fixture_never_send','CUSTOMU_EMAIL_SIGNING_SECRET':SECRET,'CUSTOMU_EMAIL_TEST_MODE':'0'}):
            config=Settings();a=create_app(p,ORIGIN,'',True,enforce_devices=False)
        mail=FakeMail();a.extensions['quote_alert_transport']=mail;a.extensions['email_transport']=mail
        return p,a,a.test_client(),config,mail
    def post(self,c,path,body):return c.post(path,json=body,headers={'Origin':ORIGIN},base_url=ORIGIN)
    def test_public_signed_review_and_dispatch(self):
        p,a,c,config,mail=self.setup_app();token=review_link(config,ORIGIN,F['beforeQuote']['id']).split('#')[1]
        r=c.get('/quote-review',base_url=ORIGIN);self.assertEqual(r.status_code,200);self.assertNotIn(b'workspace-shell',r.data);self.assertEqual(r.headers['Referrer-Policy'],'no-referrer')
        r=self.post(c,'/api/quote-review/view',{'token':token});self.assertEqual(r.status_code,200,r.data);self.assertTrue(p.assert_anon);self.assertEqual(len(mail.sent),0);self.assertIsNone(p.response)
        r=self.post(c,'/api/quote-review/view',{'token':token[:-1]+('0' if token[-1]!='0' else '1')});self.assertEqual(r.status_code,404)
        self.assertEqual(c.post('/api/quote-review/view',json={'token':token},base_url=ORIGIN).status_code,403)
        body={'token':token,'decision':'approved','respondent_name':'A Customer','comments':'','confirm':True}
        r=self.post(c,'/api/quote-review/respond',body);self.assertEqual(r.status_code,200,r.data);self.assertEqual(len(mail.sent),1)
        self.assertEqual(self.post(c,'/api/quote-review/respond',body).status_code,200);self.assertEqual(len(mail.sent),1)
        p.fail_claim=True;r=self.post(c,'/api/quote-review/respond',body);self.assertEqual(r.status_code,200);self.assertIsNotNone(p.response)
        self.assertEqual(c.get('/api/quote-responses',base_url=ORIGIN).status_code,401)
        self.post(c,'/api/login',{'email':'admin@example.invalid','password':'fixture'});self.assertEqual(c.get('/api/quote-responses',base_url=ORIGIN).status_code,200)
        p.role='office';self.assertEqual(c.get('/api/quote-responses?op=managers',base_url=ORIGIN).status_code,403);self.assertEqual(c.get('/api/quote-responses',base_url=ORIGIN).status_code,403)
    def test_email_preview_exact_link_and_pdf(self):
        p,a,c,config,mail=self.setup_app();self.post(c,'/api/login',{'email':'admin@example.invalid','password':'fixture'})
        r=self.post(c,'/api/email/preview',{'kind':'quote','id':F['beforeQuote']['id'],'recipient':'client@example.invalid','subject':'Your quote','message':'Please review'});self.assertEqual(r.status_code,200,r.data)
        data=r.json['data'];self.assertIn(review_link(config,ORIGIN,data['id']),data['message']);self.assertEqual(len(mail.sent),0)
        raw=base64.b64decode(r.json['pdf_base64']);self.assertEqual(hashlib.sha256(raw).hexdigest(),data['pdf_sha256']);self.assertEqual(raw,render_document('quote',F['beforeQuote'],customer_review=True));self.assertNotEqual(raw,render_document('quote',F['beforeQuote']))
        text=' '.join(p.extract_text() for p in PdfReader(io.BytesIO(raw)).pages);self.assertIn('private review link',text)
    def test_backup_extension_integrity(self):
        c=json.loads(Path('/tmp/quote133_cases.json').read_text());s={'quote_responses':c['extension'],'email_deliveries':c['emails'],'quotes':c['quotes']};validate_quote_responses(s,True)
        for mutate in [lambda d:d['responses'][0].update(sender_id=F['customer']),lambda d:d['manager_audit'].clear(),lambda d:d['mail'].clear(),lambda d:d['notifications'].append(d['notifications'][0]),lambda d:d['responses'][0].update(quote_version=999)]:
            altered=copy.deepcopy(s);mutate(altered['quote_responses'])
            with self.assertRaises(ValueError):validate_quote_responses(altered,True)
        validate_quote_responses({})
    def test_transport_no_network_and_idempotency(self):
        _,_,_,config,_=self.setup_app();t=AlertTransport(config,ORIGIN);requests=[]
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,n):return b'{"id":"provider-fixture"}'
        class Opener:
            def open(self,req,timeout):requests.append(req);return Response()
        t.opener=Opener();row={'id':F['beforeQuote']['id'],'quote_id':F['beforeQuote']['id'],'number':'1868','quote_version':2,'decision':'changes_requested','respondent_name':'Customer','comments':'Please adjust','responded_at':'2026-11-29','recipients':[{'email':'admin@example.invalid'},{'email':'manager@example.invalid'},{'email':'sender@example.invalid'},{'email':'admin@example.invalid'}]}
        self.assertEqual(t.send(row)[0],'accepted');req=requests[0];self.assertEqual(len(json.loads(req.data)['to']),3);self.assertEqual(req.get_header('Idempotency-key'),'customu-quote-response133/'+row['id'])
if __name__=='__main__':unittest.main()
