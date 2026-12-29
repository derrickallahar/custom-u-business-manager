// Exercise the real calendar, in-app query and mail worker on a fictional clock.
// All recipients are local fixtures. The simulated worker stops before transport.
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const db=new PGlite();
const query=(sql,args=[])=>db.query(sql,args);
const value=async(sql,args=[])=>Object.values((await query(sql,args)).rows[0])[0];
const id=i=>'18400000-0000-4000-8000-'+String(i).padStart(12,'0');
const read=name=>fs.readFileSync('supabase/migrations/'+name+'.sql','utf8');

const clock="current_setting('test.local_time')::timestamptz";
const at=stamp=>value("SELECT set_config('test.local_time',$1,false)",[stamp+' America/Nassau']);
const notices=async i=>{
 await value("SELECT set_config('test.uid',$1,false)",[i?id(i):'']);
 return value('SELECT public.custom_u_my_report_alerts_184()');
};
const call=async(op,ident,changes={})=>{
 const message=JSON.stringify({op,id:ident,live:true,expires:Math.floor(Date.now()/1000)+70,...changes});
 return value('SELECT public.custom_u_report_mail_worker_184($1::jsonb)',[JSON.stringify({message,signature:'a'.repeat(64)})]);
};
const claim=async (key=randomUUID())=>(await call('claim',key)).ready;
const dispatch=async (event,lane,email,due)=>{
 const key=randomUUID();
 assert.equal(await claim(key),true);
 const mail=await call('attempt',key);
 assert.equal(mail.ready,true);
 assert.equal(mail.event,event);
 assert.equal(mail.lane,lane);
 assert.equal(mail.email,email+'@example.invalid');
 assert.equal(new Date(mail.due_at).toISOString(),due);
 assert.equal((await call('attempt',key)).ready,false);
 assert.equal((await call('settle',key,{state:'accepted',provider_id:'example'})).settled,true);
};
try{
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE SCHEMA auth; CREATE SCHEMA custom_u_production;
 GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
 CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
 CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('user_id',auth.uid()) WHERE auth.uid() IS NOT NULL $$;
 CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY,role text,active boolean);
 CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY,active boolean);
 CREATE TABLE custom_u_production.staff_switch_102(id boolean, enabled boolean);
 INSERT INTO custom_u_production.staff_switch_102 VALUES(true,true);
 CREATE TABLE custom_u_production.email_config_109(id boolean, signing_secret text);
 INSERT INTO custom_u_production.email_config_109 VALUES(true,'test');
 CREATE FUNCTION custom_u_production.email_hmac_109(packet text,secret text) RETURNS text LANGUAGE sql AS $$
 SELECT CASE WHEN split_part(packet,chr(10),1)='reports184' AND secret='test' THEN repeat('a',64) END $$;
 CREATE TABLE custom_u_production.pickup_closures_161(closed_date date);
 CREATE TABLE custom_u_production.hr_records_115(employee_id uuid,kind text,data jsonb);
`);
for(let i=1;i<=4;i++){
 await query('INSERT INTO auth.users VALUES ($1,$2,now(),NULL,NULL)',[id(i),'test'+i+'@example.invalid']);
 await query('INSERT INTO custom_u_production.staff_members VALUES ($1,$2,true)',[id(i),i===1?'admin':'office']);
 await query('INSERT INTO custom_u_production.staff_access_102 VALUES ($1,true)',[id(i)]);
}
await at('2026-12-29 09:30');
for(const name of ['20261230182000_staff_reporting_184','20261230184000_report_reminders_184',
 '20261230200000_report_calendar_187','20261230202000_report_alert_cadence_187']){
 await db.exec(read(name).replaceAll('now()',clock)
     .replace('instant timestamptz:=clock_timestamp()','instant timestamptz:='+clock));
}
await db.exec(`
 UPDATE custom_u_production.report_mail_control_184 SET enabled=true;
 INSERT INTO custom_u_production.report_people_184(employee_id,reviewer_id,lane,first_period,enabled,monthly_from)
 VALUES('${id(2)}','${id(1)}','weekly','2027-01-04',true,'2026-12-01'),
       ('${id(3)}','${id(1)}','monthly','2026-12-01',true,NULL);
 SELECT custom_u_production.report_sync_184();
 SET ROLE authenticated;
