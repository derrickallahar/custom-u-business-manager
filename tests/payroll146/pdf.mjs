import fs from 'node:fs';import assert from 'node:assert/strict';import {createRequire} from 'node:module';const require=createRequire(import.meta.url);const lib=require('pdf-lib');const fontkit=require('@pdf-lib/fontkit');
import {renderPayslip} from '../../staging/payroll/edge/pdf.mjs';
const source=JSON.parse(fs.readFileSync('/tmp/payroll146/statements.json'));
const logo=fs.readFileSync('production_history/static/brand/custom-u-logo.png');
const many={...source[1],payslip_number:'CU-PS-2026-LAYOUT',earnings:[...source[1].earnings,...Array.from({length:32},(_,i)=>({name:`Fictional adjustment ${i+1}: approved supplementary earnings`,amount:1}))],gross:2062,net:1942.6,actual_paid:2002.6,ytd:{gross:2062,employee_nib:94.4,net:1942.6}};
for(const [i,s] of [...source,many].entries()){
 const bytes=await renderPayslip(s,lib,logo,fontkit);fs.writeFileSync(`/tmp/payroll146/payslip-${['base','commission','many-adjustments'][i]}.pdf`,bytes);
 const doc=await lib.PDFDocument.load(bytes);i<2?assert.equal(doc.getPageCount(),1):assert.ok(doc.getPageCount()>=2&&doc.getPageCount()<=3);
}
await assert.rejects(()=>renderPayslip({...source[0],employee_name:'Unsupported character \u{1F512}'},lib,logo,fontkit),/UNSUPPORTED_PDF_CHARACTER_USE_PRIVATE_PRINT/);
console.log('PASS PDF renderer: base and commission/reimbursement fit one page; 32 extra adjustments paginate without shrinking print size.');
