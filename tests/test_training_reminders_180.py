"""Employee digest tests using an in-memory transport and fixture provider only."""
from pathlib import Path
from types import SimpleNamespace
import hmac
import json
import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'production_history'))
from production_app import create_app
from training_reminders import ORIGIN, Runner, start

USER='18000000-0000-4000-8000-000000000001'
HOST='https://training.example.invalid'
CONFIG=SimpleNamespace(secret='ab'*32, test_mode=False,ready=True,sender='Team <mail@example.invalid>')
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
    def login(self,email,password):
        return {'access_token':'fake-session','expires_in':3600}
    def access(self,token):
        return dict(user_id=USER,email='learner@example.invalid',role='office')
    def call(self,path,token,body,limit=0):
        if path=='/rest/v1/rpc/custom_u_my_training_reminders_180':
            assert token=='fake-session' and body=={}
            return json.dumps({'user_id':USER if self.allow else 'other','pending':[]}).encode()
        assert path=='/rest/v1/rpc/custom_u_training_mail_worker_180' and token is None
        packet=body['payload']
        assert packet['signature']==hmac.digest(bytes.fromhex(CONFIG.secret),('training180\n'+packet['message']).encode(),'sha256').hex()
        cmd=json.loads(packet['message'])
        self.calls.append(cmd)
        if cmd['op']=='claim':
            response={'ready':len(self.calls)==1}
        elif cmd['op']=='attempt':
            response={'ready':self.allow,'count':4,'email':'learner@example.invalid','today':'2031-02-10',
                      'dates':[{'count':2,'due':'2031-02-12'},{'count':1,'due':'2031-02-10'},{'count':1,'due':None}]}
        else:
            response={'settled':True}
        return json.dumps(response).encode()

class TrainingReminders(unittest.TestCase):
    def setUp(self):
        self.fixture=Fixture()
        self.runner=Runner(self.fixture,CONFIG,self.fixture)
    @patch('training_reminders.time.sleep')
    def test_dispatch(self,_):
        self.runner.run()
        self.assertEqual(len(self.fixture.sent),1)
        ident,_,to,subject,text=self.fixture.sent[0]
        self.assertEqual(to,'learner@example.invalid')
        self.assertIn('4 training modules',subject)
        self.assertIn('2 modules due Wednesday, February 12, 2031',text)
        self.assertIn('1 module due today',text)
        self.assertIn('1 module with no deadline',text)
        self.assertIn(ORIGIN+'/hr/training',text)
        self.assertEqual([x['op'] for x in self.fixture.calls],['claim','attempt','settle','claim'])
        self.assertTrue(all(x['id']==ident for x in self.fixture.calls[:3]))
        self.assertEqual(self.fixture.calls[2]['state'],'accepted')
    @patch('training_reminders.time.sleep')
    def test_uncertain(self,_):
        self.fixture.error=True
        self.runner.run()
        self.assertEqual(self.fixture.calls[2]['state'],'uncertain')
        self.assertEqual(len(self.fixture.sent),1)
    def test_completion_recheck(self):
        self.fixture.allow=False
        self.runner.run()
        self.assertFalse(self.fixture.sent)
    def test_testmode(self):
        with patch.object(CONFIG,'test_mode',True):
            self.runner.run()
        self.assertFalse(self.fixture.calls)
    @patch('training_reminders.Thread')
    @patch('training_reminders.Settings',return_value=CONFIG)
    def test_no_staging(self,settings,thread):
        app=SimpleNamespace(config={'CUSTOMU_PUBLIC_ORIGIN':HOST},extensions={'email_transport':self.fixture})
        with patch.dict(os.environ,{'CUSTOMU_PRODUCTION_ORIGIN':ORIGIN,'CUSTOMU_TRAINING_REMINDERS':'1'}):
            start(app,self.fixture,True)
            thread.assert_not_called()
            app.config['CUSTOMU_PUBLIC_ORIGIN']=ORIGIN
            start(app,self.fixture,True)
            thread.return_value.start.assert_called_once()
    def test_private_page(self):
        app=create_app(self.fixture,HOST,'',True,enforce_devices=False)
        c=app.test_client()
        def get(path):return c.get(path,base_url=HOST)
        self.assertIn(b'training-reminders.js',get('/hr/training').data)
        self.assertIn(b'training-reminder',get('/workspace-assets/training-reminders.js').data)
        self.assertEqual(get('/api/training/reminders').status_code,401)
        self.assertEqual(c.post('/api/login',json={'email':'learner@example.invalid','password':'fictional-example'},base_url=HOST,headers={'Origin':HOST}).status_code,200)
        result=get('/api/training/reminders')
        self.assertEqual(result.status_code,200)
        self.assertEqual(result.json['user_id'],USER)
        self.assertIn('no-store',result.headers['Cache-Control'])
        self.fixture.allow=False
        self.assertEqual(get('/api/training/reminders').status_code,403)

if __name__=='__main__':unittest.main()
