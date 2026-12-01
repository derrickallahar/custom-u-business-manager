import json,os,unittest
from pathlib import Path
from unittest.mock import patch
from production_app import create_app,Failure

ORIGIN='https://onboarding.example.invalid'
class Provider:
    def __init__(self): self.allowed=True; self.result={'plans':[]}; self.calls=[]; self.change_after=False
    def login(self,*args): return {'access_token':'fictional-token','expires_in':3600}
    def logout(self,*args): pass
    def access(self,token):
        if not self.allowed: raise Failure('ACCESS_DENIED',403)
        return {'user_id':'fictional-user','email':'alex@onboarding.example.invalid','role':'office'}
    def call(self,path,token,body,limit=0):
        self.calls.append((path,body))
        if self.change_after: self.allowed=False
        return json.dumps(self.result).encode()

class OnboardingAPI(unittest.TestCase):
    def setup_app(self,enabled):
        self.p=Provider()
        with patch.dict(os.environ,{'CUSTOMU_ONBOARDING_ENABLED':'1' if enabled else '0'}):
            self.app=create_app(self.p,ORIGIN,'',True,enforce_devices=False)
        self.client=self.app.test_client()
    def get(self,path): return self.client.get(path,base_url=ORIGIN)
    def post(self,p,origin=ORIGIN): return self.client.post('/api/onboarding/action',json=p,base_url=ORIGIN,headers={'Origin':origin})
    def login(self):
        r=self.client.post('/api/login',json={'email':'alex@onboarding.example.invalid','password':'fixture'},base_url=ORIGIN,headers={'Origin':ORIGIN})
        self.assertEqual(r.status_code,200)
    def test_default_disabled_and_no_provider_calls(self):
        self.setup_app(False)
        for path in ['/hr/onboarding','/onboarding.js','/api/onboarding?op=home']: self.assertEqual(self.get(path).status_code,404)
        self.assertEqual(self.post({'op':'assign'}).status_code,404)
        self.assertEqual(self.p.calls,[])
    def test_session_csrf_allowlist_and_private_cache(self):
        self.setup_app(True)
        self.assertEqual(self.get('/api/onboarding?op=home').status_code,401)
        self.assertEqual(self.post({'op':'assign'}).status_code,401)
        self.login()
        self.assertEqual(self.post({'op':'assign'},'https://attacker.invalid').status_code,403)
        self.assertEqual(self.post({'op':'backup'}).status_code,400)
        self.assertEqual(self.get('/api/onboarding?op=assign').status_code,400)
        r=self.get('/api/onboarding?op=home');self.assertEqual(r.status_code,200);self.assertEqual(r.headers['Cache-Control'],'no-store')
        self.assertEqual(self.p.calls[-1],('/rest/v1/rpc/custom_u_onboarding_143',{'payload':{'op':'home'}}))
        r=self.get('/hr/onboarding');self.assertEqual(r.status_code,200);self.assertIn(b'workspace-shell.js',r.data)
        self.assertIn(b'onboarding-link',self.get('/hr').data)
        self.assertEqual(self.get('/onboarding.js').status_code,200)
    def test_database_denial_and_mid_request_access_revocation(self):
        self.setup_app(True);self.login()
        for error,status in [('ACCESS_DENIED',403),('NOT_FOUND',404),('VERSION_CONFLICT',409)]:
            self.p.result={'error':error};self.assertEqual(self.post({'op':'task_update'}).status_code,status)
        self.p.result={'private':'must not leak'};self.p.change_after=True
        r=self.get('/api/onboarding?op=home');self.assertEqual(r.status_code,403);self.assertNotIn(b'must not leak',r.data)
    def test_invalid_provider_and_payload_size(self):
        self.setup_app(True);self.login();self.p.result=[]
        self.assertEqual(self.get('/api/onboarding?op=home').status_code,503)
        before=len(self.p.calls)
        self.assertEqual(self.post({'op':'template_save','data':'a'*180001}).status_code,413)
        self.assertEqual(len(self.p.calls),before)

if __name__=='__main__': unittest.main()
