// Deterministic reporting calendar, validation and access tests with fictional records.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const db=new PGlite();
const id=i=>'00000000-0184-4000-8000-'+String(i).padStart(12,'0');
const one=async(sql,...args)=>Object.values((await db.query(sql,args)).rows[0])[0];
const raw=name=>fs.readFileSync('supabase/migrations/'+name+'.sql','utf8');
const as=i=>one("select set_config('fixture.actor',$1,false)",i?id(i):'');
const at=t=>one("select set_config('fixture.stamp',$1,false)",t+' America/Nassau');
const call=p=>one('select public.custom_u_reports_184($1::jsonb)',p);
const fail=async (p,message)=>assert.equal((await call(p)).error,message,p.op);
const success=async p=>assert.equal((await call(p)).ok,true,p.op);
const list=()=>call({op:'list'});
const get=uid=>call({op:'get',id:uid});
const report=async uid=>(await get(uid)).report;
const record=(op,r,more={})=>({op,id:r.id,version:r.version,...more});
const asOwner=async sql=>db.exec('reset role;'+sql+';set role authenticated');
const stamp=v=>new Date(v).toISOString();
const fixtureFields=f=>Object.fromEntries(f.fields.map(x=>[x.key,'Sample '+x.key]));
const fixtureEvidence=f=>Object.fromEntries(f.measures.map(x=>[x.key,{passed:3,eligible:4}]));
const fill=f=>({fields:fixtureFields(f),evidence:fixtureEvidence(f),entries:[],urgent:false});
const closure={op:'close_day',day:'2027-03-01',note:'Office closure'};
try{
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE SCHEMA auth; CREATE SCHEMA custom_u_production;
 GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
 CREATE FUNCTION custom_u_production.fixture_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT current_setting('fixture.stamp')::timestamptz $$;
 CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY,role text,active boolean);
 CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY,active boolean);
 CREATE TABLE custom_u_production.hr_records_115(employee_id uuid,kind text,data jsonb);
 CREATE TABLE custom_u_production.team_records_116(employee_id uuid,kind text,data jsonb);
 CREATE TABLE custom_u_production.pickup_closures_161(closed_date date);
 CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('role',m.role,'user_id',m.user_id) FROM custom_u_production.staff_members m
 JOIN custom_u_production.staff_access_102 s USING(user_id)
 WHERE m.user_id=auth.uid() AND m.active AND s.active $$;
 CREATE TABLE custom_u_production.sample_metrics(employee_id uuid,visible boolean,amount int);
 CREATE FUNCTION custom_u_production.report_metrics_184(uuid,text,date,date) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('groups',coalesce(jsonb_agg(jsonb_build_object('title','Scope','amount',amount)),'[]'))
 FROM custom_u_production.sample_metrics WHERE employee_id=$1 AND visible $$;
 REVOKE ALL ON FUNCTION custom_u_production.report_metrics_184(uuid,text,date,date) FROM PUBLIC;
 SET TIME ZONE 'UTC';
 `);
 for(let i=1;i<=5;i++){
  await db.query('insert into custom_u_production.staff_members values($1,$2,true)',[id(i),[1,5].includes(i)?'admin':'staff']);
  await db.query('insert into custom_u_production.staff_access_102 values($1,true)',[id(i)]);
 }
 const migrate=async n=>db.exec(raw(n).replaceAll('now()','custom_u_production.fixture_now()'));
 await at('2026-12-29 11:00');
 await migrate('20261230182000_staff_reporting_184');
 await migrate('20261230183000_reporting_actions_184');
 await db.exec(`
  INSERT INTO custom_u_production.report_people_184 VALUES
   ('${id(2)}','${id(1)}','weekly','2027-01-04',true),
   ('${id(3)}','${id(1)}','monthly','2027-01-01',true),
   ('${id(4)}','${id(1)}','weekly','2026-12-14',false);
  SELECT custom_u_production.report_sync_184();
 `);
 await as(1);
 const prior=await list();
 assert.equal(prior.reports.length,2);
 const jan=prior.reports.find(x=>x.lane==='monthly');
 assert.equal(stamp(jan.due_at),'2027-02-02T17:00:00.000Z');
 for(let j=0;j<2;j++){
  await migrate('20261230200000_report_calendar_187');
  await migrate('20261230201000_report_submission_187');
 }
 await db.exec(`
  UPDATE custom_u_production.report_people_184 SET first_period='2026-12-28',monthly_from='2026-12-01' WHERE employee_id='${id(2)}';
  UPDATE custom_u_production.report_people_184 SET first_period='2026-12-01' WHERE employee_id='${id(3)}';
  SELECT custom_u_production.report_sync_184();
  SET ROLE authenticated;
 `);
 await assert.rejects(db.query("select custom_u_production.report_month_end_187(null,'2026-12-31')"),/permission denied/);
 await assert.rejects(db.query('select custom_u_production.report_sync_184()'),/permission denied/);
 const first=await list(),{weekly,monthly}=first.definitions;
 assert.equal(first.reports.length,6);
 assert.deepEqual((await list()).reports,first.reports);
 for(const x of prior.reports)assert.ok(first.reports.find(y=>y.id===x.id));
 const dec=first.reports.filter(x=>x.starts==='2026-12-01');
 assert.equal(dec.length,2);
 for(const row of dec){
  assert.equal(row.ends,'2026-12-31');
  assert.equal(row.cadence,'monthly');
  assert.equal(row.submit_from,'2026-12-31');
  assert.equal(stamp(row.due_at),'2026-12-31T22:00:00.000Z');
  assert.equal(row.state,'draft');
 }
 const w=first.reports.find(x=>x.starts==='2026-12-28');
 assert.equal(w.cadence,'weekly');
 assert.equal(w.submit_from,'2027-01-04');
 assert.equal(stamp(w.due_at),'2027-01-04T15:00:00.000Z');
 for(const x of first.reports.filter(x=>x.starts==='2027-01-01')){
  assert.equal(x.submit_from,'2027-01-29');assert.equal(x.ends,'2027-01-31');
  assert.equal(stamp(x.due_at),'2027-01-29T22:00:00.000Z');
 }
 await as(2);
 assert.equal((await list()).reports.length,4);
 const d=dec.find(x=>x.lane==='weekly'),h=dec.find(x=>x.lane==='monthly');
 await fail({op:'get',id:h.id},'NOT_FOUND');
 await success(record('save',d,{fields:{decision:'Calendar draft'},evidence:{},entries:[],urgent:false}));
 await fail(record('submit',await report(d.id),fill(weekly)),'PERIOD_OPEN');
 await fail(record('save',first.reports.find(x=>x.employee_id===id(2)&&x.starts==='2027-01-01'),fill(weekly)),'PERIOD_OPEN');
 await at('2026-12-31 09:00');
 const draft=await report(d.id);
 assert.equal(draft.fields.decision,'Calendar draft');
 await fail(record('submit',draft,fill(monthly)),'INVALID_REQUEST');
 await fail(record('submit',w,fill(weekly)),'PERIOD_OPEN');
 await success(record('submit',draft,fill(weekly)));
 const submitted=await report(d.id);
 assert.equal(submitted.state,'submitted');assert.equal(stamp(submitted.first_submitted_at),'2026-12-31T14:00:00.000Z');
 await as(3);
 await at('2026-12-31 17:00');
 await success(record('submit',h,fill(monthly)));
 assert.equal(stamp((await report(h.id)).first_submitted_at),stamp(h.due_at));
 await as(1);
 await success(record('return',submitted,{note:'Check example'}));
 await as(2);await at('2027-01-04 09:00');
 await success(record('submit',await report(d.id),fill(weekly)));
 assert.equal(stamp((await report(d.id)).first_submitted_at),stamp(submitted.first_submitted_at));
 await success(record('submit',w,fill(weekly)));
 await as(1);
 const janDay='2027-01-29';
 await success({op:'close_day',day:janDay,note:'Office closed'});
 const shifted=await report(jan.id);
 assert.equal(stamp(shifted.due_at),'2027-01-28T22:00:00.000Z');
 assert.equal(shifted.submit_from,'2027-01-28');
 await success(record('extend',shifted,{date:'2027-02-03',note:'Extra time'}));
 await success({op:'open_day',day:janDay,note:'Open again'});
 assert.equal(stamp((await report(jan.id)).due_at),'2027-02-03T22:00:00.000Z');
 await asOwner(`INSERT INTO custom_u_production.hr_records_115 VALUES
  ('${id(2)}','leave','{"status":"approved","start_date":"2027-02-25","end_date":"2027-02-26"}');
  INSERT INTO custom_u_production.pickup_closures_161 VALUES('2027-03-31')`);
 await at('2027-01-29 14:00');
 await as(2);
 const janDesk=(await list()).reports.find(x=>x.starts==='2027-01-01');
 await success(record('submit',janDesk,fill(weekly)));
 await at('2027-02-01 09:00');
 const feb=(await list()).reports.filter(x=>x.starts==='2027-02-01');
 assert.equal(feb.length,2);
 assert.equal(new Set(feb.map(x=>x.id)).size,2);
 assert.equal(feb.find(x=>x.cadence==='weekly').submit_from,'2027-02-08');
 assert.equal(feb.find(x=>x.cadence==='monthly').submit_from,'2027-02-24');
 await as(3);
 assert.equal((await list()).reports.find(x=>x.starts==='2027-02-01').submit_from,'2027-02-26');
 await at('2027-03-05 09:00');
 const march=(await list()).reports.find(x=>x.starts==='2027-03-01');
 assert.equal(stamp(march.due_at),'2027-03-30T21:00:00.000Z');
 await at('2027-03-30 09:00');
 await as(1);
 await success({op:'close_day',day:'2027-03-30',note:'Short notice'});
 assert.equal(stamp((await report(march.id)).due_at),'2027-04-01T21:00:00.000Z');
 await at('2028-02-01 10:00');
 const rows=(await list()).reports;
 assert.equal(rows.filter(x=>x.starts==='2028-02-01'&&x.ends==='2028-02-29'&&x.submit_from==='2028-02-29').length,2);
 assert.equal(new Set(rows.map(r=>[r.employee_id,r.cadence,r.starts].join('/'))).size,rows.length);
 console.log('PASS weekly + monthly schedules, migration, new enrolments, roles, submission, close of business, weekends, closures, leave, extension, DST, same-day starts, leap year.');
}finally{await db.close();}
