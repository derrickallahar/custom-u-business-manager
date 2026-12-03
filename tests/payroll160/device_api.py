import json
import unittest
from uuid import uuid4
from device_access import COOKIE as DEVICE
from production_app import COOKIE as SESSION, Failure, create_app

ORIGIN='https://payroll.example.invalid'
HOST='payroll.example.invalid'
DESKTOP='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0'
MOBILE='Mozilla/5.0 (iPhone)'

class Provider:
    def __init__(self):
        self.approved={}
        self.tokens={}
        self.error=None
    def login(self,email,password):
        t=str(uuid4())
        self.tokens[t]=email
        return {'access_token':t,'expires_in':3600}
    def logout(self,token):
        self.tokens.pop(token,None)
    def access(self,token):
        if token not in self.tokens:
            raise Failure('LOGIN_REQUIRED',401)
        email=self.tokens[token]
        return {'user_id':email,'email':email,'role':'admin' if email.startswith('admin@') else 'office'}
    def call(self,path,token,body=None,limit=0):
        p=body['payload']
        op=p['op']
        if path.endswith('custom_u_hr_115'):
            if op=='view':
                result={'admin':self.access(token)['role']=='admin','records':list(self.approved.values())}
            elif op=='device_save':
                self.approved[p['digest']]={'id':str(uuid4()),'kind':'device','data':dict(digest=p['digest'],active=True)}
                result={'data':self.approved[p['digest']]}
            elif op=='device_check':
                if isinstance(self.error,Failure):
                    raise self.error
                result=self.error if self.error is not None else {'approved':self.approved.get(p['digest'],{}).get('data',{}).get('active',False)}
            return json.dumps(result).encode()
        raise AssertionError(path)

class ApprovedDevice(unittest.TestCase):
    def setUp(self):
        self.provider=Provider()
        self.app=create_app(self.provider,ORIGIN,'',True,enforce_devices=True)
        self.client=self.app.test_client()
    def get(self,path):
        return self.client.get(path,base_url=ORIGIN,headers={'User-Agent':DESKTOP})
    def post(self,path,data,ua=DESKTOP,origin=ORIGIN):
        return self.client.post(path,json=data,base_url=ORIGIN,headers={'Origin':origin,'User-Agent':ua})
    def login(self,account='staff',ua=DESKTOP):
        return self.post('/api/login',{'email':account+'@example.invalid','password':'test-only'},ua)
    def cookie(self,name=DEVICE):
        return self.client.get_cookie(name,domain=HOST)
    def approve(self):
        r=self.login('admin')
        self.assertEqual(r.status_code,200)
        device=self.cookie()
        self.assertTrue(device.secure and device.http_only)
        self.assertEqual(device.same_site,'Strict')
        self.assertEqual(self.get('/api/hr').json['approval_browser_prepared'],True)
        self.assertNotIn(DEVICE,''.join(self.get('/api/hr').headers.getlist('Set-Cookie')))
        r=self.post('/api/hr/device',dict(request_id=str(uuid4()),name='Test Desktop',active=True,version=0,id=None,mobile=False))
        self.assertEqual(r.status_code,200,r.get_data(as_text=True))
        return device.value
    def test_logout_and_sign_back_in_keep_approval(self):
        original=self.approve()
        for who in ('staff','staff'):
            signed_out=self.post('/api/logout',{})
            self.assertEqual(signed_out.status_code,200)
            self.assertNotIn(DEVICE,''.join(signed_out.headers.getlist('Set-Cookie')))
            self.assertIsNone(self.cookie(SESSION))
            self.assertEqual(self.cookie().value,original)
            r=self.login(who)
            self.assertEqual(r.status_code,200,r.get_data(as_text=True))
            self.assertEqual(self.cookie().value,original)
            self.assertEqual(self.get('/api/session').status_code,200)
        self.assertEqual(self.post('/api/hr/device/prepare',{}).status_code,403)
        self.client.delete_cookie(DEVICE,domain=HOST)
        r=self.login()
        self.assertEqual((r.status_code,r.json['error']),(403,'BROWSER_APPROVAL_COOKIE_MISSING'))
        self.assertIsNone(self.cookie())
    def test_still_deny_revoked_or_mobile_and_report_temporary_failures(self):
        original=self.approve()
        self.post('/api/logout',{})
        for error in ({'error':'TEMPORARY'}, Failure('UPSTREAM',502)):
            self.provider.error=error
            r=self.login()
            self.assertEqual((r.status_code,r.json['error']),(503,'DEVICE_CHECK_UNAVAILABLE'))
            self.assertEqual(self.cookie().value,original)
        self.provider.error=None
        self.assertEqual(self.login().status_code,200)
        self.provider.approved[next(iter(self.provider.approved))]['data']['active']=False
        self.assertEqual(self.get('/api/session').json['error'],'APPROVED_COMPUTER_REQUIRED')
        self.assertEqual(self.login().json['error'],'APPROVED_COMPUTER_REQUIRED')
        self.assertEqual(self.login(ua=MOBILE).json['error'],'ADMIN_MOBILE_ONLY')
    def test_admin_recovers_missing_cookie_explicitly(self):
        self.assertEqual(self.login('admin',MOBILE).status_code,200)
        self.assertIsNone(self.cookie())
        self.assertEqual(self.post('/api/hr/device/prepare',{},MOBILE).json['error'],'DESKTOP_REQUIRED')
        self.assertEqual(self.post('/api/hr/device/prepare',{},origin='https://other.example.invalid').status_code,403)
        self.assertEqual(self.get('/api/hr').json['approval_browser_prepared'],False)
        self.assertIsNone(self.cookie())
        self.assertEqual(self.post('/api/hr/device/prepare',{}).status_code,200)
        device=self.cookie().value
        self.assertEqual(self.post('/api/hr/device/prepare',{}).status_code,200)
        self.assertEqual(self.cookie().value,device)
        self.assertEqual(len(self.provider.approved),0)

if __name__=='__main__':
    unittest.main()
