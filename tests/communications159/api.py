import base64,hashlib,json,threading,unittest
from pathlib import Path
from unittest.mock import patch
from flask import Flask,request
from production_app import Failure,create_app
from email_delivery import Resend,reply_route
from test_email_signatures_141 import Provider,F,ORIGIN

class Response:
    def __enter__(self):return self
    def __exit__(self,*args):pass
    def read(self,*args):return b'{"id":"synthetic-receipt"}'
class Mailbox:
    def __init__(self):self.sent=[]
    def open(self,req,timeout):
        self.sent.append((json.loads(req.data),req.get_header('Idempotency-key')))
        return Response()

class Outgoing(unittest.TestCase):
    def setUp(self):
        self.provider=Provider()
        self.provider.identity['email']='staff@example.invalid'
        self.client=self.setup_app(False)
        self.pdf=b'%PDF-1.4\nfictional document for transport validation'
    def setup_app(self,test):
        env={'RESEND_API_KEY':'re_fixture_never_send','CUSTOMU_EMAIL_SIGNING_SECRET':'a'*64,
             'CUSTOMU_EMAIL_TEST_MODE':'1' if test else '0','CUSTOMU_EMAIL_TEST_RECIPIENT':'test@example.invalid','CUSTOMU_EMAIL_REPLY_TO':'admin@example.invalid'}
        with patch.dict('os.environ',env):
            app=create_app(self.provider,ORIGIN,'',True,enforce_devices=False)
        self.mail=Mailbox();app.extensions['email_transport'].opener=self.mail
        c=app.test_client();r=self.post(c,'/api/login',{'email':'admin@example.invalid','password':'fixture'})
        self.assertEqual(r.status_code,200);return c
    def post(self,c,path,body):return c.post(path,json=body,headers={'Origin':ORIGIN},base_url=ORIGIN)
    def fields(self,**extra):
        return {'kind':'quote','id':F['beforeQuote']['id'],'to_recipients':['FIRST@example.invalid','second@example.invalid'],
            'cc_recipients':['copy@example.invalid'],'subject':'Fixture','message':'Hello','copy_admin_reply':True,**extra}
    def test_frozen_to_cc_reply_and_pdf(self):
        with patch('email_api.render_document',return_value=self.pdf):
            r=self.post(self.client,'/api/email/preview',self.fields())
            self.assertEqual(r.status_code,200,r.json)
            d=r.json;self.assertEqual(len(self.mail.sent),0)
            self.assertEqual(d['data']['to_recipients'],['first@example.invalid','second@example.invalid'])
            self.assertEqual(d['data']['reply_to'],'staff@example.invalid, admin@example.invalid')
            send={'review_token':d['review_token'],'confirm':True}
            self.assertEqual(self.post(self.client,'/api/email/send',{**send,'cc_recipients':['forged@example.invalid']}).status_code,400)
            r=self.post(self.client,'/api/email/send',send);self.assertEqual(r.status_code,200,r.json)
            r=self.post(self.client,'/api/email/send',send);self.assertTrue(r.json['existing'])
        self.assertEqual(len(self.mail.sent),1)
        body,key=self.mail.sent[0]
        self.assertEqual(body['to'],['first@example.invalid','second@example.invalid'])
        self.assertEqual(body['cc'],['copy@example.invalid'])
        self.assertEqual(body['reply_to'],['staff@example.invalid','admin@example.invalid'])
        self.assertTrue(key.startswith('customu109/'))
        self.assertEqual(base64.b64decode(body['attachments'][0]['content']),self.pdf)
    def test_invoice_reply_primary_and_test_inbox_guards(self):
        with patch('email_api.render_document',return_value=self.pdf):
            r=self.post(self.client,'/api/email/preview',self.fields(kind='invoice',copy_admin_reply=False));self.assertEqual(r.status_code,200,r.json)
            self.assertEqual(r.json['data']['reply_to'],'staff@example.invalid')
            bad=self.post(self.client,'/api/email/preview',self.fields(cc_recipients=['first@example.invalid']))
            self.assertEqual(bad.json['error'],'EMAIL_RECIPIENT_DUPLICATE')
            c=self.setup_app(True)
            r=self.post(c,'/api/email/preview',self.fields(to_recipients=['test@example.invalid']))
            self.assertEqual(r.json['error'],'EMAIL_TEST_RECIPIENT_ONLY')
            r=self.post(c,'/api/email/preview',self.fields(to_recipients=['test@example.invalid'],cc_recipients=[]))
            self.assertEqual(r.status_code,200,r.json)
        self.assertEqual(reply_route('admin@example.invalid','admin@example.invalid',True),'admin@example.invalid')
        self.assertEqual(self.mail.sent,[])

