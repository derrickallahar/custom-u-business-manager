import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const id=n=>'18600000-0000-4000-8000-'+String(n).padStart(12,'0');
const sql=file=>fs.readFileSync('supabase/migrations/'+file+'.sql','utf8');
const as=(n,role='staff')=>db.query("select set_config('fixture.uid',$1,false),set_config('fixture.role',$2,false)",[n?id(n):'',role]);
const read=async p=>(await db.query('select public.custom_u_intake_board_186($1::jsonb) as board',[p])).rows[0].board;
const board=(p={})=>read({mode:'live',...p});
const lookup=async q=>(await board({q})).data.map(x=>x.id);
const op=async p=>(await db.query('select public.custom_u_intake_166($1::jsonb) as result',[{mode:'live',...p}])).rows[0].result;
const countJobs=async()=>Number((await db.query('select count(*) as n from custom_u_production.jobs_103')).rows[0].n);
try{
 await db.exec(`
  CREATE ROLE authenticated; CREATE ROLE anon;
  CREATE SCHEMA auth; CREATE SCHEMA custom_u_production; CREATE SCHEMA storage;
  GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
  CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  CREATE TABLE storage.objects(bucket_id text,name text,metadata jsonb,PRIMARY KEY(bucket_id,name));
  CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,deleted_at timestamptz,banned_until timestamptz);
  CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY,role text,active boolean);
  CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY,active boolean,permissions jsonb);
  CREATE TABLE custom_u_production.team_records_116(employee_id uuid,kind text,data jsonb);
  CREATE TABLE custom_u_production.jobs_103(id uuid PRIMARY KEY,number text,is_test boolean,source jsonb);
  CREATE TABLE custom_u_production.crm_records_093(id uuid PRIMARY KEY,kind text,active boolean,data jsonb);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('fixture.uid',true),'')::uuid $$;
  CREATE FUNCTION custom_u_production.jobs_access_103(jsonb) RETURNS boolean LANGUAGE sql AS $$
    SELECT CASE current_setting('fixture.role',true) WHEN 'unknown' THEN NULL WHEN 'blocked' THEN false ELSE true END $$;
  CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('role',current_setting('fixture.role',true),'user_id',auth.uid()) WHERE current_setting('fixture.role',true)<>'revoked' $$;
  CREATE FUNCTION custom_u_production.can_102(text) RETURNS boolean LANGUAGE sql AS $$
    SELECT $1='jobs.edit' AND current_setting('fixture.role',true)='editor' $$;
 `);
 for(const name of ['20261204133300_test_request_intake','20261204142000_intake_guarded_live_lane',
  '20261229160000_intake_assignment_183','20261230185000_intake_team_185',
  '20261230190000_intake_board_186','20261230190000_intake_board_186'])await db.exec(sql(name));
 await db.exec(`
  INSERT INTO custom_u_production.team_records_116 VALUES
   ('${id(3)}','profile','{"full_name":"Example Lead","personal_email":"hidden@example.invalid"}'),
   ('${id(4)}','profile','{"full_name":"no-display@example.invalid"}');
  INSERT INTO custom_u_production.jobs_103 VALUES ('${id(20)}','FIX-42',false,'{}'),('${id(21)}','TEST-43',true,'{}');
 `);
 const seed=(n,kind,status,priority,due_date,assignee,team=[],job=null,test=false)=>db.query(`
  INSERT INTO custom_u_production.intake_requests_166(id,kind,status,requester,assignee,teammates,job_id,details,is_test)
   VALUES ($1,$2,$3,$4,$5,$6::uuid[],$7,$8,$9)`,
  [id(n),kind,status,id(2),assignee?id(assignee):null,'{'+team.map(id).join(',')+'}',job?id(job):null,
   {title:'Fixture '+n,client:'Example Co',priority,due_date,notes:'Private annotation',contact:'Never include'},test]);
 await seed(100,'work_order','submitted','normal','2027-01-02',3,[5],20);
 await seed(101,'event_order','needs_info','urgent','2027-01-05',4,[5],21);
 await seed(102,'graphic_request','accepted','high','2027-01-01',3);
 await seed(103,'work_order','submitted','urgent','2027-01-03',null);
 await seed(104,'event_order','submitted','normal','2027-01-04',3,[5],21,true);
 for(const [i,status] of ['draft','completed','cancelled'].entries())
  await seed(105+i,'work_order',status,'urgent','2027-01-01',3,[5]);
 await db.exec('SET ROLE anon');
 await assert.rejects(read({}),/permission denied/);
 await db.exec('SET ROLE authenticated');
 await assert.rejects(db.query('select * from custom_u_production.intake_requests_166'),/permission denied/);
 for(const [n,role] of [[null,'staff'],[5,'blocked'],[5,'unknown'],[5,'revoked']]){
  await as(n,role);
  assert.deepEqual(await board(),{error:'ACCESS_DENIED'});
 }
 await as(1,'admin');
 assert.deepEqual(await board(),{error:'LIVE_INTAKE_DISABLED'});
 assert.deepEqual((await read({})).data.map(x=>x.id),[id(104)]);
 await db.exec('RESET ROLE; UPDATE custom_u_production.intake_release_167 SET live_enabled=true; SET ROLE authenticated');
 for(const p of [{mode:'both'},{mode:null},{q:[]},{q:'x'.repeat(201)},{kind:'draft'},{kind:null},{page:'0'},
  {page:1.5},{page:10000},{page:null},{op:'save'},{assignee:id(3)}])
  assert.deepEqual(await board(p),{error:'INVALID_REQUEST'});
 for(const [n,role,expected] of [[1,'admin',[103,101,102,100]],[2,'staff',[103,101,102,100]],[3,'staff',[102,100]],
    [4,'staff',[101]],[5,'staff',[101,100]],[6,'staff',[]],[7,'editor',[103,101,102,100]]]){
  await as(n,role);
  const r=await board();
  assert.deepEqual(r.data.map(x=>x.id),expected.map(id));
  assert.equal(r.total,expected.length);
  assert.equal(r.page,1);assert.equal(r.page_size,12);
  for(const row of r.data)assert.equal((await op({op:'get',id:row.id})).data.id,row.id);
  assert.doesNotMatch(JSON.stringify(r),/@|Private annotation|Never include|rank_key|requester/);
 }
 const rows=(await board()).data;
 assert.equal(rows[1].owner_label,null);
 assert.equal(rows[1].job_id,null);
 assert.equal(rows[1].job_number,null);
 assert.deepEqual(rows[3],{id:id(100),serial:1,status:'submitted',kind:'work_order',title:'Fixture 100',
  client:'Example Co',priority:'normal',due_date:'2027-01-02',assignee:id(3),teammates:[id(5)],
  owner_label:'Example Lead',job_id:id(20),job_number:'FIX-42'});
 for(const [q,ns] of [['#1',[100]],['fixture 100',[100]],['  EXAMPLE Co ',[103,101,102,100]],['Needs information',[101]],
   ['high',[102]],['Production work order',[103,100]],['event work order',[101]],['graphic request',[102]],
   ['Example Lead',[102,100]],['FIX-42',[100]],['TEST-43',[]],['Private annotation',[]],['%',[]]])
  assert.deepEqual(await lookup(q),ns.map(id),q);
 assert.equal((await board({kind:'event_order',q:'urgent'})).total,1);
 assert.equal((await board({kind:'graphic_request',q:'urgent'})).total,0);
 await as(6);assert.deepEqual(await lookup('FIX-42'),[]);
 await as(3);
 assert.equal((await op({id:id(102),version:1,op:'complete',reason:'Fixture completed'})).data.status,'completed');
 assert.equal((await board()).total,1);
 await as(1,'admin');
 assert.equal((await op({id:id(102),version:2,op:'reopen',reason:'Fixture correction'})).data.status,'needs_info');
 assert.deepEqual(await lookup('graphic request'),[id(102)]);
 await db.exec('RESET ROLE');
 for(let n=200;n<326;n++)await seed(n,'graphic_request',n<225?'submitted':'completed','normal','2027-01-06',4);
 await db.exec('SET ROLE authenticated');
 await as(1,'admin');
 const params={kind:'graphic_request'};
 const pages=await Promise.all([1,'2',3,4].map(page=>board({...params,page})));
 assert.deepEqual(pages.map(p=>[p.total,p.page,p.data.length]),[[26,1,12],[26,2,12],[26,3,2],[26,4,0]]);
 assert.deepEqual(pages.flatMap(p=>p.data.map(x=>x.id)),[id(102),...Array.from({length:25},(_,i)=>id(224-i))]);
 assert.deepEqual(await lookup('Fixture 200'),[id(200)]);
 await as(5);
 assert.deepEqual((await board()).data.map(x=>x.id),[id(101),id(100)]);
 await db.exec('RESET ROLE');
 assert.equal(await countJobs(),2);
 await db.exec("UPDATE storage.buckets SET public=true WHERE id='custom-u-intake-live-167'; SET ROLE authenticated");
 assert.deepEqual(await board(),{error:'LIVE_INTAKE_DISABLED'});
 console.log('PASS read-only request board, permissions, mode isolation, visibility, lifecycle, literal search and priority pagination.');
}finally{await db.close();}
