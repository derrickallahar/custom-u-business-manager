"""Local Flask sessions against the existing HR RPC on an in-memory PostgreSQL fixture."""
import json
import os
from pathlib import Path
import subprocess
import unittest
from uuid import uuid4
from production_app import create_app

ROOT=Path(__file__).resolve().parents[1]
ORIGIN='https://weekly-fixture.example.invalid'
RANGE='?from=2026-12-07&to=2026-12-13'

class Fixture:
    def __init__(self,process):
        self.process=process
        self.people=self.read()
        self.now='2026-12-13T16:00:00-05:00'
    def read(self):
        for line in self.process.stdout:
            if line.startswith('WEEKLY_RESULT '):
                data=json.loads(line.removeprefix('WEEKLY_RESULT '))
                if 'fixture_error' in data: raise AssertionError(data)
                return data
        raise RuntimeError('The local HR database did not return a fixture result.')
    def login(self,email,password):
        user=email.partition('@')[0]
        assert email.endswith('@example.invalid') and password=='local-test-only' and user in self.people
        return {'access_token':user,'expires_in':3600}
    def access(self,token):
        return {'user_id':self.people[token],'role':'admin' if token=='admin' else 'office','email':token+'@example.invalid','permissions':{}}
    def call(self,path,token,body,limit=0):
        assert path=='/rest/v1/rpc/custom_u_hr_115',path
        self.process.stdin.write(json.dumps(dict(user=token,p=body['payload'],now=self.now))+'\n')
        self.process.stdin.flush()
        return json.dumps(self.read()).encode()

class WeeklyHostedShapeTest(unittest.TestCase):
    def test_weekly_read_only_and_audited_admin_tools(self):
        with subprocess.Popen(['node','tests/weekly_timeclock_db.mjs'],cwd=ROOT,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as child:
            try:
                f=Fixture(child)
                app=create_app(f,ORIGIN,'',True,enforce_devices=False)
                def sign_in(role):
                    session=app.test_client()
                    result=session.post('/api/login',json={'email':role+'@example.invalid','password':'local-test-only'},headers={'Origin':ORIGIN},base_url=ORIGIN)
                    self.assertEqual(result.status_code,200,result.get_json())
                    return session
                a,b,admin=(sign_in(role) for role in ('alice','ben','admin'))
                def post(client,op,status=200,**p):
                    r=client.post('/api/hr/action',json={'op':op,'request_id':str(uuid4()),**p},headers={'Origin':ORIGIN},base_url=ORIGIN)
                    self.assertEqual(r.status_code,status,r.get_json())
                    return r.get_json()
                def view(client):
                    r=client.get('/api/hr'+RANGE,base_url=ORIGIN)
                    self.assertEqual(r.status_code,200,r.get_json())
                    return r.get_json()
                def clock(client,date,start,finish):
                    f.now=f'{date}T{start}:00-05:00';post(client,'clock_in')
                    f.now=f'{date}T{finish}:00-05:00';return post(client,'clock_out')['data']
                first=clock(a,'2026-12-07','09:20','17:00')
                clock(b,'2026-12-07','09:09','16:49')
                f.now='2026-12-07T18:00:00-05:00'
                early=post(a,'early_request',day='2026-12-08',start='08:30',reason='Fictional approved schedule')['data']
                post(admin,'early_decide',id=early['id'],version=early['version'],decision='approved',note='Fixture schedule approved')
                changed=clock(a,'2026-12-08','08:45','17:00')
                self.assertIn('13:30:00',changed['data']['scheduled_start']) # 08:30 Nassau
                f.now='2026-12-13T16:00:00-05:00'
                av=view(a);bv=view(b)
                def summary(response):
                    return {w['employee_id']:(w['worked_minutes'],w['late_minutes']) for w in response['weekly_attendance']}
                self.assertEqual(summary(av),{f.people['alice']:(955,35)})
                self.assertEqual(summary(bv),{f.people['ben']:(460,9)})
                self.assertEqual(summary(view(admin)),{**summary(av),**summary(bv)})
                self.assertEqual(view(a),av) # Reloading the report writes nothing.
                add=dict(employee_id=f.people['alice'],start='2026-12-12T10:00',end='2026-12-12T12:00',reason='Confirmed Saturday shift')
                correct=dict(id=first['id'],version=first['version'],start='2026-12-07T09:10',end='2026-12-07T17:05',reason='Verified original clock entry')
                self.assertEqual(post(a,'shift_add',403,**add)['error'],'ACCESS_DENIED')
                self.assertEqual(post(a,'shift_correct',403,**correct)['error'],'ACCESS_DENIED')
                self.assertEqual(post(a,'weekly_attendance',409,minutes=0)['error'],'INVALID_OPERATION')
                self.assertEqual(b.get('/api/hr/audit/'+first['id'],base_url=ORIGIN).status_code,403)
                for op,p in [('shift_add',add),('shift_correct',correct)]:
                    self.assertEqual(post(admin,op,409,**dict(p,reason=''))['error'],'INVALID_HR_DATA')
                weekend=post(admin,'shift_add',**add)['data']
                fixed=post(admin,'shift_correct',**correct)['data']
                self.assertEqual(weekend['data']['intervals'],[])
                self.assertEqual(fixed['data']['intervals'],first['data']['intervals'])
                self.assertEqual(summary(view(a)),{f.people['alice']:(1090,25)})
                self.assertEqual(summary(view(b)),summary(bv))
                for row,reason in [(weekend,add['reason']),(fixed,correct['reason'])]:
                    r=admin.get('/api/hr/audit/'+row['id'],base_url=ORIGIN)
                    self.assertEqual(r.status_code,200,r.get_json())
                    history=r.get_json()['data']
                    self.assertEqual(history[-1]['actor_id'],f.people['admin'])
                    self.assertIn(reason,json.dumps(history[-1]))
                    if row==fixed:self.assertEqual(history[-1]['before_record']['data']['intervals'],first['data']['intervals'])
                newerview=view(a)
                self.assertEqual(av['lieu_balances'],newerview['lieu_balances'])
                self.assertEqual(app.test_client().get('/api/hr'+RANGE,base_url=ORIGIN).status_code,401)
                export=os.getenv('WEEKLY_TEST_FIXTURE')
                if export:Path(export).write_text(json.dumps({'admin':view(admin),'alice':newerview,'ben':view(b)}))
            finally:
                child.stdin.close()
                child.wait(timeout=20)

if __name__=='__main__':unittest.main()
