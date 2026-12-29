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
 await at('2027-02-25 09:00');
 for(const name of ['20261230182000_staff_reporting_184','20261230183000_reporting_actions_184']){
  const sql=raw(name).replaceAll('now()','custom_u_production.fixture_now()');
  await db.exec(sql);await db.exec(sql);
 }
 await db.exec(`
 INSERT INTO custom_u_production.report_people_184 VALUES
  ('${id(2)}','${id(1)}','weekly','2027-02-22',true),
  ('${id(3)}','${id(1)}','monthly','2027-02-01',true),
  ('${id(4)}','${id(1)}','weekly','2027-02-22',false);
 INSERT INTO custom_u_production.team_records_116 VALUES ('${id(2)}','profile','{"full_name":"Practice desk"}');
 INSERT INTO custom_u_production.sample_metrics VALUES ('${id(2)}',true,8);
 SET ROLE anon;`);
 await assert.rejects(list(),/permission denied/);
 await db.exec('reset role;set role authenticated');
 for(const i of [0,4,5]){await as(i);await fail({op:'list'},'ACCESS_DENIED');}
 for(const table of ['reports_184','report_history_184','report_people_184','report_closures_184'])
  await assert.rejects(()=>db.query('select * from custom_u_production.'+table),/permission denied/);
 await assert.rejects(()=>db.query('select custom_u_production.report_sync_184()'),/permission denied/);
 await as(1);
 const master=await list();
 assert.ok(master.manager);
 assert.equal(master.people.length,2);
 assert.deepEqual(master.reports.map(x=>x.id),(await list()).reports.map(x=>x.id),'Repeated reads must not duplicate schedules');
 const {weekly,monthly}=master.definitions;
 for(const f of [weekly,monthly])assert.equal(f.measures.reduce((a,m)=>a+m.weight,0),100);
 assert.equal(weekly.measures.find(x=>x.key==='inventory').target,98);
 assert.equal(monthly.measures.find(x=>x.key==='proof').target,95);
 const week=master.reports.find(x=>x.starts==='2027-02-22');
 const month=master.reports.find(x=>x.starts==='2027-02-01');
 assert.equal(stamp(week.due_at),'2027-03-01T15:00:00.000Z');
 assert.equal(stamp(month.due_at),'2027-03-02T17:00:00.000Z');
 await fail(record('save',week,fill(weekly)),'ACCESS_DENIED');
 await fail(record('submit',month,fill(monthly)),'ACCESS_DENIED');
 await as(2);
 const desk=await list();
 assert.equal(desk.manager,false);assert.deepEqual(desk.closures,[]);
 assert.equal(desk.people[0].label,'Practice desk');
 assert.ok(desk.reports.every(x=>x.employee_id===id(2)));
 await fail({op:'get',id:month.id},'NOT_FOUND');
 await fail(record('submit',week,fill(weekly)),'PERIOD_OPEN');
 await fail(record('waive',week,{note:'Self approval'}),'ACCESS_DENIED');
 await fail(closure,'ACCESS_DENIED');
 await success(record('save',week,{fields:{decision:'Sample decision'},entries:[],evidence:{},urgent:true}));
 await fail(record('save',week,fill(weekly)),'VERSION_CONFLICT');
 await as(1);
 await fail({...closure,note:' '},'REASON_REQUIRED');
 await success(closure);
 assert.equal(stamp((await report(week.id)).due_at),'2027-03-02T15:00:00.000Z');
 assert.equal(stamp((await report(month.id)).due_at),'2027-03-03T17:00:00.000Z');
 await asOwner(`INSERT INTO custom_u_production.hr_records_115 VALUES
  ('${id(2)}','leave','{"status":"approved","start_date":"2027-03-02","end_date":"2027-03-03"}'),
  ('${id(2)}','leave','{"status":"pending","start_date":"2027-03-04","end_date":"2027-03-04"}');
 INSERT INTO custom_u_production.pickup_closures_161 VALUES('2027-03-05')`);
 let w=await report(week.id);
 assert.equal(stamp(w.due_at),'2027-03-04T15:00:00.000Z');
 assert.equal(stamp(w.half_until),'2027-03-08T15:00:00.000Z');
 await success({...closure,op:'open_day'});
 assert.equal(stamp((await report(week.id)).due_at),stamp(w.due_at),'Removing closures cannot shorten a previous deadline');
 await fail(record('extend',w,{date:'2027-03-05',note:'Closed day'}),'INVALID_DATE');
 await fail(record('extend',w,{date:'2027-03-06',note:'Weekend'}),'INVALID_DATE');
 await success(record('extend',w,{date:'2027-03-12',note:'Approved extension'}));
 w=await report(week.id);
 assert.equal(stamp(w.due_at),'2027-03-12T15:00:00.000Z');
 assert.equal(stamp(w.half_until),'2027-03-15T14:00:00.000Z','Next business day follows local DST');
 await success(record('waive',w,{note:'Excused absence'}));
 await as(2);w=await report(week.id);
 assert.equal(w.waived,true);
 await fail(record('save',w,fill(weekly)),'INVALID_TRANSITION');
 await as(1);await success(record('restore',w,{note:'Absence withdrawn'}));
 await at('2027-03-01 10:01');
 await as(2);w=await report(week.id);
 assert.equal(w.waived,false);
 const payload=record('submit',w,fill(weekly));
 const invalid=evidence=>fail({...payload,evidence},'INVALID_EVIDENCE');
 await invalid({});
 await invalid({...payload.evidence,prepared:{passed:5,eligible:4}});
 await invalid({...payload.evidence,prepared:{passed:1.2,eligible:4}});
 await invalid({...payload.evidence,prepared:{passed:0,eligible:-1}});
 await invalid({...payload.evidence,other:{passed:1,eligible:1}});
 await fail({...payload,fields:{...payload.fields,orders:'    '}},'REPORT_INCOMPLETE');
 await fail({...payload,entries:[{category:'Mistake',cost:'-22'}]},'INVALID_REQUEST');
 await fail({...payload,first_submitted_at:'2027-01-01'},'INVALID_REQUEST');
 await success(payload);
 const first=await report(week.id);
 assert.equal(stamp(first.first_submitted_at),'2027-03-01T15:01:00.000Z');
 assert.equal(first.metrics.groups[0].amount,8);
 await fail(record('submit',first,fill(weekly)),'INVALID_TRANSITION');
 await fail(record('acknowledge',first,{evidence:first.evidence}),'ACCESS_DENIED');
 await as(1);
 await fail(record('return',first),'REASON_REQUIRED');
 await success(record('return',first,{note:'Add the order reference'}));
 await asOwner('update custom_u_production.sample_metrics set amount=20');
 await at('2027-03-16 15:20');await as(2);
 const returned=await report(week.id);assert.equal(returned.state,'returned');
 await success(record('submit',returned,fill(weekly)));
 const second=await report(week.id);
 assert.equal(second.first_submitted_at,first.first_submitted_at);
 assert.equal(second.metrics.groups[0].amount,8,'Preserve original evidence snapshot');
 await asOwner('update custom_u_production.sample_metrics set visible=false');
 assert.deepEqual((await report(week.id)).metrics.groups,[],'Revoked permissions hide old metrics');
 await as(1);
 const amended={...second.evidence,prepared:{eligible:0,passed:0}};
 await fail(record('acknowledge',second,{evidence:amended}),'REASON_REQUIRED');
 await success(record('acknowledge',second,{evidence:amended,note:'No eligible quotes this week'}));
 const done=await get(week.id);
 assert.equal(done.report.state,'acknowledged');
 assert.equal(done.report.evidence.prepared.eligible,0);
 assert.deepEqual(done.history.slice(0,4).map(x=>x.action),['acknowledge','submit','return','submit']);
 assert.ok(done.history.every(x=>!('snapshot' in x)));
 await as(3);
 await fail({op:'get',id:week.id},'NOT_FOUND');
 const m=await report(month.id);
 const evidence=fill(monthly);
 evidence.entries.push({category:'Reprint',reference:'DEMO-4',cause:'Example finish mismatch',action:'Review sample',cost:'4.25'});
 await success(record('submit',m,evidence));
 await as(1);
 const card=(await list()).reports.find(x=>x.id===month.id);
 assert.equal(card.loss_cents,425);
 assert.equal(card.reprints,1);
 assert.equal(card.state,'submitted');
 await asOwner(`UPDATE custom_u_production.staff_access_102 SET active=false WHERE user_id='${id(3)}'`);
 await as(3);await fail({op:'list'},'ACCESS_DENIED');
 console.log('PASS role isolation, weekly and monthly calendars, DST, leave, closure, waiver, stale updates, submission timing, KPI evidence, review history and snapshot visibility.');
}finally{await db.close();}
