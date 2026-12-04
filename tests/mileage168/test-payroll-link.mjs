import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const owner=randomUUID(),admin=randomUUID(),other=randomUUID();
const gate='a'.repeat(64),device='b'.repeat(64);
await db.exec(readFileSync('tests/payroll158/fixture.sql','utf8'));
await db.exec('CREATE TABLE custom_u_production.team_records_116(id uuid DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb);');
for(const [id,email,role] of [[owner,'driver@test.invalid','office'],[admin,'reviewer@test.invalid','admin'],[other,'other@test.invalid','office']]){
 await db.query('insert into auth.users values($1,$2)',[id,email]);
 await db.query('insert into custom_u_production.staff_members values($1,$2,true)',[id,role]);
 await db.query('insert into custom_u_production.staff_access_102 values($1,true)',[id]);
 await db.query("insert into custom_u_production.team_records_116(kind,employee_id,data) values ('profile',$1,$2)",[id,{full_name:'Fictional Employee'}]);
}
for(const p of ['20261201023038_payroll_release_147','20261202220000_payroll_live_158','20261203173000_historical_payroll_160'])
 await db.exec(readFileSync('supamigrations/'+p+'.sql','utf8'));
for(const p of ['20261204163500_mileage_claims','20261204163600_mileage_payroll_link'])
 await db.exec(readFileSync('supamigrations/'+p+'.sql','utf8'));
await db.exec('update custom_u_mileage.control set live_enabled=true,test_enabled=true');
async function rpc(who,fn,payload){
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[who,JSON.stringify({'x-customu-gateway':gate})]);
 await db.exec('set role authenticated');
 try{return (await db.query(`select public.${fn}($1::jsonb) as x`,[JSON.stringify({device_digest:device,...payload})])).rows[0].x;}
 finally{await db.exec('reset role');}
}
const mileage=(who,op,p={},mode='live')=>rpc(who,'custom_u_mileage_claims_168',{op,mode,...p});
const reimburse=(who,op,p={},mode='live')=>rpc(who,'custom_u_mileage_payroll_168',{op,mode,...p});
const payroll=(op,p={})=>rpc(admin,'custom_u_payroll_158',{request_id:randomUUID(),op,...p});
const good=x=>{assert.equal(x.error,undefined,JSON.stringify(x));return x};
const start='2026-11-01',end='2026-11-30',trip='2026-11-15';
await payroll('pay_profile_save',{employee_id:owner,employee_name:'Fictional Employee',version:0,reason:''}).then(good);
await payroll('salary_save',{id:randomUUID(),employee_id:owner,effective_from:'2026-01-01',effective_to:null,monthly_salary:1600,reason:'Fixture'}).then(good);
await payroll('nib_category_save',{employee_id:owner,effective_from:'2026-01-01',category:'ordinary',reason:'Fixture'}).then(good);
await payroll('opening_save',{employee_id:owner,year:2026,through_date:'2026-10-31',gross:0,employee_nib:0,net:0,reference:'Verified fictional zero opening'}).then(good);
const coords={employee_id:owner,period_start:start,period_end:end};
const def=good(await rpc(admin,'custom_u_payroll_158',{op:'prefill',...coords})).data;
const draft=good(await payroll('save',{id:randomUUID(),version:0,replacement_of:null,...coords,
 data:{...def,paid_hours:160,attendance:{hours_worked:160,days_absent:0,leave:[]},reimbursements:[{name:'Fictional parking',amount:5}]}})).data;
