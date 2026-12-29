"""Scoring, print export and real application routes using local fixtures."""
from datetime import timedelta
from pathlib import Path
import json
import sys
from uuid import uuid4

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'production_history'))
from production_app import create_app
from staff_reporting import describe, local, score, report_pdf

defs=json.loads(next((root/'supabase/migrations').glob('*reporting_actions_184.sql')).read_text().split('$json$')[1])
person,ident=str(uuid4()),str(uuid4())
today=local('2027-03-31T17:00:00-04:00')

def fixture(i=0,late=0,state='acknowledged',waived=False,passed=9,eligible=10):
    due=local('2027-01-04T10:00:00-05:00')+timedelta(weeks=i)
    return dict(id=ident,employee_id=person,lane='weekly',version=2,
        starts=(due.date()-timedelta(days=7)).isoformat(),ends=(due.date()-timedelta(days=1)).isoformat(),
        first_submitted_at=None if late is None else (due+timedelta(minutes=late)).isoformat(),state=state,
        due_at=due.isoformat(),half_until=(due+timedelta(days=1)).isoformat(),waived=waived,
        evidence={m['key']:dict(passed=passed,eligible=eligible) for m in defs['weekly']['measures']})

def test_score():
    rows=[fixture(i,late=0 if i<12 else 1440) for i in range(13)]
    q=next(x for x in score(rows,defs,today) if x['quarter']=='2027 Q1')
    assert (q['role_score'],q['report_points'],q['total'])==(90,4.81,90.31)
    assert q['due']==13 and q['on_time']==12 and q['late']==1
    assert describe(fixture(2,late=1441),today)['credit']==0
    assert describe(fixture(2,late=1),today)['credit']==.5
    assert describe(fixture(2,late=None),today)['status']=='Missed'
    assert describe(fixture(2,late=None),local('2027-01-18T17:00:00-05:00'))['status']=='Overdue'
    assert describe(fixture(2,late=None),local('2027-01-18T09:59:00-05:00'))['credit'] is None
    assert describe(fixture(2,late=None,waived=True),today)['credit'] is None
    a=fixture(2,passed=9,eligible=9)
    b=fixture(3,passed=0,eligible=1)
    q=score([a,b,fixture(4,waived=True),fixture(5,state='returned',passed=0)],defs,today)[0]
    assert q['role_score']==90 and q['due']==3 and q['pending_review']==1
    a['evidence']['prepared']=dict(passed=0,eligible=0)
    b['evidence']['prepared']=dict(passed=0,eligible=0)
    assert score([a,b],defs,today)[0]['role_score']==90
    assert score([fixture(1,late=None,state='draft')],defs,today)[0]['report_points']==0
    assert score([fixture(1,late=None,state='draft')],defs,today)[0]['total'] is None
    assert score([fixture(1,passed=0,eligible=0)],defs,today)[0]['total'] is None
    cross=fixture(0)
    cross.update(ends='2026-12-31',starts='2026-12-01')
    quarters=score([cross],defs,today)
    assert quarters[0]['total']==90 and quarters[1]['report_points']==5

def sample():
    row=fixture(4)
    row.update(fields={f['key']:'Sample <test> & follow-up' for f in defs['weekly']['fields']},
        entries=[dict(reference='SAMPLE-1',category='Reprint',cost='30.50',cause='Mismatch',action='Check the first item.')],
        note='Ready for review',urgent=True,
        metrics={'groups':[{'title':'Production','items':[{'label':'Jobs','value':'4','hint':'During the week'}]}]})
    return dict(report=row,definitions=defs,people=[dict(employee_id=person,label='Example Team')],now=today.isoformat(),
        history=[dict(at=today.isoformat(),action='submit',actor='Employee',note='')])

class Provider:
    revoked=False
    def login(self,*args):return dict(access_token='fixture-only',expires_in=3600)
    def access(self,token):return dict(user_id=person,role='office',permissions={},email='test@example.invalid')
    def call(self,path,token,body,limit):
        assert path=='/rest/v1/rpc/custom_u_reports_184' and token=='fixture-only'
        if self.revoked:return '{"error":"ACCESS_DENIED"}'
        p=body['payload']
        if p['op']=='list':return json.dumps(dict(manager=False,reports=[fixture(3)],definitions=defs,now=today.isoformat()))
        if p['op']=='get':return json.dumps(sample())
        if p['op']=='save':return '{"ok":true}'
        return '{"error":"VERSION_CONFLICT"}'

def test_routes():
    origin='https://example.invalid'
    api='/api/hr/reports'
    provider=Provider()
    app=create_app(provider,origin,digest='',crm_enabled=True,enforce_devices=False)
    c=app.test_client()
    def get(path):return c.get(path,base_url=origin)
    def post(path,p):return c.post(path,base_url=origin,headers={'Origin':origin},json=p)
    assert get(api).status_code==401
    assert get(api+'/'+ident+'/pdf').status_code==401
    assert b'report-reminders.js' in get('/hr/reports').data
    assert get('/staff-reports.js').status_code==200
    assert get('/workspace-assets/report-reminders.js').status_code==200
    assert post('/api/login',{'email':'test@example.invalid','password':'fictional only'}).status_code==200
    s=get(api)
    assert s.status_code==200 and s.cache_control.no_store
    assert s.json['scores'][0]['total']==90.5
    assert get(api+'/'+ident).json['report']['status']=='On time'
    assert post(api,dict(op='save',fields={'flag':'*'*5000})).json=={'ok':True}
    assert post(api,dict(op='improper')).status_code==400
    assert post(api,dict(op='return')).status_code==409
    pdf=get(api+'/'+ident+'/pdf')
    assert pdf.status_code==200 and pdf.data.startswith(b'%PDF') and pdf.cache_control.no_store
    provider.revoked=True
    assert get(api+'/'+ident+'/pdf').status_code==403
    assert get(api).status_code==403

if __name__=='__main__':
    test_score()
    test_routes()
    print('PASS quarterly weights and cutoffs, inactive periods, pooled evidence, authenticated routes, PDF and revocation.')
