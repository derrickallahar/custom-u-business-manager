import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const uid=n=>'16000000-0000-4000-8000-'+String(n).padStart(12,'0');
const file=f=>db.exec(fs.readFileSync(f,'utf8'));
await file('tests/payroll158/fixture.sql');
await db.exec('CREATE TABLE custom_u_production.team_records_116(id uuid DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb);');
for(const [n,role] of [[10,'admin'],[11,'office'],[12,'office']]){
 await db.query('INSERT INTO auth.users VALUES($1,$2)',[uid(n),'fictional-'+n+'@example.invalid']);
 await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[uid(n),role]);
 await db.query('INSERT INTO custom_u_production.staff_access_102 VALUES($1,true)',[uid(n)]);
}
for(const f of ['20261201023038_payroll_release_147','20261202220000_payroll_live_158'])await file('supabase/migrations/'+f+'.sql');
const as=async n=>{
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[n?uid(n):'',JSON.stringify({'x-customu-gateway':'a'.repeat(64)})]);
 await db.exec('SET ROLE authenticated');
};
const rpc=async(p,ver=158)=>(await db.query('SELECT public.custom_u_payroll_'+ver+'($1::jsonb) r',[JSON.stringify({device_digest:'b'.repeat(64),...p})])).rows[0].r;
const act=p=>rpc({request_id:randomUUID(),...p}),good=r=>{assert.ok(!r.error,JSON.stringify(r));return r;};
const sums=(...cs)=>Object.fromEntries(['gross','employee_nib','net'].map(f=>[f,Math.round(cs.reduce((a,c)=>a+c[f],0)*100)/100]));
const period=(month,last)=>({employee_id:uid(11),period_start:'2026-'+month+'-01',period_end:'2026-'+month+'-'+last});
const approve=async (month,last,commission_amount=0)=>{
 const dates=period(month,last), {data}=good(await rpc({op:'prefill',...dates}));
 const draft=good(await act({op:'save',id:randomUUID(),version:0,replacement_of:null,...dates,data:{...data,commission_amount,attendance:{hours_worked:160,days_absent:0,leave:[]}}})).data;
 return good(await act({op:'approve',id:draft.id,version:draft.version})).data;
};
const bank=(r,date)=>({id:r.id,version:r.version,payment_date:date,amount:r.calculation.total_paid,reference:'Fictional bank reference '+date});
const historical=(r,date,basis,verified_ytd)=>({op:'pay_history',...bank(r,date),history_basis:basis,verified_ytd,confirm:true});
await as(10);
good(await act({op:'pay_profile_save',employee_id:uid(11),employee_name:'Alex Example',version:0,reason:''}));
for(const [dt,amount] of [['2026-01-01',1500],['2026-11-01',1600]])good(await act({op:'salary_save',id:randomUUID(),employee_id:uid(11),effective_from:dt,effective_to:null,monthly_salary:amount,reason:'Fictional rate'}));
good(await act({op:'nib_category_save',employee_id:uid(11),effective_from:'2026-01-01',category:'ordinary',reason:'Fictional NIB category'}));
const oct=await approve('10','31'),nov=await approve('11','30',20),sep=await approve('09','30');
assert.equal(oct.calculation.gross,1500);
assert.equal(nov.calculation.gross,1620);
good(await act({op:'opening_save',employee_id:uid(11),year:2026,through_date:'2026-10-31',...sums(oct.calculation),reference:'Fictional opening including October'}));
const november=good(await act({op:'pay',...bank(nov,'2026-11-30')})).data;
assert.deepEqual(november.statement.ytd,sums(oct.calculation,nov.calculation));
await db.exec('RESET ROLE');
await file('supabase/migrations/20261203173000_historical_payroll_160.sql');
await as(10);
assert.deepEqual(good(await rpc({op:'run',id:nov.id})).run.statement,november.statement);

assert.equal((await act({op:'pay',...bank(oct,'2026-10-31')})).error,'BACKDATED_PAYMENT_REVIEW_REQUIRED');
const included=historical(oct,'2026-10-31','in_opening',sums(oct.calculation));
await as(11);
assert.equal((await act(included)).error,'ACCESS_DENIED');
await as(10);
assert.equal((await act({...included,confirm:false})).error,'HISTORICAL_VERIFICATION_REQUIRED');
assert.equal((await act({...included,verified_ytd:{gross:10,employee_nib:1,net:9}})).error,'HISTORICAL_YTD_INVALID');
assert.equal((await act({...included,payment_date:'2026-11-01'})).error,'HISTORICAL_OPENING_MISMATCH');
const paid=good(await act(included)).data;
assert.equal(paid.history_basis,'in_opening');
assert.equal(paid.statement.historical,true);
assert.equal(good(await act(included)).already_paid,true);
assert.equal(good(await act(included)).data.payslip_number,paid.payslip_number);
assert.equal(good(await rpc({op:'run',id:oct.id})).history.filter(x=>x.action==='pay_history').length,1);
assert.equal(good(await rpc({op:'run',id:nov.id})).later_entry_affects_ytd,false);
assert.equal((await act(historical(sep,'2026-09-30','in_opening',sums(sep.calculation)))).error,'HISTORICAL_OPENING_MISMATCH');

const added=good(await act(historical(sep,'2026-09-30','add_to_ytd',sums(sep.calculation)))).data;
assert.equal(added.history_basis,'add_to_ytd');
const original=good(await rpc({op:'run',id:nov.id}));
assert.equal(original.later_entry_affects_ytd,true);
assert.deepEqual(original.run.statement,november.statement);
const dec=await approve('12','31');
const december=good(await act({op:'pay',...bank(dec,'2026-12-03')})).data;
assert.deepEqual(december.statement.ytd,sums(oct.calculation,nov.calculation,sep.calculation,dec.calculation));

await as(11);assert.equal(good(await rpc({op:'statement',id:oct.id})).statement.payslip_number,paid.payslip_number);
await as(12);assert.equal((await rpc({op:'statement',id:oct.id})).error,'NOT_FOUND');
await as(null);assert.equal((await rpc({op:'statement',id:oct.id})).error,'ACCESS_DENIED');
await db.close();
console.log('PASS historical payroll SQL: pre-deployment document untouched, bank-date guard, included/omitted YTD, private reads and idempotent issue.');
