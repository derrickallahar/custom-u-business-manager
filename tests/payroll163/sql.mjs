import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const uid=n=>'16300000-0000-4000-8000-'+String(n).padStart(12,'0');
const file=f=>db.exec(fs.readFileSync(f,'utf8'));
await file('tests/payroll158/fixture.sql');
await db.exec('CREATE TABLE custom_u_production.team_records_116(id uuid DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb)');
await db.exec(`CREATE OR REPLACE FUNCTION custom_u_production.session_access_102() RETURNS jsonb
 LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('user_id',m.user_id,'role',m.role) FROM custom_u_production.staff_members m
 LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
 WHERE m.user_id=auth.uid() AND m.active AND (m.role='admin' OR s.active)
 $$`);
for(const [n,role] of [[10,'admin'],[11,'office'],[12,'office'],[13,'office']]){
 await db.query('INSERT INTO auth.users VALUES($1,$2)',[uid(n),'staff-'+n+'@example.invalid']);
 await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[uid(n),role]);
 await db.query('INSERT INTO custom_u_production.staff_access_102 VALUES($1,true)',[uid(n)]);
}
for(const f of ['20261201023038_payroll_release_147','20261202220000_payroll_live_158','20261203173000_historical_payroll_160'])
 await file('supabase/migrations/'+f+'.sql');
const as=async n=>{
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[n?uid(n):'',JSON.stringify({'x-customu-gateway':'a'.repeat(64)})]);
 await db.exec('SET ROLE authenticated');
};
const rpc=async(p,ver=158)=>(await db.query('SELECT public.custom_u_payroll_'+ver+'($1::jsonb) r',[JSON.stringify({device_digest:'b'.repeat(64),...p})])).rows[0].r;
const act=(p,ver)=>rpc({request_id:randomUUID(),...p},ver),good=r=>{assert.ok(!r.error,JSON.stringify(r));return r;};
const dates=(employee_id,mo,last)=>({employee_id,period_start:'2026-'+mo+'-01',period_end:'2026-'+mo+'-'+last});
const nid=(id)=>typeof id==='string'?id:uid(id);
const profile=async (id,name,amount)=>{
 const employee_id=nid(id);
 good(await act({op:'pay_profile_save',employee_id,employee_name:name,version:0,reason:''}));
 good(await act({op:'salary_save',id:randomUUID(),employee_id,effective_from:'2026-01-01',effective_to:null,monthly_salary:amount,reason:'Synthetic salary'}));
 good(await act({op:'nib_category_save',employee_id,effective_from:'2026-01-01',category:'ordinary',reason:'Synthetic NIB category'}));
};
const approve=async (period,commission_amount=0,hours_worked=160)=>{
 const {data}=good(await rpc({op:'prefill',...period}));
 const draft=good(await act({op:'save',id:randomUUID(),version:0,replacement_of:null,...period,data:{...data,commission_amount,attendance:{hours_worked,days_absent:0,leave:[]}}})).data;
 return good(await act({op:'approve',id:draft.id,version:draft.version})).data;
};
const opening=employee_id=>({op:'opening_save',employee_id,year:2026,through_date:'2025-12-31',gross:0,employee_nib:0,net:0,reference:'Synthetic zero opening'});
const bank=(r,date)=>({id:r.id,version:r.version,payment_date:date,amount:r.calculation.total_paid,reference:'Synthetic bank payment'});
await as(10);
await profile(11,'Former With Account',1800);
good(await act(opening(uid(11))));
const r=await approve(dates(uid(11),'09','30'));
const paid=good(await act({op:'pay',...bank(r,'2026-09-30')})).data;
await db.exec('RESET ROLE');
await db.query('UPDATE custom_u_production.staff_access_102 SET active=false WHERE user_id=$1',[uid(11)]);
const migration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_former_employees_163.sql'));
await file('supabase/migrations/'+migration);

