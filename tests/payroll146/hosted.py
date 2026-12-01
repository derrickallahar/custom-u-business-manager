"""Fictional staging only. Never submits bank payments or sends notifications."""
import json,os,uuid
from pathlib import Path
import requests
ROOT=Path(__file__).resolve().parents[2]
config=json.loads((ROOT/'staging/payroll/config.json').read_text());base=config['url'];key=config['publishable_key']
assert base=='https://vgzvihrimfalvdfqpvuk.supabase.co'
access=json.loads(Path(os.environ['PAYROLL_TEST_ACCESS_FILE']).read_text())
session=requests.Session();tokens={}
def uid(n):return f'14300000-0000-4000-8000-{n:012d}'
def http(path,payload=None,n=None,method='POST'):
    return session.request(method,base+path,headers={'apikey':key,'Content-Type':'application/json','Origin':'null',**({'Authorization':'Bearer '+tokens[n]} if n else {})},json=payload,timeout=60)
for n,name in [(10,'admin'),(11,'manager'),(12,'reviewer'),(13,'alex'),(14,'blair'),(15,'other-manager')]:
    r=http('/auth/v1/token?grant_type=password',{'email':name+'@onboarding.example.invalid','password':access['password']});assert r.status_code==200,(name,r.status_code);tokens[n]=r.json()['access_token']
def rpc(n,p):
    r=http('/rest/v1/rpc/custom_u_payroll_staging_146',{'payload':p},n);assert r.status_code==200,(r.status_code,r.text[:200]);return r.json()
def good(n,p):
    r=rpc(n,p);assert 'error' not in r,r;return r
def act(n,p):return good(n,{'request_id':str(uuid.uuid4()),**p})
act(10,{'op':'access_save','user_id':uid(11),'active':True})
cases=json.loads((ROOT/'tests/payroll146/cases.json').read_text())
results=[]
for n,keycase,amount in [(13,'base',1525.6),(14,'commission',1970.6)]:
    ident=f'14600000-0000-4000-8000-{n:012d}'
    existing=rpc(11,{'op':'run','id':ident})
    if existing.get('error')=='NOT_FOUND':
        draft=act(11,{'op':'save','id':ident,'version':0,'employee_id':uid(n),'period_start':'2026-11-01','period_end':'2026-11-30','data':cases[keycase]})['data']
        assert rpc(n,{'op':'statement','id':ident})['error']=='NOT_FOUND'
        approved=act(11,{'op':'approve','id':ident,'version':draft['version']})['data']
        act(11,{'op':'opening_save','employee_id':uid(n),'year':2026,'through_date':'2026-10-31','gross':16000 if n==13 else 0,'employee_nib':744 if n==13 else 0,'net':15256 if n==13 else 0,'reference':'Verified fictional opening ledger'})
        pay={'op':'pay','id':ident,'version':approved['version'],'payment_date':'2026-11-30','amount':amount,'reference':'FICTIONAL-PAYMENT-'+str(n),'request_id':str(uuid.uuid4())}
        paid=good(11,pay)['data'];assert good(11,pay)['data']==paid
    else:paid=existing['run'];assert paid['status']=='paid'
    own=good(n,{'op':'statement','id':ident})['statement'];assert own['actual_paid']==amount
    other=14 if n==13 else 13
    for who in [other,12,15]:
        assert rpc(who,{'op':'statement','id':ident})['error']=='NOT_FOUND'
        response=http('/functions/v1/payroll-payslip-146',{'id':ident},who);assert response.status_code in (401,404),(who,response.status_code,response.text[:100])
    for who in [n,11,10]:
        response=http('/functions/v1/payroll-payslip-146',{'id':ident},who)
        assert response.status_code==200,(who,response.status_code,response.text[:200])
        assert response.content.startswith(b'%PDF');assert 'no-store' in response.headers['Cache-Control']
        assert response.headers.get('Access-Control-Allow-Origin')=='*'
        Path('/tmp/payroll146').mkdir(exist_ok=True)
        Path('/tmp/payroll146/hosted-'+keycase+'.pdf').write_bytes(response.content)
    assert http('/functions/v1/payroll-payslip-146',{'id':ident}).status_code==401
    # A failure remains visible to payroll staff; retry uses this same statement.
    good(n,{'op':'pdf_failed','id':ident});assert good(11,{'op':'run','id':ident})['run']['delivery_status']=='needs_attention'
    retry=http('/functions/v1/payroll-payslip-146',{'id':ident},n);assert retry.status_code==200
    after=good(11,{'op':'run','id':ident})['run'];assert after['payslip_number']==paid['payslip_number'];assert after['actual_paid']==paid['actual_paid'];assert after['delivery_status']=='opened'
    assert good(n,{'op':'home'})['people']==[]
    results.append({'case':keycase,'payslip':after['payslip_number'],'actual_paid':amount,'employee_pdf':True,'payroll_pdf':True,'cross_employee_denied':True})
act(10,{'op':'access_save','user_id':uid(11),'active':False})
assert http('/functions/v1/payroll-payslip-146',{'id':'14600000-0000-4000-8000-000000000013'},11).status_code==404
act(10,{'op':'access_save','user_id':uid(11),'active':True})
for n in [13,11]:
    r=http('/rest/v1/runs?select=*',n=n,method='GET');assert r.status_code in (404,403,406)
assert http('/rest/v1/rpc/custom_u_payroll_staging_146',{'payload':{'op':'home'}}).status_code in (401,403)
Path('/tmp/payroll146/hosted-results.json').write_text(json.dumps(results,indent=2))
print('PASS hosted staging: six fictional accounts; actual RPC calculations/approval/payment/YTD; private PDF employee/admin/payroll success; other employee/HR-only/anonymous/revoked payroll denial; no duplicate payment or statement on retry.')
