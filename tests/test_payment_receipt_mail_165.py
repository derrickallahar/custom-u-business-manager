import base64
import hashlib
import hmac
import io
import json
import os
import threading
from copy import deepcopy
from pathlib import Path
import unittest
from unittest.mock import patch
from pypdf import PdfReader
from bank_payment import HEADING as BANK_HEADING
from email_delivery import Settings
from payment_receipt_mail import ENDPOINT, Runner, email_body, receipt_greeting
from production_app import create_app
from quote_rules import normalize_quote, quote_input

ACCOUNT='16500000-0000-4000-8000-000000000001'
PAYMENT='16500000-0000-4000-8000-000000000002'
INVOICE='16500000-0000-4000-8000-000000000003'
ORIGIN='https://receipt.example.invalid'
ENV={'RESEND_API_KEY':'re_never_use_fixture','CUSTOMU_EMAIL_SIGNING_SECRET':'a'*64,'CUSTOMU_EMAIL_TEST_MODE':'0'}
ROW={'id':PAYMENT,'recipient':'billing@example.invalid','staff_email':'bookkeeping@example.invalid','number':'CU-R-00000023',
     'invoice_number':'1449','customer':'Example Customer','amount_cents':120050,'balance_cents':23620,
     'payment_date':'2026-12-03','method':'bank_transfer','note':'Internal note never included','reference':'Internal reference never included'}

class Provider:
    def __init__(self):
        self.pay=None;self.state=None;self.queued=threading.Event();self.lock=threading.Lock()
        self.reversed=False;self.sig_problem=False
    def login(self,*args):return {'access_token':'admin-fixture','expires_in':3600}
    def access(self,*args):return {'user_id':ACCOUNT,'email':'bookkeeping@example.invalid','role':'admin','permissions':{}}
    def call(self,path,token,body,limit=0):
        payload=body['payload']
        if path==ENDPOINT and 'message' in payload:
            message=payload['message']
            expected=hmac.new(bytes.fromhex(ENV['CUSTOMU_EMAIL_SIGNING_SECRET']),('payment-receipt165\n'+message).encode(),hashlib.sha256).hexdigest()
            assert hmac.compare_digest(expected,payload['signature'])
            env=json.loads(message);assert env['live'] is True
            payload=env['command'];assert env['actor']==(ACCOUNT if payload['op']=='record' else None)
        elif path!=ENDPOINT and not path.endswith('custom_u_payments_099'):
            raise AssertionError(path)
        elif path==ENDPOINT:
            assert payload['op']=='invoice'
        with self.lock:
            action=payload['op']
            if action=='record':
                if path==ENDPOINT and self.sig_problem:return b'{"error":"RECEIPT_AUTH_REQUIRED"}'
                existing=self.pay is not None
                self.pay={'id':PAYMENT,'is_test':False,'details':{},'status':'recorded'}
                r={'payment':self.pay,'summary':{'balance_cents':23620},'existing':existing}
                if path==ENDPOINT:
                    if not existing:self.state='queued'
                    r['receipt_email_state']=self.state
            elif action=='claim':
                if self.state=='queued':
                    assert self.pay
                    self.state='attempting';r={'delivery':ROW}
                else:r={'delivery':None}
            elif action=='check':r={'allowed':not self.reversed}
            elif action=='settle':
                self.state=payload['state'];r={'settled':True};self.queued.set()
            elif action=='invoice':
                r={'invoice':{'is_test':False,'quote_snapshot':{'customer_snapshot':{'email':'customer@example.invalid'},'contact_snapshot':{'email':'billing@example.invalid'}}},
                    'receipt_email_states':{PAYMENT:self.state} if self.state else {}}
            else:raise AssertionError(action)
            return json.dumps(r).encode()

class Transport:
    def __init__(self,state='accepted'):
        self.sent=[];self.state=state
    def _post(self,body,key,timeout):
        self.sent.append((body,key))
        return self.state,'fictional-provider' if self.state=='accepted' else None,None