await as(10);
const roster=good(await rpc({op:'former_list'})).people;
assert.deepEqual(roster.map(({id,employee_status})=>[id,employee_status]),[[uid(11),'inactive_account']]);
assert.deepEqual(good(await rpc({op:'run',id:r.id})).run.statement,paid.statement);
assert.equal(good(await rpc({op:'prefill',...dates(uid(11),'10','31')})).data.base_pay,1800);
assert.equal((await act({op:'access_save',user_id:uid(11),active:true})).error,'STAFF_REQUIRED');
assert.equal((await act({op:'former_save',employee_name:' ',ended_on:null})).error,'INVALID_FORMER_EMPLOYEE');
assert.equal((await act({op:'former_save',employee_name:'Synthetic Profile',ended_on:'2100-01-01'})).error,'INVALID_FORMER_EMPLOYEE');
const create={op:'former_save',employee_name:'  Alex Example  ',ended_on:'2026-10-20',request_id:randomUUID()};
const registered=good(await rpc(create)).data;
assert.equal(registered.name,'Alex Example');assert.equal(registered.email,null);assert.equal(registered.employee_status,'former');assert.equal(registered.ended_on,'2026-10-20');
assert.deepEqual(good(await rpc(create)).data,registered);
assert.equal((await rpc({...create,employee_name:'Different Name'})).error,'REQUEST_CONFLICT');
assert.equal((await act({op:'access_save',user_id:registered.id,active:true})).error,'STAFF_REQUIRED');
const list=good(await rpc({op:'former_list'})).people;assert.equal(list.filter(x=>x.id===registered.id).length,1);
assert.equal(good(await rpc({op:'pay_profile',employee_id:registered.id})).employee_name,'Alex Example');
const oct=dates(registered.id,'10','31'),nov=dates(registered.id,'11','30');
assert.equal(good(await rpc({op:'prefill',...oct})).salary.valid,false);
assert.equal((await rpc({op:'prefill',...nov})).error,'FORMER_PERIOD_AFTER_END');
await profile(registered.id,'Alex Example',1600);
good(await act(opening(registered.id)));
assert.equal(good(await rpc({op:'pay_profile',employee_id:registered.id})).history.filter(a=>a.action==='former_save').length,1);
const former=await approve(oct,20,96);
assert.deepEqual([former.calculation.earned_base,former.calculation.gross],[960,980]);
const historical=good(await act({op:'pay_history',...bank(former,'2026-10-31'),history_basis:'add_to_ytd',verified_ytd:{gross:former.calculation.gross,employee_nib:former.calculation.employee_nib,net:former.calculation.net},confirm:true})).data;
assert.equal(historical.statement.employee_name,'Alex Example');
assert.equal(good(await rpc({op:'statement',id:former.id})).statement.historical,true);
const backup=good(await rpc({op:'backup'}));assert.equal(backup.employees.find(p=>p.id===registered.id).account_id,null);
assert.equal(backup.employees.find(p=>p.id===uid(11)).account_id,uid(11));
assert.equal(good(await rpc({op:'home'})).people.find(p=>p.id===uid(13)).employee_status,'staff');
// Old payroll endpoint still writes for an existing active account that has not run payroll before.
good(await act(opening(uid(13)),147));
await as(12);
assert.equal((await rpc({op:'former_list'})).error,'ACCESS_DENIED');
assert.equal((await rpc(create)).error,'ACCESS_DENIED');
assert.equal((await rpc({op:'statement',id:former.id})).error,'NOT_FOUND');
assert.deepEqual(good(await rpc({op:'home'})).people,[]);
await assert.rejects(db.query('SELECT * FROM custom_u_payroll.employees_163'),e=>e.code==='42501');
await as(11);assert.equal((await rpc({op:'home'})).error,'ACCESS_DENIED');
await as(null);assert.equal((await rpc({op:'statement',id:former.id})).error,'ACCESS_DENIED');
await db.exec('RESET ROLE');
assert.equal((await db.query('SELECT count(*)::int n FROM auth.users')).rows[0].n,4);
assert.equal((await db.query('SELECT count(*)::int n FROM custom_u_production.staff_members')).rows[0].n,4);
assert.equal((await db.query('SELECT count(*)::int n FROM custom_u_payroll.access')).rows[0].n,0);
assert.equal((await db.query("SELECT count(*)::int n FROM pg_constraint WHERE contype='f' AND confrelid='custom_u_payroll.employees_163'::regclass")).rows[0].n,6);
await db.close();
console.log('PASS former payroll SQL: inactive accounts keep original IDs, payroll-only adds no account, backdated private payslip and grants guarded, active staff/legacy path retained.');
