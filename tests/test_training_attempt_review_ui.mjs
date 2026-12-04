import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
const js=fs.readFileSync('production_history/static/training.js','utf8'),id='15700000-0000-4000-8000-000000000001',attempt='15700000-0000-4000-8000-000000000002';
const person='employee@example.invalid',html='<div id="workspace" hidden><span id="status"></span><span id="identity"></span><main id="content"></main><div id="retry"><button id="retry-action"></button></div><button id="logout"></button></div>';
const wait=async fn=>{for(let i=0;i<80;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('Missing UI state');};
for(const role of ['admin','production','employee']){
 const manager=role!=='employee',d=new JSDOM(html,{url:'https://fictional.invalid/hr/training/'+id+(manager?'?results=1':''),runScripts:'outside-only'}),w=d.window,m=w.document.querySelector('main');let calls=0;
 const data={title:'Fictional course',edition:'1',summary:'Practice',estimated_minutes:10,pass_percent:100,lessons:[{title:'Lesson',body:'Learn safely.'}],questions:[]};
 w.fetch=async url=>{
  const res=body=>({ok:true,status:200,json:async()=>body});
  if(url==='/api/session')return res({me:{email:person,role}});
  if(url==='/api/training?op=list')return res({manager,people:[],courses:[]});
  if(url==='/api/training?op=get&id='+id)return res({course:{id,status:'published',data},attempts:[],assignments:[]});
  if(url==='/api/training?op=report&id='+id){assert.equal(manager,true);return res({course:{id},rows:[{employee_id:id,email:person,active:true,attempt_count:1}],attempts:[{id:attempt,employee_id:id,correct_count:4,question_count:5,score:80,passed:true,submitted_at:'2026-12-03T17:00:00Z'}]});}
  if(url.includes('op=review_attempt')){assert.equal(role,'admin');assert.equal(url,'/api/training?op=review_attempt&id='+id+'&attempt_id='+attempt);calls++;return res({available:true,missed:[{number:3,prompt:'<img src=x>',selected:'Wrong',correct:'Right'}]});}
  throw Error(url);
 };
 w.eval(js);
 await wait(()=>m.textContent.includes(manager?'Test attempt history':'Learn safely.'));
 const b=[...m.querySelectorAll('button')].find(b=>b.textContent==='Review missed questions');
 assert.equal(!!b,role==='admin');
 assert.equal(calls,0);
 if(b){b.closest('details').open=true;b.click();await wait(()=>m.textContent.includes('Selected: Wrong'));assert.match(m.textContent,/Correct answer: Right/);assert.equal(m.querySelector('img'),null);assert.equal(calls,1);b.click();await wait(()=>!m.textContent.includes('Selected: Wrong'));assert.equal(calls,1);}
 d.window.close();
}
console.log('PASS: admin can lazily review a missed question on a passing attempt; other roles have no control; prompt is rendered as text; hiding clears question details.');
