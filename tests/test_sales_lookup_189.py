"""Read-only integration for a scanner at the real Flask permission boundary."""
import copy
import json
import unittest
import uuid
from production_app import create_app

ORIGIN = 'https://inventory.example.invalid'
CODE = 'CU-S-10000234'
PACKAGE = '0036000291452'
PRODUCT = str(uuid.uuid4())
CUP = dict(id=str(uuid.uuid4()), barcode=CODE, is_test=False, aliases=[PACKAGE, 'Box-5+6'],
           active=True, uncounted=True, quantity=None, product_id=PRODUCT,
           data=dict(name='Sample cup', variant='Blue', unit='each', notes='private notes', location='Private shelf'))
URL = '/api/inventory/sales-scan'


class Provider:
    def __init__(self):
        self.me = dict(user_id='test', email='test@example.invalid', role='admin', permissions={})
        self.rows = [copy.deepcopy(CUP)]
        self.products = [dict(id=PRODUCT, active=True, data=dict(name='Sample cup', unit_price='150.00'))]
        self.calls = []
        self.next_user = None
        self.truncated = False

    def login(self, *_):
        return {'access_token': 'fictional', 'expires_in': 3600}

    def access(self, *_):
        return self.me

    def call(self, path, token, body, limit=0):
        p = body['payload']
        self.calls.append((path, p))
        assert p['op'] == 'list' and p['page'] == '1'
        if path.endswith('custom_u_stocktake_188'):
            assert p['state'] == 'all'
            rows = self.rows
        else:
            assert path.endswith('custom_u_products_106') and p['state'] == 'active'
            rows = self.products
        if self.next_user:
            self.me = self.next_user
        return json.dumps(dict(data=rows, total=len(rows) + int(self.truncated))).encode()


class SalesLookup(unittest.TestCase):
    def setUp(self):
        self.provider = Provider()
        self.client = create_app(self.provider, ORIGIN, '', True, enforce_devices=False).test_client()
        login = self.client.post('/api/login', json={'email': 'test@example.invalid', 'password': 'synthetic'},
                                 headers={'Origin': ORIGIN}, base_url=ORIGIN)
        self.assertEqual(login.status_code, 200)

    def scan(self, code=CODE, mode='live', document='quote', **kw):
        return self.client.get(URL, base_url=ORIGIN, query_string=dict(code=code, mode=mode, document=document, **kw))

    def test_only_exact_matches_and_public_fields(self):
        near = dict(CUP, barcode='CU-S-10000011', aliases=[PACKAGE+'0'], id=str(uuid.uuid4()))
        self.provider.rows.insert(0, near)
        for code in [CODE.lower(), PACKAGE, 'box-5+6']:
            result = self.scan(code)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.json['data'], dict(id=CUP['id'], name='Sample cup', variant='Blue',
                             unit='each', barcode=CODE, uncounted=True, matched_by='catalogue', product_id=PRODUCT))
            self.assertIn('no-store', result.headers['cache-control'])
        self.assertEqual(self.scan(PACKAGE[:-2]).status_code, 404)
        self.assertEqual(self.scan('Blue').status_code, 404)
        self.assertEqual(self.scan('Sample').status_code, 404)
        self.provider.rows.append(dict(CUP, id=str(uuid.uuid4())))
        self.assertEqual(self.scan().status_code, 404)
        self.assertEqual(self.scan('abc ').status_code, 400)
        self.assertEqual(self.scan('x'*121).status_code, 400)
        self.assertEqual(self.scan(q='extra').status_code, 400)
        self.assertEqual(self.scan(['box', CODE]).status_code, 400)
        self.assertEqual(self.scan(document='job').status_code, 400)
        self.assertEqual(self.scan(mode='production').status_code, 400)

    def test_manual_stock_requires_a_unique_match(self):
        self.provider.rows[0]['product_id'] = None
        self.provider.products[0]['data']['name'] = ' SAMPLE CUP '
        self.assertEqual(self.scan().json['data']['matched_by'], 'name')
        self.assertEqual(self.provider.calls[-1][1]['q'], 'Sample cup')
        self.provider.truncated = True
        self.assertIsNone(self.scan().json['data']['product_id'])
        self.provider.truncated = False
        self.provider.products.append(dict(self.provider.products[0], id=str(uuid.uuid4())))
        self.assertIsNone(self.scan().json['data']['product_id'])
        self.provider.products = [dict(id=PRODUCT, active=True, data=dict(name='Sample cup extra'))]
        self.assertIsNone(self.scan().json['data']['product_id'])
        self.provider.products = []
        self.assertIsNone(self.scan().json['data']['matched_by'])

    def test_archived_and_modes(self):
        test = CODE.replace('-S-', '-T-')
        self.assertEqual(self.scan(test).json['error'], 'WRONG_MODE')
        self.assertEqual(self.scan(test, 'test').json['error'], 'WRONG_MODE')
        self.assertEqual(self.scan(CODE, 'test', 'invoice').json['error'], 'WRONG_MODE')
        self.assertFalse(self.provider.calls)
        self.provider.rows[0].update(is_test=True, barcode=test)
        self.assertEqual(self.scan(PACKAGE).json['error'], 'WRONG_MODE')
        self.assertEqual(self.scan(test, 'test', 'invoice').status_code, 200)
        self.provider.rows[0]['active'] = False
        self.assertEqual(self.scan(PACKAGE, 'test', 'invoice').json['error'], 'ITEM_INACTIVE')

    def test_role_change_and_document_access(self):
        for doc, other in [('quote', 'invoice'), ('invoice', 'quote')]:
            base = ['inventory.view', 'products.view', doc+'s.view', doc+'s.create']
            for omit in base:
                self.provider.me.update(role='office', permissions={k: True for k in base if k != omit})
                self.assertEqual(self.scan(document=doc).status_code, 403)
            for action in ['create', 'edit']:
                keys = base[:-1] + [doc+'s.'+action]
                self.provider.me.update(role='office', permissions=dict.fromkeys(keys, True))
                self.assertEqual(self.scan(document=doc).status_code, 200)
                self.assertEqual(self.scan(document=other).status_code, 403)
        self.provider.next_user = dict(self.provider.me, user_id='other')
        self.assertEqual(self.scan(document='invoice').status_code, 403)
        self.provider.next_user = dict(self.provider.me, permissions={})
        self.assertEqual(self.scan(document='invoice').status_code, 403)

    def test_pages_and_scripts(self):
        for path in ['/quotes', '/invoices', '/inventory', '/']:
            page = self.client.get(path, base_url=ORIGIN)
            self.assertEqual(page.status_code, 200)
            self.assertIn(b'/barcode-input.js?v=189', page.data)
            if path in ['/quotes', '/invoices']:
                self.assertIn(b'/sales-scanner.js?v=189', page.data)
        for path in ['/sales-scanner.js?v=189', '/barcode-input.js?v=189']:
            script = self.client.get(path, base_url=ORIGIN)
            self.assertEqual(script.status_code, 200)
            self.assertIn('javascript', script.mimetype)
        self.assertEqual(self.client.get(URL, base_url=ORIGIN).status_code, 400)
        self.assertEqual(self.client.post(URL, base_url=ORIGIN, headers={'Origin': ORIGIN}, json={}).status_code, 405)


if __name__ == '__main__':
    unittest.main()
