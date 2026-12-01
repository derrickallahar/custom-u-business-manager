import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(), uid=n=>`14300000-0000-4000-8000-${String(n).padStart(12,'0')}`;
await db.exec(fs.readFileSync('tests/payroll146/fixture.sql','utf8'));
for(const [n,name] of [[10,'admin'],[11,'manager'],[12,'reviewer'],[13,'alex'],[14,'blair'],[15,'other-manager']]){
 await db.query('INSERT INTO auth.users VALUES($1,$2)',[uid(n),name+'@onboarding.example.invalid']);
 await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[uid(n),n===10?'admin':'office']);
 await db.query('INSERT INTO custom_u_production.staff_access_102 VALUES($1,true)',[uid(n)]);
}
await db.exec(fs.readFileSync('staging/payroll/migrations/'+fs.readdirSync('staging/payroll/migrations')[0],'utf8'));
const cases=JSON.parse(fs.readFileSync('tests/payroll146/cases.json'));
const as=async(n,network='yes')=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('test.network',$2,false)",[n?uid(n):'',network]);await db.exec('SET ROLE authenticated');};
const rpc=async p=>(await db.query('select public.custom_u_payroll_staging_146($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
const action=p=>rpc({request_id:randomUUID(),...p});
const good=r=>{assert.ok(!r.error,JSON.stringify(r));return r;};
const err=async(p,e)=>assert.equal((await action(p)).error,e,JSON.stringify(p));
const save=(data,n=13,start='2026-11-01',end='2026-11-30')=>({op:'save',id:randomUUID(),version:0,employee_id:uid(n),period_start:start,period_end:end,data});
await as(null);assert.equal((await rpc({op:'home'})).error,'ACCESS_DENIED');
await as(11,'no');assert.equal((await rpc({op:'home'})).error,'ACCESS_DENIED');
await as(10);good(await action({op:'access_save',user_id:uid(11),active:true}));
await as(12);assert.equal(good(await rpc({op:'home'})).payroll,false);await err(save(cases.base),'ACCESS_DENIED');
await as(11);
let calc=good(await rpc({op:'preview',data:cases.base}));assert.deepEqual(calc.issues,[]);assert.equal(calc.gross,1600);assert.equal(calc.employee_nib,74.4);assert.equal(calc.employer_nib,106.4);assert.equal(calc.total_paid,1525.6);
calc=good(await rpc({op:'preview',data:cases.commission}));assert.equal(calc.commission,190);assert.equal(calc.gross,2030);assert.equal(calc.employee_nib,94.4);assert.equal(calc.employer_nib,135);assert.equal(calc.net,1910.6);assert.equal(calc.total_paid,1970.6);
const hourly={...cases.base,pay_basis:'hourly',paid_hours:37.5,base_rate:12.25,base_pay:null,nib:{...cases.base.nib,insurable_earnings:459.38}};
assert.equal(good(await rpc({op:'preview',data:hourly})).base,459.38);
for(const d of [{...cases.base,paid_hours:null},{...cases.base,base_rate:null},{...cases.base,review_reference:''},{...cases.base,nib:{...cases.base.nib,ceiling:null}},{...cases.base,deductions:[{name:'Too much',amount:2000}]}]) assert.ok(good(await rpc({op:'preview',data:d})).issues.length);
for(const d of [{...cases.base,bank_account:'sensitive'},{...cases.base,paid_hours:-1},{...cases.base,base_pay:'1600'},{...cases.base,nib:{...cases.base.nib,employee_percent:110}},{...cases.base,commissions:[{...cases.commission.commissions[0],percent:-1}]}]) assert.equal((await rpc({op:'preview',data:d})).error,'INVALID_PAYROLL_DATA');
let req={...save({...cases.base,paid_hours:null}),request_id:randomUUID()};let r=good(await rpc(req)).data;assert.deepEqual(await rpc(req),{data:r});
await err({...req,data:cases.base},'REQUEST_CONFLICT');
await err({op:'approve',id:r.id,version:r.version},'REVIEW_REQUIRED');
await err({...save(cases.base),period_start:'2026-11-12'},'OVERLAPPING_PAY_PERIOD');
await err({...save(cases.base),period_start:'2026-02-29'},'INVALID_PAYROLL_DATA');
r=good(await action({...req,request_id:randomUUID(),version:r.version,data:cases.base})).data;
await err({...req,request_id:randomUUID(),version:1,data:cases.base},'VERSION_CONFLICT');
r=good(await action({op:'approve',id:r.id,version:r.version})).data;
await err({...req,request_id:randomUUID(),version:r.version,data:cases.base},'REOPEN_REQUIRED');
await err({op:'reopen',id:r.id,version:r.version,reason:''},'REOPEN_REASON_REQUIRED');
r=good(await action({op:'reopen',id:r.id,version:r.version,reason:'Verify fictional reviewed hours'})).data;
r=good(await action({op:'approve',id:r.id,version:r.version})).data;
let pay={op:'pay',id:r.id,version:r.version,payment_date:'2026-11-30',amount:1525.6,reference:'TEST-PAYMENT-A'};
await err(pay,'VERIFIED_YTD_REQUIRED');
let opening={op:'opening_save',employee_id:uid(13),year:2026,through_date:'2026-10-31',gross:16000,employee_nib:744,net:15256,reference:'Verified fictional opening ledger'};
good(await action(opening));
await err({...pay,amount:1525.61},'PAYMENT_DETAILS_MISMATCH');await err({...pay,payment_date:'2099-11-30'},'PAYMENT_DETAILS_MISMATCH');
pay.request_id=randomUUID();r=good(await rpc(pay)).data;assert.deepEqual(await rpc(pay),{data:r});assert.equal(r.status,'paid');assert.equal(r.delivery_status,'available');assert.deepEqual(r.statement.ytd,{gross:17600,employee_nib:818.4,net:16781.6});
await err({...opening,net:0},'OPENING_LOCKED');await err({op:'reopen',id:r.id,version:r.version,reason:'Attempt'},'PAID_RECORD_LOCKED');
await as(13);const statement=good(await rpc({op:'statement',id:r.id})).statement;assert.equal(statement.actual_paid,1525.6);assert.ok(!JSON.stringify(statement).includes('review_reference'));assert.ok(!JSON.stringify(statement).includes('TEST-PAYMENT'));
assert.equal((await rpc({op:'run',id:r.id})).error,'NOT_FOUND');await err(save(cases.base),'ACCESS_DENIED');
good(await rpc({op:'pdf_failed',id:r.id}));await as(11);assert.equal(good(await rpc({op:'home'})).runs.find(x=>x.id===r.id).delivery_status,'needs_attention');
await as(13);assert.deepEqual(good(await rpc({op:'pdf_opened',id:r.id})).statement,statement);
for(const n of [12,14,15]){await as(n);for(const op of ['run','statement','pdf_failed','pdf_opened'])assert.equal((await rpc({op,id:r.id})).error,'NOT_FOUND');assert.deepEqual(good(await rpc({op:'home'})).runs,[]);}
await as(11);let b=good(await action(save(cases.commission,14))).data;b=good(await action({op:'approve',id:b.id,version:b.version})).data;
good(await action({...opening,employee_id:uid(14),gross:0,employee_nib:0,net:0,reference:'Verified fictional zero prior payroll'}));
b=good(await action({op:'pay',id:b.id,version:b.version,payment_date:'2026-11-30',amount:1970.6,reference:'TEST-PAYMENT-B'})).data;
assert.deepEqual(b.statement.ytd,{gross:2030,employee_nib:94.4,net:1910.6});
// Paid-date ordering and verified ledger accumulation, independent of attendance.
good(await action({...opening,employee_id:uid(15),through_date:'2026-09-30',gross:0,employee_nib:0,net:0}));
for(const [start,end,paidDate,mult] of [['2026-10-01','2026-10-31','2026-10-31',1],['2026-11-01','2026-11-30','2026-11-30',2]]){
 let t=good(await action(save({...cases.base,employee_name:'Jordan Example (fictional)',staff_id:'TEST-015'},15,start,end))).data;
 t=good(await action({op:'approve',id:t.id,version:t.version})).data;
 t=good(await action({op:'pay',id:t.id,version:t.version,payment_date:paidDate,amount:1525.6,reference:'Fictional chronological ledger'})).data;
 assert.deepEqual(t.statement.ytd,{gross:1600*mult,employee_nib:74.4*mult,net:1525.6*mult});
}
let back=good(await action(save(cases.base,15,'2026-09-01','2026-09-30'))).data;
back=good(await action({op:'approve',id:back.id,version:back.version})).data;
await err({op:'pay',id:back.id,version:back.version,payment_date:'2026-10-15',amount:1525.6,reference:'Backdated attempt'},'BACKDATED_PAYMENT_REVIEW_REQUIRED');
const audit=good(await rpc({op:'run',id:r.id})).history;
assert.ok(audit.some(a=>a.action==='reopen'&&a.reason==='Verify fictional reviewed hours'&&a.actor_id===uid(11)&&a.happened_at));
assert.equal(audit.filter(a=>a.action==='pay').length,1);
// A valid token and knowledge of IDs do not bypass fresh permission checks.
await as(10);good(await action({op:'access_save',user_id:uid(11),active:false}));await as(11);assert.equal((await rpc({op:'statement',id:r.id})).error,'NOT_FOUND');assert.equal((await rpc(pay)).error,'ACCESS_DENIED');
await assert.rejects(()=>db.query('select * from custom_u_payroll_staging.runs'),/permission denied/);await assert.rejects(()=>db.query('select custom_u_payroll_staging.calculate($1)',[cases.base]),/permission denied/);
await db.exec('RESET ROLE; SET ROLE anon');await assert.rejects(()=>rpc({op:'home'}),/permission denied/);
fs.mkdirSync('/tmp/payroll146',{recursive:true});fs.writeFileSync('/tmp/payroll146/statements.json',JSON.stringify([statement,b.statement]));
await db.close();console.log('PASS payroll SQL: base/hourly/overtime/commission, exact rounding, exclusions, deductions/reimbursement, required fields, reviewed YTD, payment reconciliation, approval/reopen audit, immutable paid records, duplicate retry protection, private statement/failure/retry, cross-employee/HR/anonymous/direct-table denial and revoked access.');
