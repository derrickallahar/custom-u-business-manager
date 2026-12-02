import base64,copy,hashlib,io,json,unittest
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch
from pypdf import PdfReader
from email_signature import footer,split_signature,render_document_email,email_parts,signature_html,PHONE,WEBSITE
from email_delivery import Resend
from test_quote_responses_133 import Provider as QuoteProvider,F,ORIGIN,QuoteResponseTest
from test_proofs_135 import ProofTests,Provider as ProofProvider,F as PROOF
from production_app import create_app

IDENTITY={'user_id':F['admin'],'name':'Derrick Allahar','title':'General Manager','email':'derrick@custom-u.com'}
class Provider(QuoteProvider):
    def __init__(self):super().__init__();self.identity=copy.deepcopy(IDENTITY);self.claims={};self.rows=[]
    def call(self,path,token,body,limit=0):
        if path.endswith('custom_u_document_sender_141'):return json.dumps(self.identity).encode()
        if path.endswith(('custom_u_email_109','custom_u_email_159')):
            p=body['payload'];p=json.loads(p['message'])['payload'] if p.get('op')=='signed' else p
            if p['op']=='list':return json.dumps({'data':self.rows}).encode()
            if p['op']=='claim':
                row={k:v for k,v in p.items() if k!='op'};row['state']='attempted';self.claims[p['id']]=row;self.rows.append(row);return json.dumps({'send_now':True,'data':row}).encode()
            if p['op']=='get':return json.dumps({'data':self.claims[p['id']]}).encode()
            if p['op']=='settle':self.claims[p['id']]['state']=p['state'];return json.dumps({'data':self.claims[p['id']]}).encode()
        if path.endswith('custom_u_invoices_114'):return json.dumps({'data':{**F['beforeQuote'],'quote_snapshot':F['beforeQuote']},'payment_summary':{}}).encode()
        if path.endswith('custom_u_client_catalogues_108'):return json.dumps({'data':{'id':F['beforeQuote']['id'],'version':1,'title':'Fixture Catalogue','active':True},'assets':[]}).encode()
        return super().call(path,token,body,limit)

