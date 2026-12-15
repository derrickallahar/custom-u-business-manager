// Local PostgreSQL with fictional staff and the actual admin-alert migrations.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const migration=tail=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.endsWith(tail)),'utf8');
const uid=n=>'17500000-0000-4000-8000-'+String(n).padStart(12,'0');
const as=async n=>{
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[uid(n)]);
 await db.exec('SET ROLE authenticated');
};
const rpc=async payload=>(await db.query('SELECT public.custom_u_admin_alerts_159($1::jsonb) result',[JSON.stringify(payload)])).rows[0].result;
const list=()=>rpc({op:'list'});
const history=before=>rpc({op:'list',folder:'read',before});
const seen=id=>rpc({op:'seen',id});
const counts=async()=>{
 await db.exec('RESET ROLE');
 return (await db.query(`SELECT
   (SELECT count(*) FROM custom_u_production.admin_events_159) events,
   (SELECT count(*) FROM custom_u_production.training_attempts_127) attempts,
   (SELECT count(*) FROM custom_u_production.hr_records_115) requests,
   (SELECT count(*) FROM custom_u_production.admin_alert_mail_159 WHERE state='pending') queued,
   (SELECT count(*) FROM custom_u_production.admin_alert_preferences_159 WHERE email_enabled) preferences,
   (SELECT count(*) FROM custom_u_production.admin_alert_reads_159) receipts`)).rows[0];
};
try{
 await db.exec(`
 CREATE ROLE anon;
 CREATE ROLE authenticated;
 CREATE SCHEMA auth;
 CREATE SCHEMA custom_u_production;
 GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
 CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.sub',true)::uuid $$;
 CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY,role text,active boolean);
 CREATE TABLE custom_u_production.staff_switch_102(id boolean);
 CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY);
 CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('user_id',user_id,'role',role) FROM custom_u_production.staff_members WHERE user_id=auth.uid() AND active
 $$;
 CREATE TABLE custom_u_production.team_records_116(employee_id uuid,kind text,data jsonb);
 CREATE TABLE custom_u_production.hr_records_115(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb);
 CREATE TABLE custom_u_production.training_courses_127(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),data jsonb);
 CREATE TABLE custom_u_production.training_attempts_127(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid,course_id uuid,score int,passed boolean);
 INSERT INTO custom_u_production.staff_switch_102 VALUES(true);
 INSERT INTO custom_u_production.training_courses_127(data) VALUES('{"title":"Example course","edition":"1"}');`);
 for(const n of [1,2,3]){
  await db.query('INSERT INTO auth.users VALUES ($1,$2,now())',[uid(n),'example'+n+'@example.invalid']);
  await db.query('INSERT INTO custom_u_production.staff_members VALUES ($1,$2,true)',[uid(n),n===3?'office':'admin']);
 }
 const original=migration('_admin_alerts_159.sql');
 const update=migration('_unread_admin_notifications_175.sql');
 // Check that preferences, mark-read, email dispatch and signatures are unchanged.
 const body=sql=>sql.split('FUNCTION custom_u_production.admin_alert_rpc_159(payload jsonb)')[1].split('$$')[1];
 assert.equal(body(update).split("ELSIF op='preference'")[1],body(original).split("ELSIF op='preference'")[1]);
 await db.exec(original);
 await as(1);
 assert.equal((await rpc({op:'preference',enabled:true})).saved,true);
 await db.exec('RESET ROLE');
 await db.query(`INSERT INTO custom_u_production.hr_records_115(kind,employee_id,data)
 VALUES('leave',$1,'{"status":"pending","start_date":"2026-12-17","end_date":"2026-12-17"}')`,[uid(3)]);
 await db.query(`INSERT INTO custom_u_production.training_attempts_127(employee_id,course_id,score,passed)
  SELECT $1,id,95,true FROM custom_u_production.training_courses_127 CROSS JOIN generate_series(1,55)`,[uid(3)]);
 await as(1);
 for(let id=2;id<=56;id++)assert.equal((await seen(String(id))).saved,true);
 const old=await list();
 assert.equal(old.unread,1);
 assert.equal(old.data.length,50);
 assert.ok(old.data.every(row=>row.seen));
 const before=await counts();
 assert.deepEqual(before,{events:56,attempts:55,requests:1,queued:56,preferences:1,receipts:55});
 await db.exec(update);
 assert.deepEqual(await counts(),before);
 await as(1);
 const inbox=await list();
 assert.equal(inbox.unread,1);
 assert.deepEqual(inbox.data.map(r=>[r.id,r.kind,r.seen]),[['1','time_off',false]]);
 assert.equal(inbox.has_queued,true);
 assert.equal(inbox.email_enabled,true);
 const recent=await history();
 assert.equal(recent.has_more,true);
 assert.equal(recent.unread,1);
 assert.equal(recent.data.length,50);
 assert.ok(recent.data.every(r=>r.seen&&r.read_at&&r.id!=='1'));
 const next=await history(recent.data.at(-1).id);
 assert.equal(next.data.length,5);assert.equal(next.has_more,false);
 assert.equal(new Set([...recent.data,...next.data].map(r=>r.id)).size,55);
 assert.equal((await history('1')).error,'INVALID_REQUEST');
 assert.equal((await history('bad')).error,'INVALID_REQUEST');
 assert.equal((await rpc({op:'list',folder:'other'})).error,'INVALID_REQUEST');
 assert.equal((await rpc({op:'list',before:'1'})).error,'INVALID_REQUEST');
 await seen('1');await seen('1');
 assert.deepEqual((await list()).data,[]);
 assert.equal((await list()).unread,0);
 assert.equal((await history()).data[0].id,'1');
 await as(2);
 assert.deepEqual((await history()).data,[]);
 assert.equal((await history(recent.data.at(-1).id)).error,'INVALID_REQUEST');
 const second=await list();
 assert.equal(second.unread,56);assert.equal(second.data.length,50);
 assert.equal(second.data[0].id,'56');
 await seen('56');
 assert.equal((await list()).data.at(-1).id,'6');
 await as(3);
 assert.equal((await list()).error,'ACCESS_DENIED');
 assert.equal((await history()).error,'ACCESS_DENIED');
 assert.equal((await seen('1')).error,'ACCESS_DENIED');
 assert.deepEqual(await counts(),{...before,receipts:57});
 console.log('PASS · Unread alert found below 55 read entries, paginated Read folder, separate administrators, staff restrictions, intact HR, training and mail queue.');
}finally{await db.close();}