class AlertProvider:
    def __init__(self):self.done=threading.Event();self.calls=[];self.preference=None;self.available=None
    def call(self,path,token,body,limit=0):
        self.calls.append(path)
        p=body['payload']
        if p['op']=='list':
            return json.dumps({'data':[],'confirmed_email':'admin@example.invalid','email_enabled':True}).encode()
        if p['op']=='preference':
            self.preference=p['enabled'];return b'{"saved":true}'
        if p['op']=='signed':
            signed=json.loads(p['message'])['payload']
            if signed['op']=='claim_admin_event_mail':
                self.available=signed
                return json.dumps({'data':[{'id':'15900000-0000-4000-8000-000000000009','kind':'training',
                    'email':'admin@example.invalid','detail':{'employee':'private name','score':84,'reason':'sensitive'}}]}).encode()
            if signed['op']=='settle_admin_event_mail':
                self.done.set();return b'{"saved":true}'
        return b'{"saved":true}'

class AdminAlerts(unittest.TestCase):
    def test_private_routes_opt_in_and_mail_without_sensitive_results(self):
        from admin_alert_api import install
        app=Flask(__name__);app.config['CUSTOMU_PUBLIC_ORIGIN']='https://company.example.invalid'
        @app.errorhandler(Failure)
        def fail(e):return {'error':e.code},e.status
        def session():
            role=request.headers.get('X-Fixture-role')
            if role not in ('admin','production'):raise Failure('LOGIN_REQUIRED',401)
            return {'token':'test-token'},{'role':role,'user_id':'15900000-0000-4000-8000-000000000001'}
        provider=AlertProvider()
        transport=Resend('re_fixture_never_send');mail=Mailbox();transport.opener=mail;app.extensions['email_transport']=transport
        with patch.dict('os.environ',{'RESEND_API_KEY':'re_fixture_never_send','CUSTOMU_EMAIL_SIGNING_SECRET':'a'*64,'CUSTOMU_EMAIL_TEST_MODE':'0'}):
            install(app,provider,session,True,Failure)
        client=app.test_client()
        endpoint='/api/admin-notifications'
        self.assertEqual(client.get(endpoint).status_code,401)
        self.assertEqual(client.get(endpoint,headers={'X-Fixture-role':'production'}).status_code,403)
        self.assertEqual(provider.calls,[])
        h={'X-Fixture-role':'admin'}
        self.assertTrue(client.get(endpoint,headers=h).json['email_available'])
        self.assertEqual(client.post(endpoint+'/action',json={'op':'preference','enabled':True,'email':'forged@example.invalid'},headers=h).status_code,400)
        self.assertTrue(client.post(endpoint+'/action',json={'op':'preference','enabled':True},headers=h).json['saved'])
        with app.test_request_context(headers={'X-Fixture-role':'production'}):
            app.extensions['admin_alert_kick']('training','15900000-0000-4000-8000-000000000002')
        self.assertTrue(provider.done.wait(5))
        body,key=mail.sent[0]
        self.assertEqual(body['to'],['admin@example.invalid'])
        self.assertIn('sign in',body['text'].lower())
        self.assertNotIn('84',body['text']);self.assertNotIn('sensitive',body['text']);self.assertNotIn('private name',body['text'])
        self.assertNotIn('attachments',body)
        self.assertEqual(key,'customu-admin-alert-159/15900000-0000-4000-8000-000000000009')
if __name__=='__main__':unittest.main()
