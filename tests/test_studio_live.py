"""Studio host harness. Uses only fictional fixtures, Flask and in-memory clients."""
import base64
import copy
import io
import json
from pathlib import Path
import sys
import unittest
import uuid
from unittest.mock import patch
from PIL import Image

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'production_history'))
from production_app import create_app
from quote_rules import normalize_quote
import studio_api

HOST='https://studio.example.invalid'
PRODUCT='18000000-0000-4000-8000-000000000013'
USERS={'owner':'18000000-0000-4000-8000-000000000001',
       'peer':'18000000-0000-4000-8000-000000000002',
       'viewer':'18000000-0000-4000-8000-000000000003'}
PROFILE={'name':'Fictional','quote_terms':'','default_deposit_percent':'45.00','default_vat_rate':'10.00','validity_days':30}


class Provider:
    def login(self,email,password):
        return {'access_token':email.split('@')[0],'expires_in':3600}

    def access(self,token):
        return dict(user_id=USERS[token],email=token+'@example.invalid',
                    role='admin' if token in ('owner','peer') else 'office',
                    permissions={'products.view':True,'customers.view':True})

    def call(self,path,token,body,limit=0):
        row=dict(id=PRODUCT,active=True,data=dict(name='Demo cup',unit_price='8.50',unit='Each',vat_rate='10.00'))
        op=body.get('payload',{}).get('op')
        if path.endswith('custom_u_product_groups_117') and op=='list':
            result=dict(data=[row],total=1)
        elif path.endswith('custom_u_products_106') and op=='get':
            result=dict(data=row,supplier={'cost':'INTERNAL_ONLY'})
        elif path.endswith('custom_u_quotes_097') and op=='profile':
            result=dict(data=dict(data=PROFILE))
        elif op=='status':
            result=dict(user_id=USERS[token])
        elif path.endswith('custom_u_my_training_reminders_180'):
            result=dict(user_id=USERS[token],pending=[])
        else:
            raise AssertionError('Unexpected RPC '+path)
        return json.dumps(result).encode()


def clients():
    app=create_app(Provider(),HOST,'',True,enforce_devices=False)
    people={'guest':app.test_client()}
    for user in USERS:
        client=people[user]=app.test_client()
        response=client.post('/api/login',base_url=HOST,headers={'Origin':HOST},
                             json=dict(email=user+'@example.invalid',password='fictional-password'))
        assert response.status_code==200
    return people


def doc():
    img=io.BytesIO()
    Image.new('RGB',(780,780),'green').save(img,format='JPEG')
    unit=dict(id=str(uuid.uuid4()),group=str(uuid.uuid4()),name='Demo',desc='Fictional product',
              finish='Engraving',placement='Centre',colour='Black',vat=1000,
              rates=[[1,1061],[50,955],[100,850]],photo='data:image/jpeg;base64,'+base64.b64encode(img.getvalue()).decode())
    return dict(client='Example',title='A sample catalogue',revision=str(uuid.uuid4()),intro='',items=[unit])


