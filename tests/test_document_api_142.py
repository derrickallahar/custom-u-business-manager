import io,json,unittest
from pathlib import Path
from production_app import create_app
from pypdf import PdfReader
F=json.loads(Path('/tmp/documents142_cases.json').read_text());ORIGIN='https://documents.example.invalid'
class Provider:
    def __init__(self):self.role='admin';self.permissions={};self.calls=[];self.error=None
    def login(self,*a):return {'access_token':'fixture-token','expires_in':3600}
    def access(self,*a):return {'user_id':F['admin'],'email':'manager@example.invalid','role':self.role,'permissions':self.permissions}
    def call(self,path,token,body,limit=0):
        self.calls.append((path,body))
        if 'document_action' in path:return json.dumps({'error':self.error} if self.error else {'data':F[body['p']['kind']]}).encode()
        result={'data':F['invoice'] if 'invoice' in path else F['quote']}
        if 'invoice' in path:
            i=F['invoice'];total=i['quote_snapshot']['data']['total_cents'];result['payment_summary']={'invoice_id':i['id'],'invoice_version':i['version'],'ledger_version':0,'total_cents':total,'paid_cents':0,'credit_cents':0,'refund_cents':0,'balance_cents':total,'refund_due_cents':0,'payments':[]}
        return json.dumps(result).encode()
class Documents(unittest.TestCase):
    def client(self):
        p=Provider();c=create_app(p,ORIGIN,'',True,enforce_devices=False).test_client();c.post('/api/login',json={'email':'manager@example.invalid','password':'fixture-password'},headers={'Origin':ORIGIN},base_url=ORIGIN);return p,c
    def test_customer_in_pdf_source_quote_unchanged(self):
        p,c=self.client()
        for area,key in [('quotes','quote'),('invoices','invoice')]:
            rec=F[key];r=c.get('/api/'+area+'/'+rec['id']+'/pdf',base_url=ORIGIN);self.assertEqual(r.status_code,200,r.data[:100]);text=' '.join(p.extract_text() for p in PdfReader(io.BytesIO(r.data)).pages);self.assertIn('Correct Customer',text);self.assertIn(rec['number'],text)
            if key=='invoice':self.assertIn('Correct billing address',text)
        r=c.get('/invoices/'+F['invoice']['id']+'/source-quote/print',base_url=ORIGIN);self.assertEqual(r.status_code,200);self.assertIn(F['original']['customer_snapshot']['name'].encode(),r.data);self.assertNotIn(b'Correct Customer',r.data)
    def test_admin_permissions_confirmation_and_safe_methods(self):
        p,c=self.client();base={'op':'delete','kind':'invoice','id':F['invoice']['id'],'confirm':True};post=lambda payload:c.post('/api/document-actions',json=payload,headers={'Origin':ORIGIN},base_url=ORIGIN)
        self.assertEqual(post({**base,'confirm':False}).status_code,400);self.assertFalse(p.calls)
        self.assertEqual(c.get('/api/document-actions?op=delete&kind=invoice',base_url=ORIGIN).status_code,400);self.assertFalse(p.calls)
        p.role='office';p.permissions={'invoices.view':True}
        for op in ('delete','restore'):self.assertEqual(post({**base,'op':op}).status_code,403)
        self.assertEqual(c.get('/api/document-actions?op=trash&kind=invoice',base_url=ORIGIN).status_code,403);self.assertFalse(p.calls)
        p.role='admin';self.assertEqual(post(base).status_code,200);self.assertEqual(p.calls[-1][1]['p']['confirm'],True)
        p.error='DOCUMENT_FINANCIAL_HISTORY';self.assertEqual(post(base).status_code,409)
        self.assertEqual(c.post('/api/document-actions',json=base,headers={'Origin':'https://evil.invalid'},base_url=ORIGIN).status_code,403)
        anon=create_app(p,ORIGIN,'',True,enforce_devices=False).test_client();self.assertEqual(anon.get('/api/document-actions?op=trash&kind=invoice',base_url=ORIGIN).status_code,401)
    def test_screens_and_scripts_include_controls(self):
        p,c=self.client()
        for area in ('quotes','invoices'):
            r=c.get('/'+area,base_url=ORIGIN);self.assertEqual(r.status_code,200);self.assertIn(b'/document-actions.js?v=142',r.data);self.assertIn(b'id="deleted-documents-link"',r.data)
        for path in ('/document-actions.js','/deleted-documents.js','/deleted-documents'):
            r=c.get(path,base_url=ORIGIN);self.assertEqual(r.status_code,200)
        self.assertIn(b'workspace-shell.js',c.get('/deleted-documents',base_url=ORIGIN).data)
if __name__=='__main__':unittest.main()
