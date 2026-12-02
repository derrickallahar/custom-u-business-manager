import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
await db.exec(fs.readFileSync('tests/communications159/fixture.sql','utf8'));
const [admin,another,worker,course,quote,early,leave,attempt]=Array.from({length:8},()=>randomUUID());
for(const [id,email,role] of [[admin,'admin@example.invalid','admin'],[another,'second@example.invalid','admin'],[worker,'employee@example.invalid','production']]){
 await db.query("INSERT INTO auth.users VALUES($1,$2,now())",[id,email]);
 await db.query("INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)",[id,role]);
}
await db.query("INSERT INTO custom_u_production.team_records_116 VALUES('profile',$1,'{\"full_name\":\"Fictional employee\"}')",[worker]);
await db.query("INSERT INTO custom_u_production.training_courses_127 VALUES($1,'{\"title\":\"Fictional course\",\"edition\":\"2\"}')",[course]);
await db.query("INSERT INTO custom_u_production.quotes_097 VALUES($1,1,'FIXTURE','issued')",[quote]);
for(const path of ['20261203093000_document_email_recipients_159.sql','20261203093100_admin_alerts_159.sql'])await db.exec(fs.readFileSync('supabase/migrations/'+path,'utf8'));
const as=async(actor,p,f='admin_alerts')=>{
 await db.exec('RESET ROLE');await db.query("SELECT set_config('test.uid',$1,false)",[actor]);await db.exec('SET ROLE '+(actor?'authenticated':'anon'));
 return (await db.query('SELECT public.custom_u_'+f+'_159($1::jsonb) AS result',[JSON.stringify(p)])).rows[0].result;
};
const signed=(actor,payload)=>{
 const message=JSON.stringify({actor_id:actor,expires:Math.floor(Date.now()/1000)+90,payload});
 return {op:'signed',message,signature:createHmac('sha256',Buffer.from('a'.repeat(64),'hex')).update('rpc109\n'+message).digest('hex')};
};
const alert=(actor,p)=>as(actor,p), mail=(actor,p)=>as(actor,signed(actor,p),'email'), sendAlert=(actor,p)=>alert(actor,signed(actor,p));
const good=x=>{assert.ok(!x.error,JSON.stringify(x));return x;};
assert.equal((await alert(worker,{op:'list'})).error,'ACCESS_DENIED');
assert.equal((await alert(worker,{op:'preference',enabled:true})).error,'ACCESS_DENIED');
assert.equal(good(await alert(admin,{op:'list'})).email_enabled,false);
good(await alert(admin,{op:'preference',enabled:true}));
await db.exec('RESET ROLE');
await db.query("INSERT INTO custom_u_production.hr_records_115 VALUES($1,'leave',$2,'{\"status\":\"pending\",\"start_date\":\"2026-12-03\",\"end_date\":\"2026-12-04\",\"reason\":\"DO NOT INCLUDE A REASON\"}')",[leave,worker]);
await db.query("INSERT INTO custom_u_production.hr_records_115 VALUES($1,'early',$2,'{\"status\":\"pending\",\"day\":\"2026-12-03\",\"start\":\"08:00\"}')",[early,worker]);
await db.query("INSERT INTO custom_u_production.training_attempts_127 VALUES($1,$2,$3,80,true,'[99]')",[attempt,course,worker]);
await db.query("UPDATE custom_u_production.hr_records_115 SET data=data||'{\"status\":\"approved\"}' WHERE id=$1",[leave]);
const listed=good(await alert(admin,{op:'list'}));assert.equal(listed.unread,3);
assert.deepEqual(listed.data.map(x=>x.kind),['training','early_start','time_off']);
assert.equal(listed.data[0].detail.score,80);assert.equal(listed.data[0].employee,'Fictional employee');
assert.equal(listed.data[2].request_status,'approved');
assert.ok(!JSON.stringify(listed).includes('DO NOT INCLUDE A REASON')&&!JSON.stringify(listed).includes('answers'));
assert.equal(good(await alert(another,{op:'list'})).has_queued,false);
good(await alert(admin,{op:'seen',id:listed.data[2].id}));
assert.equal(good(await alert(admin,{op:'list'})).unread,2);
assert.equal(good(await alert(another,{op:'list'})).unread,3);
const claim={op:'claim_admin_event_mail',kind:'training',source_id:attempt,test_inbox:null};
assert.equal((await alert(worker,claim)).error,'ACCESS_DENIED');
assert.deepEqual(good(await sendAlert(another,claim)).data,[]);
assert.deepEqual(good(await sendAlert(worker,{...claim,test_inbox:'other@example.invalid'})).data,[]);
const first=good(await sendAlert(worker,claim)).data;
assert.equal(first.length,1);assert.equal(first[0].email,'admin@example.invalid');
assert.deepEqual(good(await sendAlert(worker,claim)).data,[]);
good(await sendAlert(worker,{op:'settle_admin_event_mail',id:first[0].id,state:'accepted',provider_id:'synthetic-acceptance'}));
assert.equal(good(await alert(admin,{op:'list'})).data[0].email_state,'accepted');
good(await alert(admin,{op:'preference',enabled:false}));
assert.equal(good(await alert(admin,{op:'list'})).has_queued,false);

const pdf=Buffer.from('%PDF-1.7\nfictional preview attachment'),newid=randomUUID();
const base={op:'claim',id:newid,kind:'quote',document_id:quote,document_version:1,document_number:'FIXTURE',
 recipient:'a@example.invalid',to_recipients:['a@example.invalid','b@example.invalid'],cc_recipients:['c@example.invalid'],
 sender:'Custom U <fixture@example.invalid>',reply_to:'fixture@example.invalid',subject:'Fictional subject',message:'Fictional message',
 test_delivery:false,pdf_filename:'CustomU_quote_fixture.pdf',pdf_sha256:createHash('sha256').update(pdf).digest('hex'),pdf_base64:pdf.toString('base64')};
assert.equal((await mail(worker,base)).error,'ACCESS_DENIED');
assert.equal((await mail(admin,{...base,test_delivery:true})).error,'EMAIL_TEST_RECIPIENT_ONLY');
assert.equal((await mail(admin,{...base,cc_recipients:['a@example.invalid']})).error,'EMAIL_RECIPIENT_DUPLICATE');
const accepted=good(await mail(admin,base));assert.equal(accepted.send_now,true);assert.deepEqual(accepted.data.cc_recipients,['c@example.invalid']);
const same=good(await mail(admin,{...base,id:randomUUID(),recipient:'b@example.invalid',to_recipients:[...base.to_recipients].reverse()}));
assert.equal(same.send_now,false);assert.equal(same.data.id,newid);
assert.equal(good(await mail(admin,{...base,id:randomUUID(),cc_recipients:['new@example.invalid']})).send_now,true);
good(await mail(admin,{op:'settle',id:newid,state:'accepted',provider_id:'fake-email',error_code:null}));
assert.equal((await as(worker,{op:'get',id:newid},'email')).error,'ACCESS_DENIED');
const history=good(await as(admin,{op:'list',kind:'quote',document_id:quote},'email')).data;
assert.equal(history.length,2);assert.ok(history.every(x=>!('pdf_base64' in x)));
await assert.rejects(as('',{op:'list'}),/permission denied/);
await db.close();
console.log('PASS 159 SQL: durable private alerts and admin opt-in, one mail claim per event, To/Cc validation, retry/reorder deduplication, private history.');