class Signatures(unittest.TestCase):
    def setup_client(self):
        p=Provider()
        with patch.dict('os.environ',{'RESEND_API_KEY':'re_fixture_never_send','CUSTOMU_EMAIL_SIGNING_SECRET':'a'*64,'CUSTOMU_EMAIL_TEST_MODE':'0'}):a=create_app(p,ORIGIN,'',True,enforce_devices=False)
        class Mail:
            def __init__(self):self.rows=[]
            def send(self,row):self.rows.append(copy.deepcopy(row));return 'accepted','fake-provider',None
        mail=Mail();a.extensions['email_transport']=mail;c=a.test_client();self.post(c,'/api/login',{'email':'admin@example.invalid','password':'fixture'});return p,c,mail
    def post(self,c,path,b):return c.post(path,json=b,headers={'Origin':ORIGIN},base_url=ORIGIN)
    def preview(self,c,kind):
        body={'kind':kind,'id':F['beforeQuote']['id'],'recipient':'customer@example.invalid','subject':'Your document','message':'Hello <script>alert(1)</script>\nPlease review.'}
        # Real quote PDF; other formats already have independent PDF regression suites.
        from document_pdf import render_document
        raw=render_document('quote',F['beforeQuote'],customer_review=True)
        with patch('email_api.render_document',return_value=raw),patch('email_api.render_catalogue',return_value=raw):r=self.post(c,'/api/email/preview',body)
        self.assertEqual(r.status_code,200,r.data);return r.json,raw
    def test_all_document_kinds_signed_frozen_and_idempotent(self):
        for kind in ['quote','invoice','catalogue']:
            p,c,mail=self.setup_client();d,raw=self.preview(c,kind);self.assertEqual(d['email_preview']['signature'],{k:v for k,v in IDENTITY.items() if k!='user_id'});self.assertTrue(d['data']['message'].endswith(footer(d['email_preview']['signature'])));self.assertEqual(len(mail.rows),0)
            with patch('email_api.render_document',return_value=raw),patch('email_api.render_catalogue',return_value=raw):r=self.post(c,'/api/email/send',{'review_token':d['review_token'],'confirm':True})
            self.assertEqual(r.status_code,200,r.data);self.assertEqual(mail.rows[0]['message'],d['data']['message']);self.assertEqual(mail.rows[0]['pdf_base64'],d['pdf_base64']);self.assertEqual(len(mail.rows),1)
            # Retry returns retained outcome even if signature changes later.
            p.identity['title']='Changed later';r=self.post(c,'/api/email/send',{'review_token':d['review_token'],'confirm':True});self.assertEqual(r.status_code,200,r.data);self.assertEqual(len(mail.rows),1)
    def test_stale_signature_missing_profile_and_tampering(self):
        p,c,mail=self.setup_client();d,_=self.preview(c,'quote');p.identity['title']='New title';r=self.post(c,'/api/email/send',{'review_token':d['review_token'],'confirm':True});self.assertEqual(r.status_code,409);self.assertEqual(mail.rows,[]);self.assertEqual(p.claims,{})
        b={'kind':'quote','id':F['beforeQuote']['id'],'recipient':'customer@example.invalid','subject':'Quote','message':'Review','title':'Invented'};self.assertEqual(self.post(c,'/api/email/preview',b).status_code,400)
        b.pop('title');p.identity['name']='';r=self.post(c,'/api/email/preview',b);self.assertEqual(r.json['error'],'STAFF_SIGNATURE_REQUIRED')
        p.identity['name']='Someone';p.identity['user_id']='00000000-0000-4000-8000-000000000000';self.assertEqual(self.post(c,'/api/email/preview',b).status_code,403);self.assertEqual(mail.rows,[])
    def test_proof_current_sender_and_changed_preview(self):
        t=ProofTests();p,a,c,mail,config=t.setup_app();t.login(c);identity={**IDENTITY};old=p.call
        def rpc(path,token,body,limit=0):
            return json.dumps(identity).encode() if path.endswith('custom_u_document_sender_141') else old(path,token,body,limit)
        p.call=rpc;d=t.preview(c);self.assertEqual(d['email_preview']['signature']['name'],'Derrick Allahar');identity['title']='Director';r=t.post(c,'/api/proofs/email-send',{'review_token':d['review_token'],'confirm':True});self.assertEqual(r.json['error'],'EMAIL_REVIEW_CHANGED');self.assertEqual(mail.sent,[])
    def test_layout_logo_and_legacy_plaintext(self):
        sender={k:v for k,v in IDENTITY.items() if k!='user_id'};message='Hello'+footer(sender);html=render_document_email({'message':message});self.assertIn('<strong>Derrick Allahar</strong><br>General Manager<br>',html);self.assertIn('href="https://www.custom-u.com"><img src="cid:custom-u-logo"',html);self.assertLess(html.index('derrick@custom-u.com'),html.index('Office:'));self.assertLess(html.index('Office:'),html.index('cid:custom-u-logo'));self.assertIn(PHONE,html)
        sales={'name':'Sales Team','title':'','email':'sales@custom-u.com'};self.assertEqual(split_signature('Hello'+footer(sales))[1],sales);self.assertNotIn('<strong>Sales Team</strong><br><br>',signature_html(sales));self.assertIsNone(render_document_email({'message':'Legacy retained email'}))
        injected={**sender,'name':'<img src=x onerror=alert(1)>','title':'A & B'};self.assertIn('&lt;img',signature_html(injected));self.assertIn('A &amp; B',signature_html(injected))
        row=copy.deepcopy(PROOF['row']);row['data'].update(prepared_by='Derrick Allahar',prepared_title='General Manager',prepared_email='derrick@custom-u.com')
        from proof_pdf import render_proof
        text=' '.join(p.extract_text() for p in PdfReader(io.BytesIO(render_proof(row,[PROOF['image']]))).pages);self.assertIn('Derrick Allahar\nGeneral Manager',text);self.assertIn(PHONE,text)
        row['data'].update(prepared_by='Sales Team',prepared_title='',prepared_email='sales@custom-u.com');from proof_data import validate_data
        data,_=validate_data(row['data'],[PROOF['image']]);self.assertEqual(data['prepared_title'],'')
    def test_real_transport_inline_logo_without_network(self):
        p,c,_=self.setup_client();d,_=self.preview(c,'invoice');row={**d['data'],'pdf_base64':d['pdf_base64']};sent=[]
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,*args):return b'{"id":"fake-provider"}'
        class FakeOpener:
            def open(self,request,timeout):sent.append(json.loads(request.data));return Response()
        transport=Resend('re_never_used');transport.opener=FakeOpener();self.assertEqual(transport.send(row)[0],'accepted');body=sent[0];self.assertEqual(body['text'],row['message']);self.assertEqual(body['attachments'][0]['content'],d['pdf_base64']);self.assertEqual(body['attachments'][1]['content_id'],'custom-u-logo');self.assertTrue(base64.b64decode(body['attachments'][1]['content']).startswith(b'\x89PNG'));self.assertIn('cid:custom-u-logo',body['html'])
if __name__=='__main__':unittest.main()
