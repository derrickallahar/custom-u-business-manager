import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {JSDOM} from 'jsdom';

const read=file=>fs.readFileSync('production_history/static/'+file,'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const dom=path=>new JSDOM(read(path),{url:'https://payroll.example.invalid/',runScripts:'outside-only'});

{
 const ui=dom('index.html'),w=ui.window,$=id=>w.document.getElementById(id);
 const firstSession=deferred(),logout=deferred();
 const signed={me:{role:'office',email:'test@example.invalid'},crm_enabled:false};
 let loginRequests=0,logoutRequests=0;
 w.fetch=(path)=>{
  if(path==='/api/session')return firstSession.promise;
  if(path==='/api/login'){loginRequests++;return Promise.resolve(response(signed));}
  if(path==='/api/logout'){logoutRequests++;return logout.promise;}
  throw Error(path);
 };
 w.eval(read('app.js'));
 const submit=()=>$('login').dispatchEvent(new w.Event('submit',{cancelable:true}));
 submit();await tick();
 assert.equal(loginRequests,1);
 assert.equal($('viewer').hidden,false);
 firstSession.resolve(response({error:'LOGIN_REQUIRED'},401));await tick();
 assert.equal($('viewer').hidden,false,'stale session check must not erase fresh sign-in');
 $('logout').click();
 assert.equal(logoutRequests,1);assert.equal($('sign-in').disabled,true);
 submit();await tick();assert.equal(loginRequests,1,'must wait for sign-out response');
 logout.resolve(response({signed_out:true}));await tick();
 assert.equal($('sign-in').disabled,false);
 submit();await tick();assert.equal(loginRequests,2);
 assert.equal($('identity').textContent,'test@example.invalid');
 assert.equal($('viewer').hidden,false);
 ui.window.close();
}

{
 const ui=dom('payroll.html'),w=ui.window,$=s=>w.document.querySelector(s);
 const example=JSON.parse(fs.readFileSync('/tmp/payroll158/example.json'));
 const employee_id='16000000-0000-4000-8000-000000000011',id='16000000-0000-4000-8000-000000000020';
 const opening={employee_id,year:2026,through_date:'2026-10-31',gross:1500,employee_nib:69.75,net:1430.25};
 let r={id,employee_id,employee_name:'Alex Example',period_start:'2026-10-01',period_end:'2026-10-31',version:2,status:'approved',data:{...example.pre.data,base_pay:1500,base_rate:1500},salary_snapshot:example.pre.salary,calculation:{...example.calc,total_paid:1430.25}},admin=true;
 const history=deferred(),submissions=[];
 Object.defineProperty(w.crypto,'randomUUID',{value:randomUUID});
 w.fetch=async (path,o)=>{
  if(path==='/api/session')return response({me:{email:'test@example.invalid'},payroll_enabled:true});
  assert.equal(path,'/api/payroll/action');
  const p=JSON.parse(o.body);
  if(p.op==='home')return response({payroll:true,admin,people:[{id:employee_id,name:'Alex Example'}],runs:[r],openings:[opening]});
  if(p.op==='run')return response({run:r,history:[]});
  if(p.op==='pay')return response({error:'BACKDATED_PAYMENT_REVIEW_REQUIRED'},409);
  if(p.op==='pay_history'){
   submissions.push(p);
   await history.promise;
   r={...r,history_basis:p.history_basis,status:'paid',payslip_number:'CU-PS-2026-000002',payment_date:p.payment_date};
   return response({data:r});
  }
  throw Error(p.op);
 };
 w.eval(read('payroll.js'));await tick();
 $('[data-open]').click();await tick();
 assert.match($('#salary-display').textContent,/1,500/);
 assert.ok($('#history-pay-panel'));
 $('#pay').click();await tick();
 assert.match($('#status').textContent,/actual payment date/);
 assert.equal(w.document.activeElement.id,'pay-date');
 $('#pay-date').value='2026-10-31';
 $('#pay-date').dispatchEvent(new w.Event('input'));
 const approved=$('#pay-amount').value;
 $('#pay-amount').value='0.01';
 $('#pay').click();await tick();
 assert.match($('#status').textContent,/approved total/);
 $('#pay-amount').value=approved;
 $('#pay-amount').dispatchEvent(new w.Event('input'));
 $('#pay').click();await tick();
 assert.match($('#status').textContent,/internal payment reference/);
 assert.equal($('#history-pay-panel').open,false);
 $('#pay-ref').value='Fictional original payment';
 $('#pay-ref').dispatchEvent(new w.Event('input'));
 $('#pay').click();await tick();
 assert.equal($('#history-pay-panel').open,true,'blocked standard payment points to historical flow');
 assert.match($('#history-opening').textContent,/2026-10-31/);
 $('#historical-basis').value='in_opening';
 $('#historical-basis').dispatchEvent(new w.Event('change'));
 assert.equal($('#use-opening-ytd').hidden,false);
 $('#use-opening-ytd').click();
 $('#history-pay-confirm').checked=true;
 $('#pay-history').click();$('#pay-history').click();
 assert.equal(submissions.length,1);
 assert.equal(submissions[0].history_basis,'in_opening');
 assert.equal(submissions[0].payment_date,'2026-10-31');
 assert.equal(submissions[0].confirm,true);
 assert.deepEqual(submissions[0].verified_ytd,{gross:1500,employee_nib:69.75,net:1430.25});
 history.resolve();await tick();
 assert.match($('#stage-actions').textContent,/Historical payment · locked/);
 for(const button of ['data-pdf','data-download','data-print'])assert.ok($('['+button+']'));
 admin=false;r={...r,status:'approved'};$('[data-back]').click();await tick();
 $('[data-open]').click();await tick();assert.equal($('#history-pay-panel'),null);
 ui.window.close();
}
console.log('PASS browser: sign-out and stale-session races, historical payment and private document actions.');
