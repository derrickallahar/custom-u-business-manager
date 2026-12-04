import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {JSDOM} from 'jsdom';

const origin='https://receipt.example.invalid';
const inv={id:'16500000-0000-4000-8000-000000000013',number:'1449',is_test:false,
 quote_snapshot:{customer_snapshot:{name:'Example Customer'},data:{title:'Example work'}}};
const amounts={invoice_total_cents:20000,paid_cents:0,balance_cents:20000,payment_version:0,payment_state:'unpaid'};
const next={...amounts,paid_cents:5000,balance_cents:15000,payment_version:1,payment_state:'part_paid'};
const tick=()=>new Promise(r=>setImmediate(r));
const reply=d=>({ok:true,status:200,json:async()=>d});
const dir='production_history/static/';
const dom=new JSDOM(fs.readFileSync(dir+'payments.html','utf8'),{url:origin+'/payments?invoice='+inv.id,runScripts:'outside-only'});
const w=dom.window,e=id=>w.document.getElementById(id);
Object.defineProperty(w.crypto,'randomUUID',{value:randomUUID});
let saved=null,state='queued',writes=0;
w.fetch=async (path,options)=>{
 if(path==='/api/session')return reply({me:{email:'fictitious@example.invalid',role:'admin'},crm_enabled:true});
 if(path.startsWith('/api/payments?'))return reply({data:[],total:0,page:1});
 if(path.startsWith('/api/payments/invoice/'))return reply({invoice:inv,summary:saved?next:amounts,payments:saved?[saved]:[],
   receipt_email_available:true,receipt_email_to:'billing@example.invalid',receipt_email_states:saved?{[saved.id]:state}:{}});
 if(path==='/api/payments/save'){
  writes++;const b=JSON.parse(options.body);
  assert.ok(!('recipient' in b));
  saved={id:b.id,number:'CU-R-00000021',is_test:false,status:'recorded',details:{...b.details,amount_cents:5000}};
  return reply({payment:saved,summary:next,existing:false,receipt_email_state:state});
 }
 throw Error(path);
};
w.eval(fs.readFileSync(dir+'payments.js','utf8'));await tick();
assert.match(e('receipt-delivery').textContent,/billing@example.invalid/);
e('amount').value='50.00';e('method').value='cash';e('confirmed').click();e('record-payment').click();e('record-payment').click();
await tick();
assert.equal(writes,1);
assert.match(e('detail-message').textContent,/Payment recorded.*Receipt email queued/);
assert.match(e('ledger').textContent,/Recorded.*Receipt email queued/);
state='accepted';e('refresh').click();await tick();
assert.match(e('ledger').textContent,/Receipt email accepted/);
assert.ok(e('ledger').querySelector('a').href.endsWith('/print'));
w.close();
console.log('PASS Payments UI: recipient preview, separate recording and receipt status, safe double-click, refreshed history and printable receipt.');
