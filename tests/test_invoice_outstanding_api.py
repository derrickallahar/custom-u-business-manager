"""Exercise the actual invoice transport without cloud credentials or customer data."""
import json
import unittest
from production_app import create_app

ORIGIN='https://invoices.example.invalid'

class Provider:
    def __init__(self, granted=True):
        self.granted=granted
        self.calls=[]
    def login(self,_email,_password):
        return {'access_token':'synthetic-token','expires_in':3600}
    def access(self,_token):
        return {'user_id':'98700000-0000-4000-8000-000000000001','email':'viewer@example.invalid','role':'office','permissions':{'invoices.view':self.granted}}
    def call(self,path,_token,body,limit):
        assert path=='/rest/v1/rpc/custom_u_invoices_114'
        self.calls.append(body['payload'])
        return json.dumps({'data':[],'total':0,'page':int(body['payload']['page'])}).encode()

class Listing(unittest.TestCase):
    def setup_client(self):
        self.provider=Provider()
        self.app=create_app(self.provider,ORIGIN,'',True,enforce_devices=False)
        self.client=self.app.test_client()
        r=self.client.post('/api/login',json={'email':'viewer@example.invalid','password':'local fixture'},
                           base_url=ORIGIN,headers={'Origin':ORIGIN})
        self.assertEqual(r.status_code,200,r.get_json())
    def get(self,path):
        return self.client.get(path,base_url=ORIGIN)
    def test_filter_uses_existing_acl_and_rpc(self):
        self.setup_client()
        r=self.get('/api/invoices?balance=outstanding&q=Fictional&page=2&sort=date')
        self.assertEqual(r.status_code,200,r.get_json())
        self.assertEqual(r.get_json()['page'],2)
        self.assertEqual(self.provider.calls,[{'op':'list','balance':'outstanding','q':'Fictional','page':'2','sort':'date'}])
        self.assertEqual(self.get('/api/invoices?balance=all').status_code,200)
        self.assertEqual(self.provider.calls[-1],{'op':'list','q':'','page':'1','sort':'number'})
        self.assertEqual(self.get('/api/invoices?balance=not-a-filter').status_code,400)
        self.assertEqual(len(self.provider.calls),2)
        self.provider.granted=False
        self.assertEqual(self.get('/api/invoices?balance=outstanding').status_code,403)
        self.assertEqual(len(self.provider.calls),2)
        unauthenticated=self.app.test_client()
        self.assertEqual(unauthenticated.get('/api/invoices?balance=outstanding',base_url=ORIGIN).status_code,401)
        self.assertEqual(len(self.provider.calls),2)

if __name__=='__main__':unittest.main()
