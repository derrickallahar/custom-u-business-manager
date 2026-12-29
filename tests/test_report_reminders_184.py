"""Local staff alerts. Uses a fictional transport and no network."""
from pathlib import Path
from types import SimpleNamespace
import hmac
import json
import os
import sys
import unittest
from unittest.mock import patch
from flask import Flask

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'production_history'))
from report_reminders import ORIGIN, Runner, start, reminder_text, install

USER='18400000-0000-4000-8000-000000000001'
HOST='https://staff.example.invalid'
CONFIG=SimpleNamespace(secret='ac'*32, test_mode=False,ready=True,sender='Team <mail@example.invalid>')


class Fixture:
    def __init__(self):
        self.sent=[]
        self.calls=[]
        self.allow=True
        self.error=False

    def internal_alert(self,ident,sender,to,subject,message):
        self.sent.append((ident,sender,to,subject,message))
        if self.error: raise TimeoutError()
        return 'accepted','provider-test',None

    def call(self,path,token,body,limit=0):
        if path=='/rest/v1/rpc/custom_u_my_report_alerts_184':
            assert token=='fake-session' and body=={}
            return json.dumps({'user_id':USER if self.allow else 'other','pending':[]}).encode()
        assert path=='/rest/v1/rpc/custom_u_report_mail_worker_184' and token is None
        packet=body['payload']
        assert packet['signature']==hmac.digest(bytes.fromhex(CONFIG.secret),('reports184\n'+packet['message']).encode(),'sha256').hex()
        cmd=json.loads(packet['message'])
        self.calls.append(cmd)
        if cmd['op']=='claim':
            response={'ready':len(self.calls)==1}
        elif cmd['op']=='attempt':
            response={'ready':self.allow,'event':'today','lane':'weekly','email':'worker@example.invalid',
                      'due_at':'2027-03-01T15:00:00Z','notes':'Internal-only data'}
        else:
            response={'settled':True}
        return json.dumps(response).encode()


class Reminders(unittest.TestCase):
    def setUp(self):
        self.fixture=Fixture()
        self.runner=Runner(self.fixture,CONFIG,self.fixture)

    @patch('report_reminders.time.sleep')
    def test_dispatch(self,_):
        self.runner.run()
        self.assertEqual(len(self.fixture.sent),1)
        ident,_,to,subject,text=self.fixture.sent[0]
        self.assertEqual(to,'worker@example.invalid')
        self.assertIn('weekly report is due today',subject)
        self.assertIn('Monday, March 1, 2027 at 10:00 AM',text)
        self.assertNotIn('Internal-only data',text)
        self.assertIn(ORIGIN+'/hr/reports',text)
        self.assertEqual([x['op'] for x in self.fixture.calls],['claim','attempt','settle','claim'])
        self.assertTrue(all(x['id']==ident for x in self.fixture.calls[:3]))
        self.assertEqual(self.fixture.calls[2]['state'],'accepted')
        for event,phrase in [('soon','due soon'),('late','overdue'),('escalation','Overdue staff')]:
            subject,text=reminder_text({'event':event,'lane':'monthly','due_at':'2027-06-02T16:00:00+00:00'})
            self.assertIn(phrase,subject)
            self.assertIn('12:00 PM Nassau',text)

    @patch('report_reminders.time.sleep')
    def test_uncertain(self,_):
        self.fixture.error=True
        self.runner.run()
        self.assertEqual(self.fixture.calls[2]['state'],'uncertain')
        self.assertEqual(len(self.fixture.sent),1)

    def test_monthly_close_of_business(self):
        for utc,expected in [('2026-12-31T22:00:00Z','Thursday, December 31, 2026'),
                             ('2027-05-31T21:00:00Z','Monday, May 31, 2027')]:
            subject,body=reminder_text({'event':'today','lane':'monthly','due_at':utc})
            self.assertIn('monthly report is due today',subject)
            self.assertIn(expected+' at 5:00 PM Nassau time',body)
            self.assertIn(ORIGIN+'/hr/reports',body)

    def test_recheck(self):
        self.fixture.allow=False
        self.runner.run()
        self.assertFalse(self.fixture.sent)

    def test_testmode(self):
        with patch.object(CONFIG,'test_mode',True):
            self.runner.run()
        self.assertFalse(self.fixture.calls)

    @patch('report_reminders.Thread')
    @patch('report_reminders.Settings',return_value=CONFIG)
    def test_no_staging(self,settings,thread):
        app=SimpleNamespace(config={'CUSTOMU_PUBLIC_ORIGIN':HOST},extensions={'email_transport':self.fixture})
        with patch.dict(os.environ,{'CUSTOMU_PRODUCTION_ORIGIN':ORIGIN,'CUSTOMU_REPORT_REMINDERS':'1'}):
            start(app,self.fixture,True)
            thread.assert_not_called()
            app.config['CUSTOMU_PUBLIC_ORIGIN']=ORIGIN
            start(app,self.fixture,True)
            thread.return_value.start.assert_called_once()

    def test_private_alerts(self):
        from werkzeug.exceptions import Forbidden
        app=Flask(__name__)
        session=lambda:({'token':'fake-session'},{'user_id':USER})
        install(app,self.fixture,session,True,None,lambda code,status:Forbidden())
        client=app.test_client()
        path='/api/hr/report-alerts'
        result=client.get(path)
        self.assertEqual(result.status_code,200)
        self.assertEqual(result.json['user_id'],USER)
        self.assertIn('no-store',result.headers['Cache-Control'])
        self.fixture.allow=False
        self.assertEqual(client.get(path).status_code,403)

if __name__=='__main__':unittest.main()
