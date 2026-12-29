"""Scoring, print export and real application routes using local fixtures."""
from datetime import timedelta
from pathlib import Path
import json
import sys
from uuid import uuid4

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'production_history'))
from production_app import create_app
from staff_reporting import describe, local, score, report_pdf, MONTHLY_ACTIVITY_TEXT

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

def test_overlapping_periods():
    later=local('2027-04-12T11:00:00-04:00')
    monthly=dict(fixture(4,passed=8),cadence='monthly',starts='2027-01-01',ends='2027-01-31',
                 first_submitted_at='2027-01-29T17:00:00-05:00',due_at='2027-01-29T17:00:00-05:00',
                 half_until='2027-02-01T17:00:00-05:00')
    weekly=dict(fixture(1,late=30,passed=1),cadence='weekly')
    other=dict(weekly,employee_id=str(uuid4()))
    # Use each activity once but count both deadlines, even if the weekly
    # report for that employee happens to be listed before the monthly one.
    q,unrelated=score([weekly,monthly,other],defs,later)
    assert q['role_score']==80 and q['measures'][0]['eligible']==10
    assert q['due']==2 and q['on_time']==1 and q['late']==1 and q['report_points']==3.75
    assert q['total']==79.75 and q['reviewed']==q['expected']==2 and not q['provisional']
    assert unrelated['role_score']==10 and unrelated['due']==1
    q=score([monthly,weekly,fixture(6,passed=10)],defs,later)[0]
    assert q['role_score']==90 and q['measures'][0]['eligible']==20 and q['due']==3
    q=score([monthly,dict(weekly,state='draft',first_submitted_at=None)],defs,later)[0]
    assert q['role_score']==80 and q['missed']==1 and q['report_points']==2.5 and q['provisional']
    q=score([dict(monthly,state='submitted'),weekly],defs,later)[0]
    assert q['role_score'] is None and q['pending_review']==1 and q['provisional']
    q=score([dict(monthly,waived=True),weekly],defs,later)[0]
    assert q['role_score']==10 and q['due']==1 and q['expected']==1 and not q['provisional']
    # A week spanning New Year must not repeat either month's cases in Q1.
    december=dict(monthly,starts='2026-12-01',ends='2026-12-31',
                  first_submitted_at='2026-12-31T17:00:00-05:00',due_at='2026-12-31T17:00:00-05:00',
                  half_until='2027-01-04T17:00:00-05:00')
    crossing=fixture(0,passed=0)
    q4,q1=score([december,crossing],defs,later)
    assert q4['role_score']==80 and q1['role_score'] is None and q1['report_points']==5
    assert score([crossing,monthly],defs,later)[0]['role_score']==80
    q4,q1=score([december,crossing,monthly],defs,later)
    assert q4['due']==1 and q1['due']==2 and q1['measures'][0]['eligible']==10

def test_activity_text():
    sql=next((root/'supabase/migrations').glob('*report_metrics_184.sql')).read_text()
    assert len(MONTHLY_ACTIVITY_TEXT)==6
    for text,replacement in MONTHLY_ACTIVITY_TEXT.items():
        assert text in sql and 'month' in replacement
        key='hint' if text.endswith('.') else 'label'
        for cadence,expected in [('weekly',text),('monthly',replacement)]:
            item={key:text,'value':text}
            row=dict(fixture(),cadence=cadence,metrics={'groups':[{'items':[item]}]},fields={'decision':text})
            describe(row,today)
            assert item[key]==expected and item['value']==row['decision']==text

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
    cadence=None
    def login(self,*args):return dict(access_token='fixture-only',expires_in=3600)
    def access(self,token):return dict(user_id=person,role='office',permissions={},email='test@example.invalid')
    def call(self,path,token,body,limit):
        assert path=='/rest/v1/rpc/custom_u_reports_184' and token=='fixture-only'
        if self.revoked:return '{"error":"ACCESS_DENIED"}'
        p=body['payload']
        if p['op']=='list':return json.dumps(dict(manager=False,reports=[fixture(3)],definitions=defs,now=today.isoformat()))
        if p['op']=='get':
            data=sample()
            if self.cadence:
                data['report'].update(cadence=self.cadence, starts='2027-01-01',ends='2027-01-31')
            return json.dumps(data)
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
    assert 'Custom-U-weekly-' in pdf.headers['Content-Disposition']
    provider.cadence='monthly'
    pdf=get(api+'/'+ident+'/pdf')
    assert 'Custom-U-monthly-2027-01-01-v2.pdf' in pdf.headers['Content-Disposition']
    assert b'/Title (Monthly staff report)' in pdf.data
    provider.revoked=True
    assert get(api+'/'+ident+'/pdf').status_code==403
    assert get(api).status_code==403

if __name__=='__main__':
    test_score()
    test_overlapping_periods()
    test_activity_text()
    test_routes()
    print('PASS quarterly weights and cutoffs, inactive periods, pooled evidence, authenticated routes, PDF and revocation.')
