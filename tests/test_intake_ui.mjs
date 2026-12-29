import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const base=fs.readFileSync('production_history/static/intake_requests.html','utf8'),js=fs.readFileSync('production_history/static/intake_requests.js','utf8');
const p=new JSDOM(base,{url:'https://fixture.invalid/jobs/requests',runScripts:'outside-only'}),w=p.window,df=w.document,id='16600000-0000-4000-8000-000000000004';let record;
const res=(status,x)=>({ok:status===200,status,json:async()=>x});
w.fetch=async(url,opt)=>{
 if(url.startsWith('/api/jobs/requests')){const u=new URL(url,w.location.href);assert.equal(u.searchParams.get('mode'),'test');url=u.pathname;}
 if(url==='/api/session')return res(200,{me:{user_id:id,role:'admin',email:'fixture@example.invalid'}});
 if(url==='/api/jobs/requests'&&opt.method==='GET')return res(200,{own_create:true,graphic_create:true,editor:true,staff:[{id,label:'Fixture operator'}],data:record?[{...record,...record.details}]:[]});
 if(url.endsWith('/attachments')&&opt.method==='GET')return res(200,{can_add:true,items:[]});
 if(url.startsWith('/api/jobs/requests/')&&opt.method==='GET')return res(200,{data:record,history:[]});
 if(url==='/api/jobs/requests'&&opt.method==='POST'){
  const data=JSON.parse(opt.body);
  if(data.op==='save'){record={...data,requester:id,serial:1,status:'draft',version:1};return res(200,{data:record,history:[]});}
  if(data.op==='submit'){assert.equal(data.version,record.version);record={...record,status:'submitted',version:2};return res(200,{data:record,history:[]});}
 }throw Error(url);
};
w.eval(js);
const btn=t=>[...df.querySelectorAll('button')].find(b=>b.textContent===t);
const wait=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,8));}throw Error('Missing UI state: '+df.querySelector('#status')?.textContent);};
await wait(()=>btn('New production work order'));btn('New production work order').click();assert.ok(df.querySelector('input[value="lamination"]'));assert.equal(df.querySelector('[name="budget"]'),null);
await new Promise(r=>setTimeout(r,0));
btn('New event work order').click();
await wait(()=>df.querySelector('[name=event_location]'));assert.ok(df.querySelector('[name=checklist]'));assert.equal(df.querySelector('[name=checklist]').rows,10);
await new Promise(r=>setTimeout(r,0));btn('New graphic request').click();
await wait(()=>df.querySelector("[name=budget]"));
const x=df.querySelector('#intake-form');
assert.ok(x.elements.budget);assert.ok(x.querySelector('input[value="design"]'));assert.ok(!x.querySelector('input[value="printing"]'));
x.elements.title.value='<img src=x> Graphic';x.elements.client.value='Fictional client';x.elements.due_date.value='2026-12-12';x.elements.description.value='Two concepts';x.elements.budget.value='125';x.querySelector('input[value="design"]').checked=true;
x.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
await wait(()=>record&&btn('Open graphic request 1'));assert.equal(record.kind,'graphic_request');assert.equal(record.details.budget,'125');
btn('Submit request').click();
await wait(()=>df.querySelector('#detail').textContent.includes('Submitted'));
assert.match(df.querySelector('#detail').textContent,/Fixture operator|Unassigned/);
assert.equal(df.querySelector('#detail img'),null);
let printed=false;w.print=()=>{printed=true;};
assert.ok(btn('Print request'));await new Promise(r=>setTimeout(r,0));btn('Print request').click();await wait(()=>printed);
assert.match(df.querySelector('#print-sheet').textContent,/Graphic request/);
assert.doesNotMatch(df.querySelector('#print-sheet').textContent,/125/);
assert.ok(btn('Attach selected files'));assert.ok(btn('Attach link'));assert.ok(btn('Assign owner'));assert.ok(btn('Link TEST job'));assert.ok(!btn('Mark request complete'));
p.window.close();console.log('PASS: real intake entry point, both form layouts, save/submit and coordinator controls; no markup injection.');
