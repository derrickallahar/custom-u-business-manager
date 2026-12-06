import json
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import test_quote_responses_133 as fixtures
from email_templates import document_defaults

PAYMENTS=json.loads(Path('/tmp/invoice_payments132_cases.json').read_text())
CONTACT={'name':'John Williams','email':'client@example.invalid','phone':'','title':''}

class Provider(fixtures.Provider):
    def __init__(self):
        super().__init__()
        self.invoice=deepcopy(PAYMENTS['partial'])
        self.invoice['data']['quote_snapshot'].update(
            contact_snapshot=CONTACT.copy(),contact_id='18500000-0000-4000-8000-000000000001',contact_version=1)
        self.quote=deepcopy(fixtures.F['beforeQuote'])
        self.quote['contact_snapshot']=CONTACT.copy()
    def call(self,path,token,body,limit=0):
        if path.endswith('custom_u_invoices_114'):return json.dumps(self.invoice).encode()
        if path.endswith('custom_u_quotes_097'):return json.dumps({'data':self.quote}).encode()
        if path.endswith('custom_u_client_catalogues_108'):return json.dumps({'data':{
            'id':self.quote['id'],'title':'Spring Catalogue','version':1,'active':True}}).encode()
        if path.endswith('custom_u_proof_staff_135'):return json.dumps({'data':{
            'id':self.quote['id'],'data':{'title':'Window artwork'}}}).encode()
        if path.endswith('custom_u_statements_111'):return json.dumps({
            'format':'custom-u-statements-111','customer_id':body['payload']['customer_id']}).encode()
        return super().call(path,token,body,limit)

class CustomerEmailTemplates(unittest.TestCase):
    def setUp(self):
        self.f=fixtures.QuoteResponseTest()
        with patch.object(fixtures,'Provider',Provider):
            self.provider,_,self.client,_,self.mail=self.f.setup_app()
        login=self.f.post(self.client,'/api/login',{'email':'admin@example.invalid','password':'fixture'})
        self.assertEqual(login.status_code,200,login.data)

    def context(self,kind,record):
        r=self.client.get(f"/api/email/context?kind={kind}&id={record['id']}",base_url=fixtures.ORIGIN)
        self.assertEqual(r.status_code,200,r.data)
        self.assertEqual(self.mail.sent,[])
        return r.json

    def preview(self,ctx):
        data={k:ctx[k] for k in ('kind','id','recipient','subject','message')}
        if 'invoice_source_revision' in ctx:data['invoice_source_revision']=ctx['invoice_source_revision']
        r=self.f.post(self.client,'/api/email/preview',data)
        self.assertEqual(self.mail.sent,[])
        return r

    def test_quote_default_and_existing_review_actions(self):
        ctx=self.context('quote',self.provider.quote)
        self.assertEqual(ctx['subject'],f"Custom U Quote #{ctx['number']} for Your Project")
        self.assertEqual(ctx['message'],(
            'Good day John,\n\nThank you for considering Custom U for your project. Your quote is attached for review. '
            'If everything looks right, select Approve Quote below. If you’d like us to adjust anything, '
            'select Request Changes and let us know what you have in mind.\n\nKind regards,'))
        r=self.preview(ctx)
        self.assertEqual(r.status_code,200,r.data)
        self.assertEqual(r.json['email_preview']['message'],ctx['message'])
        self.assertEqual([x['label'] for x in r.json['email_preview']['actions']],
                         ['Approve quote','Request changes','Decline quote'])
        self.assertTrue(r.json['email_preview']['signature'])

    def test_invoice_uses_current_balance_and_protects_against_stale_preview(self):
        invoice=self.provider.invoice['data']
        ctx=self.context('invoice',invoice)
        self.assertEqual(ctx['subject'],f"Custom U Invoice #{ctx['number']} for Your Project")
        self.assertTrue(ctx['message'].startswith('Good day John,\n\nI’ve attached the invoice for your project.'))
        self.assertIn('The balance due is BSD 12.00, payable by 26 December 2026.',ctx['message'])
        self.assertIn(f"Please use {ctx['number']} as the payment reference",ctx['message'])
        r=self.preview(ctx)
        self.assertEqual(r.status_code,200,r.data)
        self.assertEqual(r.json['email_preview']['message'],ctx['message'])
        self.assertTrue(r.json['email_preview']['signature'])
        self.provider.invoice=deepcopy(PAYMENTS['full'])
        r=self.preview(ctx)
        self.assertEqual(r.status_code,409,r.data)
        self.assertEqual(r.json['error'],'EMAIL_INVOICE_PAYMENT_CHANGED')
        updated=self.context('invoice',self.provider.invoice['data'])
        self.assertIn('There is no outstanding balance on this invoice.',updated['message'])
        self.assertNotIn('payable by',updated['message'])
        self.assertNotIn('Bank transfer',updated['message'])

    def test_other_recipient_and_test_invoice(self):
        r=self.provider.invoice
        test=document_defaults('invoice',r['data'],r['payment_summary'],'100','test@example.invalid',True)
        self.assertEqual(test['greeting'],'Good day,')
        self.assertTrue(test['subject'].startswith('TEST - '))
        self.assertIn('This is a test invoice. No payment is due.',test['message'])
        self.assertNotIn('BSD',test['message'])
        self.assertNotIn('invoice_source_revision',test)
        unavailable=document_defaults('invoice',r['data'],{},'100','test@example.invalid')
        self.assertNotIn('BSD',unavailable['message'])
        self.assertNotIn('invoice_source_revision',unavailable)

    def test_catalogue_and_digital_proof_defaults(self):
        cat=self.context('catalogue',self.provider.quote)
        self.assertEqual(cat['subject'],'Custom U Catalogue | Spring Catalogue')
        self.assertIn('I’ve attached our Spring Catalogue for you to browse.',cat['message'])
        self.assertIn('reply with the item, the quantity you have in mind, and your deadline',cat['message'])
        proof=self.client.get('/api/proofs/'+self.provider.quote['id'],base_url=fixtures.ORIGIN)
        self.assertEqual(proof.status_code,200,proof.data)
        d=proof.json['email_defaults']
        self.assertEqual(d['subject'],'Artwork Proof for Window artwork')
        self.assertIn('Please check the spelling, layout, colours, and any sizes shown.',d['message'])
        self.assertIn('select Request Changes before approving.',d['message'])
        self.assertEqual(self.mail.sent,[])

    def test_live_statement_has_copyable_wording_but_test_statement_does_not(self):
        url='/api/statements/customer/'+self.provider.quote['id']
        statement={'as_of':'2026-12-06','totals':{'balance_cents':123400}}
        for test in (False,True):
            with patch('statement_api.build',return_value={**statement,'test_mode':test}):
                r=self.client.get(url+('?mode=test' if test else ''),base_url=fixtures.ORIGIN)
            self.assertEqual(r.status_code,200,r.data)
            if test:self.assertNotIn('email_defaults',r.json)
            else:
                draft=r.json['email_defaults']
                self.assertEqual(draft['subject'],'Custom U Account Statement as of 6 December 2026')
                self.assertIn('outstanding balance as of that date is BSD 1,234.00',draft['message'])
                self.assertTrue(draft['message'].endswith('Custom U Accounts Team'))
        self.assertEqual(self.mail.sent,[])

if __name__=='__main__':unittest.main()