`);
assert.equal((await notices(0)).error,'ACCESS_DENIED');
await assert.rejects(query('SELECT * FROM custom_u_production.report_alert_rows_184(NULL,now())'),/permission denied/);
assert.deepEqual((await notices(2)).pending,[]);
await db.exec('RESET ROLE; SET ROLE anon');
await assert.rejects(notices(2),/permission denied/);
assert.equal(await claim(),false);
await db.exec('RESET ROLE');
await at('2026-12-30 09:00');
assert.deepEqual((await notices(2)).pending.map(a=>[a.lane,a.event]),[['monthly','soon']]);
await at('2026-12-31 08:59');
assert.equal(await claim(),false);
const dec='2026-12-31T22:00:00.000Z';
for(const i of [2,3]){
 const alerts=(await notices(i)).pending;
 assert.deepEqual(alerts.map(a=>[a.lane,a.event,new Date(a.due_at).toISOString()]),[['monthly','today',dec]]);
 assert.deepEqual(Object.keys(alerts[0]).sort(),['due_at','event','id','lane']);
}
assert.deepEqual((await notices(1)).pending,[]);
assert.deepEqual((await notices(4)).pending,[]);
await at('2026-12-31 09:00');
// The monthly report uses the employee's original weekly form.
await query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1",[id(3)]);
await dispatch('today','monthly','test2',dec);
assert.equal(await claim(),false);
await query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1",[id(3)]);
await dispatch('today','monthly','test3',dec);
assert.equal(await claim(),false);
await at('2026-12-31 17:00');
assert.equal((await notices(2)).pending[0].event,'today');
await at('2026-12-31 17:01');
assert.equal((await notices(2)).pending[0].event,'late');
assert.equal((await notices(1)).pending[0].event,'escalation');
assert.equal(await claim(),false);
// A month ending on Sunday uses a Friday deadline.
await at('2027-01-29 09:00');
await db.exec(`
 SELECT custom_u_production.report_sync_184();
 UPDATE custom_u_production.reports_184 SET waived=true WHERE starts<'2027-01-01';
`);
assert.equal((await notices(2)).pending[0].event,'today');
assert.equal((await notices(2)).pending[0].lane,'monthly');
assert.ok((await notices(2)).pending.filter(r=>r.event==='late').length>=3);
await db.exec("UPDATE custom_u_production.reports_184 SET waived=true WHERE cadence='weekly'");
const jan='2027-01-29T22:00:00.000Z';
await query("UPDATE custom_u_production.staff_access_102 SET active=false WHERE user_id=$1",[id(2)]);
await dispatch('today','monthly','test3',jan);
await query("UPDATE custom_u_production.staff_access_102 SET active=true WHERE user_id=$1",[id(2)]);
const reserved=randomUUID();
assert.equal(await claim(reserved),true);
await query(`UPDATE custom_u_production.reports_184 SET state='submitted',first_submitted_at=${clock}
 WHERE employee_id=$1 AND starts='2027-01-01' AND cadence='monthly'`,[id(2)]);
assert.equal((await call('attempt',reserved)).ready,false);
assert.ok(!(await notices(2)).pending.some(r=>r.lane==='monthly'));
assert.ok((await notices(1)).pending.some(r=>r.lane==='monthly'&&r.event==='review'));
// Two distinct reminders when Monday is also the last working day of a month.
await at('2027-05-31 09:00');
await db.exec(`
 SELECT custom_u_production.report_sync_184();
 UPDATE custom_u_production.reports_184 SET waived=true
 WHERE employee_id<>'${id(2)}' OR starts<'2027-05-01' OR (cadence='weekly' AND starts<'2027-05-24');
`);
const both=(await notices(2)).pending;
assert.deepEqual(both.map(a=>[a.lane,a.event]),[['weekly','today'],['monthly','today']]);
assert.notEqual(both[0].id,both[1].id);
await dispatch('today','weekly','test2','2027-05-31T14:00:00.000Z');
await dispatch('today','monthly','test2','2027-05-31T21:00:00.000Z');
assert.equal(await claim(),false);
console.log('PASS dual-frequency monthly and weekly notices, verified recipients, 9 a.m. mail, 5 p.m. Nassau cutoffs, DST and submit cancellation.');
}finally{await db.close();}
