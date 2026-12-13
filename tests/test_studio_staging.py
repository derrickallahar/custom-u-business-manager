"""Real staging HTTP handlers, ephemeral fixtures, no database or external calls."""
import base64
import http.client
import json
import os
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cloud_server import PilotServer, COOKIE
from staff_auth import PERMISSION_KEYS

FLAGS = {'CUSTOMU_STAGING_ONLY': 'YES_FICTIONAL_ONLY', 'CUSTOMU_ENABLE_CLOUD': 'RUN_FICTIONAL_PILOT'}


class Store:
    def session(self, token):
        if token in ('fictional-admin', 'fictional-other', 'fictional-office'):
            return dict(id={'fictional-admin': 1,'fictional-other':2,'fictional-office':3}[token],
                        email='test@example.invalid',full_name='TEST Operator',
                        role='office' if token=='fictional-office' else 'admin',
                        permissions={p:True for p in PERMISSION_KEYS})

    def products(self):
        return [dict(name='TEST Mug', base_cents=850, id=1, methods_json='[]')]

    def dashboard(self):
        return dict.fromkeys(('customers','products','jobs','catalogs','quotes','invoices','invoice_cents','open_cents'),0)

    def __getattr__(self, name):
        if name in ('customers','products','catalogs','quotes','jobs','invoices','staff','private_files','audit'):
            return lambda: []
        raise AttributeError(name)


def start(enabled=True):
    with patch.dict(os.environ, FLAGS if enabled else dict.fromkeys(FLAGS,'')):
        s=PilotServer(('127.0.0.1',0),Store(),'https://127.0.0.1',os.urandom(32))
    s.public_host='%s:%d'%s.server_address
    s.public_origin='http://'+s.public_host
    return s


def identity(i):
    return '00000000-0000-0000-0000-%012d'%i


class StudioChecks(unittest.TestCase):
    def setUp(self):
        self.server=start()
        self.worker=threading.Thread(target=self.server.serve_forever,daemon=True)
        self.worker.start()
        self.csrf=self.call('/api/session')[1]['csrf']
        self.row=dict(id=identity(1),group=identity(1),name='Test cup',desc='Test',finish='UV print',
                      colour='Blue',placement='Front',rates=[[1,201],[50,150],[100,125]],vat=1000,
                      photo='data:image/jpeg;base64,'+base64.b64encode(bytes.fromhex('ffd8ff00ffd9')).decode())
        self.doc=dict(client='Test',title='Demo',intro='',revision=identity(0),items=[self.row])
        self.pick=dict(version=1,revision=identity(0),lines=[dict(id=identity(1),quantity=25)])

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.worker.join()

    def call(self,path,body=None,token='fictional-admin',csrf=None):
        c=http.client.HTTPConnection(*self.server.server_address)
        headers={'Origin':self.server.public_origin,'Cookie':COOKIE+'='+token}
        if body is not None:
            headers.update({'Content-Type':'application/json','X-CustomU-CSRF':self.csrf if csrf is None else csrf})
        try:
            c.request('GET' if body is None else 'POST',path,None if body is None else json.dumps(body),headers)
            r=c.getresponse()
            data=r.read()
            return r.status,json.loads(data) if 'application/json' in r.getheader('Content-Type') else data
        finally:
            c.close()

    def test_gate(self):
        self.assertIn(b'Mockup Studio',self.call('/studio')[1])
        self.assertEqual(self.call('/studio',token='')[0],401)
        self.assertEqual(self.call('/studio/status',token='fictional-office')[0],403)
        self.assertEqual(self.call('/studio/share',{'doc':self.doc},csrf='no')[0],403)
        self.assertEqual(self.call('/studio/review',token='')[0],200)
        self.assertEqual(self.call('/studio/review/open',{'secret':'missing'},'')[0],404)
        self.assertEqual(self.call('/studio/share',{'doc':{**self.doc,'supplier':'test'}})[0],400)
        self.server.studio=None
        self.assertEqual(self.call('/studio')[0],404)
        self.assertEqual(self.call('/studio/review',token='')[0],401)
        self.assertNotIn('studio_staging',self.call('/healthz')[1])

    def test_link(self):
        status,link=self.call('/studio/share',{'doc':self.doc})
        self.assertEqual(status,200)
        self.assertEqual(self.call('/studio/status',token='fictional-other')[1]['links'],[])
        shared={'secret':link['secret']}
        self.assertEqual(self.call('/studio/review/open',shared,'')[1],self.doc)
        reply={**shared,'selection':self.pick}
        self.assertEqual(self.call('/studio/review/choose',reply,'')[0],200)
        self.assertEqual(self.call('/studio/review/choose',reply,'')[0],200)
        record=self.call('/studio/status')[1]['links'][0]
        self.assertEqual((record['views'],record['responses'],record['latest']),(1,1,self.pick))
        self.assertNotIn('secret',record)
        self.assertEqual(self.call('/studio/revoke',{'id':link['id']})[0],200)
        self.assertEqual(self.call('/studio/review/open',shared,'')[0],404)
        link=self.call('/studio/share',{'doc':self.doc})[1]
        self.server.studio.links[link['id']]['until']=0
        self.assertEqual(self.call('/studio/review/open',{'secret':link['secret']},'')[0],404)

    def test_unknown_ids_quantities_prices_and_revisions(self):
        self.doc['items'].append({**self.row,'id':identity(2),'colour':'Green'})
        for lines in ([],[{'id':identity(3),'quantity':1}],
                      [dict(id=identity(1),quantity=2,price=1)],
                      [dict(id=identity(n),quantity=1) for n in (1,2)],
                      *[[dict(id=identity(1),quantity=q)] for q in (-1,0,True,1.5,10001)]):
            self.assertEqual(self.call('/studio/draft',{'doc':self.doc,'selection':{**self.pick,'lines':lines}})[0],400)
        self.assertEqual(self.call('/studio/draft',{'doc':self.doc,'selection':{**self.pick,'revision':identity(9)}})[0],400)

    def test_draft_isolated_rounded_and_idempotent(self):
        for qty,rate in [(25,201),(49,201),(50,150),(99,150),(100,125)]:
            self.pick['lines'][0]['quantity']=qty
            body={'doc':self.doc,'selection':self.pick}
            status,q=self.call('/studio/draft',body)
            self.assertEqual(status,200)
            self.assertEqual(q['total_cents'],qty*rate+(qty*rate+5)//10)
            self.assertEqual(q,self.call('/studio/draft',body)[1])
        self.assertEqual(len(self.call('/studio/drafts')[1]['data']),5)
        self.assertEqual(self.call('/studio/drafts',token='fictional-other')[1]['data'],[])
        self.assertEqual(self.call('/api/quotes')[1]['data'],[])


if __name__=='__main__':
    if sys.argv[1:]==['serve']:
        server=start()
        print(server.public_origin,flush=True)
        server.serve_forever()
    else:
        unittest.main()
