import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {db,who,invoice,pay,valid,admin,staff,customer,line,directDetails} from './test_documents_131.mjs';

await db.exec(`ALTER TABLE custom_u_production.jobs_103 ADD COLUMN number text, ADD COLUMN status text;
CREATE TABLE custom_u_production.email_config_109(id boolean,signing_secret text);
INSERT INTO custom_u_production.email_config_109 VALUES(true,'fixture');
CREATE FUNCTION custom_u_production.email_hmac_109(m text,s text) RETURNS text LANGUAGE sql AS $$
SELECT encode(sha256(convert_to(m||s,'UTF8')),'hex') $$;
CREATE TABLE custom_u_production.legacy_books_111(id uuid PRIMARY KEY, mode text,source_id uuid,data jsonb);
CREATE TABLE custom_u_production.legacy_entries_111(id uuid PRIMARY KEY,book_id uuid,number_key text,data jsonb);
CREATE TABLE custom_u_production.legacy_events_111(id uuid PRIMARY KEY,entry_id uuid,reverses_id uuid,data jsonb);
CREATE TABLE custom_u_production.legacy_audit_111(kind text,record_id uuid,actor_id uuid,happened_at timestamptz,record_snapshot jsonb);
CREATE FUNCTION custom_u_production.legacy_state_111(lane text) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
-- Minimal contract stub. Real ledger also checks amounts, versions and dates.
CREATE FUNCTION custom_u_production.legacy_rpc_111(payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE cmd jsonb:=(payload->>'message')::jsonb->'command';
BEGIN
 IF custom_u_production.email_hmac_109(E'legacy111\n'||(payload->>'message'),'fixture')<>payload->>'signature'
 OR cmd->>'op'<>'payment' THEN RETURN '{"error":"INVALID_REQUEST"}';END IF;
 IF (cmd->>'effective_date')::date<'2026-11-01' THEN RETURN '{"error":"LEGACY_DATE_OUTSIDE_PERIOD"}';END IF;
 INSERT INTO custom_u_production.legacy_events_111 VALUES((cmd->>'id')::uuid,(cmd->>'entry_id')::uuid,NULL,cmd||'{"kind":"payment"}'::jsonb);
 RETURN '{"existing":false}';
END $$;`);
const legacy=randomUUID(),book=randomUUID();
await db.query("INSERT INTO custom_u_production.legacy_books_111 VALUES ($1,'live',$2,$3)",[book,randomUUID(),JSON.stringify({as_of:'2026-11-01'})]);
await db.query("INSERT INTO custom_u_production.legacy_entries_111 VALUES ($1,$2,'sample',$3)",[legacy,book,JSON.stringify({customer_id:customer,number:'Sample',due_date:'2026-11-05',balance_cents:1100})]);
await db.exec(fs.readFileSync('supabase/migrations/20261229100000_customer_accounts.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261229155000_shopvox_payment_review.sql','utf8'));
await db.exec(`INSERT INTO custom_u_production.shopvox_review_182(source_date,source_digest,number,customer,invoice_date,total,credit,paid,balance)
 VALUES('2025-01-01',repeat('a',64),'ABC','Example','2024-11-12',2000,200,2000,-200)`);
