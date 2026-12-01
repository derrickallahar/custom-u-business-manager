import fs from 'node:fs';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {JSDOM} from 'jsdom';
const html=fs.readFileSync('production_history/static/payroll.html','utf8'),script=fs.readFileSync('production_history/static/payroll.js','utf8');
const pre=JSON.parse(fs.readFileSync('/tmp/payroll148/prefill.json')),saved=JSON.parse(fs.readFileSync('/tmp/payroll148/run.json'));
const calls=[],opened=[],employeeId=saved.run.employee_id;let employee=false,hr=false,revoked=false,record=structuredClone(saved.run),salary=1600;
record.status='draft';record.version=1;record.payslip_number=null;
const dom=new JSDOM(html,{url:'https://manager.example.invalid',runScripts:'outside-only'}),w=dom.window,$=s=>w.document.querySelector(s),tick=(ms=40)=>new Promise(r=>setTimeout(r,ms));
w.AbortSignal=AbortSignal;w.crypto.randomUUID=randomUUID;w.open=(...args)=>opened.push(args);w.CustomUClock={mount(){},unmount(){}};
w.fetch=async(path,options)=>{let out,status=200;if(path==='/api/session')out={payroll_enabled:true,crm_enabled:true,onboarding_enabled:true,me:{user_id:employee?'employee':'admin',role:employee?'office':'admin',email:'test@example.invalid'}};else if(path==='/api/logout')out={ok:true};else{
 const p=JSON.parse(options.body);calls.push(p);
 if(revoked){out={error:'ACCESS_DENIED'};status=403;}
 else if(p.op==='home')out={user_id:employee?'employee':'admin',admin:!employee&&!hr,payroll:!employee&&!hr,manage_profiles:!employee,people:employee?[]:[{id:employeeId,name:'Alex Example (fictional)'}],runs:[record],openings:[],grants:[]};
 else if(p.op==='prefill'){const value=p.period_start==='2026-10-01'?1500:p.period_start==='2026-11-01'?salary:p.period_start==='2025-12-01'?null:1800;out={...pre,data:{...pre.data,base_pay:value,base_rate:value,commission_amount:0},salary:{...pre.salary,valid:value!==null,monthly_salary:value,effective_from:p.period_start,reason:value===null?'No valid HR salary rate covers this pay period.':undefined}};}
 else if(p.op==='run')out={run:record,history:saved.history};
 else if(p.op==='save'){record={...record,id:p.id,data:p.data,status:'draft',version:record.version+1};out={data:record};}
 else if(p.op==='preview')out={...record.calculation,gross:p.data.base_pay+p.data.commission_amount};
 else if(p.op==='approve'){record.status='approved';out={data:record};}
 else if(p.op==='pay'){await tick(80);record.status='paid';record.payslip_number='CU-PS-2026-000004';record.payment_date='2026-11-30';out={data:record};}
 else if(p.op==='pay_profile')out={profile:{staff_id:'TEST-148',version:1},rates:[{id:'rate',effective_from:'2026-11-01',effective_to:null,monthly_salary:1600,archived_at:null}],history:[]};
 else out={};
 }return{ok:status===200,status,json:async()=>structuredClone(out)};};
w.eval(script);await tick();assert.equal($('#workspace').hidden,false);
$('#new').click();await tick();assert.ok($('#salary-display'));assert.equal($('[data-field="employee_name"]').readOnly,true);
$('#pay-month').value='2026-11';$('#pay-month').dispatchEvent(new w.Event('change',{bubbles:true}));await tick();assert.match($('#salary-display').textContent,/1,600\.00/);assert.equal($('[data-field="paid_hours"]').value,'160');assert.ok($('#nib-review').open);
assert.equal($('[data-part="sales"]'),null);assert.equal($('[data-part="cost"]'),null);assert.equal($('[data-part="percent"]'),null);
$('[data-field="commission_amount"]').value='20';$('[data-field="commission_amount"]').dispatchEvent(new w.Event('input',{bubbles:true}));await tick(350);assert.match($('#calculation').textContent,/1,620\.00/);
$('#pay-month').value='2026-10';$('#pay-month').dispatchEvent(new w.Event('change',{bubbles:true}));await tick();assert.match($('#salary-display').textContent,/1,500\.00/);
$('#pay-month').value='2025-12';$('#pay-month').dispatchEvent(new w.Event('change',{bubbles:true}));await tick();assert.equal($('#salary-display').textContent,'Review required');assert.match($('#calculation').textContent,/Totals are unavailable/);assert.equal($('#calculation .summary'),null);
$('#pay-month').value='2028-02';$('#pay-month').dispatchEvent(new w.Event('change',{bubbles:true}));await tick();assert.equal($('[data-field="period_end"]').value,'2028-02-29');
$('[data-back]').click();await tick();$('[data-open]').click();await tick();assert.equal($('#pay-month').disabled,true);assert.match($('#salary-display').textContent,/1,600\.00/);
salary=1650;$('#reload-salary').click();await tick();assert.match($('#salary-display').textContent,/1,650\.00/);assert.equal($('[data-field="base_pay"]').value,'1650');assert.equal(record.data.base_pay,1600);
$('#pay-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(calls.findLast(p=>p.op==='save').data.base_pay,1650);assert.equal(calls.findLast(p=>p.op==='save').data.commission_amount,20);
$('#approve').click();await tick();assert.match($('#status').textContent,/Confirm the payroll review/);assert.equal(calls.filter(p=>p.op==='approve').length,0);
$('#review-check').checked=true;$('#approve').click();await tick();assert.ok($('#pay-form fieldset').disabled);
$('#pay-date').value='2026-11-30';$('#pay-ref').value='Fictional bank reference';$('#pay').click();$('#pay').click();await tick(150);assert.equal(calls.filter(p=>p.op==='pay').length,1);assert.equal($('#pay'),null);assert.match($('#stage-actions').textContent,/Paid · locked/);
$('[data-pdf]').click();await tick();assert.match(opened.at(-1)[0],/^\/api\/payroll\/payslip.pdf/);assert.equal(opened.at(-1)[2],'noopener');
$('[data-tab="profiles"]').click();await tick();assert.ok($('#salary-form'));assert.equal($('#profile-staff-id').value,'TEST-148');
$('#salary-from').value='2027-01-01';$('#salary-amount').value='1800';$('#salary-reason').value='Fictional approved change';$('#salary-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(calls.findLast(p=>p.op==='salary_save').monthly_salary,1800);
$('#logout').click();await tick();assert.equal($('#content').textContent,'');assert.equal($('#workspace').hidden,true);
employee=true;w.eval(script);await tick();assert.equal($('#new'),null);assert.equal($('[data-tab="profiles"]').hidden,true);assert.equal($('[data-tab="access"]').hidden,true);assert.ok($('[data-pdf]'));
revoked=true;$('#refresh').click();await tick();assert.equal($('#workspace').hidden,true);assert.equal($('#content').textContent,'');
dom.window.close();console.log('PASS 148 UI: historical/month/leap dates, prefilled read-only salary, amount-only commission, NIB review, explicit salary refresh/save, approval, double-click lock, private PDF, HR salary editing, employee view and access clearing.');
