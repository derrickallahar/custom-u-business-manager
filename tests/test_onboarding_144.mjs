import fs from 'node:fs';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {randomUUID} from 'node:crypto';
const db=new PGlite(),uid=n=>'14300000-0000-4000-8000-'+String(n).padStart(12,'0');
await db.exec(fs.readFileSync('tests/support/onboarding_fixture_143.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(x=>x.endsWith('_hr_onboarding_143.sql')),'utf8'));
await db.exec(`CREATE TABLE custom_u_production.hr_records_115(id uuid DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb);`);
await db.exec(fs.readFileSync('supabase/migrations/20261201002448_editable_onboarding_144.sql','utf8'));
for(const [n,name] of [[10,'admin'],[11,'manager'],[12,'reviewer'],[13,'alex'],[14,'blair'],[15,'other-manager']]){await db.query('INSERT INTO auth.users VALUES($1,$2)',[uid(n),name+'@onboarding.example.invalid']);await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[uid(n),n===10?'admin':'office']);await db.query('INSERT INTO custom_u_production.staff_access_102 VALUES($1,true)',[uid(n)]);}
await db.exec("INSERT INTO custom_u_production.hr_records_115(kind,employee_id,data) SELECT 'manager',id,'{\"active\":true}' FROM auth.users WHERE email IN ('manager@onboarding.example.invalid','reviewer@onboarding.example.invalid','other-manager@onboarding.example.invalid');");
const as=async(n,network='yes')=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('test.network',$2,false)",[n?uid(n):'',network]);await db.exec('SET ROLE authenticated');};
const rpc=async p=>(await db.query('SELECT public.custom_u_onboarding_144($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
const action=async p=>rpc({request_id:randomUUID(),...p});const good=r=>{assert.ok(!r.error,JSON.stringify(r));return r;};const err=async(p,e)=>assert.equal((await (['home','plan','access','reviewers','preview','backup'].includes(p.op)?rpc(p):action(p))).error,e);
await as(null);assert.equal((await rpc({op:'home'})).error,'ACCESS_DENIED');await as(13,'no');assert.equal((await rpc({op:'home'})).error,'ACCESS_DENIED');await as(10);
for(const [n,employees] of [[11,[13]],[12,[13]],[15,[14]]])good(await action({op:'access_save',manager_id:uid(n),employees:employees.map(uid),active:true,version:0}));
let home=good(await rpc({op:'home'})),template=home.templates[0];assert.equal(template.data.tasks.length,12);const original=structuredClone(template.data);
await as(11);home=good(await rpc({op:'home'}));assert.deepEqual(home.people.map(p=>p.id),[uid(13)]);await err({op:'reviewers',employee_id:uid(14)},'ACCESS_DENIED');
const assign={op:'assign',id:randomUUID(),employee_id:uid(13),template_id:template.id,template_version:template.version,start_date:'2028-02-28',manager_id:uid(11),reviewer_id:uid(12),confirm:true,request_id:randomUUID()};
await err({...assign,employee_id:uid(14)},'ACCESS_DENIED');await err({...assign,reviewer_id:uid(15)},'AUTHORIZED_MANAGER_REQUIRED');await err({...assign,start_date:'2027-02-29'},'INVALID_ONBOARDING_DATA');await err({...assign,confirm:false},'AUTHORIZED_MANAGER_REQUIRED');
let assigned=good(await rpc(assign));assert.deepEqual(await rpc(assign),assigned);await err({...assign,start_date:'2028-02-29'},'REQUEST_CONFLICT');let pid=assigned.data.id;
let plan=good(await rpc({op:'plan',id:pid}));assert.equal(plan.tasks.length,12);for(const [m,d] of [['day1','2028-02-28'],['week1','2028-03-05'],['day30','2028-03-28']])assert.ok(plan.tasks.filter(t=>t.milestone===m).every(t=>t.due_date===d));
for(const [start,m,expected] of [['2026-12-31','day30','2027-01-29'],['2026-03-07','week1','2026-03-13'],['2026-11-01','day30','2026-11-30']]){await db.exec('RESET ROLE');assert.equal((await db.query('select custom_u_production.onboarding_due_143($1::date,$2)::text d',[start,m])).rows[0].d,expected);await as(11);}
const management=plan.tasks.find(t=>t.audience==='management');let review=plan.tasks.find(t=>t.reviewer_id),simple=plan.tasks.find(t=>!t.reviewer_id&&t.audience==='employee');
template=good(await action({op:'template_save',id:template.id,version:template.version,data:{...template.data,title:'Updated Personal Assistant',tasks:template.data.tasks.map((t,i)=>i? t:{...t,title:'New future task'})}})).data;
plan=good(await rpc({op:'plan',id:pid}));assert.equal(plan.plan.title,original.title);assert.equal(plan.tasks[0].title,original.tasks[0].title);assert.equal(plan.plan.template_version,1);
await as(13);home=good(await rpc({op:'home'}));assert.equal(home.templates.length,0);assert.equal(home.people.length,0);assert.equal(home.plans[0].total,9);plan=good(await rpc({op:'plan',id:pid}));assert.equal(plan.tasks.length,9);assert.ok(!JSON.stringify(plan).includes('Confirm payroll setup'));assert.ok(!JSON.stringify(plan).includes(management.id));assert.equal(plan.plan.template_snapshot,undefined);
const update=(t,status,extra={})=>({op:'task_update',id:t.id,version:t.version,status,blocker_note:'',answer:t.answer||'',reason:'',...extra});
await err(update(management,'done'),'NOT_FOUND');await err({op:'access_save',manager_id:uid(13),employees:[uid(14)],active:true,version:0},'ACCESS_DENIED');await err({op:'template_save',id:template.id,version:2,data:template.data},'ACCESS_DENIED');await err(update(review,'done'),'REVIEWER_APPROVAL_REQUIRED');
simple=good(await action(update(simple,'done'))).data;assert.equal(simple.status,'done');let request={...update(review,'ready',{blocker_note:'Sample is prepared; please check the wording.'}),request_id:randomUUID()};review=good(await rpc(request)).data;assert.deepEqual(good(await rpc(request)).data,review);await err(update({...review,version:1},'ready'),'VERSION_CONFLICT');
await as(11);await err(update(review,'done'),'ACCESS_DENIED');await as(15);await err({op:'plan',id:pid},'NOT_FOUND');await err(update(review,'done'),'NOT_FOUND');await as(14);await err({op:'plan',id:pid},'NOT_FOUND');await err(update(review,'done'),'NOT_FOUND');assert.equal(good(await rpc({op:'home'})).plans.length,0);
await as(12);review=good(await action(update(review,'todo',{blocker_note:'Please amend the sample subject line.'}))).data;await err(update(review,'done'),'REVIEWER_APPROVAL_REQUIRED');await as(13);review=good(await action(update(review,'ready'))).data;await as(12);review=good(await action(update(review,'done'))).data;assert.equal(review.status,'done');await as(13);await err(update(review,'todo'),'REVIEWER_APPROVAL_REQUIRED');
plan=good(await rpc({op:'plan',id:pid}));const history=plan.history.filter(a=>a.task_id===review.id&&a.action==='task_updated');assert.deepEqual(history.map(a=>a.actor_id),[uid(13),uid(12),uid(13),uid(12)]);assert.ok(history.every(a=>a.at));
await assert.rejects(()=>db.query('select * from custom_u_production.onboarding_tasks_143'),/permission denied/);await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(()=>rpc({op:'home'}),/permission denied/);
// Revoking employee scope takes effect even for saved request IDs and known task IDs.
await as(10);good(await action({op:'access_save',manager_id:uid(12),employees:[],active:true,version:1}));await as(12);await err({op:'plan',id:pid},'NOT_FOUND');await err(update(review,'todo'),'NOT_FOUND');
// No one can set protected plan/owner/due fields by smuggling them into a task update.
await as(13);await err({...update(simple,'todo'),owner_id:uid(14)},'INVALID_ONBOARDING_DATA');await err({...update(simple,'todo'),due_date:'2028-01-01'},'INVALID_ONBOARDING_DATA');
await as(10);good(await action({op:'access_save',manager_id:uid(12),employees:[uid(13)],active:true,version:2}));good(await action({op:'template_active',id:template.id,version:2,active:false}));await as(11);await err({...assign,id:randomUUID(),request_id:randomUUID(),template_version:3},'TEMPLATE_UNAVAILABLE');assert.equal(good(await rpc({op:'plan',id:pid})).tasks.length,12);

// Editable plan and question acceptance cases.
await as(10);let active=good(await action({op:'template_active',id:template.id,version:3,active:true})).data;
const question={title:'Explain the approval steps',instructions:'Use a fictional example.',audience:'employee',milestone:'week1',review_required:true,reviewer_id:uid(12),kind:'question',required:true,due_offset:6,archived:false};
active=good(await action({op:'template_save',id:active.id,version:active.version,data:{...active.data,tasks:[question,...active.data.tasks]}})).data;
const p2=good(await action({...assign,id:randomUUID(),request_id:randomUUID(),template_id:active.id,template_version:active.version,start_date:'2026-11-30'})).data.id;
const p3=good(await action({...assign,id:randomUUID(),request_id:randomUUID(),template_id:active.id,template_version:active.version,start_date:'2026-11-30'})).data.id;
let qplan=good(await rpc({op:'plan',id:p2})),q=qplan.tasks[0];
assert.equal(q.kind,'question');assert.equal(q.due_date,'2026-12-06');assert.equal(q.reviewer_id,uid(12));
await as(13);await err(update(q,'ready'),'ANSWER_REQUIRED');q=good(await action(update(q,'ready',{answer:'Check the quote, obtain approval, then prepare the invoice.'}))).data;
await err(update(q,'ready',{answer:'Changed after submission'}),'SUBMISSION_LOCKED');
await as(11);await err(update(q,'done'),'ACCESS_DENIED');
await as(12);q=good(await action(update(q,'done'))).data;assert.equal(q.signed_off_by,uid(12));assert.ok(q.signed_off_at);
await as(13);await err(update(q,'done',{answer:'Erase sign-off text'}),'SUBMISSION_LOCKED');
const details=t=>({title:t.title,instructions:t.instructions,kind:t.kind,audience:t.audience,milestone:t.milestone,required:t.required,owner_id:t.owner_id,reviewer_id:t.reviewer_id,due_date:t.due_date});
let edit={op:'task_edit',id:q.id,version:q.version,data:{...details(q),title:'Revised approval question',due_date:'2026-12-10'},mode:'edit',reason:'Clarify the approval step.'};
await err(edit,'ACCESS_DENIED');await as(11);await err(edit,'REVISION_OR_REOPEN_REQUIRED');
await err({...edit,mode:'revise',reason:''},'CHANGE_REASON_REQUIRED');
let revised=good(await action({...edit,mode:'revise'})).data;assert.equal(revised.revision_of,q.id);assert.equal(revised.answer,'');assert.equal(revised.status,'todo');assert.equal(revised.due_date,'2026-12-10');
let saved=good(await rpc({op:'plan',id:p2}));let preserved=saved.tasks.find(t=>t.id===q.id);assert.equal(preserved.answer,q.answer);assert.equal(preserved.signed_off_by,uid(12));assert.equal(preserved.archived,true);
assert.equal(good(await rpc({op:'plan',id:p3})).tasks[0].title,question.title);
assert.equal(good(await rpc({op:'plan',id:p3})).tasks[0].due_date,'2026-12-06');
// Staff cannot modify structural data, archive, reorder or write a sign-off.
await as(13);await err({op:'task_edit',id:revised.id,version:revised.version,data:details(revised),mode:'edit',reason:'Attempt'},'ACCESS_DENIED');
await err({op:'task_archive',id:revised.id,version:revised.version,archived:true,reason:'Attempt'},'ACCESS_DENIED');
await err({...update(revised,'ready',{answer:'Answer'}),signed_off_by:uid(13)},'INVALID_ONBOARDING_DATA');
await err({...update(revised,'ready',{answer:'Answer'}),reviewer_id:uid(13)},'INVALID_ONBOARDING_DATA');
revised=good(await action(update(revised,'ready',{answer:'Revised fictional answer'}))).data;
await as(12);revised=good(await action(update(revised,'done'))).data;
await err(update(revised,'todo'),'CHANGE_REASON_REQUIRED');
revised=good(await action(update(revised,'todo',{reason:'Recheck the revised example.'}))).data;assert.equal(revised.answer,'Revised fictional answer');assert.equal(revised.signed_off_by,null);
await as(11);saved=good(await rpc({op:'plan',id:p2}));
const added=good(await action({op:'task_add',id:randomUUID(),plan_id:p2,version:saved.plan.version,data:{...details(revised),title:'Optional check-in',kind:'checklist',reviewer_id:null,required:false,due_date:'2026-12-02'},reason:'Add a check-in for this employee.'})).data;
const archived=good(await action({op:'task_archive',id:added.id,version:added.version,archived:true,reason:'No longer needed.'})).data;assert.equal(archived.archived,true);
saved=good(await rpc({op:'plan',id:p2}));const ordered=saved.tasks.filter(t=>!t.archived).map(t=>t.id).reverse();
good(await action({op:'task_reorder',plan_id:p2,version:saved.plan.version,ids:ordered,reason:'Put the revised question first.'}));
assert.deepEqual(good(await rpc({op:'plan',id:p2})).tasks.filter(t=>!t.archived).map(t=>t.id),ordered);
await as(13);await err({op:'task_reorder',plan_id:p2,version:saved.plan.version,ids:ordered,reason:'Attempt'},'ACCESS_DENIED');await err({op:'backup'},'ACCESS_DENIED');
await as(14);await err({op:'plan',id:p2},'NOT_FOUND');await err({op:'task_edit',id:revised.id,version:revised.version,data:details(revised),mode:'edit',reason:'Attempt'},'NOT_FOUND');
await as(11);const preview=good(await rpc({op:'preview',id:active.id,start_date:'2026-11-30'}));assert.equal(preview.tasks[0].due_date,'2026-12-06');
await db.exec('RESET ROLE');await db.query("UPDATE custom_u_production.hr_records_115 SET data='{}' WHERE employee_id=$1",[uid(11)]);await as(11);await err({op:'plan',id:p2},'NOT_FOUND');await err({op:'template_save',id:active.id,version:active.version,data:active.data},'ACCESS_DENIED');
await db.exec('RESET ROLE');await db.query("UPDATE custom_u_production.hr_records_115 SET data='{\"active\":true}' WHERE employee_id=$1",[uid(11)]);await as(10);
const backup=good(await rpc({op:'backup'}));fs.writeFileSync('/tmp/onboarding144-backup.json',JSON.stringify(backup));
await db.exec('RESET ROLE;SET ROLE authenticated');await assert.rejects(()=>db.query("SELECT public.custom_u_onboarding_143('{\"op\":\"home\"}')"),/permission denied/);
console.log('PASS editable onboarding: question answers, reviewer sign-off, submitted answer lock, revision keeps completed original, explicit reopen reason, per-plan isolation, add/archive/reorder, required flag, reviewer edits, HR role checks, preview, backup and legacy endpoint denial.');

await as(13);const employeeView=good(await rpc({op:'plan',id:pid}));await as(11);const managerView=good(await rpc({op:'plan',id:pid}));fs.writeFileSync('/tmp/onboarding144-fixtures.json',JSON.stringify({employeeView,managerView,template,home:good(await rpc({op:'home'}))}));await db.close();console.log('PASS onboarding SQL: calendar/leap/year/DST dates; frozen template copy; 9 employee and 3 private tasks; owner/reviewer flow and audit; scope/revocation; no cross-employee access; direct-table and anonymous denial; stale/retry guards; field tampering; archive.');