const sourceRows=async()=>(await db.query('select public.custom_u_shopvox_review_182() as data')).rows[0].data;
await who(staff);assert.equal((await sourceRows()).error,'ACCESS_DENIED');
await who(admin);assert.equal((await sourceRows()).items[0].balance,-200);
await db.exec('RESET ROLE');
const rpc=async p=>(await db.query('SELECT public.custom_u_accounts_181($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
const get=async (mode='live')=>rpc({op:'get',mode,customer_id:customer});
const create=async(is_test=false)=>{
 const d=valid(await invoice({op:'create_direct',id:randomUUID(),customer_id:customer,contact_id:null,is_test,data:{title:'Fictional order',lines:[line]},details:directDetails}));
 return valid(await invoice({op:'issue',id:d.id,version:d.version,confirm:true}));
};
await who(admin);
const first=await create(),second=await create(),test=await create(true);
const accounts=await rpc({op:'list',mode:'live',q:'Sample'});
assert.equal(accounts.rows[0].id,customer);
assert.equal(accounts.dashboard.imported,1100);
const state=await get();
assert.equal(state.invoices.some(x=>x.id===test.id),false);
assert.equal((await get('test')).invoices.some(x=>x.id===first.id),false);
const allocation=(id,amount)=>{const {source,balance,revision,document_version}=state.invoices.find(x=>x.id===id);return {source,balance,revision,document_version,id,amount}};
const a=allocation(first.id,1000),b=allocation(second.id,500),c=allocation(legacy,500);
const payment={id:randomUUID(),mode:'live',customer_id:customer,reference:'Fictional reference',date:'2026-11-27',total:1500,confirmed:true,lines:[a,c]};
const request=(cmd,actor=admin)=>{
 const message=JSON.stringify({actor,command:cmd,expires:Math.floor(Date.now()/1000)+75});
 return {op:'transfer',message,signature:createHash('sha256').update('accounts181\n'+message+'fixture').digest('hex')};
};
const run=async changes=>rpc(request({...payment,...changes}));
assert.equal((await rpc({...request(payment),signature:'bad'})).error,'ACCESS_DENIED');
assert.equal((await run({total:100})).error,'TOTAL_MISMATCH');
assert.equal((await run({lines:[a,a],total:2000})).error,'INVALID_TRANSFER');
assert.equal((await run({lines:[a,{...b,id:test.id}]})).error,'BALANCE_CHANGED');
const sorted=[a,b].sort((x,y)=>x.id.localeCompare(y.id));
assert.equal((await run({lines:[sorted[0],{...sorted[1],revision:100}]})).error,'BALANCE_CHANGED');
assert.equal((await run({date:'2026-10-31'})).error,'LEGACY_DATE_OUTSIDE_PERIOD');
assert.equal((await pay({op:'invoice',invoice_id:first.id})).summary.balance_cents,2200);
assert.equal((await pay({op:'invoice',invoice_id:second.id})).summary.balance_cents,2200);
await who(admin,'no');assert.equal((await get()).error,'ACCESS_DENIED');
await who(staff);assert.equal((await get()).error,'ACCESS_DENIED');
await db.exec(`RESET ROLE; UPDATE custom_u_production.staff_access_102 SET permissions=permissions||'{"payments.view":true,"payments.record":true}'::jsonb`);
await who(staff);
assert.ok(!(await get()).invoices.some(x=>x.source==='legacy'));
assert.equal((await rpc(request(payment,staff))).error,'ACCESS_DENIED');
await who(admin);
const once=await run({});
assert.equal(once.existing,false,JSON.stringify(once));
assert.equal(once.receipt.total,1500);
assert.equal((await run({})).existing,true);
assert.equal((await run({id:randomUUID()})).error,'DUPLICATE_REFERENCE');
assert.equal((await run({reference:'changed'})).error,'ID_CONFLICT');
assert.equal((await get()).invoices.find(x=>x.id===legacy).balance,600);
const receipt=()=>rpc({op:'receipt',id:payment.id});
await who(staff);assert.equal((await receipt()).error,'NOT_FOUND');
await who(admin);
assert.equal((await receipt()).receipt.corrected,false);
const next=await pay({op:'invoice',invoice_id:first.id});
assert.equal(next.summary.balance_cents,1200);
await pay({op:'reverse',id:next.payments[0].id,payment_version:next.summary.payment_version,balance_cents:1200,reason:'Test reversal',confirm:true});
assert.equal((await receipt()).receipt.corrected,true);
await db.exec('RESET ROLE; SET ROLE authenticated');
await assert.rejects(db.query('SELECT * FROM custom_u_production.transfers_181'),e=>e.code==='42501');
await db.close();
console.log('PASS customer accounts, mixed transfer, rollback, replay, restricted ledger, corrected receipt.');
