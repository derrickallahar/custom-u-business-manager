import json,os,unittest
from unittest.mock import patch
from pathlib import Path
from production_app import create_app,Failure
from payroll_pdf import payslip_pdf,print_html

ORIGIN='https://payroll.example.invalid'
class Provider:
    def __init__(self):self.allowed=True;self.admin=True;self.calls=[];self.revoked=False;self.statement=json.loads(Path('/tmp/payroll158/example.json').read_text())['statement'];self.result={'runs':[]};self.device=True
    def login(self,*args):return {'access_token':'fictional-token','expires_in':3600}
    def logout(self,*args):pass
    def access(self,token):
        if not self.allowed:raise Failure('ACCESS_DENIED',403)
        return {'user_id':'fictional-user','email':'payroll@example.invalid','role':'admin' if self.admin else 'office'}
    def call(self,path,token,body=None,limit=0):
        self.calls.append((path,body));p=(body or {}).get('payload',{})
        if self.revoked:self.allowed=False
        if p.get('op')=='device_check':return json.dumps({'approved':self.device}).encode()
        if p.get('op') in ('statement','pdf_opened','pdf_failed'):return json.dumps({'statement':self.statement}).encode()
        return json.dumps(self.result).encode()

class PayrollAPI(unittest.TestCase):
    def setup_app(self,enabled=True,enforce=False):
        self.provider=Provider()
        with patch.dict(os.environ,{'CUSTOMU_PAYROLL_ENABLED':'1' if enabled else '0'}):self.app=create_app(self.provider,ORIGIN,'',True,enforce_devices=enforce)
        self.client=self.app.test_client()
    def get(self,path):return self.client.get(path,base_url=ORIGIN)
    def post(self,path,p,origin=ORIGIN):return self.client.post(path,json=p,base_url=ORIGIN,headers={'Origin':origin})
    def login(self):self.assertEqual(self.post('/api/login',{'email':'payroll@example.invalid','password':'fixture'}).status_code,200)
    def test_disabled(self):
        self.setup_app(False)
        for path in ['/hr/payroll','/payroll.js','/api/payroll/payslip.pdf?id=14600000-0000-4000-8000-000000000013']:self.assertEqual(self.get(path).status_code,404)
        self.assertEqual(self.post('/api/payroll/action',{'op':'home'}).status_code,404)
        self.assertFalse(self.provider.calls)
    def test_login_csrf_allowlist_private_headers(self):
        self.setup_app();self.assertEqual(self.post('/api/payroll/action',{'op':'home'}).status_code,401);self.login()
        self.assertTrue(self.get('/api/session').json['payroll_enabled'])
        self.assertEqual(self.post('/api/payroll/action',{'op':'home'},'https://attacker.invalid').status_code,403)
        self.assertEqual(self.post('/api/payroll/action',{'op':'backup'}).status_code,400)
        self.assertEqual(self.post('/api/payroll/action',{'op':'home','device_digest':'fake'}).status_code,400)
        response=self.post('/api/payroll/action',{'op':'home'});self.assertEqual(response.status_code,200);self.assertEqual(response.headers['Cache-Control'],'no-store')
        self.assertIn('device_digest',self.provider.calls[-1][1]['payload']);self.assertTrue(self.provider.calls[-1][0].endswith('custom_u_payroll_158'))
        self.assertIn(b'payroll.js?v=163',self.get('/hr/payroll').data);self.assertIn(b'tab-payroll',self.get('/hr').data)
    def test_former_employee_routes_are_admin_only(self):
        self.setup_app()
        create={'op':'former_save','employee_name':'Fictional Example','ended_on':None,'request_id':'16300000-0000-4000-8000-000000000099'}
        self.assertEqual(self.post('/api/payroll/action',create).status_code,401)
        self.login()
        self.provider.result={'people':[]}
        self.assertEqual(self.post('/api/payroll/action',{'op':'former_list'}).json,{'people':[]})
        self.provider.result={'data':{'id':'fictional-payroll-subject','email':None,'employee_status':'former'}}
        self.assertEqual(self.post('/api/payroll/action',create).status_code,200)
        self.assertEqual(self.provider.calls[-1][1]['payload']['op'],'former_save')
        self.provider.admin=False
        before=len(self.provider.calls)
        self.assertEqual(self.post('/api/payroll/action',create).status_code,403)
        self.assertEqual(self.post('/api/payroll/action',{'op':'former_list'}).status_code,403)
        self.assertEqual(len(self.provider.calls),before)
    def test_pdf_inline_download_print_and_failure(self):
        self.setup_app();self.login();ident='14600000-0000-4000-8000-000000000013'
        for suffix,disposition in [('', 'inline'),('&download=1','attachment')]:
            r=self.get('/api/payroll/payslip.pdf?id='+ident+suffix);self.assertEqual(r.status_code,200);self.assertTrue(r.data.startswith(b'%PDF'));self.assertTrue(r.headers['Content-Disposition'].startswith(disposition));self.assertEqual(r.headers['Cache-Control'],'no-store')
        r=self.get('/api/payroll/payslip/print?id='+ident);self.assertEqual(r.status_code,200);self.assertIn(b'Actual total paid',r.data)
        with patch('payroll_pdf.payslip_pdf',side_effect=RuntimeError('private failure details')):
            r=self.get('/api/payroll/payslip.pdf?id='+ident);self.assertEqual(r.status_code,503);self.assertIn(b'Open private print copy',r.data);self.assertNotIn(b'private failure details',r.data)
        self.assertTrue(any(p.get('payload',{}).get('op')=='pdf_failed' for _,p in self.provider.calls))
        self.assertEqual(self.get('/api/payroll/payslip.pdf?id=../../secret').status_code,400)
    def test_mid_request_revocation_and_staff_device_gate(self):
        self.setup_app();self.login();self.provider.result={'sensitive':'must not leak'};self.provider.revoked=True
        r=self.post('/api/payroll/action',{'op':'home'});self.assertEqual(r.status_code,403);self.assertNotIn(b'must not leak',r.data)
        self.setup_app(enforce=True);self.login();self.provider.admin=False
        self.client.delete_cookie('__Host-customu_device_115',domain='payroll.example.invalid')
        r=self.post('/api/payroll/action',{'op':'home'});self.assertEqual(r.status_code,403);self.assertEqual(r.json['error'],'BROWSER_APPROVAL_COOKIE_MISSING')
        self.client.set_cookie('__Host-customu_device_115','x'*64,domain='payroll.example.invalid');self.provider.device=True;self.login()
        self.assertEqual(self.post('/api/payroll/action',{'op':'home'}).status_code,200)
        self.provider.device=False;self.assertEqual(self.post('/api/payroll/action',{'op':'home'}).status_code,403)
        r=self.client.post('/api/payroll/action',json={'op':'home'},base_url=ORIGIN,headers={'Origin':ORIGIN,'User-Agent':'iPhone'});self.assertEqual(r.json['error'],'ADMIN_MOBILE_ONLY')
    def test_payload_backup_and_denial(self):
        self.setup_app();self.login()
        for error,status in [('ACCESS_DENIED',403),('NOT_FOUND',404),('LATER_PAYROLL_REVIEW_REQUIRED',409)]:
            self.provider.result={'error':error};self.assertEqual(self.post('/api/payroll/action',{'op':'home'}).status_code,status)
        self.provider.result={'format':'custom-u-payroll-158',**{k:[] for k in ('access','openings','runs','audit','requests','profiles','salary_rates','period_reviews','nib_categories','nib_schedule')}}
        r=self.post('/api/payroll/backup',{'passphrase':'fictional long backup passphrase'});self.assertEqual(r.status_code,200);self.assertNotIn(b'custom-u-payroll-158',r.data)
        self.provider.admin=False;self.assertEqual(self.post('/api/payroll/backup',{'passphrase':'fictional long backup passphrase'}).status_code,403)
        self.assertEqual(self.post('/api/payroll/action',{'op':'save','data':'a'*120001}).status_code,413)

if __name__=='__main__':unittest.main()
