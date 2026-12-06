import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {db,who,invoice,pay,valid,admin,staff,customer,line,directDetails} from './test_documents_131.mjs';

await db.exec(`CREATE TABLE custom_u_production.email_config_109(id boolean PRIMARY KEY,signing_secret text);
 INSERT INTO custom_u_production.email_config_109 VALUES(true,'fictional-test-key');
 CREATE FUNCTION custom_u_production.email_hmac_109(m text,s text) RETURNS text LANGUAGE sql AS $$
 SELECT encode(sha256(convert_to(m||s,'UTF8')),'hex') $$;`);
await db.exec(fs.readFileSync('supabase/migrations/20261204193935_automatic_payment_receipts_165.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261206210339_itemized_payment_receipts_166.sql','utf8'));
const call=async payload=>(await db.query('SELECT public.custom_u_payment_receipts_165($1::jsonb) r',[JSON.stringify(payload)])).rows[0].r;
const signed=(command,actor=null,extra={})=>{
 const message=JSON.stringify({command,actor,expires:Math.floor(Date.now()/1000)+80,live:true,...extra});
 return {message,signature:createHash('sha256').update('payment-receipt165\n'+message+'fictional-test-key').digest('hex')};
};
const worker=async(op,data={})=>{await db.exec('RESET ROLE; SET ROLE anon');return await call(signed({op,...data}));};
const makeInvoice=async (name,is_test=false)=>{
 await who(admin);
 const row=valid(await invoice({op:'create_direct',id:randomUUID(),customer_id:customer,contact_id:null,is_test,data:{title:name,lines:[line]},details:directDetails}));
 return valid(await invoice({op:'issue',id:row.id,version:row.version,confirm:true}));
};
const details={payment_date:'2026-11-26',amount:'10.00',method:'cash',reference:'Hidden reference',note:'Internal payment note'};
const paymentFor=async(row,amount='10.00')=>{
 await who(admin);
 const {summary}=await pay({op:'invoice',invoice_id:row.id});
 return {op:'record',confirm:true,id:randomUUID(),invoice_id:row.id,payment_version:summary.payment_version,balance_cents:summary.balance_cents,details:{...details,amount}};
};

await db.exec('RESET ROLE; SET ROLE anon');
assert.equal((await call({op:'claim'})).error,'RECEIPT_AUTH_REQUIRED');
assert.equal((await call(signed({op:'claim'},null,{live:false}))).error,'RECEIPT_AUTH_REQUIRED');
assert.equal((await call(signed({op:'claim'},null,{expires:0}))).error,'RECEIPT_AUTH_REQUIRED');
assert.equal((await worker('claim')).delivery,null,'existing paid invoices were not queued');

const row=await makeInvoice('Receipt partial example');
await db.exec('RESET ROLE');
await db.query("UPDATE custom_u_production.invoices_098 SET quote_snapshot=jsonb_set(quote_snapshot,'{contact_snapshot}',jsonb_build_object('email','Billing@example.invalid')) WHERE id=$1",[row.id]);
const body=await paymentFor(row);
await who(staff);assert.equal((await call(signed(body,staff))).error,'ACCESS_DENIED');
await who(admin,'no');assert.equal((await call(signed(body,admin))).error,'ACCESS_DENIED');
await who(admin);assert.equal((await call(signed(body,staff))).error,'ACCESS_DENIED');
assert.equal((await call(signed({...body,balance_cents:0},admin))).error,'BALANCE_CHANGED');
const paid=await call(signed(body,admin));assert.equal(paid.receipt_email_state,'queued');assert.equal(paid.existing,false);
const retry=await call(signed(body,admin));assert.equal(retry.existing,true);assert.equal(retry.receipt_email_state,'queued');
assert.equal((await call({op:'invoice',invoice_id:row.id})).receipt_email_states[body.id],'queued');
// A later invoice description edit must not replace the revision recorded on the payment.
await db.exec('RESET ROLE');
await db.query("UPDATE custom_u_production.invoices_098 SET quote_snapshot=jsonb_set(quote_snapshot,'{data,lines,0,description}',to_jsonb('Edited after payment'::text)) WHERE id=$1",[row.id]);
const delivery=(await worker('claim',{id:body.id})).delivery;
assert.deepEqual([delivery.id,delivery.recipient,delivery.amount_cents,delivery.balance_cents], [body.id,'billing@example.invalid',1000,1200]);
assert.ok(!JSON.stringify(delivery).includes('Internal payment note'));
assert.ok(!JSON.stringify(delivery).includes('Hidden reference'));
assert.equal(delivery.invoice_document.version,paid.payment.invoice_version);
assert.equal(delivery.invoice_document.quote_snapshot.data.lines[0].description,line.description);
assert.ok(!JSON.stringify(delivery.invoice_document).includes('Edited after payment'));
assert.equal((await worker('claim',{id:body.id})).delivery,null);
assert.equal((await worker('check',{id:body.id})).allowed,true);
assert.equal((await worker('settle',{id:body.id,state:'accepted',provider_id:'fictional-provider'})).settled,true);
assert.equal((await worker('claim',{id:body.id})).delivery,null);
await who(admin);assert.equal((await call({op:'invoice',invoice_id:row.id})).receipt_email_states[body.id],'accepted');

const reversed=await makeInvoice('Reversed example');
const rev=await paymentFor(reversed);
const revPaid=await call(signed(rev,admin));
assert.equal((await worker('claim',{id:rev.id})).delivery.id,rev.id);
await who(admin);
const correction=await pay({op:'reverse',id:rev.id,reason:'Fictional correction',payment_version:revPaid.summary.payment_version,balance_cents:revPaid.summary.balance_cents,confirm:true});
assert.equal(correction.payment.status,'reversed');
assert.equal((await worker('check',{id:rev.id})).allowed,false);
assert.equal((await worker('settle',{id:rev.id,state:'cancelled',provider_id:null})).settled,true);

const missing=await makeInvoice('No email example');
await db.exec('RESET ROLE');
await db.query("UPDATE custom_u_production.invoices_098 SET quote_snapshot=jsonb_set(quote_snapshot,'{customer_snapshot,email}',to_jsonb(''::text)) WHERE id=$1",[missing.id]);
const absent=await paymentFor(missing);
assert.equal((await call(signed(absent,admin))).receipt_email_state,'missing_email');
assert.equal((await worker('claim',{id:absent.id})).delivery,null);
const test=await makeInvoice('Test payment example',true);
const testPayment=await paymentFor(test);
assert.equal((await call(signed(testPayment,admin))).receipt_email_state,'test');
assert.equal((await worker('claim',{id:testPayment.id})).delivery,null);
await db.exec('RESET ROLE; SET ROLE authenticated');
await assert.rejects(db.query('SELECT * FROM custom_u_production.payment_receipts_165'),e=>e.code==='42501');
await db.close();
console.log('PASS receipt SQL: committed partial payment, one claim, old/test/missing emails suppressed, private data, reversal check, and existing payment authorization.');
