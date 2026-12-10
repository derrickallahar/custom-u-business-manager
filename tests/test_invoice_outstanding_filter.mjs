import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {db,who,invoice,pay,adjust,valid,admin,staff,customer,line,directDetails} from './test_documents_131.mjs';

const readMigration=ending=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.endsWith(ending+'.sql')),'utf8');
try{
 await db.exec('RESET ROLE');
 await db.exec(readMigration('_invoice_payments_132'));
 await db.exec(readMigration('_invoice_list_balance_and_sort'));
 const migration=readMigration('_invoice_outstanding_filter');
 await db.exec(migration);await db.exec(migration);
 await who(admin);
 const make=async(title,{date='2026-11-25',is_test=false,issue=true}={})=>{
  const created=valid(await invoice({op:'create_direct',id:randomUUID(),customer_id:customer,contact_id:null,is_test,
    data:{title,lines:[line]},details:{...directDetails,invoice_date:date,due_date:'2026-12-18'}}));
  return issue?valid(await invoice({op:'issue',id:created.id,version:created.version,confirm:true})):created;
 };
 const prefix='Outstanding regression ';
 const unpaid=await make(prefix+'Unpaid',{date:'2026-11-27'});
 const partial=await make(prefix+'Partial',{date:'2026-11-26'});
 const draft=await make(prefix+'Draft',{issue:false});
 const test=await make(prefix+'Test',{is_test:true});
 const paid=await make(prefix+'Paid');
 const credited=await make(prefix+'Credited');
 const refundDue=await make(prefix+'Refund due');
 const deleted=await make(prefix+'Deleted',{issue:false});
 const money=async inv=>(await invoice({op:'get',id:inv.id})).payment_summary;
 const payment=async(inv,amount)=>{
  const s=await money(inv);
  const r=await pay({op:'record',id:randomUUID(),invoice_id:inv.id,confirm:true,payment_version:s.ledger_version,balance_cents:s.balance_cents,
    details:{payment_date:'2026-11-30',amount,method:'cash',reference:'Fictional test',note:''}});
  assert.ok(r.payment,JSON.stringify(r));return r.payment;
 };
 const credit=async inv=>{
  const s=await money(inv),r=await adjust({op:'save_credit',id:randomUUID(),invoice_id:inv.id,version:0,payment_version:s.ledger_version,
     details:{credit_date:'2026-11-30',reason:'Fixture credit',lines:[{line_index:0,net_amount:'20.00'}]}});
  assert.ok(r.credit,JSON.stringify(r));
  const issued=await adjust({op:'issue_credit',id:r.credit.id,version:r.credit.version,payment_version:r.summary.payment_version,confirm:true});
  assert.ok(issued.credit,JSON.stringify(issued));
 };
 await payment(partial,'10.00');
 await payment(paid,'22.00');
 await credit(credited);
 await payment(refundDue,'22.00');await credit(refundDue);
 await db.exec('RESET ROLE');
 await db.query("UPDATE custom_u_production.invoices_098 SET status='deleted' WHERE id=$1",[deleted.id]);
 await who(admin);
 const list=(p={})=>invoice({op:'list',q:prefix,sort:'date',page:'1',balance:'outstanding',...p});
 assert.deepEqual((await list()).data.map(x=>[x.id,x.payment_state,x.balance_cents]),[[unpaid.id,'unpaid',2200],[partial.id,'part_paid',1200]]);
 const all=await list({balance:'all'});
 assert.equal(all.total,7);
 assert.ok([draft,test,paid,credited,refundDue].every(row=>all.data.some(i=>i.id===row.id)));
 assert.deepEqual((await list({balance:undefined})).data,all.data);
 assert.deepEqual((await list({q:prefix+'Partial'})).data.map(i=>i.id),[partial.id]);
 assert.deepEqual((await list({q:unpaid.number})).data.map(i=>i.id),[unpaid.id]);
 assert.deepEqual((await list({q:'Test Customer — not in an invoice'})).data,[]);
 for(const balance of ['overdue',null,1,true])assert.equal((await list({balance})).error,'INVALID_REQUEST');
 assert.equal((await list({page:'0'})).error,'INVALID_REQUEST');
 const partTwo=await payment(partial,'12.00');
 assert.deepEqual((await list()).data.map(i=>i.id),[unpaid.id]);
 const summary=await money(partial);
 const reversed=await pay({op:'reverse',id:partTwo.id,reason:'Synthetic reverse',confirm:true,payment_version:summary.ledger_version,balance_cents:0});
 assert.ok(reversed.payment,JSON.stringify(reversed));
 assert.deepEqual((await list()).data.map(i=>i.id),[unpaid.id,partial.id]);
 // Add enough high-numbered outstanding and paid records to exercise page boundaries.
 const included=[unpaid.id,partial.id];
 for(let i=0;i<51;i++)included.push((await make(prefix+'Pagination '+i,{date:'2026-11-24'})).id);
 for(let i=0;i<4;i++)await payment(await make(prefix+'New paid '+i,{date:'2026-11-30'}),'22.00');
 const first=await list(),second=await list({page:'2'}),number=await list({sort:'number'});
 assert.deepEqual([first.total,first.data.length,second.total,second.data.length,second.page],[53,50,53,3,2]);
 assert.deepEqual(first.data.slice(0,2).map(r=>r.id),[unpaid.id,partial.id]);
 assert.equal(number.data[0].id,included.at(-1));
 assert.deepEqual(new Set([...first.data,...second.data].map(i=>i.id)),new Set(included));
 const state=async()=>{await db.exec('RESET ROLE');return (await db.query(`SELECT
   (SELECT count(*) FROM custom_u_production.invoice_audit_098) invoice_events,
   (SELECT count(*) FROM custom_u_production.payment_audit_099) payment_events,
   (SELECT count(*) FROM custom_u_production.adjustment_audit_100) adjustment_events`)).rows[0];};
 const before=await state();
 await db.query("UPDATE custom_u_production.staff_access_102 SET permissions='{\"invoices.view\":true}' WHERE user_id=$1",[staff]);
 await who(staff);assert.deepEqual(await list(),first);
 await who(staff,'no');assert.equal((await list()).error,'ACCESS_DENIED');
 await who(null);assert.equal((await list()).error,'ACCESS_DENIED');
 assert.deepEqual(await state(),before);
 console.log('PASS outstanding SQL: live issued balances only, payment and reversal, exclusion of zero/draft/test/deleted, search, sort, 50-row pagination, and unchanged permissions and history.');
}catch(error){console.error(error.message,error.where??'',error.stack?.split('\n').slice(1,4).join('\n')??'');process.exitCode=1;}
finally{await db.close();}
