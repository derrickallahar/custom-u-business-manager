import json,unittest
from production_app import create_app
ORIGIN='https://alerts.example.invalid'
class Provider:
    def __init__(self):self.calls=[]
    def login(self,*args):return {'access_token':'fixture','expires_in':3600}
    def access(self,*args):return {'user_id':'00000000-0000-4000-8000-000000000001','email':'fixture@example.invalid','role':'office','permissions':{}}
    def call(self,path,token,body,limit=0):
        self.calls.append((path,body))
        if body['payload']['op']=='status':return json.dumps({'user_id':self.access()['user_id'],'manager':False,'unread_messages':1,'latest_message_id':'3','unread_bulletins':2,'latest_bulletin_event':'9'}).encode()
        if body['payload']['op']=='board_seen':return b'{"ok":true}'
        return b'{"data":[]}'
class Attention(unittest.TestCase):
    def test_authenticated_routes_and_asset_injection(self):
        p=Provider();app=create_app(p,ORIGIN,'',True,enforce_devices=False);c=app.test_client()
        self.assertEqual(c.get('/api/team?op=status',base_url=ORIGIN).status_code,401)
        r=c.post('/api/login',json={'email':'fixture@example.invalid','password':'fixture'},headers={'Origin':ORIGIN},base_url=ORIGIN);self.assertEqual(r.status_code,200)
        r=c.get('/api/team?op=status',base_url=ORIGIN);self.assertEqual(r.json['latest_message_id'],'3');self.assertTrue(p.calls[-1][0].endswith('custom_u_first_sign_in_150'))
        payload={'op':'board_seen','items':[{'id':'00000000-0000-4000-8000-000000000010','version':1}]}
        r=c.post('/api/team/action',json=payload,headers={'Origin':ORIGIN},base_url=ORIGIN);self.assertEqual(r.status_code,200);self.assertEqual(p.calls[-1][1]['payload'],payload);self.assertTrue(p.calls[-1][0].endswith('custom_u_team_attention_139'))
        self.assertEqual(c.post('/api/team/action',json=payload,headers={'Origin':'https://elsewhere.invalid'},base_url=ORIGIN).status_code,403)
        c.get('/api/team?op=board',base_url=ORIGIN);self.assertTrue(p.calls[-1][0].endswith('custom_u_team_116'))
        for path in ['/','/quotes/new','/invoices/new','/proofs/new','/catalogues/new','/hr','/team','/jobs','/hr/training']:
            r=c.get(path,base_url=ORIGIN);self.assertEqual(r.status_code,200,path);self.assertIn(b'/workspace-assets/workspace-alerts.js?v=139',r.data,path);self.assertIn(b'/workspace-assets/workspace-alerts.css?v=139',r.data,path)
        for name in ['workspace-alerts.js','workspace-alerts.css']:
            self.assertEqual(c.get('/workspace-assets/'+name,base_url=ORIGIN).status_code,200)
if __name__=='__main__':unittest.main()
