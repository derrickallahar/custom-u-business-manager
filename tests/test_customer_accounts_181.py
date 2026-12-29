"""Fictional customer account gateway and combined receipt regression tests."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from uuid import uuid4
from flask import Flask

root = Path(__file__).resolve().parents[1]/'production_history'
sys.path.insert(0,str(root))
import customer_accounts_api as accounts


class Failure(Exception):
    def __init__(self, code, status=500):
        self.code, self.status = code, status


def uid():
    return str(uuid4())


class Accounts(unittest.TestCase):
    def setUp(self):
        self.me = {'permissions':{},'role':'admin','user_id':uid()}
        self.result = {'ok':True}
        self.payload = None
        self.rows = [
            {'id':uid(),'amount':1000,'revision':0,'balance':1100,
             'source':source,'document_version':0 if source=='legacy' else 1}
            for source in ('native','legacy')]
        self.transfer = {'id':uid(),'date':'2024-01-02','confirmed':True,'reference':'Test ref',
                         'mode':'test','customer_id':uid(),'lines':self.rows,'total':2000}
        app = Flask('demo')
        app.register_error_handler(Failure,lambda e:({'error':e.code},e.status))
        accounts.install(app,self,lambda:({'token':'fixture'},self.me),True,root,Failure)
        self.client = app.test_client()
        secret = patch.dict(os.environ,{'CUSTOMU_EMAIL_SIGNING_SECRET':'ab'*32})
        secret.start()
        self.addCleanup(secret.stop)

    def call(self, path, token, body, **kwargs):
        self.assertEqual((path,token),(accounts.ENDPOINT,'fixture'))
        self.payload = body['payload']
        return json.dumps(self.result).encode()

    def access(self, token):
        return self.me

    def test_shopvox_admin_only(self):
        self.me['role']='office'
        self.me['permissions']={x+'.view':True for x in ['customers','payments','invoices']}
        self.assertEqual(self.client.get('/api/customer-accounts/shopvox-review').status_code,403)
        self.me['role']='admin'
        with patch.object(self,'call',return_value=b'{"items":[]}'):
            self.assertEqual(self.client.get('/api/customer-accounts/shopvox-review').json,{'items':[]})

    def save(self, **changes):
        return self.client.post('/api/customer-accounts/transfer',json={**self.transfer,**changes})

    def test_signing(self):
        self.assertEqual(self.save().status_code,200)
        envelope=json.loads(self.payload['message'])
        self.assertEqual(envelope['command'],self.transfer)
        self.assertEqual(envelope['actor'],self.me['user_id'])
        expected=hmac.new(bytes.fromhex('ab'*32),('accounts181\n'+self.payload['message']).encode(),hashlib.sha256)
        self.assertEqual(expected.hexdigest(),self.payload['signature'])

    def test_invalid(self):
        for change in ({'lines':self.rows[:1]},{'lines':self.rows[:1]*2},{'mode':'bad'},
                    {'lines':[self.rows[0],{**self.rows[1],'amount':True}]},{'reference':'   '},
                    {'total':2001},{'date':'2099-01-01'},{'confirmed':False},{'op':'record'}):
            self.assertEqual(self.save(**change).status_code,400)
        self.assertIsNone(self.payload)

    def test_permissions(self):
        self.me['role']='office'
        self.assertEqual(self.client.get('/api/customer-accounts').status_code,403)
        self.me['permissions']={'payments.view':True,'invoices.view':True,'customers.view':True}
        self.assertEqual(self.client.get('/api/customer-accounts').status_code,200)
        self.assertEqual(self.save().status_code,403)
        self.me['permissions']['payments.record']=True
        self.assertEqual(self.save().status_code,403)
        self.rows[1]['source']='native'
        self.assertEqual(self.save().status_code,200)

    def test_receipt(self):
        self.result={'receipt':{'id':uid(),'total':1500,'customer':'Example <script>','date':'2024-01-01',
           'corrected':True,'mode':'test','lines':[{'source':'legacy','amount':1500,'number':'X','after':0}]}}
        r=self.client.get('/customer-accounts/'+uid()+'/receipt')
        self.assertEqual(r.status_code,200)
        for word in ['TEST','CORRECTED','Example &lt;script&gt;','B$ 15.00','ShopVox X']:
            self.assertIn(word,r.text)


if __name__=='__main__':
    unittest.main()
