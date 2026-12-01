"""Opt-in integration test against the isolated fictional staging fixture only.

Set ONBOARDING_TEST_ACCESS_FILE to a private JSON file containing {password}.
This test creates fictional plans; it never contacts a mail API or production.
"""
import json,os,uuid,urllib.request,urllib.error
from pathlib import Path

CONFIG=json.loads(Path('staging/onboarding143/config.json').read_text())
BASE=CONFIG['url']; KEY=CONFIG['publishable_key']
assert BASE=='https://vgzvihrimfalvdfqpvuk.supabase.co'
ACCESS=json.loads(Path(os.environ['ONBOARDING_TEST_ACCESS_FILE']).read_text())
def http(path,payload=None,token=None,method=None,extra=None):
    headers={'apikey':KEY,'Content-Type':'application/json','Origin':'null',**(extra or {})}
    if token: headers['Authorization']='Bearer '+token
    r=urllib.request.Request(BASE+path,data=json.dumps(payload).encode() if payload is not None else None,headers=headers,method=method)
    try:
        with urllib.request.urlopen(r,timeout=30) as response:
            return response.status,json.load(response),dict(response.headers)
    except urllib.error.HTTPError as e:
        return e.code,json.loads(e.read()),dict(e.headers)
def uid(n): return f'14300000-0000-4000-8000-{n:012d}'
tokens={}
for n,name in [(10,'admin'),(11,'manager'),(12,'reviewer'),(13,'alex'),(14,'blair'),(15,'other-manager')]:
    code,data,headers=http('/auth/v1/token?grant_type=password',{'email':name+'@onboarding.example.invalid','password':ACCESS['password']})
    assert code==200,(name,code,data.get('error_code'))
    assert data['user']['id']==uid(n)
    assert headers.get('Access-Control-Allow-Origin',headers.get('access-control-allow-origin')) in ('*','null')
    tokens[n]=data['access_token']
def rpc(n,p):
    code,data,_=http('/rest/v1/rpc/custom_u_onboarding_143',{'payload':p},tokens.get(n))
    assert code==200,(code,data)
    return data
def good(n,p):
    r=rpc(n,p);assert not r.get('error'),r;return r
def act(n,p): return good(n,{'request_id':str(uuid.uuid4()),**p})
def denied(n,p,e):
    if p['op'] not in ('home','plan','access','reviewers'): p={'request_id':str(uuid.uuid4()),**p}
    assert rpc(n,p).get('error')==e
access=good(10,{'op':'access'})
for n,employees in [(11,[13]),(12,[13]),(15,[14])]:
    old=next((g for g in access['grants'] if g['manager_id']==uid(n)),{})
    act(10,{'op':'access_save','manager_id':uid(n),'employees':list(map(uid,employees)),'active':True,'version':old.get('version',0)})
home=good(11,{'op':'home'});assert [p['id'] for p in home['people']]==[uid(13)]
starter=next(t for t in home['templates'] if t['id']=='14300000-0000-4000-8000-000000000001')
template=act(11,{'op':'template_save','id':str(uuid.uuid4()),'version':0,'data':{**starter['data'],'title':'Staging verification · Personal Assistant'}})['data']
assign={'op':'assign','id':str(uuid.uuid4()),'employee_id':uid(13),'template_id':template['id'],'template_version':1,'start_date':'2028-02-28','manager_id':uid(11),'reviewer_id':uid(12),'confirm':True,'request_id':str(uuid.uuid4())}
denied(11,{**assign,'employee_id':uid(14)},'ACCESS_DENIED')
denied(11,{**assign,'reviewer_id':uid(15)},'AUTHORIZED_MANAGER_REQUIRED')
denied(11,{**assign,'start_date':'2027-02-29'},'INVALID_ONBOARDING_DATA')
assigned=good(11,assign);assert good(11,assign)==assigned
pid=assigned['data']['id'];manager=good(11,{'op':'plan','id':pid});assert len(manager['tasks'])==12
for milestone,date in [('day1','2028-02-28'),('week1','2028-03-05'),('day30','2028-03-28')]:
    assert all(t['due_date']==date for t in manager['tasks'] if t['milestone']==milestone)
