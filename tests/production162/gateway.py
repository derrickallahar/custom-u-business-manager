"""Local job permissions and route compatibility checks with fictional sessions."""
import json
import sys
from pathlib import Path
from flask import Flask

root = Path(__file__).resolve().parents[2] / 'production_history'
sys.path.insert(0,str(root))
from jobs_api import install

class Denied(Exception):
    def __init__(self, code, status=503):
        self.code,self.status=code,status

class Provider:
    def __init__(self):
        self.me={'role':'production','permissions':{'jobs.view':True}}
        self.calls=[]
        self.revoke=False
    def access(self, token):
        return {'role':'production','permissions':{}} if self.revoke else self.me
    def call(self, endpoint, token, data, limit):
        self.calls.append((endpoint,data))
        return json.dumps({'live_enabled':True,'data':[]})

provider=Provider()
app=Flask(__name__)
def session():
    if not provider.me:raise Denied('LOGIN_REQUIRED',401)
    return {'token':'test-only'}, provider.me

@app.errorhandler(Denied)
def denied(e):
    return {'error':e.code},e.status

install(app,provider,session,True,root,Denied)
with app.test_client() as c:
    post=lambda op,**opts:c.post('/api/jobs/workflow',json={'op':op,**opts})
    assert c.get('/jobs').status_code==200 and c.get('/jobs/requests').status_code==200
    assert all(post(x).status_code==403 for x in ['material','materials','costs','save_costs','profit','cost_archive','refresh_invoice','create','attach'])
    assert post('unknown').status_code==400
    assert post('sources',kind='invoice').status_code==403
    assert not provider.calls
    assert post('capabilities').json['live_enabled'] and post('mine').status_code==200
    provider.me['permissions'].update({'jobs.create':True,'invoices.view':True})
    assert post('create',kind='invoice').status_code==200
    assert post('create',kind='quote').status_code==403
    provider.revoke=True
    assert post('mine').status_code==403
    provider.me=None
    assert post('capabilities').status_code==401
print('PASS: jobs, requests, signed-out, permissions and session refresh.')