class Receipts(unittest.TestCase):
    def setup_app(self,test=False):
        p=Provider();t=Transport()
        with patch.dict(os.environ,{**ENV,'CUSTOMU_EMAIL_TEST_MODE':'1' if test else '0'}):
            app=create_app(p,ORIGIN,'',True,enforce_devices=False)
        app.extensions['payment_receipt_transport']=t
        c=app.test_client()
        self.assertEqual(c.post('/api/login',json={'email':'bookkeeping@example.invalid','password':'fixture'},base_url=ORIGIN,headers={'Origin':ORIGIN}).status_code,200)
        return p,t,c

    def post(self,c):
        return c.post('/api/payments/save',json={'op':'record','id':PAYMENT,'invoice_id':INVOICE},base_url=ORIGIN,headers={'Origin':ORIGIN})

    def test_release_health_reports_stamped_invoice_format(self):
        _,_,c=self.setup_app()
        health=c.get('/healthz',base_url=ORIGIN)
        self.assertEqual(health.status_code,200)
        self.assertEqual(health.json['payment_receipt_format'],'stamped-invoice')
        self.assertEqual(health.json['payment_receipt_greeting'],'named-contact')

    def test_record_dispatches_once_and_handles_repeat(self):
        p,t,c=self.setup_app()
        preview=c.get('/api/payments/invoice/'+INVOICE,base_url=ORIGIN)
        self.assertEqual(preview.json['receipt_email_to'],'billing@example.invalid')
        self.assertEqual(t.sent,[])
        recorded=self.post(c)
        self.assertEqual(recorded.status_code,200);self.assertEqual(recorded.json['receipt_email_state'],'queued')
        self.assertTrue(p.queued.wait(3));self.assertEqual(len(t.sent),1)
        self.assertEqual(t.sent[0][1],'customu-payment-receipt-165/'+PAYMENT)
        self.assertEqual(self.post(c).json['receipt_email_state'],'accepted')
        self.assertEqual(len(t.sent),1)
        self.assertEqual(c.get('/api/payments/invoice/'+INVOICE,base_url=ORIGIN).json['receipt_email_states'][PAYMENT],'accepted')

    def test_test_mode_or_bad_signing_configuration_does_not_block_record(self):
        for test in [True,False]:
            p,t,c=self.setup_app(test);p.sig_problem=True
            self.assertEqual(self.post(c).json['receipt_email_state'],'unavailable')
            self.assertIsNotNone(p.pay);self.assertEqual(t.sent,[])

    def test_worker_keeps_uncertain_delivery_from_retrying_and_honors_reversal(self):
        with patch.dict(os.environ,ENV):s=Settings()
        for state,rev,expect in [('uncertain',False,'uncertain'),('accepted',True,'cancelled')]:
            p=Provider();p.pay={'id':PAYMENT};p.state='queued';p.reversed=rev;t=Transport(state)
            run=Runner(p,s,t)
            self.assertEqual(run.dispatch(payment_id=PAYMENT),1)
            self.assertEqual(p.state,expect)
            self.assertEqual(run.dispatch(payment_id=PAYMENT),0)
            self.assertEqual(len(t.sent),0 if rev else 1)

    def test_customer_pdf_and_email_content(self):
        with patch.dict(os.environ,ENV):s=Settings()
        result=email_body(ROW,s)
        self.assertEqual(result['to'],['billing@example.invalid'])
        self.assertEqual(result['reply_to'],'bookkeeping@example.invalid')
        b=base64.b64decode(result['attachments'][0]['content'],validate=True)
        text=PdfReader(io.BytesIO(b)).pages[0].extract_text()+result['text']
        for expected in ['CU-R-00000023','1449','2026-12-03','BSD 1,200.50','BSD 236.20','Bank transfer']:
            self.assertIn(expected,text)
        self.assertNotIn('Internal',text)
        self.assertTrue(result['text'].startswith('Good day,\n\n'))

    def test_stamped_invoice_email_uses_named_recipient_and_full_body(self):
        with patch.dict(os.environ,ENV):s=Settings()
        invoice=deepcopy(json.loads(Path('/tmp/documents131_cases.json').read_text())['paidInvoice'])
        invoice['quote_snapshot']['contact_snapshot']={'name':'John Williams','email':'Billing@Example.Invalid'}
        row={**ROW,'invoice_number':invoice['number'],'invoice_document':invoice}
        packet=email_body(row,s)
        self.assertEqual(packet['text'],(
            'Good day John,\n\n'
            f"Thank you for your payment. The attached copy of invoice #{invoice['number']} shows the payment received and the remaining balance.\n\n"
            'Receipt number: CU-R-00000023\nPayment date: 2026-12-03\nPayment method: Bank transfer\n'
            'Amount paid: BSD 1,200.50\nBalance owed: BSD 236.20\n\n'
            'If you have any questions, please reply to this email.\n\nKind regards,\nCustom U Accounts Team'))
        self.assertEqual(packet['to'],[ROW['recipient']])
        self.assertEqual(packet['reply_to'],ROW['staff_email'])
        self.assertIn('CustomU_CU-R-00000023.pdf',packet['attachments'][0]['filename'])

    def test_greeting_does_not_guess_from_company_or_different_address(self):
        for name,email,expected in [
            ('John Williams','other@example.invalid','Good day,'),
            ('John Williams','','Good day,'),
            ('Accounts Payable',ROW['recipient'],'Good day,'),
            ('John\nWilliams',ROW['recipient'],'Good day,'),
            ('Dr. Anne-Marie Johnson',ROW['recipient'],'Good day Anne-Marie,'),
            ('José Jones',ROW['recipient'],'Good day José,'),
        ]:
            with self.subTest(name=name,email=email):
                snapshot={'customer_snapshot':{'name':'Sample Company','email':ROW['recipient']},
                          'contact_snapshot':{'name':name,'email':email}}
                self.assertEqual(receipt_greeting({'quote_snapshot':snapshot},ROW['recipient']),expected)
        self.assertEqual(receipt_greeting({'quote_snapshot':{'customer_snapshot':{'name':'John Williams'}}},ROW['recipient']),'Good day,')

    def test_stamped_invoice_preserves_lines_and_payment_amount(self):
        with patch.dict(os.environ,ENV):s=Settings()
        invoice=deepcopy(json.loads(Path('/tmp/documents131_cases.json').read_text())['paidInvoice'])
        for balance,stamp in [(2300,'PART PAYMENT'),(0,'PAID')]:
            with self.subTest(stamp=stamp):
                row={**ROW,'invoice_number':invoice['number'],'invoice_document':invoice,'amount_cents':1000,'balance_cents':balance}
                result=email_body(row,s)
                content=base64.b64decode(result['attachments'][0]['content'],validate=True)
                pdf=PdfReader(io.BytesIO(content))
                pages=[page.extract_text() for page in pdf.pages]
                text='\n'.join(pages)
                self.assertIn(stamp,pages[0])
                self.assertIn(invoice['quote_snapshot']['data']['lines'][0]['description'],text)
                self.assertIn('Amount paid (this payment)',text)
                self.assertIn('Balance owed',text)
                self.assertIn('BSD 10.00',text)
                self.assertIn('BSD '+('23.00' if balance else '0.00'),text)
                self.assertNotIn('Internal reference never included',text+result['text'])
                self.assertNotIn('Internal note never included',text+result['text'])
                self.assertEqual(BANK_HEADING in text,bool(balance))
                if not balance:self.assertNotIn('PART PAYMENT',text)

    def test_stamped_invoice_keeps_each_line_across_pages(self):
        with patch.dict(os.environ,ENV):s=Settings()
        invoice=deepcopy(json.loads(Path('/tmp/documents131_cases.json').read_text())['paidInvoice'])
        data=quote_input(invoice['quote_snapshot']['data'])
        names=[f'Fictional line {i:02d}' for i in range(34)]
        data['lines']=[{**data['lines'][0],'description':name} for name in names]
        invoice['quote_snapshot']['data']=normalize_quote(data)
        invoice['details']['tax_codes']=['T']*len(names)
        row={**ROW,'invoice_number':invoice['number'],'invoice_document':invoice}
        result=email_body(row,s)
        content=base64.b64decode(result['attachments'][0]['content'],validate=True)
        pages=[page.extract_text() for page in PdfReader(io.BytesIO(content)).pages]
        self.assertGreater(len(pages),1)
        self.assertIn('PART PAYMENT',pages[0])
        self.assertIn('Balance owed',pages[-1])
        text='\n'.join(pages)
        for name in names:self.assertEqual(text.count(name),1,name)
        self.assertEqual(text.count('Amount paid (this payment)'),1)

if __name__=='__main__':unittest.main()
