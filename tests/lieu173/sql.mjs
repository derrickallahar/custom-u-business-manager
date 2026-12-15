// Run from repository root with node tests/lieu173/sql.mjs. No hosted connections.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,employee,uid} from './fixture.mjs';

const {db,as,payroll,hr,lieu,change,month}=await fixture();
const ok=r=>{assert.ok(!r.error,JSON.stringify(r));return r;};
const action=(fn,p)=>fn({request_id:randomUUID(),...p});
const balance=async()=>ok(await month()).balance.available_minutes;
const cancel=(r,id=randomUUID())=>lieu({op:'cancel_lieu',employee_id:employee,id:r.id,version:r.version,
 day:r.data.day||r.data.start_date,reason:'Correct test entry',request_id:id});
const period={employee_id:employee,period_start:'2026-12-01',period_end:'2026-12-31'};
const prefill=async()=>ok(await payroll({op:'prefill',...period}));
try{
 for(const user of [null,11,12]){
  await as(user);
  assert.equal((await month()).error,'ACCESS_DENIED');
  for(const op of ['earn_lieu','use_lieu','cancel_lieu'])assert.equal((await change(op)).error,'ACCESS_DENIED');
 }
 await as(10);
 for(const [params,error] of [
  [{employee_id:uid(13)},'STAFF_REQUIRED'],[{employee_id:uid(88)},'STAFF_REQUIRED'],
  [{reason:'  '},'INVALID_HR_DATA'],[{lieu_minutes:0},'INVALID_HR_DATA'],
  [{lieu_minutes:1.5},'INVALID_HR_DATA'],[{lieu_minutes:'60'},'INVALID_HR_DATA'],
  [{lieu_minutes:961},'LIEU_EARN_LIMIT'],[{day:'2026-12-16'},'LIEU_DATE_RANGE'],
  [{day:'2026-03-01'},'LIEU_DATE_RANGE'],[{day:'2026-11-31'},'INVALID_HR_DATA'],
  [{status:'approved'},'INVALID_HR_DATA']
 ])assert.equal((await change('earn_lieu',params)).error,error);
 assert.equal((await change('use_lieu')).error,'INSUFFICIENT_LIEU_BALANCE');
 assert.equal((await change('use_lieu',{day:'2026-12-12'})).error,'LIEU_DURATION_EXCEEDS_DATES');
 assert.equal((await change('use_lieu',{lieu_minutes:481})).error,'LIEU_DURATION_EXCEEDS_DATES');
 const request_id=randomUUID();
 const params={request_id,day:'2026-11-28',lieu_minutes:255};
 const earned=ok(await change('earn_lieu',params)).data;
 assert.deepEqual(ok(await change('earn_lieu',params)).data,earned);
 assert.equal((await change('earn_lieu',{...params,lieu_minutes:10})).error,'REQUEST_CONFLICT');
 assert.equal((await change('earn_lieu',{day:params.day})).error,'LIEU_CREDIT_EXISTS');
 assert.equal((await month()).entries.length,0);
 assert.equal(await balance(),255);
 assert.equal((await month(undefined,uid(12))).balance.available_minutes,0);
 const shift=async date=>ok(await action(hr,{op:'shift_add',employee_id:employee,start:date+'T09:00:00-05:00',end:date+'T10:45:00-05:00',reason:'Fictional weekend'})).data;
 const approve=r=>action(hr,{op:'lieu_decide',id:r.id,version:r.version,decision:'approved',note:'Fictional approval'});
 const lateShift=await shift(params.day);
 assert.equal((await approve(lateShift)).error,'INVALID_HR_DATA');
 assert.equal(await balance(),255);
 const weekend=await shift('2026-12-05');
 assert.equal((await change('earn_lieu',{day:'2026-12-05'})).error,'LIEU_CREDIT_EXISTS');
 assert.equal((await month()).entries[0].eligible,105);
 ok(await approve(weekend));assert.equal((await approve(weekend)).error,'VERSION_CONFLICT');
 assert.equal(await balance(),360);
 await as(11);
 const view={op:'view',from:'2026-12-01',to:'2026-12-31'};
 assert.deepEqual(ok(await hr(view)).lieu_balances.map(b=>b.available_minutes),[360]);
 const pending=ok(await action(hr,{op:'leave_request',leave_type:'Time in lieu',start_date:'2026-12-08',end_date:'2026-12-08',lieu_minutes:60,reason:'Fictional request'})).data;
 await as(10);
 assert.equal((await change('use_lieu',{day:'2026-12-08'})).error,'LEAVE_OVERLAP');
 ok(await action(hr,{op:'leave_cancel',id:pending.id,version:1,note:'Synthetic cancellation'}));
 const temp=ok(await change('use_lieu',{lieu_minutes:61})).data;
 assert.equal(await balance(),299);
 const replay=randomUUID();
 const cancelled=ok(await cancel(temp,replay));assert.deepEqual(await cancel(temp,replay),cancelled);
 assert.equal((await cancel(temp)).error,'VERSION_CONFLICT');assert.equal(await balance(),360);
 const adjustment=ok(await change('earn_lieu',{day:'2026-12-01',lieu_minutes:37})).data;
 assert.equal(await balance(),397);ok(await cancel(adjustment));assert.equal(await balance(),360);
 assert.equal(ok(await hr({op:'audit',id:adjustment.id})).data.length,2);
 const employee_id=employee;
 for(const data of [
  {op:'pay_profile_save',employee_id,employee_name:'Alex Example',version:0,reason:''},
  {op:'salary_save',id:randomUUID(),employee_id,effective_from:'2026-01-01',effective_to:null,monthly_salary:1600,reason:'Fictional salary'},
  {op:'nib_category_save',employee_id,effective_from:'2026-01-01',category:'ordinary',reason:'Test category'},
  {op:'opening_save',employee_id,year:2026,through_date:'2025-12-31',gross:0,employee_nib:0,net:0,reference:'Test opening'}
 ])ok(await action(payroll,data));
 assert.equal((await prefill()).approved_lieu_minutes,0);
 const first={day:'2026-12-08',lieu_minutes:95,request_id:randomUUID()};
 const used=ok(await change('use_lieu',first)).data;
 assert.deepEqual(ok(await change('use_lieu',first)).data,used);
 assert.equal((await change('use_lieu',{day:first.day})).error,'LEAVE_OVERLAP');
 assert.equal((await change('use_lieu',{lieu_minutes:266})).error,'INSUFFICIENT_LIEU_BALANCE');
 ok(await change('use_lieu',{lieu_minutes:145}));
 assert.equal(await balance(),120);
 assert.equal((await cancel(earned)).error,'LIEU_ALREADY_USED');
 assert.equal(ok(await payroll({op:'home'})).runs.length,0);
 const pre=await prefill();
 assert.equal(pre.approved_lieu_minutes,240);
 assert.equal(ok(await payroll({op:'prefill',employee_id,period_start:'2026-11-01',period_end:'2026-11-30'})).approved_lieu_minutes,0);
 const inputs=(hours_worked,leave=[])=>({...pre.data,commission_amount:0,attendance:{hours_worked,days_absent:leave.length,leave}});
 for(const [worked,applied,paid,leave] of [[156,240,160],[158,120,160],[160,0,160],[150,240,154],[148,240,160,[{category:'vacation',days:1}]]]){
  const calc=ok(await payroll({op:'preview',...period,data:inputs(worked,leave)}));
  assert.deepEqual([calc.time_coverage.applied_lieu_minutes,calc.base_paid_hours],[applied,paid]);
 }
 const draft=ok(await action(payroll,{op:'save',id:randomUUID(),version:0,replacement_of:null,...period,data:{...inputs(156),manual_lieu_minutes:60}})).data;
 assert.equal((await change('use_lieu',{day:'2026-12-15'})).error,'LIEU_MANUAL_DRAFT');
 const auto=ok(await action(payroll,{op:'save',id:draft.id,version:draft.version,replacement_of:null,...period,data:inputs(156)})).data;
 assert.equal(await balance(),120);
 const approved=ok(await action(payroll,{op:'approve',id:auto.id,version:auto.version})).data;
 assert.equal(approved.calculation.base_paid_hours,160);assert.equal(await balance(),120);
 assert.equal((await change('use_lieu',{day:'2026-12-15'})).error,'LIEU_PERIOD_LOCKED');
 assert.equal((await cancel(used)).error,'LIEU_PERIOD_LOCKED');
 assert.equal((await action(hr,{op:'leave_cancel',id:used.id,version:used.version,note:'Try old route'})).error,'INVALID_HR_DATA');
 ok(await action(payroll,{op:'pay',id:approved.id,version:approved.version,payment_date:'2026-12-15',amount:approved.calculation.total_paid,reference:'Local test'}));
 assert.equal(await balance(),120);assert.equal((await cancel(used)).error,'LIEU_PERIOD_LOCKED');
 console.log('PASS · 6h earned, 4h used in two entries, 2h left. No run until requested. 156h + 4h = 160h. Access, weekly clock, cancellations, retries, cap, approvals and payment checked.');
}finally{await db.close();}
