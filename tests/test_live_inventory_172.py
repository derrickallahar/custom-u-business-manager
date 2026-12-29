import copy
import io
import json
import unittest
from pathlib import Path

from pypdf import PdfReader
from inventory_rules import validate_inventory
from inventory_labels import render
from production_app import create_app

ORIGIN='https://inventory.example.invalid'
FIXTURE=json.loads(Path('/tmp/live_inventory172_fixture.json').read_text())
ITEM=FIXTURE['item']

class Provider:
    def __init__(self):
        self.me={'user_id':'fixture','email':'stock@example.invalid','role':'admin','permissions':{}}
        self.calls=[]
    def login(self,*args):return {'access_token':'inventory-fixture','expires_in':3600}
    def access(self,*args):return self.me
    def call(self,path,token,body,limit=0):
        self.calls.append((path,body))
        if path.endswith('custom_u_stocktake_188'):
            return b'{"data":[],"total":0,"page":1,"uncounted":0}'
        assert path.endswith('custom_u_inventory_122')
        payload=body['payload']
        if payload['op']=='list':return b'{"data":[],"total":0,"page":1}'
        return json.dumps({'data':ITEM,'movement':FIXTURE['inventory']['movements'][0]}).encode()

class LiveInventory(unittest.TestCase):
    def setUp(self):
        self.provider=Provider()
        self.client=create_app(self.provider,ORIGIN,'',True,enforce_devices=False).test_client()
        result=self.post('/api/login',{'email':'stock@example.invalid','password':'synthetic'})
        self.assertEqual(result.status_code,200,result.data)

    def get(self,path):return self.client.get(path,base_url=ORIGIN)
    def post(self,path,data,origin=ORIGIN):
        return self.client.post(path,json=data,headers={'Origin':origin},base_url=ORIGIN)
    def grant(self,*keys):
        self.provider.me.update(role='office',permissions={k:True for k in keys})

    def test_inventory_pages_shell_and_default_lookup(self):
        for path in ['/inventory','/inventory/new','/inventory/'+ITEM['id']]:
            response=self.get(path)
            self.assertEqual(response.status_code,200)
            self.assertRegex(response.data,rb'/workspace-assets/workspace-shell[.]js[?]v=[0-9]+')
            self.assertIn(b'/stock-catalogue.js?v=188', response.data)
            self.assertIn(b'/inventory.js?v=stock-191', response.data)
            self.assertIn(b'/stock-colours.js?v=191', response.data)
            self.assertIn(b'/colour-wheel.js?v=191', response.data)
            self.assertIn(b'/barcode-input.js?v=189',response.data)
            self.assertIn(b'Scan barcode or search',response.data)
        self.assertIn(b"['Inventory','/inventory'",self.get('/workspace-assets/workspace-shell.js').data)
        self.assertEqual(self.get('/api/inventory?q='+ITEM['barcode']).status_code,200)
        self.assertEqual(self.provider.calls[-1][1]['payload'],
                         {'op':'list','mode':'test','q':ITEM['barcode'],'state':'active','page':'1'})

    def test_stocktake_routes(self):
        self.assertEqual(self.get('/stock-catalogue.js?v=188').status_code,200)
        self.assertEqual(self.get('/barcode-input.js?v=189').status_code,200)
        self.assertEqual(self.get('/api/inventory?mode=live&stocktake=1').json['uncounted'],0)
        self.assertEqual(self.get('/api/inventory/catalogue?mode=live').status_code,200)
        path='/api/inventory/stocktake'
        edit=dict(op='edit',mode='live',id=ITEM['id'],version=0,data=ITEM['data'],active=False,confirm=True)
        self.assertEqual(self.post(path,edit,origin='https://other.example.invalid').status_code,403)
        self.assertEqual(self.post(path,dict(edit,version=True)).status_code,400)
        self.assertEqual(self.post(path,dict(edit,confirm=False)).status_code,400)
        self.assertEqual(self.post(path,edit).status_code,200)
        self.grant('inventory.view','inventory.receive','inventory.issue')
        self.assertEqual(self.get('/api/inventory/catalogue?mode=live').status_code,403)
        self.assertEqual(self.post(path,edit).status_code,403)
        self.assertEqual(self.post('/api/inventory/labels.pdf',dict(mode='live',ids=[ITEM['id']]*2)).status_code,400)

    def test_inventory_access_and_explicit_stock_writes(self):
        move=FIXTURE['inventory']['movements'][0]['request']
        self.grant()
        self.assertEqual(self.get('/api/inventory').status_code,403)
        self.grant('inventory.view','inventory.receive')
        self.assertEqual(self.get('/api/inventory').status_code,200)
        count=len(self.provider.calls)
        self.assertEqual(self.post('/api/inventory/move',{**move,'confirm':False}).status_code,400)
        self.assertEqual(self.post('/api/inventory/move',move,origin='https://other.example.invalid').status_code,403)
        self.assertEqual(self.post('/api/inventory/move',{**move,'kind':'issue'}).status_code,403)
        self.assertEqual(self.post('/api/inventory/move',{**move,'kind':'count'}).status_code,403)
        self.assertEqual(len(self.provider.calls),count)
        self.assertEqual(self.post('/api/inventory/move',move).status_code,200)

    def test_inventory_labels_and_backup_ledger(self):
        response=self.get('/api/inventory/'+ITEM['id']+'/labels.pdf')
        self.assertEqual(response.status_code,200,response.data[:200])
        self.assertIn('attachment;',response.headers['Content-Disposition'])
        page=PdfReader(io.BytesIO(response.data)).pages[0]
        self.assertIn(ITEM['barcode'],page.extract_text())
        self.assertEqual(tuple(page.mediabox),(0,0,216,72))
        self.assertEqual(len(PdfReader(io.BytesIO(render(ITEM,21,'sheet'))).pages),2)
        self.assertEqual(validate_inventory(FIXTURE),FIXTURE['inventory'])
        broken=copy.deepcopy(FIXTURE);broken['inventory']['movements'].pop()
        with self.assertRaises(ValueError):validate_inventory(broken)

if __name__=='__main__':unittest.main()