act(11,{'op':'template_save','id':template['id'],'version':1,'data':{**template['data'],'title':'Future assignments only','tasks':[{**t,'title':'Changed future task'} if i==0 else t for i,t in enumerate(template['data']['tasks'])]}})
copied=good(11,{'op':'plan','id':pid})
assert copied['plan']['title']==template['data']['title'] and copied['plan']['template_version']==1
assert copied['tasks'][0]['title']==starter['data']['tasks'][0]['title']
employee=good(13,{'op':'plan','id':pid});assert len(employee['tasks'])==9
hidden=[t for t in manager['tasks'] if t['audience']=='management']
for t in hidden: assert t['id'] not in json.dumps(employee) and t['title'] not in json.dumps(employee)
assert 'template_snapshot' not in employee['plan']
assert good(13,{'op':'home'})['templates']==[]
assert next(p for p in good(13,{'op':'home'})['plans'] if p['id']==pid)['total']==9
for n in (14,15): denied(n,{'op':'plan','id':pid},'NOT_FOUND')
denied(13,{'op':'access'},'ACCESS_DENIED')
def update(t,status,note=''): return {'op':'task_update','id':t['id'],'version':t['version'],'status':status,'blocker_note':note}
denied(13,update(hidden[0],'done'),'NOT_FOUND')
task=next(t for t in employee['tasks'] if t['reviewer_id'])
simple=next(t for t in employee['tasks'] if not t['reviewer_id'])
assert act(13,update(simple,'done'))['data']['status']=='done'
denied(13,update(task,'done'),'REVIEWER_APPROVAL_REQUIRED')
for n in (14,15): denied(n,update(task,'done'),'NOT_FOUND')
task=act(13,update(task,'ready','Fictional draft ready for review.'))['data']
denied(11,update(task,'done'),'ACCESS_DENIED')
task=act(12,update(task,'todo','Please revise the sample wording.'))['data']
task=act(13,update(task,'ready'))['data']
task=act(12,update(task,'done'))['data']
assert task['status']=='done'
denied(13,update(task,'todo'),'REVIEWER_APPROVAL_REQUIRED')
view=good(13,{'op':'plan','id':pid})
history=[a for a in view['history'] if a['task_id']==task['id'] and a['action']=='task_updated']
assert [a['actor_id'] for a in history]==list(map(uid,[13,12,13,12])) and all(a['at'] for a in history)
grants=good(10,{'op':'access'})['grants'];g=next(g for g in grants if g['manager_id']==uid(12))
act(10,{'op':'access_save','manager_id':uid(12),'employees':[],'active':True,'version':g['version']})
denied(12,{'op':'plan','id':pid},'NOT_FOUND')
act(10,{'op':'access_save','manager_id':uid(12),'employees':[uid(13)],'active':True,'version':g['version']+1})
act(11,{'op':'template_active','id':template['id'],'version':2,'active':False})
# Leave two clean fictional plans for owner preview. Never assign a real account.
preview={}
for emp,mgr in [(13,11),(14,15)]:
    h=good(10,{'op':'home'})
    existing=next((p for p in h['plans'] if p['employee_id']==uid(emp) and p['title']=='Personal Assistant'),None)
    if existing: preview[str(emp)]=existing['id'];continue
    r=act(mgr,{'op':'assign','id':str(uuid.uuid4()),'employee_id':uid(emp),'template_id':starter['id'],'template_version':starter['version'],'start_date':'2026-11-30','manager_id':uid(mgr),'reviewer_id':uid(12 if emp==13 else 15),'confirm':True})
    preview[str(emp)]=r['data']['id']
denied(13,{'op':'plan','id':preview['14']},'NOT_FOUND')
denied(14,{'op':'plan','id':preview['13']},'NOT_FOUND')
code,_,_=http('/rest/v1/rpc/custom_u_onboarding_143',{'payload':{'op':'home'}});assert code in (401,403)
Path('/tmp/onboarding143-hosted-result.json').write_text(json.dumps({'preview':preview,'qa_plan':pid,'passed':True}))
print('PASS hosted staging: six fictional Auth sign-ins; CORS; calendar/leap dates; copied template isolation; employee/reviewer flow and audit; restricted managers; cross-employee and management-checklist denial; anonymous denial; scope revocation; two fictional preview plans.')
