"""Gateway permissions and HR backup validation with synthetic data only."""
import json
from pathlib import Path
import sys
import unittest
from uuid import uuid4

from flask import Flask, jsonify
ROOT=Path(__file__).resolve().parents[2]/'production_history'
sys.path.insert(0,str(ROOT))
from hr_api import install
from hr_rules import check_record,lieu_balances

class Failure(Exception):
    def __init__(self,code,status=500):
        self.code=code
        self.status=status

class GatewayTest(unittest.TestCase):
    def setUp(self):
        app=Flask(__name__)
        self.user={'user_id':str(uuid4()),'role':'admin'}
        self.employee=str(uuid4())
        self.calls=[]
        self.result={'data':{'id':str(uuid4())}}
        self.after=None
        install(app,self,lambda:({'token':'synthetic'},self.user),True,ROOT,Failure)
        app.register_error_handler(Failure,lambda err:(jsonify(error=err.code),err.status))
        self.client=app.test_client()
        self.alerts=[]
        app.extensions['admin_alert_kick']=lambda *args:self.alerts.append(args)

    def call(self,path,token,body,limit):
        self.calls.append((path,body['payload']))
        return json.dumps(self.result).encode()

    def access(self,token):
        return self.after or self.user

    def ledger(self):
        return self.client.get('/api/hr/lieu',query_string={'employee':self.employee,'day':'2026-12-11'})

    def post(self,op):
        return self.client.post('/api/hr/action',json={'op':op,'employee_id':self.employee,
            'day':'2026-12-11','reason':'Test','request_id':str(uuid4()),'lieu_minutes':60})

    def test_staff_blocked_before_rpc(self):
        self.user['role']='office'
        self.assertEqual(self.ledger().status_code,403)
        for op in ['earn_lieu','use_lieu','cancel_lieu']:
            self.assertEqual(self.post(op).status_code,403)
        self.assertEqual(self.calls,[])

    def test_only_lieu_requests_use_new_route(self):
        self.assertEqual(self.ledger().status_code,200)
        self.assertEqual(self.calls[-1][1],{'op':'lieu_month','employee_id':self.employee,'day':'2026-12-11'})
        self.assertEqual(self.post('lieu_month').status_code,400)
        for op in ['earn_lieu','use_lieu','cancel_lieu']:
            self.assertEqual(self.post(op).status_code,200)
        self.assertEqual({call[0] for call in self.calls},{'/rest/v1/rpc/custom_u_record_lieu_173'})
        self.assertEqual(self.post('lieu_decide').status_code,200)
        self.assertEqual(self.calls[-1][0],'/rest/v1/rpc/custom_u_hr_115')
        self.assertEqual(self.alerts,[])
        self.result={'error':'LIEU_PERIOD_LOCKED'}
        self.assertEqual(self.post('use_lieu').status_code,409)
        self.result={'data':{}}
        self.after={**self.user,'role':'office'}
        self.assertEqual(self.ledger().status_code,403)

    def test_admin_time_off_override_endpoint(self):
        self.user['role']='office'
        self.assertEqual(self.post('leave_override').status_code,403)
        self.assertEqual(self.calls,[])
        self.user['role']='admin'
        self.assertEqual(self.post('leave_override').status_code,200)
        self.assertEqual(self.calls[-1][0],'/rest/v1/rpc/custom_u_admin_time_off_override')
        self.assertEqual(self.alerts,[])
        self.assertEqual(self.post('leave_decide').status_code,200)
        self.assertEqual(self.calls[-1][0],'/rest/v1/rpc/custom_u_hr_115')
        self.after={**self.user,'role':'office'}
        self.assertEqual(self.post('leave_override').status_code,403)

    def test_backup_and_balance(self):
        stamp='2026-12-11T16:00:00-05:00'
        data={'status':'approved','decided_at':stamp,'decided_by':self.user['user_id'],
              'source':'admin_lieu_173','reason':'Test','lieu_minutes':125,'day':'2026-12-10'}
        credit={'id':str(uuid4()),'employee_id':self.employee,'kind':'lieu_credit',
                'version':1,'created_at':stamp,'updated_at':stamp,'data':data}
        used={**credit,'kind':'leave','id':str(uuid4()),'data':{**data,'leave_type':'Time in lieu',
               'lieu_minutes':65,'start_date':'2026-12-11','end_date':'2026-12-11'}}
        del used['data']['day']
        check_record(credit)
        check_record(used)
        self.assertEqual(lieu_balances([credit,used])[0]['available_minutes'],60)
        cancelled={**credit,'version':2,'data':{**data,'status':'cancelled','decision_note':'Test reversal'}}
        check_record(cancelled)
        self.assertEqual(lieu_balances([cancelled])[0]['available_minutes'],0)
        for minutes in [False,'10',0,-3,961]:
            with self.assertRaises(ValueError):
                check_record({**credit,'data':{**data,'lieu_minutes':minutes}})

if __name__=='__main__':
    unittest.main()
