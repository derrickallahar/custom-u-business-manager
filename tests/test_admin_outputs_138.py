import copy,csv,io,json,unittest
from pathlib import Path
from pypdf import PdfReader
from hr_rules import validate_hr,check_record,shift_totals
from production_app import create_app
from branding import html_logo,SLOGAN
from proof_pdf import render_proof
from document_pdf import render_document
from catalogue_pdf import render_catalogue
from test_branding_options_125 import fixture as catalogue_fixture
from test_early_work_130 import Provider,ORIGIN

class Output138(unittest.TestCase):
    def test_manual_attendance_backup_and_csv(self):
        f=json.loads(Path('/tmp/admin138_cases.json').read_text());validate_hr(f['backup'])
        for row,total in zip(f['rows'],f['totals']):
            check_record(row);self.assertEqual(shift_totals(row['data'],f['view']['now']),total)
        p=Provider();p.view=f['view'];app=create_app(p,ORIGIN,'',True,enforce_devices=False);c=app.test_client()
        c.post('/api/login',json={'email':'admin@example.invalid','password':'fixture'},headers={'Origin':ORIGIN},base_url=ORIGIN)
        r=c.get('/api/hr/timesheet.csv?from=2026-12-01&to=2026-12-10',base_url=ORIGIN);self.assertEqual(r.status_code,200)
        rows=list(csv.DictReader(io.StringIO(r.data.decode('utf-8-sig'))));row=next(r for r in rows if r['Date']=='2026-12-01');self.assertEqual(row['Counted work minutes'],'495');self.assertEqual(row['Included early work minutes'],'15');self.assertEqual(row['Original punches'],'[]');self.assertEqual(row['Entry source'],'Administrator-entered missed day')
        r=c.post('/api/hr/action',json={'op':'shift_add','employee_id':f['view']['user_id'],'start':'2026-12-06T09:00','end':'2026-12-06T17:00','reason':'Test'},headers={'Origin':ORIGIN},base_url=ORIGIN);self.assertEqual(r.status_code,200);self.assertEqual(p.payload['start'],'2026-12-06T09:00:00-05:00')
    def test_slogan_documents_and_print_views(self):
        self.assertIn(SLOGAN,html_logo())
        f=json.loads(Path('/tmp/proof135_fixture.json').read_text());proof=render_proof(f['row'],[f['image']]);doc,assets,*_=catalogue_fixture();catalogue=render_catalogue(doc,assets)
        records=json.loads(Path('/tmp/documents131_cases.json').read_text())
        Path('tmp/pdfs').mkdir(exist_ok=True,parents=True)
        for name,raw in [('slogan-proof',proof),('slogan-catalogue',catalogue)]:
            pdf=PdfReader(io.BytesIO(raw));self.assertTrue(all(SLOGAN in page.extract_text() for page in pdf.pages));self.assertNotIn('Driven companies',str([p.extract_text() for p in pdf.pages]));Path('tmp/pdfs/'+name+'.pdf').write_bytes(raw)
        for key,record in records.items():
            if isinstance(record,dict) and 'seller_snapshot' in record and 'data' in record:
                raw=render_document('quote',record);self.assertIn(SLOGAN,' '.join(p.extract_text() for p in PdfReader(io.BytesIO(raw)).pages));Path('tmp/pdfs/slogan-quote.pdf').write_bytes(raw);break
        else:raise AssertionError('No saved quote fixture')
        for key,record in records.items():
            if isinstance(record,dict) and 'quote_snapshot' in record:
                raw=render_document('invoice',record);self.assertIn(SLOGAN,' '.join(p.extract_text() for p in PdfReader(io.BytesIO(raw)).pages));Path('tmp/pdfs/slogan-invoice.pdf').write_bytes(raw);break
        else:raise AssertionError('No saved invoice fixture')
if __name__=='__main__':unittest.main()
