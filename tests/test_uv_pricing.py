"""Synthetic, offline tests of the staff UV calculation and document boundaries."""
import copy
import io
import json
import unittest
from pathlib import Path

from pypdf import PdfReader

import uv_pricing as uv
from document_pdf import render_document
from production_app import create_app
from quote_rules import LINE_FIELDS, normalize_quote

ORIGIN = 'https://uv.example.invalid'
URL = '/api/products/configured-price'


def fixture():
    items = json.loads(Path('production_history/catalogue_starters.json').read_text())
    item = next(p for p in items if p['id'] == uv.PRODUCT_ID)
    item.update(version=2, active=True)
    item['data'].update(unit='Print', unit_price='0.40', vat_rate='10.00',
                        pricing={'mode': 'fixed', 'minimum': '0.00', 'options': []})
    return {'data': item, 'supplier': {'version': 5, 'data': {'currency': 'BSD', 'cost': '1.19'}}}


def inputs(**values):
    return dict({'product_id': uv.PRODUCT_ID, 'version': 2, 'source_version': 5,
                 'pieces': '200', 'ml_per_item': '.01', 'cost_per_ml': '1.19',
                 'setup_fee': '0', 'width': '', 'height': '', 'dimension_unit': 'in'}, **values)


class Provider:
    def __init__(self):
        self.product = fixture()
        self.allowed = True
        self.calls = []

    def login(self, *_):
        return {'access_token': 'fictional-token', 'expires_in': 3600}

    def access(self, *_):
        return {'role': 'office', 'email': 'staff@example.invalid',
                'user_id': 'cd1780f4-260e-48d7-a910-680fca05e5ac',
                'permissions': {'products.view': self.allowed}}

    def call(self, path, token, body, limit):
        assert path == '/rest/v1/rpc/custom_u_products_106'
        assert body['payload']['op'] == 'get'
        self.calls.append(body['payload'])
        return json.dumps(self.product).encode()


