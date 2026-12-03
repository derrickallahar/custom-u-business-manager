import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite(), here=f=>fs.readFileSync(new URL(f,import.meta.url),'utf8');
await db.exec(`
create role anon; create role authenticated;
create schema custom_u_production; create schema auth; create schema storage;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
create function custom_u_production.jobs_access_103(jsonb) returns boolean language sql as $$select current_setting('fixture.role',true)<>'denied'$$;
create function custom_u_production.can_102(text) returns boolean language sql as $$select current_setting('fixture.role',true) in ('admin','staff') or $1='jobs.view'$$;
create function custom_u_production.session_access_102() returns jsonb language sql as $$select jsonb_build_object('role',current_setting('fixture.role',true))$$;
create sequence custom_u_production.jobs_103_serial_seq;
create table custom_u_production.quotes_097(id uuid primary key, number text, serial bigint, status text,version integer, customer_id uuid, customer_snapshot jsonb,contact_snapshot jsonb,data jsonb);
create table custom_u_production.invoices_098(id uuid primary key, number text, serial bigint,status text,is_test boolean,quote_id uuid,quote_version int,quote_snapshot jsonb);
create table custom_u_production.quote_audit_097(id bigserial,entity text,entity_id text,after_record jsonb);
create table custom_u_production.crm_records_093(id uuid primary key,kind text,active boolean,data jsonb);
create table custom_u_production.jobs_103(id uuid primary key,serial bigint,number text,is_test boolean,quote_id uuid not null references custom_u_production.quotes_097(id),source jsonb,details jsonb,created_by uuid, status text default 'planning',version integer default 1,updated_at timestamptz, last_reason text,release_check jsonb,unique(quote_id,is_test));
create table custom_u_production.job_audit_103(job_id uuid,actor_id uuid,operation text,before_record jsonb,after_record jsonb);
create table custom_u_production.artwork_heads_104(job_id uuid primary key,approved_id uuid,revision int);
create table custom_u_production.artwork_files_104(id uuid primary key,job_id uuid,status text,object_path text,size_bytes int);
create table storage.buckets(id text,public boolean);
create table storage.objects(bucket_id text,name text,metadata jsonb);
create function custom_u_production.settlement_100(uuid) returns jsonb language sql as $$select '{"paid_cents":0,"credit_cents":0}'::jsonb$$;
create table custom_u_production.pickup_reminders_161(job_id uuid,cancelled_at timestamptz,collected_at timestamptz);
set fixture.role='admin';
set fixture.uid='16200000-0000-4000-8000-000000009999';
`);
const base=here('./fixtures/production_workflow_162_gates.sql');
for(const name of ['job_source_103','job_gate_103']){
 const statement=base.split(/(?=CREATE OR REPLACE FUNCTION)/).find(x=>x.startsWith('CREATE OR REPLACE FUNCTION custom_u_production.'+name));
 await db.exec(statement);
}
await db.exec(here('../supabase/migrations/20261203115500_production_workflow_162_preview.sql'));
const id=n=>'16200000-0000-4000-8000-'+String(n).padStart(12,'0');
const rpc=async p=>(await db.query('select public.custom_u_production_workflow_162($1::jsonb) as r',[p])).rows[0].r;
const role=v=>db.exec("set fixture.role='"+v+"'");
const create=(i,kind,rest={})=>rpc({op:'create',id:id(i),kind,is_test:true,confirm:true,...rest});
const change=(j,op,rest={})=>rpc({id:j.id,version:j.version,op,reason:'Fixture note',confirm:true,...rest});
const move=(j,action,value)=>change(j,'advance',{action,value});
const data=r=>{assert.ok(r.data,JSON.stringify(r));return r.data;};
for(const [i,name] of [[1,'Customer A'],[2,'Customer B']]){
 await db.query("insert into custom_u_production.crm_records_093 values($1,'customer',true,$2::jsonb)",[id(i),{name}]);
}
for(const [i,c,dep] of [[3,1,2000],[4,2,0],[5,1,0]]){
 await db.query("insert into custom_u_production.quotes_097 values($1,$2,$3,'issued',1,$4,$5::jsonb,null,$6::jsonb)",[id(i),'Q'+i,i,id(c),{name:'Customer '+c},{title:'Sign',deposit_cents:dep,lines:[]}]);
}
await db.exec("insert into custom_u_production.quote_audit_097(entity,entity_id,after_record) select 'quote',id::text,to_jsonb(q) from custom_u_production.quotes_097 q");
for(const [i,c,mode,quote] of [[6,1,true,null],[7,1,false,null],[8,1,true,3]]){
 await db.query("insert into custom_u_production.invoices_098 values($1,$2,$3,'issued',$4,$5,1,$6::jsonb)",[id(i),'I'+i,i,mode,quote?id(quote):null,{customer_id:id(c),customer_snapshot:{name:'Customer A'},data:{title:'Invoice sign',lines:[]}}]);
}
await db.exec("insert into storage.buckets values('custom-u-artwork-104',false)");
const proof=async (j,num)=>{
 await db.query("insert into custom_u_production.artwork_files_104 values($1,$2,'stored',$3,15)",[id(num),j.id,'proof'+num]);
 await db.query("insert into storage.objects values('custom-u-artwork-104',$1,'{\"size\":15}')",['proof'+num]);
 await db.query('insert into custom_u_production.artwork_heads_104 values($1,$2,1) on conflict(job_id) do update set approved_id=excluded.approved_id,revision=artwork_heads_104.revision+1',[j.id,id(num)]);
 await db.query("update custom_u_production.jobs_103 set details=details||'{\"customer_approved\":true,\"artwork_approved\":true}' where id=$1",[j.id]);
};
assert.equal((await rpc({op:'sources',kind:'invoice',is_test:true})).total,2);
assert.equal((await create(21,'invoice',{source_id:id(7)})).error,'FINALISED_INVOICE_REQUIRED');
const direct=data(await create(21,'invoice',{source_id:id(6)}));assert.equal(direct.source.invoice_number,'I6');
assert.equal((await create(22,'invoice',{source_id:id(6)})).error,'DOCUMENT_ALREADY_LINKED');
assert.equal((await create(22,'none',{is_test:false,internal:true,title:'Live fixture'})).error,'WORKFLOW_TEST_ONLY');
let standalone=data(await create(22,'none',{customer_id:id(1),title:'Counter sign'}));
assert.equal((await change(standalone,'attach',{kind:'quote',source_id:id(4)})).error,'CUSTOMER_MISMATCH');
const old=standalone;
standalone=data(await change(standalone,'attach',{kind:'quote',source_id:id(5)}));
assert.equal(standalone.number,old.number);assert.equal(standalone.source.title,'Counter sign');
assert.equal((await create(23,'quote',{source_id:id(5)})).error,'DOCUMENT_ALREADY_LINKED');
await role('staff');
standalone=data(await move(standalone,'intake','custom_u'));standalone=data(await move(standalone,'proof'));
await proof(standalone,100);standalone=data(await move(standalone,'approved'));
assert.equal((await move(standalone,'start')).error,'MANAGER_START_APPROVAL_REQUIRED');
assert.equal((await change(standalone,'approve_start')).error,'ACCESS_DENIED');
await role('admin');
standalone=data(await change(standalone,'approve_start'));
await role('staff');
await proof(standalone,101);
assert.equal((await move(standalone,'start')).error,'CURRENT_PROOF_NOT_APPROVED');
standalone=data(await move(standalone,'revise'));standalone=data(await move(standalone,'proof'));standalone=data(await move(standalone,'approved'));standalone=data(await move(standalone,'start'));
await assert.rejects(db.query("update custom_u_production.jobs_103 set status='ready' where id=$1",[standalone.id]),/WORKFLOW_162_REQUIRED/);
standalone=data(await move(standalone,'print_done','required'));
assert.equal((await move(standalone,'pass','pickup')).error,'INVALID_TRANSITION');
standalone=data(await move(standalone,'finish_done'));standalone=data(await move(standalone,'refinish'));standalone=data(await move(standalone,'finish_done'));
await db.query('insert into custom_u_production.pickup_reminders_161 values($1,null,null)',[standalone.id]);
assert.equal((await move(standalone,'pass','delivery')).error,'REMOVE_PICKUP_BEFORE_READY');
standalone=data(await move(standalone,'pass','pickup'));
assert.equal((await move(standalone,'handover_completed')).error,'MARK_PICKUP_COLLECTED');
await db.query('update custom_u_production.pickup_reminders_161 set collected_at=now() where job_id=$1',[standalone.id]);
standalone=data(await move(standalone,'handover_completed'));assert.equal(standalone.status,'completed');
let deposit=data(await create(24,'invoice',{source_id:id(8)}));
deposit=data(await move(deposit,'intake','customer'));deposit=data(await move(deposit,'proof'));await proof(deposit,102);deposit=data(await move(deposit,'approved'));
assert.equal((await move(deposit,'start')).error,'DEPOSIT_REQUIRED');
assert.equal((await change(deposit,'approve_early')).error,'ACCESS_DENIED');
await role('admin');deposit=data(await change(deposit,'approve_early'));deposit=data(await move(deposit,'start'));assert.equal(deposit.status,'in_production');assert.equal(deposit.release_check.code,'DEPOSIT_REQUIRED');
await role('viewer');assert.equal((await create(25,'none',{internal:true,title:'No permission'})).error,'ACCESS_DENIED');
await role('denied');assert.equal((await rpc({op:'sources',kind:'invoice',is_test:true})).error,'ACCESS_DENIED');
console.log('Database workflow fixtures passed.');await db.close();
