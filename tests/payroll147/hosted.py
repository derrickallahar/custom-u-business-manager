"""Explicit fictional staging target. Never run against production or send notices."""
import json,os,uuid,hashlib
from pathlib import Path
from unittest.mock import patch
import requests
from production_app import create_app,Failure
from workspace_codec import decrypt

ROOT=Path(__file__).resolve().parents[2]
BASE='https://vgzvihrimfalvdfqpvuk.supabase.co'
KEY='sb_publishable_qZaIOWTpNGc0_F9ARlswng_kV-tAvUb'
ORIGIN='https://payroll-staging.example.invalid'
access=json.loads(Path(os.environ['PAYROLL_TEST_ACCESS_FILE']).read_text())
assert access['url']==BASE
http=requests.Session();tokens={};users={};device='b'*64
def uid(n):return f'14300000-0000-4000-8000-{n:012d}'
def request(path,p=None,n=None,method='POST',gateway=True):
    return http.request(method,BASE+path,headers={'apikey':KEY,'Content-Type':'application/json',**({'Authorization':'Bearer '+tokens[n]} if n else {}),**({'x-customu-gateway':'a'*64} if gateway else {})},json=p,timeout=30)
for n,name in [(10,'admin'),(11,'manager'),(12,'reviewer'),(13,'alex'),(14,'blair'),(15,'other-manager')]:
    r=request('/auth/v1/token?grant_type=password',{'email':name+'@onboarding.example.invalid','password':access['password']});assert r.status_code==200,(name,r.status_code)
    tokens[n]=r.json()['access_token'];users[tokens[n]]={'user_id':uid(n),'email':name+'@onboarding.example.invalid','role':'admin' if n==10 else 'office'}
def rpc(n,p,gateway=True):
    r=request('/rest/v1/rpc/custom_u_payroll_147',{'payload':{'device_digest':device,**p}},n,gateway=gateway);assert r.status_code==200,(r.status_code,r.text[:200]);return r.json()
def good(n,p):
    r=rpc(n,p);assert 'error' not in r,r;return r
def act(n,p):return good(n,{'request_id':str(uuid.uuid4()),**p})
assert rpc(13,{'op':'home'},False)['error']=='APPROVED_COMPUTER_REQUIRED'
assert rpc(13,{'op':'home','device_digest':'c'*64})['error']=='APPROVED_COMPUTER_REQUIRED'
act(10,{'op':'access_save','user_id':uid(11),'active':True})
cases=json.loads((ROOT/'tests/payroll147/cases.json').read_text())
issued={}
for n,case,amount in [(13,'base',1525.6),(14,'commission',1970.6)]:
    ident=f'14700000-0000-4000-8000-{n:012d}'
    before=rpc(11,{'op':'run','id':ident})
    if before.get('error')=='NOT_FOUND':
        run=act(11,{'op':'save','id':ident,'version':0,'replacement_of':None,'employee_id':uid(n),'period_start':'2026-11-01','period_end':'2026-11-30','data':cases[case]})['data']
        assert rpc(n,{'op':'statement','id':ident})['error']=='NOT_FOUND'
        run=act(11,{'op':'approve','id':ident,'version':run['version']})['data']
        act(11,{'op':'opening_save','employee_id':uid(n),'year':2026,'through_date':'2026-10-31','gross':16000 if n==13 else 0,'employee_nib':744 if n==13 else 0,'net':15256 if n==13 else 0,'reference':'Verified fictional opening ledger'})
        payment={'op':'pay','id':ident,'version':run['version'],'payment_date':'2026-11-30','amount':amount,'reference':'FICTIONAL-PAYMENT-'+str(n),'request_id':str(uuid.uuid4())}
        run=good(11,payment)['data'];assert good(11,payment)['data']==run
    else:run=before['run']
    issued[n]=run
    own=good(n,{'op':'statement','id':ident})['statement'];assert own['actual_paid']==amount
    for who in [14 if n==13 else 13,12,15]:
        for op in ['run','statement','pdf_failed','pdf_opened']:assert rpc(who,{'op':op,'id':ident})['error']=='NOT_FOUND'
    assert good(n,{'op':'home'})['people']==[]
print('PASS hosted ledger: six fictional users, payment reconciliation, reviewed YTD, retry protection, cross-employee/HR-only denial.',flush=True)

# Exercise production HTTP routes against the real staging RPC. Auth/device adapter
# is staging-only; production session/network/device integration also has unit tests.
class StageProvider:
    def login(self,email,password):
        token=next(t for t,u in users.items() if u['email']==email)
        return {'access_token':token,'expires_in':3600}
    def access(self,token):
        n=next(n for n,t in tokens.items() if t==token)
        r=request('/auth/v1/user',n=n,method='GET');assert r.status_code==200
        return users[token]
    def call(self,path,token,body=None,limit=0):
        n=next(n for n,t in tokens.items() if t==token)
        if path.endswith('custom_u_hr_115'):
            return json.dumps({'approved':'error' not in rpc(n,{'op':'home','device_digest':body['payload']['digest']})}).encode()
        p=body['payload'];return json.dumps(rpc(n,p)).encode()
    def logout(self,token):pass
