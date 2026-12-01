import fs from 'node:fs';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';
const html=fs.readFileSync('production_history/static/onboarding.html','utf8'),js=fs.readFileSync('production_history/static/onboarding.js','utf8'),fixture=JSON.parse(fs.readFileSync('/tmp/onboarding144-fixtures.json','utf8'));
const tick=()=>new Promise(r=>setTimeout(r,20));
async function setup(role='employee'){
 const dom=new JSDOM(html,{url:'https://onboarding.example.invalid',runScripts:'outside-only'}),w=dom.window,calls=[];let fail=false;
 const view=structuredClone(role==='employee'?fixture.employeeView:fixture.managerView);
 view.tasks.forEach(t=>{t.status='todo';t.blocker_note='';t.answer='';t.can_update=role==='employee'?true:t.owner_id===view.user_id;});
 view.tasks[0].title='<img src=x onerror=alert(1)>';
 const home=structuredClone(fixture.home);home.manager=role!=='employee';home.admin=false;home.user_id=view.user_id;home.templates=role==='employee'?[]:[{...fixture.template,active:true}];home.plans=home.plans.map(p=>({...p,total:role==='employee'?9:12}));
 w.CustomUOnboardingWaitForLogin=true;
 w.CustomUOnboardingTransport=async p=>{calls.push(structuredClone(p));if(fail){const e=Error('ACCESS_DENIED');e.status=403;throw e;}
  if(p.op==='home')return home;if(p.op==='plan')return view;if(p.op==='reviewers')return {people:[{id:'mgr',name:'Manager'},{id:'rev',name:'Reviewer'}]};
  if(p.op==='task_update'){const t=view.tasks.find(t=>t.id===p.id);Object.assign(t,{status:p.status,blocker_note:p.blocker_note,version:t.version+1});return {data:t};}
  if(p.op==='assign')return {data:{id:view.plan.id}};
  if(p.op==='template_save')return {data:{id:p.id}};
  if(['task_edit','task_add','task_archive','task_reorder'].includes(p.op))return {data:{id:p.id||p.plan_id}};
  throw Error('Unexpected operation '+p.op);
 };w.eval(js);await w.CustomUOnboarding.start();return {dom,w,calls,view,deny:()=>{fail=true;}};
}
const find=(w,label)=>[...w.document.querySelectorAll('button')].find(b=>b.textContent===label);
let s=await setup();assert.equal(s.w.document.getElementById('templates').hidden,true);find(s.w,'Open plan').click();await tick();
assert.equal(s.w.document.querySelectorAll('.task').length,9);assert.ok(!s.w.document.body.textContent.includes('Management checklist'));
assert.equal(s.w.document.querySelectorAll('img').length,0);assert.ok(s.w.document.body.textContent.includes('<img src=x'));
const reviewed=[...s.w.document.querySelectorAll('.task')].find(c=>[...c.querySelectorAll('button')].some(b=>b.textContent==='Submit for review'));
assert.ok(reviewed);assert.ok(!reviewed.textContent.includes('Mark done'));reviewed.querySelectorAll('textarea')[1].value='Waiting for a sample';[...reviewed.querySelectorAll('button')].find(b=>b.textContent==='Submit for review').click();await tick();
assert.equal(s.calls.at(-2).op,'task_update');assert.equal(s.calls.at(-2).status,'ready');assert.equal(s.calls.at(-2).blocker_note,'Waiting for a sample');assert.match(s.calls.at(-2).request_id,/^[0-9a-f-]{36}$/);
assert.ok(s.w.document.body.textContent.includes('Withdraw submission'));s.deny();s.w.document.getElementById('home').click();await tick();assert.equal(s.w.document.getElementById('workspace').hidden,true);assert.equal(s.w.document.getElementById('content').textContent,'');s.dom.window.close();
s=await setup('manager');find(s.w,'Assign a template').click();await tick();const form=s.w.document.querySelector('#content form');const selects=form.querySelectorAll('select');selects[0].selectedIndex=1;selects[0].dispatchEvent(new s.w.Event('change'));await tick();assert.equal(selects[2].options.length,3);
selects[1].selectedIndex=1;selects[2].value='mgr';selects[3].value='rev';const start=form.querySelector('input[type=date]');start.value='2028-02-28';start.dispatchEvent(new s.w.Event('change'));assert.ok(form.textContent.includes('Mar 28, 2028'));
form.querySelector('input[type=checkbox]').checked=true;form.dispatchEvent(new s.w.Event('submit',{bubbles:true,cancelable:true}));await tick();const assignment=s.calls.find(p=>p.op==='assign');assert.ok(assignment);assert.equal(assignment.start_date,'2028-02-28');assert.equal(assignment.manager_id,'mgr');assert.equal(assignment.reviewer_id,'rev');assert.equal(assignment.confirm,true);assert.equal(s.w.document.querySelectorAll('.task').length,12);assert.ok(s.w.document.body.textContent.includes('Management checklist'));
find(s.w,'Edit item').click();await tick();let editForm=s.w.document.querySelector('#content form');let editSelects=editForm.querySelectorAll('select');assert.equal(editSelects[2].disabled,true);const texts=editForm.querySelectorAll('textarea');texts[texts.length-1].value='Clarify this employee item';editForm.querySelector('input[type=text]').value='Only this employee';editForm.dispatchEvent(new s.w.Event('submit',{bubbles:true,cancelable:true}));await tick();const edit=s.calls.find(p=>p.op==='task_edit');assert.ok(edit);assert.equal(edit.data.title,'Only this employee');assert.equal(edit.reason,'Clarify this employee item');
find(s.w,'Reorder items').click();await tick();find(s.w,'Move down').click();await tick();let reorder=s.w.document.querySelector('#content form');reorder.querySelector('textarea').value='Adjust order';reorder.dispatchEvent(new s.w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.ok(s.calls.find(p=>p.op==='task_reorder'));
s.w.document.getElementById('templates').click();await tick();find(s.w,'New template').click();await tick();find(s.w,'Add checklist point / question / task').click();await tick();assert.equal(s.w.document.querySelectorAll('fieldset').length,2);find(s.w,'Remove unsaved item').click();await tick();assert.equal(s.w.document.querySelectorAll('fieldset').length,1);
s.dom.window.close();console.log('PASS UI: role-based plan/checklist rendering; no HTML injection; owner submits with blocker note; dates and assignment fields; template task editing; revoked access clears the page.');