class StudioTests(unittest.TestCase):
    def setUp(self):
        self.clients=clients()
        self.doc=doc()
        self.pick=dict(version=1,revision=self.doc['revision'],lines=[{'id':self.doc['items'][0]['id'],'quantity':51}])

    def call(self,path,who='owner',body=None):
        client=self.clients[who]
        if body is None:
            return client.get('/studio'+path,base_url=HOST)
        return client.post('/studio'+path,json=body,base_url=HOST,headers={'Origin':HOST})

    def test_permissions(self):
        self.assertEqual(self.call('','guest').status_code,401)
        self.assertEqual(self.call('/review','guest').status_code,200)
        self.assertEqual(self.call('/status','viewer').status_code,403)
        self.assertEqual(self.call('/draft','viewer',{}).status_code,403)
        self.assertEqual(self.call('/share','viewer',{'doc':self.doc}).status_code,403)
        self.assertEqual(self.call('/share','guest',{'doc':self.doc}).status_code,401)
        self.assertEqual(self.clients['owner'].post('/studio/share',json={'doc':self.doc},base_url=HOST,headers={'Origin':'https://other.invalid'}).status_code,403)

    def test_guest_and_draft(self):
        link=self.call('/share',body={'doc':self.doc}).json
        key,secret=link['id'],link['secret']
        self.assertEqual(self.call('/status','peer').json,{'links':[]})
        self.assertEqual(self.call('/revoke','peer',{'id':key}).status_code,404)
        self.assertEqual(self.call('/review/open','guest',{'secret':key}).status_code,404)
        self.assertEqual(self.call('/review/open','guest',{'secret':secret}).json,self.doc)
        choose=lambda p:self.call('/review/choose','guest',dict(secret=secret,selection=p))
        for invalid in [dict(self.pick,revision=str(uuid.uuid4())),dict(self.pick,price=0),
                        dict(self.pick,lines=[dict(self.pick['lines'][0],quantity=False)]),
                        dict(self.pick,lines=[dict(self.pick['lines'][0],quantity=10001)])]:
            self.assertEqual(choose(invalid).status_code,400)
        self.assertTrue(choose(self.pick).json['recorded'])
        self.assertTrue(choose(self.pick).json['recorded'])
        info=self.call('/status').json['links'][0]
        self.assertEqual(info['views'],1)
        self.assertEqual(info['responses'],1)
        self.assertNotIn('secret',info)
        self.assertEqual(self.call('/response','peer',{'id':key}).status_code,404)
        self.assertEqual(self.call('/response',body={'id':key}).json['selection'],self.pick)
        draft=self.call('/draft',body={'id':key,'selection':self.pick}).json['id']
        self.assertEqual(self.call('/draft/'+draft,'peer').status_code,404)
        d=self.call('/draft/'+draft).json
        self.assertEqual(d['lines'][0]['unit_price'],'9.55')
        self.assertEqual(d['lines'][0]['placement'],'Centre')
        self.assertEqual(d['total_cents'],53576)
        check=normalize_quote(dict(title=d['title'],currency='BSD',deposit_percent='50',notes='',terms='',
                              quote_date='2031-01-01',valid_until='2031-02-01',lines=d['lines']))
        self.assertEqual(check['total_cents'],d['total_cents'])
        self.assertEqual(self.call('/draft',body={'doc':self.doc,'selection':self.pick}).json['id'],draft)
        changed=copy.deepcopy(self.pick);changed['lines'][0]['quantity']=100
        self.assertTrue(choose(changed).json['recorded'])
        self.assertEqual(self.call('/draft',body={'id':key,'selection':self.pick}).status_code,409)
        self.assertTrue(self.call('/revoke',body={'id':key}).json['revoked'])
        self.assertEqual(choose(changed).status_code,404)

    def test_expiry(self):
        with patch('studio_api.TTL',-1):
            link=self.call('/share',body={'doc':self.doc}).json
            draft=self.call('/draft',body={'doc':self.doc,'selection':self.pick}).json['id']
        self.assertEqual(self.call('/review/open','guest',{'secret':link['secret']}).status_code,404)
        self.assertEqual(self.call('/draft/'+draft).status_code,404)

    def test_exclusions(self):
        for field in ['supplier','private_notes']:
            extra=copy.deepcopy(self.doc)
            extra['items'][0][field]='do not share'
            self.assertEqual(self.call('/share',body={'doc':extra}).status_code,400)
        self.doc['items'][0]['rates'][0][1]=0
        self.assertEqual(self.call('/share',body={'doc':self.doc}).status_code,400)


def fixture():
    people=clients()
    for line in sys.stdin:
        q=json.loads(line)
        args=dict(method=q['method'],base_url=HOST)
        if q['method']=='POST':args.update(json=q['body'],headers={'Origin':HOST})
        response=people[q['user']].open(q['path'],**args)
        print(json.dumps(dict(status=response.status_code,contentType=response.content_type,
                              csp=response.headers.get('Content-Security-Policy'),
                              data=base64.b64encode(response.data).decode())),flush=True)

if __name__=='__main__':
    if 'browser' in sys.argv:fixture()
    else:unittest.main()