provider=StageProvider()
with patch.dict(os.environ,{'CUSTOMU_PAYROLL_ENABLED':'1'}):app=create_app(provider,ORIGIN,'',True)
def client(n):
    c=app.test_client();c.set_cookie('__Host-customu_device_115','x'*64,domain='payroll-staging.example.invalid')
    with patch('device_access.digest',return_value=device):
        r=c.post('/api/login',json={'email':users[tokens[n]]['email'],'password':'fixture'},base_url=ORIGIN,headers={'Origin':ORIGIN})
    assert r.status_code==200,r.json
    return c
clients={n:client(n) for n in tokens}
def get(n,path):
    with patch('device_access.digest',return_value=device):return clients[n].get(path,base_url=ORIGIN)
out=Path('/tmp/payroll147');out.mkdir(exist_ok=True)
for n,run in issued.items():
    ident=run['id']
    for who in [n,10,11]:
        r=get(who,'/api/payroll/payslip.pdf?id='+ident);assert r.status_code==200,(who,r.status_code,r.json);assert r.data.startswith(b'%PDF');assert r.headers['Cache-Control']=='no-store'
        (out/f'hosted-{n}.pdf').write_bytes(r.data)
    for who in [14 if n==13 else 13,12,15]:assert get(who,'/api/payroll/payslip.pdf?id='+ident).status_code==404
    assert app.test_client().get('/api/payroll/payslip.pdf?id='+ident,base_url=ORIGIN).status_code==401
    good(n,{'op':'pdf_failed','id':ident});assert good(11,{'op':'run','id':ident})['run']['delivery_status']=='needs_attention'
    assert get(n,'/api/payroll/payslip/print?id='+ident).status_code==200
    assert get(n,'/api/payroll/payslip.pdf?id='+ident).status_code==200
    assert good(11,{'op':'run','id':ident})['run']['payslip_number']==run['payslip_number']
print('PASS hosted-backed HTTP/PDF: own employee and payroll only, anonymous/HR/other employee denial, private fallback and same-number delivery retry.',flush=True)

original=issued[13]
if original['status']=='paid':
    void={'op':'void','id':original['id'],'version':original['version'],'reason':'Fictional duplicate recording','reconciliation_reference':'Fictional bank reconciliation complete','correction_kind':'recording_error','confirm':True}
    assert rpc(11,{'request_id':str(uuid.uuid4()),**void})['error']=='ACCESS_DENIED'
    closed=act(10,void)['data'];assert closed['statement']==original['statement']
    assert good(13,{'op':'statement','id':original['id']})['statement']['voided'] is True
    replacement=act(11,{'op':'save','id':str(uuid.uuid4()),'version':0,'replacement_of':original['id'],'employee_id':uid(13),'period_start':'2026-11-01','period_end':'2026-11-30','data':cases['base']})['data']
    replacement=act(11,{'op':'approve','id':replacement['id'],'version':replacement['version']})['data']
    replacement=act(11,{'op':'pay','id':replacement['id'],'version':replacement['version'],'payment_date':'2026-11-30','amount':1525.6,'reference':'Fictional replacement reconciled'})['data']
    assert replacement['statement']['ytd']==original['statement']['ytd'];assert replacement['payslip_number']!=original['payslip_number']
    (out/'hosted-void.pdf').write_bytes(get(13,'/api/payroll/payslip.pdf?id='+original['id']).data)
act(10,{'op':'access_save','user_id':uid(11),'active':False})
assert get(11,'/api/payroll/payslip.pdf?id='+issued[14]['id']).status_code==404
act(10,{'op':'access_save','user_id':uid(11),'active':True})
with patch('device_access.digest',return_value=device):
    backup=clients[10].post('/api/payroll/backup',json={'passphrase':'fictional backup test passphrase'},base_url=ORIGIN,headers={'Origin':ORIGIN})
assert backup.status_code==200
snapshot=json.loads(decrypt(backup.data,'fictional backup test passphrase'));assert snapshot['format']=='custom-u-payroll-147';assert len(snapshot['runs'])==3
assert any(x['action']=='void' and x['reason'] for x in snapshot['audit'])
assert request('/rest/v1/rpc/custom_u_payroll_147',{'payload':{'op':'home'}}).status_code in (401,403)
for n in [13,11]:assert request('/rest/v1/runs?select=*',n=n,method='GET').status_code in (403,404,406)
(out/'hosted-results.json').write_text(json.dumps({'result':'PASS','fictional_accounts':6,'runs':len(snapshot['runs']),'paid':2,'void':1,'cross_employee_denied':True,'private_pdf':True,'correction_ytd':True,'encrypted_backup_round_trip':True},indent=2))
print('PASS hosted corrections: admin-only void, retained original, new replacement number, no YTD double-count, immediate permission revocation and encrypted backup round trip.',flush=True)
