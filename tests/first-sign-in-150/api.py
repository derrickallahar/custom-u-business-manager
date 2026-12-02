"""HTTP contract for the authenticated first-sign-in intake."""
import json,unittest,uuid
from production_app import create_app

ORIGIN='https://firstsign.example.invalid'
USER='15000000-0000-4000-8000-000000000002'
DEVICE='__Host-customu_device_115'

class Provider:
    def __init__(self):self.calls=[]
    def login(self,email,password):return {'access_token':'fixture','expires_in':3600}
    def access(self,token):return {'user_id':USER,'email':'staff2@test.example.invalid','role':'office','permissions':{}}
    def call(self,path,token,body,limit=0):
        p=body['payload'];self.calls.append((path,p))
        if path.endswith('/custom_u_hr_115') and p.get('op')=='device_check':return b'{"approved":true}'
        if path.endswith('/custom_u_first_sign_in_150') and p.get('op')=='status':
            return json.dumps({'user_id':USER,'manager':False,'admin':False,'onboarding_required':True,'identifiers_required':True}).encode()
        if path.endswith('/custom_u_first_sign_in_150') and p.get('op')=='submit_first_sign_in':return b'{"submitted":true}'
        if path.endswith('/custom_u_team_116') and p.get('op')=='profile':return b'{"error":"ACCESS_DENIED"}'
        raise AssertionError((path,p.get('op')))
    def logout(self,token):pass

class Intake(unittest.TestCase):
    def test_private_submission_through_existing_device_gate(self):
        p=Provider();app=create_app(p,ORIGIN,'',True);c=app.test_client()
        def post(path,data,origin=ORIGIN):
            return c.post(path,json=data,headers={'Origin':origin},base_url=ORIGIN)
        data={'op':'submit_first_sign_in','request_id':str(uuid.uuid4()),'birth_date':'1994-09-15','emergency_name':'Fictional Contact','emergency_relationship':'Sibling','emergency_phone':'242-555-0132'}
        self.assertEqual(post('/api/team/action',data).status_code,401)
        sign_in={'email':'staff2@test.example.invalid','password':'fixture'}
        self.assertEqual(post('/api/login',sign_in).json['error'],'APPROVED_COMPUTER_REQUIRED')
        c.set_cookie(DEVICE,'z'*64,domain='firstsign.example.invalid')
        self.assertEqual(post('/api/login',sign_in).status_code,200)
        r=c.get('/api/team?op=status',base_url=ORIGIN)
        self.assertEqual(r.status_code,200);self.assertTrue(r.json['identifiers_required'])
        self.assertEqual(post('/api/team/action',data,'https://other.example.invalid').status_code,403)
        r=post('/api/team/action',data);self.assertEqual(r.status_code,200);self.assertEqual(r.json,{'submitted':True})
        self.assertIn(('/rest/v1/rpc/custom_u_first_sign_in_150',data),p.calls)
        self.assertEqual(c.get('/api/team?op=profile&employee_id='+USER,base_url=ORIGIN).status_code,403)
        c.delete_cookie(DEVICE,domain='firstsign.example.invalid')
        self.assertEqual(post('/api/team/action',data).json['error'],'APPROVED_COMPUTER_REQUIRED')

if __name__=='__main__':unittest.main()
