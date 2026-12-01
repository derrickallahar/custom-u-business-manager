import json
from pathlib import Path
from io import BytesIO
import pdfplumber
from payroll_pdf import payslip_pdf,print_html
records=json.loads(Path('/tmp/payroll147/statements.json').read_text())
many={**records[1],'payslip_number':'CU-PS-2026-LAYOUT','earnings':records[1]['earnings']+[{'name':'Fictional adjustment '+str(i+1)+': approved supplementary earnings','amount':1} for i in range(32)],'gross':2062,'net':1942.6,'actual_paid':2002.6,'ytd':{'gross':2062,'employee_nib':94.4,'net':1942.6}}
for name,s in [('base',records[0]),('commission',records[1]),('long',many),('void',{**records[0],'voided':True})]:
    raw=payslip_pdf(s);Path('/tmp/payroll147/'+name+'.pdf').write_bytes(raw)
    with pdfplumber.open(BytesIO(raw)) as doc:
        text='\n'.join(p.extract_text() for p in doc.pages)
        assert len(doc.pages)==(2 if name=='long' else 1),(name,len(doc.pages))
        for expected in [s['employee_name'],s['staff_id'],s['payslip_number'],'Employee NIB','Create Your Vision'] :assert expected in text
        assert 'review_reference' not in text and 'TEST-INV' not in text
        if name=='void':assert 'VOID' in text and 'not a current' in print_html(s)
        for p in doc.pages:assert all(0<=c['top'] and c['bottom']<=792 and 0<=c['x0'] and c['x1']<=612 for c in p.chars)
assert '&lt;script&gt;' in print_html({**records[0],'employee_name':'<script>alert(1)</script>'})
print('PASS production PDF renderer: one-page normal runs, two-page long adjustments, conspicuous void marking, bounds, snapshot privacy and escaped print fallback.')