const snapshots=await db.query('select id,version,case when status=\'draft\' then calculation end as snapshot from custom_u_payroll.runs');
const photos=JSON.parse(execFileSync('python',['-c',"import sys,base64,json; sys.path.extend(['production_history','tests/mileage168']); from photo_fixture import fixture; from mileage_photo import pair; print(json.dumps([base64.b64encode(p.data).decode() for p in pair(fixture(1000),fixture(1020))]))"]).toString());
await mileage(admin,'price',{effective:trip,price:6,fuel:'gasoline',source:'Fictional receipt'}).then(good);
const v=good(await mileage(admin,'vehicle',{employee:owner,mpg:24,fuel:'gasoline',name:'Fixture vehicle'})).id;
const id=randomUUID();
await mileage(owner,'submit',{id,revision:0,vehicle:v,trip,purpose:'Fictional delivery',opening:1000,closing:1020,unit:'km',excluded:0,opening_photo:photos[0],closing_photo:photos[1]}).then(good);
await mileage(admin,'review',{id,revision:1,decision:'approved',note:'',opening_verified:true,closing_verified:true}).then(good);
const entry={id,revision:1,run:draft.id,run_version:draft.version};
assert.equal((await reimburse(admin,'link',entry,'test')).error,'PAYROLL_MILEAGE_LIVE_ONLY');
assert.equal((await reimburse(other,'link',entry)).error,'ACCESS_DENIED');
assert.equal((await reimburse(admin,'link',{...entry,run_version:5000})).error,'OPEN_DRAFT_PAY_RUN_REQUIRED');
assert.deepEqual((await db.query('select id,version,case when status=\'draft\' then calculation end as snapshot from custom_u_payroll.runs')).rows,snapshots.rows);
assert.equal(good(await reimburse(admin,'routes',{id})).runs[0].id,draft.id);
await mileage(admin,'cash',{id,revision:1}).then(good);
assert.equal((await reimburse(admin,'link',entry)).error,'SETTLEMENT_METHOD_ALREADY_SELECTED');
await mileage(admin,'cancel',{id,revision:1,note:'Not paid; switch to payroll.'}).then(good);
await reimburse(admin,'link',entry).then(good);
await reimburse(admin,'link',entry).then(good);
assert.equal((await mileage(admin,'cash',{id,revision:1})).error,'SETTLEMENT_METHOD_ALREADY_SELECTED');
const get=async()=>good(await rpc(admin,'custom_u_payroll_158',{op:'run',id:draft.id})).run;
const linked=await get();assert.equal(linked.data.reimbursements.length,2);
assert.equal(linked.data.reimbursements[1].amount,3.11);
for(const k of ['gross','employee_nib','employer_nib','net'])assert.equal(linked.calculation[k],draft.calculation[k]);
assert.equal(linked.calculation.total_paid,Math.round((draft.calculation.total_paid+3.11)*100)/100);
assert.equal((await payroll('save',{id:draft.id,version:linked.version,replacement_of:null,...coords,data:draft.data})).error,'INVALID_PAYROLL_DATA');
assert.equal((await payroll('discard',{id:draft.id,version:linked.version,reason:'Fixture'})).error,'INVALID_PAYROLL_DATA');
await reimburse(admin,'unlink',{...entry,run_version:linked.version,reason:'Fixture unlink'}).then(good);
const unlinked=await get();assert.equal(unlinked.data.reimbursements.length,1);
await reimburse(admin,'link',{...entry,run_version:unlinked.version}).then(good);
const refreshed=await get();
const ready=good(await payroll('approve',{id:draft.id,version:refreshed.version})).data;
assert.equal((await reimburse(admin,'unlink',{...entry,run_version:ready.version,reason:'Should not reopen.'})).error,'OPEN_DRAFT_PAY_RUN_REQUIRED');
const paid=good(await payroll('pay',{id:draft.id,version:ready.version,payment_date:end,amount:ready.calculation.total_paid,reference:'Fictional pay reference'})).data;
assert.equal(paid.statement.reimbursements.length,2);
assert.match(paid.statement.reimbursements[1].name,/Mileage Reimbursement/);
assert.equal(good(await mileage(owner,'get',{id})).settlement.state,'paid');
assert.equal((await mileage(admin,'cancel',{id,revision:1,note:'Denied after payment'})).error,'PENDING_CASH_AND_REASON_REQUIRED');
console.log('Passed actual payroll SQL: isolated fixture only, draft link/unlink, replay, locked line, unchanged wages and NIB, paid statement and single settlement.');
await db.close();
