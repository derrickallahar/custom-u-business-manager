"""Fictional-only 148 staging verification; no production target is configurable."""
import json,uuid,concurrent.futures
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError
BASE='https://vgzvihrimfalvdfqpvuk.supabase.co';KEY='sb_publishable_qZaIOWTpNGc0_F9ARlswng_kV-tAvUb'
ROOT=Path(__file__).resolve().parents[2];OUT=Path('/tmp/payroll148');access=json.loads((OUT/'access.json').read_text());assert access['url']==BASE
tokens={};uid=lambda n:f'14800000-0000-4000-8000-{n:012d}'
def http(path,p=None,n=None):
    headers={'apikey':KEY,'Content-Type':'application/json'}
    if n is not None:headers['Authorization']='Bearer '+tokens[n]
    req=Request(BASE+path,data=json.dumps(p).encode(),headers=headers)
    try:r=urlopen(req,timeout=40)
    except HTTPError as e:r=e
    with r:
        raw=r.read();body=raw if r.headers.get_content_type()=='application/pdf' else json.loads(raw)
        return r.status,body,{k.lower():v for k,v in r.headers.items()}
for n,name in [(10,'admin'),(11,'payroll'),(12,'hr'),(13,'alex'),(14,'other')]:
    status,data,_=http('/auth/v1/token?grant_type=password',{'email':f'{name}148@onboarding.example.invalid','password':access['password']});assert status==200,(n,status,data.get('msg'));tokens[n]=data['access_token']
(OUT/'tokens.json').write_text(json.dumps(tokens));(OUT/'tokens.json').chmod(0o600)
def rpc(n,p):return http('/functions/v1/payroll-preview-148',p,n)
def good(n,p):
    status,data,_=rpc(n,p);assert status==200,(p.get('op'),status,data);return data
def act(n,p):return good(n,{'request_id':str(uuid.uuid4()),**p})
act(10,{'op':'access_save','user_id':uid(11),'active':True})
profile=good(12,{'op':'pay_profile','employee_id':uid(13)})
if not profile['profile']:
    act(12,{'op':'pay_profile_save','employee_id':uid(13),'staff_id':'TEST-148','version':0,'reason':'Fictional staging setup'})
for date,amount in [('2026-01-01',1500),('2026-11-01',1600),('2026-12-01',1800)]:
    if not any(r['effective_from']==date and not r['archived_at'] for r in profile['rates']):act(12,{'op':'salary_save','id':str(uuid.uuid4()),'employee_id':uid(13),'effective_from':date,'effective_to':None,'monthly_salary':amount,'reason':'Approved fictional salary history'})
prefill=lambda month,n=13:good(11,{'op':'prefill','employee_id':uid(n),'period_start':month+'-01','period_end':month+('-31' if month in ['2026-10','2026-12','2025-12'] else '-30')})
pre=prefill('2026-11');assert pre['data']['base_pay']==1600
assert prefill('2026-10')['data']['base_pay']==1500;assert prefill('2026-12')['data']['base_pay']==1800
assert prefill('2025-12')['data']['base_pay'] is None;assert prefill('2026-11',14)['data']['base_pay'] is None
fixture=json.loads((ROOT/'tests/payroll148/cases.json').read_text())['base']
data={**pre['data'],'paid_hours':160,'overtime_hours':0,'overtime_rate':None,'review_reference':'Approved fictional November payroll hours','commission_amount':20,'nib_basis':'all_gross','nib':{**fixture['nib'],'insurable_earnings':None}}
act(11,{'op':'review_save','employee_id':uid(13),'period_start':'2026-11-01','period_end':'2026-11-30','data':data})
pre=prefill('2026-11');data={**pre['data'],'commission_amount':20};assert pre['review']['approved_by']==uid(11)
calculation=good(11,{'op':'preview','data':data});assert calculation['gross']==1620 and calculation['commission']==20 and calculation['total_paid']==1544.67
ident='14800000-0000-4000-8000-000000000113';status,existing,_=rpc(11,{'op':'run','id':ident})
if status==404:
    run=act(11,{'op':'save','id':ident,'version':0,'replacement_of':None,'employee_id':uid(13),'period_start':'2026-11-01','period_end':'2026-11-30','data':data})['data']
    assert run['commission_entered_by']==uid(11)
    run=act(11,{'op':'approve','id':ident,'version':run['version']})['data'];assert run['approved_by']==uid(11)
    act(11,{'op':'opening_save','employee_id':uid(13),'year':2026,'through_date':'2026-10-31','gross':0,'employee_nib':0,'net':0,'reference':'Verified zero fictional opening'})
else:run=existing['run']
payment={'op':'pay','id':ident,'version':run['version'] if run['status']=='approved' else run['version']-1,'payment_date':'2026-11-30','amount':1544.67,'reference':'FICTIONAL BANK PAYMENT 148'}
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    results=list(pool.map(lambda _:act(11,{**payment,'request_id':str(uuid.uuid4())}),range(2)))
numbers=[r['data']['payslip_number'] for r in results];assert len(set(numbers))==1
run=good(11,{'op':'run','id':ident});assert len([x for x in run['history'] if x['action']=='pay'])==1
assert rpc(11,{'op':'save','request_id':str(uuid.uuid4()),'id':ident,'version':run['run']['version'],'replacement_of':None,'employee_id':uid(13),'period_start':'2026-11-01','period_end':'2026-11-30','data':data})[1]['error']=='PAID_RECORD_LOCKED'
statement=good(13,{'op':'statement','id':ident})['statement'];assert statement['gross']==1620
for n in [10,11,13]:
    status,pdf,headers=rpc(n,{'mode':'pdf','id':ident});assert status==200,(n,status,pdf);assert pdf.startswith(b'%PDF');assert 'no-store' in headers['cache-control']
    (OUT/'sample-payslip.pdf').write_bytes(pdf)
for n in [12,14]:
    assert rpc(n,{'mode':'pdf','id':ident})[0]==404
    assert rpc(n,{'op':'statement','id':ident})[0]==404
assert http('/functions/v1/payroll-preview-148',{'mode':'pdf','id':ident})[0] in [401,403]
assert rpc(13,{'op':'pay_profile','employee_id':uid(13)})[0]==403
assert rpc(13,{'op':'salary_save','request_id':str(uuid.uuid4()),'id':str(uuid.uuid4()),'employee_id':uid(13),'effective_from':'2027-01-01','effective_to':None,'monthly_salary':999,'reason':'Forbidden'})[0]==403
act(10,{'op':'access_save','user_id':uid(11),'active':False});assert rpc(11,{'mode':'pdf','id':ident})[0]==404
act(10,{'op':'access_save','user_id':uid(11),'active':True})
assert good(13,{'op':'home'})['runs'][0]['id']==ident;assert good(14,{'op':'home'})['runs']==[]
(OUT/'statement.json').write_text(json.dumps(statement));(OUT/'prefill.json').write_text(json.dumps({**pre,'data':data}));(OUT/'run.json').write_text(json.dumps(run))
report={'gross':1620,'base_salary':1600,'commission':20,'employee_nib_example':75.33,'net_example':1544.67,'october_salary':1500,'november_salary':1600,'december_salary':1800,'duplicate_concurrent_requests':2,'payments_recorded':1,'payslip_numbers':len(set(numbers)),'private_pdf_allowed':['own employee','payroll reviewer','admin'],'private_pdf_denied':['other employee','HR-only manager','anonymous','revoked payroll access'],'production_changed':False}
(OUT/'results.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2),flush=True)
