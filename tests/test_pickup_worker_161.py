"""No-send pickup dispatch tests."""
import os, pathlib, sys
from types import SimpleNamespace
from unittest.mock import patch

HERE=pathlib.Path(__file__).resolve()
if (HERE.parent/'pickup_worker.py').exists():
    sys.path[:0]=[str(HERE.parent),str(HERE.parent.parent/'original')]
    # Local fixtures avoid importing the rest of the app.
    from types import ModuleType
    workspace=ModuleType('workspace_codec')
    workspace.parse=lambda value:value
    sys.modules['workspace_codec']=workspace
else:
    sys.path.insert(0,str(HERE.parents[1]/'production_history'))
from pickup_worker import Runner,make_email

class FakeTransport:
    def __init__(self):self.messages=[]
    def _post(self,body,key,timeout):
        self.messages.append((body,key)); return 'accepted','fake',None

class TestRunner(Runner):
    def __init__(self,config,transport):
        super().__init__(None,config,transport);self.verbs=[];self.eligible=False
    def call(self,command):
        self.verbs.append(command)
        if command['op']=='claim': return {'delivery':dict(claim_id='16100000-0000-4000-8000-000000000001',job_number='CU-TEST',recipient='buyer@example.test',note='',first=True)}
        if command['op']=='check':return {'allowed':self.eligible}
        return {'settled':True}

config=SimpleNamespace(sender='Custom U <documents@updates.custom-u.com>',reply_to='example@custom-u.com',test_mode=False,ready=True)
t=FakeTransport();r=TestRunner(config,t)
with patch.dict(os.environ,{'CUSTOMU_PICKUP_LIVE_ENABLED':'0'}):
    assert r.run()=={'enabled':False,'attempts':0} and not r.verbs
with patch.dict(os.environ,{'CUSTOMU_PICKUP_LIVE_ENABLED':'1'}):
    assert r.run(1)['attempts']==0 and not t.messages
    r.eligible=True
    assert r.run(1)['attempts']==1 and len(t.messages)==1
assert t.messages[0][0]['subject']=='Ready for pickup: CU-TEST'
assert 'Please reply to arrange a pickup time.' in t.messages[0][0]['text']
assert t.messages[0][0]['to']==['buyer@example.test']
assert make_email(dict(job_number='CU-TEST',recipient='buyer@example.test',note='Front desk',first=False),config)['subject']=='Pickup reminder: CU-TEST'
print('PASS: separate worker disabled by default, collection recheck, both forms of copy, and fake transport only.')
