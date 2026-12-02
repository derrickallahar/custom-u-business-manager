import fs from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const js=fs.readFileSync(process.argv[2]||'production_history/static/training.js','utf8');
const id='15700000-0000-4000-8000-000000000001', noticeId='15700000-0000-4000-8000-000000000002';
let locked=true,notice=true;
const lesson={title:'Proofing',body:'Demo: https://www.youtube.com/watch?v=fake123\nNot a link: https://example.invalid/nope'};
const data={title:'Fictional equipment',edition:'1',summary:'Practice safely',estimated_minutes:10,pass_percent:100};
const html='<div id="workspace" hidden><span id="status"></span><span id="identity"></span><main id="content"></main><div id="retry"><button id="retry-action"></button></div><button id="logout"></button></div>';
const pause=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI did not reach expected state');};
function open(path){
 const d=new JSDOM(html,{url:'https://fictional.invalid'+path,runScripts:'outside-only'}),w=d.window;
 w.fetch=async(url,opts)=>{
  const res=(body,status=200)=>({status,ok:status===200,json:async()=>body});
  if(url==='/api/session')return res({me:{email:'learner@example.invalid'}});
  if(url==='/api/training?op=list')return res({courses:[],retake_notices:notice?[{course_id:id,title:data.title,notice_id:noticeId}]:[]});
  if(url==='/api/training?op=get&id='+id)return res({course:{id,status:'published',data:{...data,lessons:locked?[]:[lesson],questions:[]}},attempts:[],...(locked?{retake_lock:{score:90,unlock_at:'2026-12-03T19:00:00Z'}}:{})});
  if(url==='/api/training/action'){const p=JSON.parse(opts.body);assert.equal(p.op,'ack_retake');assert.equal(p.notice_id,noticeId);notice=false;return res({acknowledged:true});}
  throw Error('Unexpected request '+url);
 };
 w.eval(js);return w.document;
}
let d=open('/hr/training/'+id);
await pause(()=>d.querySelector('main').textContent.includes('Last score'));
assert.match(d.querySelector('main').textContent,/Last score: 90%.*reopen.*Nassau time/);
assert.doesNotMatch(d.querySelector('main').textContent,/Proofing|Final knowledge test|Download training guide/);
locked=false;
[...d.querySelectorAll('button')].find(b=>b.textContent==='Check availability').click();
await pause(()=>d.querySelector('main').textContent.includes('Proofing'));
assert.equal(d.querySelector('a[href^="https://www.youtube.com"]').rel,'noopener noreferrer');
assert.equal(d.querySelector('a[href^="https://example.invalid"]'),null);
d=open('/hr/training');
await pause(()=>d.querySelector('main').textContent.includes('Training available again'));
assert.equal(d.querySelector('a[href="/hr/training/'+id+'"]').textContent,data.title);
assert.doesNotMatch(d.querySelector('main').textContent,/90%/);
[...d.querySelectorAll('button')].find(b=>b.textContent==='Dismiss reminder').click();
await pause(()=>!d.querySelector('main').textContent.includes('Training available again'));
console.log('PASS: training UI hides locked content and downloads, refreshes at unlock, draws a private linked reminder, persists dismissal, and links approved video hosts only.');