class InkPricing(unittest.TestCase):
    def setUp(self):
        self.provider = Provider()
        self.p = self.provider.product['data']
        self.s = self.provider.product['supplier']

    def price(self, **values):
        return uv.calculate(inputs(**values), self.p, self.s)

    def test_setup_once_and_snapshot(self):
        for fee in ('0', '10', '25', '50'):
            r = self.price(setup_fee=fee, width='1.50', height='1.5')
            lines = r['lines']
            self.assertEqual(len(lines), 1 if fee == '0' else 2)
            self.assertEqual(lines[0]['quantity'], '200')
            self.assertEqual(lines[0]['unit'], 'Each')
            self.assertEqual(lines[0]['unit_price'], '0.40')
            self.assertIn('1.5 × 1.5 in', lines[0]['description'])
            self.assertTrue(all(set(line) == LINE_FIELDS for line in lines))
            if fee != '0':
                self.assertEqual(lines[1]['quantity'], '1')
                self.assertEqual(lines[1]['unit_price'], fee+'.00')
            self.assertEqual(r['net_cents'], 8000+100*int(fee))
            self.assertEqual(r['vat_cents'], 800+10*int(fee))
            self.assertEqual(r['total_cents'], r['net_cents']+r['vat_cents'])
            self.assertTrue(r['minimum_applied'])
            self.assertEqual(r['total_ml'], '2')
        self.assertEqual(self.price()['lines'][0]['description'], 'UV Printing')
        self.assertEqual(self.price(width='2', height='3', dimension_unit='ft')['net_cents'], 8000)

    def test_round_item_price_then_extend_and_tax_each_line(self):
        for qty, each in [(1,'3.00'),(9,'3.00'),(10,'2.50'),(49,'2.50'),
                          (50,'2.00'),(99,'2.00'),(100,'1.60'),(200,'1.60')]:
            r = self.price(pieces=str(qty), ml_per_item='1', cost_per_ml='1')
            self.assertEqual(r['lines'][0]['unit_price'], each)
            self.assertEqual(r['net_cents'], int(each.replace('.', ''))*qty)
        self.assertEqual(self.price(pieces='2')['lines'][0]['unit_price'], '0.50')
        r = self.price(pieces='10', ml_per_item='0.202', cost_per_ml='1')
        self.assertEqual(r['net_cents'], 510)
        self.p['data']['vat_rate'] = '7.55'
        r = self.price(pieces='11', setup_fee='10')
        self.assertEqual(r['vat_cents'], 33+76)
        self.p['data']['vat_rate'] = '0.00'
        self.assertEqual(self.price(setup_fee='25')['vat_cents'], 0)
        self.p['data']['pricing']['minimum'] = '10.00'
        self.assertEqual(self.price(pieces='3')['net_cents'], 1002)

    def test_errors_and_identity(self):
        for bad in [dict(pieces='0'),dict(pieces='1.5'),dict(pieces=True),dict(pieces='1000001'),
                    dict(ml_per_item='0'),dict(ml_per_item='1e2'),dict(ml_per_item='3.12345'),
                    dict(cost_per_ml='-1'),dict(cost_per_ml=''),dict(cost_per_ml='NaN'),
                    dict(setup_fee='12'),dict(setup_fee=10),dict(setup_fee=None),dict(total='2'),
                    dict(height='3'),dict(width='0',height='3'),dict(dimension_unit='yards'),
                    dict(version=1),dict(source_version=4),dict(version=True),
                    dict(pieces='1000000',ml_per_item='5')]:
            with self.subTest(values=bad), self.assertRaises(ValueError):
                self.price(**bad)
        for changes in [{'id':'other'}, {'active':False}]:
            with self.assertRaises(ValueError):
                uv.calculate(inputs(), {**self.p, **changes}, self.s)
        self.p['data']['unit']='Each'
        self.assertFalse(uv.uses_ink(self.p))

    def test_product_route_permissions_and_legacy_prices(self):
        a = create_app(self.provider, ORIGIN, '', True, enforce_devices=False)
        c = a.test_client()
        post = lambda body: c.post(URL, json=body, base_url=ORIGIN, headers={'Origin':ORIGIN})
        self.assertEqual(post(inputs()).status_code, 401)
        c.post('/api/login', json={'email':'staff@example.invalid','password':'fixture'},
               base_url=ORIGIN, headers={'Origin':ORIGIN})
        view = c.get('/api/products/'+uv.PRODUCT_ID, base_url=ORIGIN).get_json()['data']
        self.assertEqual(view['uv_pricing']['cost_per_ml'], '1.19')
        self.assertNotIn('uv_pricing', view['data'])
        self.assertEqual(post(inputs()).get_json(), self.price())
        self.assertEqual(post(inputs(setup_fee='20')).get_json()['error'], 'INVALID_UV_SETUP')
        self.s['version'] += 1
        self.assertEqual(post(inputs()).get_json()['error'], 'PRICING_CHANGED')
        standard = dict(product_id=uv.PRODUCT_ID,version=2,pieces='2',width='',height='',dimension_unit='',option='')
        self.assertEqual(post(standard).status_code, 400)
        self.p['data'].update(unit='Sqft', pricing=dict(mode='area',minimum='0.00',options=[]))
        area = post(dict(standard,width='12',height='12',dimension_unit='in')).get_json()
        self.assertEqual(area['net_cents'], 80)
        self.assertEqual(area['line']['unit'], 'Job')
        self.assertEqual(post(inputs()).status_code, 400)
        self.provider.allowed=False
        self.assertEqual(post(inputs()).status_code, 403)

    def test_customer_documents(self):
        r = self.price(width='1.5', height='1.5',setup_fee='25')
        data = normalize_quote(dict(lines=r['lines'],title='Test job',quote_date='2026-01-01',
                                    valid_until='2026-01-31',terms='',notes='',deposit_percent='0',currency='BSD'))
        self.assertEqual(data['total_cents'],r['total_cents'])
        q = dict(id='test',status='issued',version=1,number='TEST-1',data=data,
                 seller_snapshot=dict(name='Test seller',tax_id='TEST'), customer_snapshot=dict(name='Test buyer'))
        inv = dict(status='issued',version=1,number='TEST-2',is_test=True,quote_id=q['id'],quote_version=1,
                   quote_snapshot=copy.deepcopy(q), details=dict(invoice_date='2026-01-01',due_date='2026-01-31',
                   supply_date='',document_type='vat_sales_receipt',billing_address='',billing_tax_id='',
                   notes='',terms='',tax_codes=['T','T']))
        for kind,record in [('quote',q),('invoice',inv)]:
            pdf = PdfReader(io.BytesIO(render_document(kind,record)))
            text = '\n'.join(page.extract_text() for page in pdf.pages)
            for expected in ('UV Printing', '1.5 × 1.5 in', '200', 'Each', '0.40', 'setup fee', '25.00'):
                self.assertIn(expected,text)
            for hidden in ('1.19','0.01','mL','supplier','multiplier','Ink cost'):
                self.assertNotIn(hidden,text)


if __name__ == '__main__':
    unittest.main()
