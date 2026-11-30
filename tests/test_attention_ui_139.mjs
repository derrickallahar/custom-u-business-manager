import {JSDOM,VirtualConsole} from 'jsdom';import fs from 'node:fs';import assert from 'node:assert/strict';
const user='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',src=name=>fs.readFileSync('production_history/static/'+name+'.js','utf8');
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function page({storage=new Map(),reduced=false,blocked=false}={}){
 const vc=new VirtualConsole(),errors=[];vc.on('jsdomError',e=>errors.push(e));const dom=new JSDOM('<title>Quotes · Custom U</title><section id="workspace"><aside id="cu-team-notice"><a href="/team#messages">Chat</a><a href="/team#board">Board</a></aside><aside id="cu-quote-notice"><a>Quote responses</a></aside></section><button id="cu-chat-launcher">Chat</button><aside id="cu-sidebar"><a href="/team">Team hub</a></aside>',{url:'https://example.invalid/quotes',runScripts:'outside-only',virtualConsole:vc}),w=dom.window,d=w.document;
 let now=1000000,next=1,tones=0,contexts=[],hidden=false;const timers=new Map();w.Date.now=()=>now;w.matchMedia=()=>({matches:reduced});Object.defineProperty(d,'hidden',{get:()=>hidden});Object.defineProperty(w,'localStorage',{value:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)}});Object.defineProperty(w.navigator,'locks',{value:{request:async(k,o,fn)=>fn()}});
 w.setTimeout=(fn,ms=0)=>{const id=next++;timers.set(id,{fn,at:now+ms,repeat:0});return id;};w.setInterval=(fn,ms)=>{const id=next++;timers.set(id,{fn,at:now+ms,repeat:ms});return id;};w.clearTimeout=w.clearInterval=id=>timers.delete(id);
 w.AudioContext=class{constructor(){this.state='suspended';this.currentTime=0;this.destination={};contexts.push(this);}async resume(){if(blocked)throw Error('browser denied');this.state='running';this.onstatechange?.();}async close(){this.state='closed';}createOscillator(){return{frequency:{value:0},connect(){},disconnect(){},start(){tones++},stop(){}};}createGain(){return{gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}};}};
 const event=(name,detail)=>w.dispatchEvent(new w.CustomEvent(name,{detail}));const status=(extra={})=>event('cu-team-status',{user_id:user,unread_messages:0,latest_message_id:'0',unread_bulletins:0,latest_bulletin_event:'0',...extra});
 async function advance(ms){const end=now+ms;let guard=0;while(true){const due=[...timers].filter(([,x])=>x.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;assert.ok(guard++<1000);const[id,t]=due;now=t.at;if(t.repeat)t.at+=t.repeat;else timers.delete(id);await t.fn();await flush();}now=end;await flush();}
 w.eval(src('workspace-alerts'));return{w,d,event,status,advance,flush,tones:()=>tones,contexts,errors,storage,hide:v=>{hidden=v;d.dispatchEvent(new w.Event('visibilitychange'));},close:()=>dom.window.close()};
}
{
 const p=page();p.status();assert.equal(p.tones(),0);p.d.querySelector('#cu-alert-controls button').click();await p.flush();assert.equal(p.tones(),2);assert.equal(p.d.querySelector('#cu-alert-controls button').textContent,'Mute alert sound');
 p.hide(true);p.status({unread_messages:1,latest_message_id:'1'});await p.advance(500);assert.equal(p.tones(),4);assert.match(p.d.title,/New alerts/);assert.ok(p.d.querySelector('#cu-chat-launcher').classList.contains('cu-has-alert'));assert.ok(p.d.querySelector('#cu-sidebar a').classList.contains('cu-has-alert'));
 const title=p.d.title;await p.advance(1800);assert.notEqual(p.d.title,title);p.status({unread_messages:1,latest_message_id:'1'});await p.advance(4000);assert.equal(p.tones(),4);
 // A different message at the same unread count still rings, with multi-channel coalescing.
 p.status({unread_messages:1,latest_message_id:'2',unread_bulletins:1,latest_bulletin_event:'8'});await p.advance(500);assert.equal(p.tones(),6);
 p.event('cu-quote-status',{unread:0,data:[]});p.event('cu-quote-status',{unread:1,data:[{responded_at:'2026-11-30T16:00:00+00:00',read_at:null}]});await p.advance(4000);assert.equal(p.tones(),8);assert.ok(p.d.querySelector('#cu-quote-notice a').classList.contains('cu-has-alert'));
 p.status();p.event('cu-quote-status',{unread:0,data:[]});assert.equal(p.d.title,'Quotes · Custom U');assert.equal(p.d.querySelector('.cu-has-alert'),null);
 p.d.querySelector('#cu-alert-controls button').click();p.status({unread_messages:1,latest_message_id:'3'});await p.advance(4000);assert.equal(p.tones(),8);assert.match(p.d.title,/New alerts/);
 p.event('cu-team-clear');assert.equal(p.d.querySelector('#cu-alert-controls'),null);assert.equal(p.d.title,'Quotes · Custom U');assert.equal(p.contexts[0].state,'closed');p.status({user_id:other});assert.equal(p.d.querySelector('#cu-alert-controls button').textContent,'Enable alert sound');assert.deepEqual(p.errors,[]);p.close();
}
{
 const storage=new Map(),a=page({storage}),b=page({storage});a.status();b.status();a.d.querySelector('#cu-alert-controls button').click();b.d.querySelector('#cu-alert-controls button').click();await a.flush();await b.flush();
 a.status({unread_messages:1,latest_message_id:'10'});b.status({unread_messages:1,latest_message_id:'10'});await a.advance(500);await b.advance(500);assert.equal(a.tones()+b.tones(),6,'one alert across two enabled tabs, plus two test chimes');a.close();b.close();
}
{
 const p=page({blocked:true,reduced:true});p.status();p.d.querySelector('#cu-alert-controls button').click();await p.flush();assert.match(p.d.querySelector('#cu-alert-controls small').textContent,/blocked/);p.status({unread_messages:2,latest_message_id:'1'});const title=p.d.title;await p.advance(6000);assert.equal(p.d.title,title);assert.equal(p.tones(),0);assert.ok(p.d.querySelector('.cu-has-alert'));p.close();
}
// Actual pollers must check background tabs and must not auto-read or send messages.
{
 const p=page(),calls=[];p.hide(true);let seq=0;
 p.w.fetch=async url=>{calls.push(url);if(url.startsWith('/api/team'))return{ok:true,status:200,json:async()=>({user_id:user,unread_messages:1,latest_message_id:String(++seq),unread_bulletins:1,latest_bulletin_event:'1',bulletins_due:1})};return{ok:true,status:200,json:async()=>({unread:1,data:[{responded_at:'2026-11-30T16:00:00+00:00',read_at:null}]})};};
 for(const name of ['team-notifications','quote-response-alerts','proof-response-alerts'])p.w.eval(src(name));p.d.dispatchEvent(new p.w.Event('DOMContentLoaded'));await p.flush();const first=calls.length;assert.ok(first>=3);await p.advance(16000);assert.ok(calls.length>first);assert.ok(calls.every(u=>!u.includes('/action')));assert.match(p.d.querySelector('#cu-team-notice').textContent,/1 unread.*1 to acknowledge/);assert.deepEqual(p.errors,[]);p.close();
}
console.log('PASS 139 attention UI: background polling, unread pulse and alternating tab title, real sound-enable/mute controls, no repeated sound for old counts, same-count new messages, coalescing, cross-tab sound deduplication, workflows, reduced motion, blocked audio, read clearing and account isolation.');
