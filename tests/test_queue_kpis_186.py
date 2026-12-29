"""Exercise work clocks, report evidence and acknowledged quarter totals with fictional data."""
from pathlib import Path
from uuid import uuid4
import json
import sys
from flask import Flask

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'production_history'))
from queue_kpis import proof_due, queue_counts, rating
from staff_reporting import install, local, score

defs = json.loads(next((ROOT/'supabase/migrations').glob('*reporting_actions_184.sql')).read_text(encoding='utf8').split('$json$')[1])
employee, ident = str(uuid4()), str(uuid4())
row = dict(id=ident, employee_id=employee, lane='monthly', starts='2027-01-01', ends='2027-01-31',
           state='draft', waived=False, evidence={}, due_at='2027-02-01T10:00:00-05:00',
           half_until='2027-02-02T10:00:00-05:00', first_submitted_at=None)
stamp='2027-02-04T12:00:00-05:00'
ready='2026-12-31T16:00:00-05:00'
due='2027-01-04T13:00:00-05:00'
pauses=[['2027-01-04T09:30:00-05:00','2027-01-04T10:30:00-05:00']]
case=dict(metric='proof', ref='EX-101', ready_at=ready, due_at=ready, complexity='simple',
          pauses=pauses, finished_at=due, met=None)
facts=dict(closures=['2027-01-01'],data=[case,dict(case,ref='EX-102',finished_at=None),
    dict(metric='priority',ref='EX-102',met=1,due_at=due),
    dict(metric='priority',ref='EX-103',met=0,due_at=due),
    dict(metric='notes',ref='EX-102',met=1,due_at=due),
    dict(metric='handoff',ref='EX-102',met=0,due_at=due),
    dict(metric='order_check',ref='EX-103',met=1,due_at=due),
    dict(metric='quality',ref='EX-102',met=None,due_at=due)])


def test_counts():
    assert proof_due(ready,'simple',['2027-01-01'],pauses=pauses)==due
    assert proof_due('2027-03-12T16:00:00-05:00','moderate')=='2027-03-15T16:00:00-04:00'
    assert proof_due('2027-03-12T16:00:00-05:00','complex')=='2027-03-16T16:00:00-04:00'
    assert not queue_counts(row,'2027-01-04T12:59:59-05:00',facts)
    result=queue_counts(row,stamp,facts)
    assert result['proof']['passed']==1 and result['proof']['eligible']==2
    assert result['proof']['exceptions'][0]['ref']=='EX-102'
    assert result['checks']['eligible']==0 and result['checks']['pending']==1
    assert result['queue']['passed']==1 and result['queue']['eligible']==2
    assert result['production']['passed']==0 and result['notes']['passed']==1
    other=queue_counts(dict(row,lane='weekly'),stamp,facts)
    assert list(other)==['checks'] and other['checks']['passed']==1
    assert queue_counts(dict(row,starts='2027-02-01',ends='2027-02-28'),stamp,facts)=={}


def test_quarter():
    evidence={m['key']:dict(passed=9,eligible=10) for m in defs['monthly']['measures']}
    approved=dict(row,state='acknowledged',evidence=evidence,first_submitted_at=row['due_at'])
    result=score([approved],defs,local(stamp))[0]
    assert result['total']==90.5 and result['provisional'] and result['rating'] is None
    assert score([row],defs,local(stamp))[0]['total'] is None
    later=local('2027-04-02T17:30:00-04:00')
    assert score([approved],defs,later)[0]['rating']=='Very good'
    assert score([dict(approved,first_submitted_at=row['half_until'])],defs,later)[0]['total']==88
    assert score([dict(approved,first_submitted_at=stamp)],defs,later)[0]['total']==85.5
    assert rating(74.99)=='Unsatisfactory' and rating(95)=='Outstanding'


def test_detail():
    class Fake:
        def access(self,token):
            return dict(user_id=employee,role='office',permissions={'jobs.view':True})
        def call(self,path,token,body,limit):
            if path.endswith('/custom_u_reports_184'):
                assert body['payload']=={'op':'get','id':ident}
                return json.dumps(dict(report=row,now=stamp))
            assert path.endswith('/custom_u_queue_184') and body['p']=={
                'op':'evidence','employee_id':employee,'is_test':False,'from':row['starts'],'through':row['ends']}
            return json.dumps(facts)
    provider=Fake()
    app=Flask(__name__)
    install(app,provider,lambda:({'token':'example'},provider.access(None)),True,ROOT,ValueError)
    response=app.test_client().get('/api/hr/reports/'+ident)
    assert response.status_code==200 and response.json['report']['queue_counts']['proof']['passed']==1


if __name__=='__main__':
    test_counts()
    test_quarter()
    test_detail()
    print('PASS production clock, evidence gateway, review and quarterly score')
