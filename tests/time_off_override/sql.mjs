// Run from repository root with node tests/time_off_override/sql.mjs
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {setup,employee,uid} from './fixture.mjs';
import {execFileSync} from 'node:child_process';
const {db,as,hr,override,month,change,payroll}=await setup();
const ok=r=>{assert(!r.error,JSON.stringify(r));return r.data;};
const act=(f,p)=>f({...p,request_id:randomUUID()});
const request=(day,type='Vacation')=>act(hr,{op:'leave_request',start_date:day,end_date:day,leave_type:type,reason:'Original staff note'});
const revise=(r,changes={})=>({op:'leave_override',request_id:randomUUID(),version:r.version,id:r.id,
 leave_type:r.data.leave_type,start_date:r.data.start_date,end_date:r.data.end_date,status:'approved',
 note:'Schedule corrected',allow_short_notice:false,...changes});
const error=async(p,code='INVALID_HR_DATA')=>assert.equal((await override(p)).error,code);
const balance=async()=> (await month()).balance.available_minutes;
const history=async r=>ok(await hr({op:'audit',id:r.id}));
try {
 await as(11);
 const pending=ok(await request('2026-12-16'));
 const other=ok(await request('2026-12-18','Emergency'));
 const approved=revise(pending,{allow_short_notice:true});
 await error(approved,'ACCESS_DENIED');
 await as(10);
 ok(await act(hr,{op:'manager_save',employee_id:uid(12),active:true,version:0}));
 await as(12);
 await error(approved,'ACCESS_DENIED');
 assert.equal((await act(hr,{op:'leave_decide',id:pending.id,version:1,decision:'approved',note:'Late'})).error,'VACATION_NOTICE_REQUIRED');
 await as(null);await error(approved,'ACCESS_DENIED');
 await db.exec('RESET ROLE');
 const perms=(await db.query("select has_function_privilege('anon','public.custom_u_admin_time_off_override(jsonb)','execute') pub,has_function_privilege('anon','custom_u_production.admin_time_off_override(jsonb)','execute') inner_fn")).rows[0];
 assert.deepEqual(perms,{pub:false,inner_fn:false});
 await db.query("INSERT INTO custom_u_production.admin_events_159(kind,actor_id,source_id,detail) VALUES ('time_off',$1,$2,'{}')",[employee,pending.id]);
 await as(10);
 await error(revise(pending),'LEAVE_NOTICE_CONFIRM');
 await error(revise(pending,{leave_type:'Personal',start_time:'16:59'}),'LEAVE_NOTICE_CONFIRM');
 for(const bad of [{note:''},{note:'  \n '},{note:null},{employee_id:uid(10)},{status:'accepted'},{leave_type:'Fiction'},
  {start_time:'08:00'},{lieu_minutes:123},{version:undefined},{allow_short_notice:'yes'},{decided_by:uid(11)},
  {leave_type:'Personal',start_time:'25:00'},{leave_type:'Personal'},{start_date:'2026-02-30'},{reason:'rewrite'}])
  await error({...approved,...bad});
 await error(revise(pending,{status:'pending'}),'NO_LEAVE_CHANGE');
 await error(revise(pending,{end_date:'2026-12-15'}),'LEAVE_DATE_RANGE');
 await error(revise(pending,{end_date:'2026-12-18',allow_short_notice:true}),'LEAVE_OVERLAP');
 assert.equal((await history(pending)).length,1);
 const late=ok(await override(approved));
 assert.equal(late.data.status,'approved');assert.equal(late.data.admin_override.short_notice,true);
 assert.equal(late.data.reason,pending.data.reason);assert.equal(late.created_at,pending.created_at);
 assert.equal(late.employee_id,employee);assert.equal(late.version,2);
 assert.deepEqual(ok(await override(approved)),late);
 await error({...approved,note:'Other'},'REQUEST_CONFLICT');await error(revise(pending),'VERSION_CONFLICT');
 const declined=ok(await override(revise(late,{status:'declined'})));
 const reopened=ok(await override(revise(declined,{status:'pending',leave_type:'Personal',start_time:'17:00'})));
 assert(!('decided_by' in reopened.data));assert(!('decision_note' in reopened.data));
 const personal=ok(await override(revise(reopened,{start_time:'17:00'})));
 assert.equal(personal.data.admin_override.short_notice,false);
 const credit=ok(await change('earn_lieu',{day:'2026-12-12',lieu_minutes:240}));
 await error(revise(credit,{leave_type:'Other',start_date:'2026-12-11',end_date:'2026-12-11'}),'NOT_FOUND');
 const lieu=revise(personal,{leave_type:'Time in lieu',start_date:'2026-12-14',end_date:'2026-12-14',lieu_minutes:180});
 await error({...lieu,lieu_minutes:481},'LIEU_DURATION_EXCEEDS_DATES');
 await error({...lieu,lieu_minutes:300},'INSUFFICIENT_LIEU_BALANCE');
 await error({...lieu,start_date:'2026-11-30'},'LIEU_SPLIT_MONTH');
 const used=ok(await override(lieu));assert(!('start_time' in used.data));
 assert.equal(await balance(),60);
 const edited=ok(await override(revise(used,{lieu_minutes:225})));assert.equal(await balance(),15);
 const cancelled=ok(await override(revise(edited,{status:'cancelled',lieu_minutes:225})));
 assert.equal(await balance(),240);
 const restored=ok(await override(revise(cancelled,{leave_type:'Sick'})));
 assert.equal(await balance(),240);assert(!('lieu_minutes' in restored.data));
 const manual=ok(await change('use_lieu',{day:'2026-12-11',lieu_minutes:60}));
 await error(revise(manual,{lieu_minutes:120}),'USE_LIEU_LEDGER');
 const entries=await history(restored);
 assert.equal(entries.length,restored.version);
 assert.deepEqual(entries.at(-1).after_record,restored);
 for(let i=1;i<entries.length;i++)assert.deepEqual(entries[i].before_record,entries[i-1].after_record);
 execFileSync('python3',['-B','-c','import sys,json; from hr_rules import check_record; [check_record(r["after_record"]) for r in json.load(sys.stdin)]'],
  {input:JSON.stringify(entries),cwd:'production_history'});
 await db.exec('RESET ROLE');
 const alert=(await db.query('select detail from custom_u_production.admin_events_159')).rows;
 assert.deepEqual(alert,[{detail:{start_date:'2026-12-14',end_date:'2026-12-14'}}]);
 await as(10);
 const period={employee_id:employee,period_start:'2026-12-01',period_end:'2026-12-31'};
 for (const data of [
  {op:'pay_profile_save',employee_name:'Alex Example',version:0,reason:''},
  {op:'salary_save',id:randomUUID(),effective_from:'2026-01-01',effective_to:null,monthly_salary:1800,reason:'Fictional salary'},
  {op:'nib_category_save',effective_from:'2026-01-01',category:'ordinary',reason:'Fictional category'},
  {op:'opening_save',year:2026,through_date:'2025-12-31',gross:0,employee_nib:0,net:0,reference:'Test opening'}
 ])ok(await act(payroll,{...data,employee_id:employee}));
 const prefill=()=>payroll({op:'prefill',...period});
 const data={...(await prefill()).data,commission_amount:0,attendance:{hours_worked:157,days_absent:0,leave:[]}};
 const draft=ok(await act(payroll,{...period,op:'save',id:randomUUID(),version:0,replacement_of:null,data:{...data,manual_lieu_minutes:60}}));
 const newLieu=revise(restored,{leave_type:'Time in lieu',lieu_minutes:120});
 await error(newLieu,'LIEU_MANUAL_DRAFT');
 const auto=ok(await act(payroll,{...period,op:'save',id:draft.id,version:draft.version,replacement_of:null,data}));
 const toLock=ok(await override(newLieu));
 assert.equal((await prefill()).approved_lieu_minutes,180);
 const locked=ok(await act(payroll,{op:'approve',id:auto.id,version:auto.version}));
 assert.equal(locked.calculation.base_paid_hours,160);
 const move=revise(toLock,{start_date:'2027-01-04',end_date:'2027-01-04',lieu_minutes:120});
 await error(move,'LEAVE_PERIOD_LOCKED');
 await error(revise(other,{start_date:'2026-11-30',end_date:'2026-12-01'}),'LEAVE_PERIOD_LOCKED');
 const paid=ok(await act(payroll,{op:'pay',id:locked.id,version:locked.version,payment_date:'2026-12-15',amount:locked.calculation.total_paid,reference:'Local test'}));
 await error(revise(toLock,{status:'cancelled',lieu_minutes:120}),'LEAVE_PERIOD_LOCKED');
 assert.equal(await balance(),60);
 assert.deepEqual((await payroll({op:'run',id:paid.id})).run.statement,paid.statement);
 assert.equal((await history(toLock)).length,toLock.version);
 console.log('PASS: admin permission, validation, notice exception, status, dates, alerts, atomic lieu adjustments, audit, replay, payroll draft, approved and paid periods.');
}finally{await db.close();}
