import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const src=n=>fs.readFileSync('production_history/static/'+n+'.js','utf8');
const flush=async()=>{for(let i=0;i<32;i++)await Promise.resolve();};
const boot=w=>w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
const response=(data,status=200)=>({ok:status===200,status,json:async()=>data});
const input=(w,q,value)=>{const el=w.document.querySelector(q);el.value=value;el.dispatchEvent(new w.Event('change',{bubbles:true}));return el;};
const click=(w,txt)=>[...w.document.querySelectorAll('button')].find(b=>b.textContent===txt).click();
{
 const d=new JSDOM('<main id="workspace"></main>',{url:'https://fixture.example.invalid/team',runScripts:'outside-only'}),w=d.window;
 const notes=[];w.AudioContext=class{constructor(){this.state='suspended';this.currentTime=0;this.destination={};}async resume(){this.state='running';}async close(){}createOscillator(){return{frequency:{value:0},connect(){},disconnect(){},start(){notes.push(this.frequency.value);},stop(){}};}createGain(){return{gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}};}};
 const status=user=>w.dispatchEvent(new w.CustomEvent('cu-team-status',{detail:{user_id:user}}));
 w.eval(src('workspace-alerts'));boot(w);status('one');
 assert.equal(w.document.querySelector('#cu-alert-controls select').options.length,4);
 input(w,'#cu-alert-controls select','bright');click(w,'Preview sound');await flush();
 assert.deepEqual(notes,[1046.5,1318.5,1568]);
 assert.equal(w.document.querySelector('#cu-alert-controls button').ariaPressed,'false');
 status('two');assert.equal(w.document.querySelector('#cu-alert-controls select').value,'chime');
 status('one');assert.equal(w.document.querySelector('#cu-alert-controls select').value,'bright');d.window.close();
}
{
 const dom=new JSDOM('<main id="viewer"></main>',{url:'https://fixture.example.invalid/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 if(!w.AbortSignal.timeout)w.AbortSignal.timeout=()=>new w.AbortController().signal;
 const calls=[];let seen=false,on=false,denied=false;
 const id='00000000-0000-4000-8000-000000000001';
 w.fetch=async(url,opts)=>{
  if(denied)return response({},403);
  if(opts.body){const p=JSON.parse(opts.body);calls.push(p);if(p.op==='seen')seen=true;if(p.op==='preference')on=p.enabled;return response({saved:true});}
  return response({unread:seen?0:1,email_enabled:on,confirmed_email:'admin@example.invalid',email_available:true,has_queued:false,data:[
   {id:'5',kind:'training',employee:'<Staff>',source_id:id,seen,detail:{course_title:'<Course>',course_id:id,passed:true,score:100,course_edition:'2'}},
   {id:'4',kind:'time_off',employee:'Employee',source_id:id,seen:true,request_status:'pending',detail:{start_date:'2026-12-03'}}
  ]});
 };
 w.eval(src('admin-notifications'));boot(w);await flush();
 const q=x=>w.document.querySelector(x);
 assert.match(q('#cu-admin-alerts').textContent,/Admin notifications · 1 unread.*<Staff>.*<Course>.*100%/s);
 assert.equal(q('#cu-admin-alerts').querySelector('script'),null);
 assert.equal(q('a[href*="results=1"]').getAttribute('href'),'/hr/training/'+id+'?results=1');
 assert.equal(q('a[href*="view=requests"]'),null);
 click(w,'Read');await flush();
 assert.match(q('a[href*="view=requests"]').getAttribute('href'),/date=2026-12-03/);
 assert.equal(q('a[href*="results=1"]'),null);
 click(w,'Unread');await flush();assert.deepEqual(calls,[]);
 click(w,'Mark read');await flush();assert.deepEqual(calls[0],{op:'seen',id:'5'});assert.match(q('#cu-admin-alert-status')?.textContent||q('[role=status]').textContent,/marked read/);
 q('#cu-admin-alert-email').click();await flush();assert.deepEqual(calls[1],{op:'preference',enabled:true});assert.equal(q('#cu-admin-alert-email').checked,true);
 denied=true;w.document.dispatchEvent(new w.Event('visibilitychange'));await flush();assert.equal(q('#cu-admin-alerts'),null);
 dom.window.close();
}
{
 const dom=new JSDOM(fs.readFileSync('production_history/static/email.html','utf8'),{url:'https://fixture.example.invalid/email?kind=quote&id=fixture',runScripts:'outside-only'}),w=dom.window;
 w.URL.createObjectURL=()=> 'blob:verified-test';w.URL.revokeObjectURL=()=>{};w.CustomUEmailSignature={render(){}};
 let reviewed;
 w.fetch=async(url,opts)=>{
  if(url==='/api/session')return response({me:{email:'staff@example.invalid'}});
  if(url.startsWith('/api/email/context'))return response({configured:true,send_allowed:true,ready:true,number:'T-123',recipient:'first@example.invalid',subject:'Fixture',message:'Synthetic',sender:'Custom U',reply_to:'staff@example.invalid',admin_reply_to:'admin@example.invalid'});
  if(url.startsWith('/api/email/history'))return response({data:[]});
  if(url==='/api/email/preview'){
   reviewed=JSON.parse(opts.body);
   return response({review_token:'fixture',pdf_base64:'JVBERg==',data:{recipient:reviewed.to_recipients[0],to_recipients:reviewed.to_recipients,cc_recipients:reviewed.cc_recipients,reply_to:'staff@example.invalid, admin@example.invalid'}});
  }
  throw Error('unexpected route');
 };
 w.eval(src('email'));await flush();
 w.document.querySelector('#recipient').value='first@example.invalid; second@example.invalid';
 w.document.querySelector('#cc').value='copy@example.invalid';
 w.document.querySelector('#reply-copy').checked=true;
 w.document.querySelector('#compose').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await flush();
 assert.deepEqual(reviewed.to_recipients,['first@example.invalid','second@example.invalid']);
 assert.deepEqual(reviewed.cc_recipients,['copy@example.invalid']);assert.equal(reviewed.copy_admin_reply,true);
 assert.match(w.document.querySelector('#review-details').textContent,/Tofirst@example.invalid, second@example.invalidCccopy@example.invalid.*Reply tostaff@example.invalid, admin@example.invalid/);
 w.document.querySelector('#reply-copy').dispatchEvent(new w.Event('change'));assert.equal(w.document.querySelector('#review').hidden,true);
 dom.window.close();
}
console.log('PASS 159 browser: per-account sound options and mute, private dashboard drilldowns and email preference, To/Cc/reply review.');
