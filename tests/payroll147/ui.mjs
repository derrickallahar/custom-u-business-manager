import fs from 'node:fs';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {JSDOM} from 'jsdom';
const html=fs.readFileSync('production_history/static/payroll.html','utf8'),script=fs.readFileSync('production_history/static/payroll.js','utf8'),calls=[],opened=[];
const record={id:'14700000-0000-4000-8000-000000000013',employee_id:'employee',employee_name:'Alex Example',status:'draft',version:1,replacement_of:null,period_start:'2026-11-01',period_end:'2026-11-30',data:JSON.parse(fs.readFileSync('tests/payroll147/cases.json')).base,calculation:{issues:[],gross:1600,total_deductions:74.4,net:1525.6,reimbursement:0,total_paid:1525.6,employer_nib:106.4}};
let employee=false,revoked=false,run=structuredClone(record);
const dom=new JSDOM(html,{url:'https://manager.example.invalid',runScripts:'outside-only'}),w=dom.window,$=s=>w.document.querySelector(s),tick=()=>new Promise(r=>setTimeout(r,25));
w.AbortSignal=AbortSignal;w.crypto.randomUUID=randomUUID;w.open=(...args)=>opened.push(args);w.CustomUClock={mount(){},unmount(){}};
w.fetch=async(path,options)=>{let out,status=200;if(path==='/api/session')out={payroll_enabled:true,crm_enabled:true,onboarding_enabled:true,me:{user_id:'admin',role:'admin',email:'admin@example.invalid'}};else if(path==='/api/logout')out={ok:true};else{
const p=JSON.parse(options.body);calls.push(p);
if(revoked){out={error:'ACCESS_DENIED'};status=403;}
else if(p.op==='home')out={user_id:employee?'employee':'admin',admin:!employee,payroll:!employee,people:employee?[]:[{id:'employee',name:'Alex Example'}],runs:[run],openings:[],grants:[]};
else if(p.op==='run')out={run,history:[]};else if(p.op==='save'){run={...run,id:p.id,status:'draft',data:p.data,replacement_of:p.replacement_of};out={data:run};}
else if(p.op==='preview')out=run.calculation;else if(p.op==='approve'){run.status='approved';out={data:run};}
else if(p.op==='pay'){run.status='paid';run.payslip_number='CU-PS-2026-000001';run.payment_date='2026-11-30';out={data:run};}
else if(p.op==='void'){run.status='void';out={data:run};}else out={};}
return{ok:status===200,status,json:async()=>structuredClone(out)};};
w.eval(fs.readFileSync('production_history/static/workspace-shell.js','utf8'));w.eval(script);await tick();assert.ok($('.cu-sidebar'));assert.ok($('.cu-sidebar a[href="/hr/payroll"]'));assert.equal($('#workspace').hidden,false);assert.equal($('[data-tab="access"]').hidden,false);
$('[data-open]').click();await tick();assert.equal($('[data-field="paid_hours"]').value,'160');
$('#pay-month').value='2028-02';$('#pay-month').dispatchEvent(new w.Event('change',{bubbles:true}));assert.equal($('[data-field="period_end"]').value,'2028-02-29');
$('[data-add="commissions"]').click();assert.equal(w.document.querySelectorAll('[data-line="commissions"]').length,1);$('[data-remove]').click();
$('#calculate').click();await tick();assert.ok($('#calculation').textContent.includes('1,525.60'));
$('#approve').click();await tick();assert.match($('#status').textContent,/Confirm the payroll review/);assert.ok(!calls.some(p=>p.op==='approve'));
$('#review-check').checked=true;$('#approve').click();await tick();assert.ok($('#pay'));assert.ok($('#pay-form fieldset').disabled);
$('#pay-date').value='2026-11-30';$('#pay-ref').value='Fictional payment';$('#pay').click();await tick();assert.ok($('#void'));assert.equal($('#pay'),null);
$('[data-pdf]').click();await tick();assert.ok(opened.at(-1)[0].startsWith('/api/payroll/payslip.pdf?id='));assert.equal(opened.at(-1)[2],'noopener');
$('#void-reason').value='Duplicate entry';$('#void-ref').value='Fictional reconciliation';$('#void-confirm').checked=true;$('#void').click();await tick();assert.ok($('#replace'));
$('#replace').click();await tick();assert.equal($('#employee').disabled,true);$('#pay-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
const saved=calls.findLast(p=>p.op==='save');assert.equal(saved.replacement_of,record.id);assert.notEqual(saved.id,record.id);assert.equal(saved.version,0);
$('[data-tab="opening"]').click();await tick();assert.ok($('#opening-form'));assert.ok(!$('#content').textContent.includes('staged'));
$('[data-tab="backup"]').click();await tick();assert.ok($('#backup-form'));$('[data-tab="access"]').click();await tick();assert.ok($('#access-form'));
$('#logout').click();await tick();assert.equal($('#workspace').hidden,true);assert.equal($('#content').textContent,'');
employee=true;run.status='paid';w.eval(script);await tick();assert.equal($('[data-tab="access"]').hidden,true);assert.equal($('[data-tab="opening"]').hidden,true);assert.equal($('[data-tab="backup"]').hidden,true);assert.equal($('#new'),null);assert.equal($('[data-open]'),null);assert.ok($('[data-pdf]'));
revoked=true;$('#refresh').click();await tick();assert.equal($('#workspace').hidden,true);assert.equal($('#content').textContent,'');
dom.window.close();console.log('PASS integrated UI: monthly leap-year dates, editable inputs, approval, actual payment, private preview, void/replacement link, backup/opening/access, employee-only view and revoked-session clearing.');
