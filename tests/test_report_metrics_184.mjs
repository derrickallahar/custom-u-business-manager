import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
const sql=fs.readFileSync('supabase/migrations/20261230181000_report_metrics_184.sql','utf8');
const u=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const staff=u(1),other=u(2),job=u(3),inv=u(4),q=u(5),request=u(6),stock=u(7);
try{
await db.exec(`
create schema custom_u_production;create schema auth;create role authenticated;create role anon;
set search_path=custom_u_production;
create table auth.users (id uuid,email text,deleted_at timestamptz,banned_until timestamptz);
create table staff_access_102(user_id uuid,active boolean,permissions jsonb);
create table staff_members(user_id uuid,active boolean);
create table staff_switch_102(id boolean,enabled boolean);
create table team_records_116(employee_id uuid,kind text,data jsonb);
create table hr_records_115(employee_id uuid,kind text,data jsonb);
create table jobs_103(id uuid,number text,status text,details jsonb,is_test boolean);
create table job_audit_103(job_id uuid,actor_id uuid,operation text,happened_at timestamptz,before_record jsonb,after_record jsonb);
create table intake_requests_166(id uuid,serial bigint,kind text,assignee uuid,requester uuid,job_id uuid,status text,completed_at timestamptz,is_test boolean,details jsonb);
create table intake_events_166(request_id uuid,at timestamptz,action text);
create table proofs_135(id uuid,number text,created_by uuid);
create table proof_responses_135(proof_id uuid,decision text,sender_id uuid,responded_at timestamptz,is_test boolean,comments text);
create table inventory_items_122(id uuid,barcode text,active boolean,is_test boolean,quantity numeric,data jsonb);
create table inventory_moves_122(item_id uuid,happened_at timestamptz,kind text,delta numeric);
create table payments_099(invoice_id uuid,is_test boolean,status text,details jsonb);
create table invoices_098(id uuid,is_test boolean,number text,status text,version integer,quote_snapshot jsonb);
create table invoice_audit_098(id bigint,invoice_id uuid,before_record jsonb,after_record jsonb,happened_at timestamptz);
create table quotes_097(id uuid,number text,status text,version integer,data jsonb);
create table quote_audit_097(id bigint,entity text,entity_id text,after_record jsonb);
create table quote_responses_133(quote_id uuid,decision text,responded_at timestamptz,quote_version integer,is_test boolean);
create table email_deliveries_109(id uuid,kind text,document_id uuid,document_version integer,state text,test_delivery boolean,created_at timestamptz,message text);
create function account_lines_181(text,boolean,uuid) returns table(id uuid,number text,due text,balance bigint,source text)
 language sql as $$values ('${inv}'::uuid,'INV-01','2000-01-01',1254::bigint,'native'),(null::uuid,'PRIVATE','2000-01-01',999::bigint,'legacy')$$;
insert into auth.users values ('${staff}','desk@example.invalid'),('${other}','other@example.invalid');
insert into staff_switch_102 values(true,true);
insert into staff_members values ('${staff}',true);
insert into staff_access_102 values ('${staff}',true,'{"jobs.view":true,"inventory.view":true,"quotes.view":true,"invoices.view":true,"payments.view":true,"customers.view":true,"products.view":true}');
insert into team_records_116 values ('${staff}','profile','{"full_name":"Sample Team"}');
`);
await db.exec(sql);await db.exec(sql);
const read=async (lane='weekly',start='2027-02-22',end='2027-02-28')=>{
 const {groups}=(await db.query('select custom_u_production.report_metrics_184($1,$2,$3,$4) r',[staff,lane,start,end])).rows[0].r;
 assert.doesNotMatch(JSON.stringify(groups),/PRIVATE|@|example.invalid/);
 for(const g of groups){
  for(const it of g.items)assert.equal(typeof it.value,'string',it.label);
  for(const link of g.links)assert.match(link.href,/^\/[a-z]/);
 }
 return Object.fromEntries(groups.map(g=>[g.title,Object.fromEntries(g.items.map(x=>[x.label,x.value]))]));
};
assert.equal(Object.keys(await read()).length,7);
assert.equal(Object.keys(await read('monthly')).length,4);
assert.deepEqual(await read('unknown'),{});
await db.exec(`
set time zone 'America/Nassau';
insert into hr_records_115 values ('${staff}','shift','{"day":"2027-02-25","state":"out"}'),
 ('${other}','shift','{"day":"2027-02-24","state":"in"}');
insert into jobs_103 values ('${job}','J-01','completed','{}',false),('${u(8)}','PRIVATE','on_hold','{}',true),
 ('${u(9)}','J-02','planning','{"due_date":"2000-01-01","assigned_to":"Sample Team"}',false);
insert into job_audit_103 values
 ('${job}','${other}','transition','2027-02-23 09:00','{"status":"planning"}','{"details":{"assigned_to":"sample team"},"status":"in_production"}'),
 ('${job}','${other}','transition','2027-02-23 10:00','{"source":{"workflow_162":{"phase":"qc"}}}','{"details":{"assigned_to":"desk@example.invalid"},"source":{"workflow_162":{"phase":"print"}}}'),
 ('${job}','${other}','transition','2027-02-23 13:00','{"status":"in_production"}','{"details":{"assigned_to":"sample team"},"status":"ready"}'),
 ('${job}','${other}','transition','2027-02-23 14:00','{"status":"ready"}','{"details":{"assigned_to":"sample team"},"status":"completed"}'),
 ('${u(8)}','${staff}','transition','2027-02-23','{}','{"details":{"assigned_to":"sample team"},"status":"completed"}'),
 ('${u(9)}','${staff}','transition','2027-02-23','{}','{"details":{"assigned_to":"another"},"status":"ready"}');
insert into intake_requests_166 values
 ('${request}',1,'graphic_request','${staff}','${other}','${job}','completed','2027-02-23 10:00',false,'{"due_date":"2027-02-23"}'),
 ('${u(10)}',2,'graphic_request','${other}','${other}',null,'completed','2027-02-23 12:00',false,'{}'),
 ('${u(11)}',3,'graphic_request','${staff}','${other}',null,'completed','2027-02-23 12:00',true,'{}');
insert into intake_events_166 values ('${request}','2027-02-23 08:00','accept');
insert into proofs_135 values ('${u(12)}','P-01','${staff}'),('${u(13)}','PRIVATE','${other}');
insert into proof_responses_135 values ('${u(12)}','approved','${other}','2027-02-25',false,'PRIVATE'),
 ('${u(13)}','declined','${other}','2027-02-25',false,'PRIVATE');
insert into quotes_097 values ('${q}','Q-01','issued',1,'{"total_cents":7890}');
insert into invoices_098 values ('${inv}',false,'INV-01','issued',2,'{"data":{"total_cents":9999}}');
insert into invoice_audit_098 values (1,'${inv}','{}','{"status":"issued","version":1,"quote_snapshot":{"data":{"total_cents":1234}}}','2027-02-22 00:00');
insert into email_deliveries_109 values
 ('${u(14)}','quote','${q}',1,'accepted',false,'2027-02-23','/quote-review#${u(14)}.token'),
 ('${u(15)}','quote','${q}',1,'accepted',false,'2027-02-22',''),
 ('${u(16)}','quote','${q}',1,'rejected',true,'2027-02-22',''),
 ('${u(17)}','invoice','${inv}',1,'accepted',false,'2027-02-25',''),
 ('${u(18)}','invoice','${inv}',1,'rejected',false,'2027-03-01 04:59:59+00',''),
 ('${u(19)}','invoice','${inv}',1,'rejected',false,'2027-03-01 05:00:00+00','');
insert into payments_099 values
 ('${inv}',false,'recorded','{"payment_date":"2027-02-22","amount_cents":1001}'),
 ('${inv}',false,'reversed','{"payment_date":"2027-02-23","amount_cents":900}'),
 ('${inv}',true,'recorded','{"payment_date":"2027-02-22","amount_cents":420}'),
 ('${inv}',false,'recorded','{"payment_date":"2027-02-15","amount_cents":180}');
insert into inventory_items_122 values ('${stock}','ST-01',true,false,2,'{"reorder_level":"2.000"}'),('${u(20)}','PRIVATE',true,true,1,'{"reorder_level":"1"}');
insert into inventory_moves_122 values ('${stock}','2027-02-24','count',-1),('${u(20)}','2027-02-24','count',-1);
set time zone 'UTC';
`);
const w=await read(),m=await read('monthly','2027-02-01');
assert.equal(m['Time records']['Days with time records'],'1');
assert.equal(w['Time records']['Unclosed shifts'],'0');
assert.equal(w['Production queue']['Jobs completed'],'1');
assert.equal(w['Production queue']['Overdue now'],'1');
assert.equal(w['My requests']['Graphic requests done'],'1');
assert.equal(w.Quotes['Sent quote value'],'B$78.90');
assert.equal(w.Quotes['Awaiting online response'],'1');
assert.equal(w.Invoices['Invoices issued'],'1');
assert.equal(w.Invoices['Sent invoice value'],'B$12.34');
assert.equal(w.Invoices['Failed email attempts'],'1');
assert.equal(w['Payments and balances']['Receipts this week'],'B$10.01');
assert.equal(w['Payments and balances']['Overdue balance now'],'B$12.54');
assert.equal(w.Inventory['Count corrections'],'1');
assert.equal(w.Inventory['At reorder level or below now'],'1');
assert.equal(m['Assigned production']['Distinct work completed'],'1');
assert.equal(m['Assigned production']['QC reprints'],'1');
assert.equal(m['Assigned production']['Mean time to ready'],'4.0 h');
assert.equal(m['Assigned production']['Jobs handed over'],'1');
assert.equal(m['Assigned requests']['Mean graphic turnaround'],'2.0 h');
assert.equal(m['Proof feedback']['Approvals'],'1');
assert.equal(m['Proof feedback']['Declined'],'0');
await db.exec(`insert into team_records_116 values ('${other}','profile','{"full_name":"Sample Team"}');
update staff_access_102 set permissions='{"jobs.view":true,"payments.view":true,"jobs.edit":true}'`);
assert.equal((await read('monthly'))['Assigned production']['Jobs handed over'],'0');
assert.deepEqual(Object.keys(await read()),['Production queue','Team requests','Time records']);
await db.exec('update staff_access_102 set active=false');
assert.deepEqual(await read(),{});
await db.exec('grant usage on schema custom_u_production to anon,authenticated; set role authenticated');
await assert.rejects(read(),/permission denied/);
console.log('PASS Nassau cutoffs, distinct authorised staff metrics, archived document values, assignment, rework, feedback and revoked access.');
}finally{await db.close()}
