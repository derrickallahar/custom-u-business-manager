import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const w=new JSDOM(fs.readFileSync(new URL('../production_history/static/index.html',import.meta.url),'utf8'),{url:'https://cu-fixture.invalid/',runScripts:'outside-only'}).window;
const e=id=>w.document.getElementById(id), ok={ok:true,json:async()=>({me:{role:'production',email:'staff@example.test'},crm_enabled:false})};
let release, count=0, logoutCount=0, busy;
w.fetch=async path => {
 if(path==='/api/session')return ok;
 if(path==='/api/login'){count++;return ok;}
 if(path==='/api/logout'){logoutCount++;busy=new Promise(resolve=>release=resolve);return busy;}
 throw Error(path);
};
const until=async pred=>{for(let i=0;i<25;i++){if(pred())return;await new Promise(r=>setTimeout(r,5));}throw Error(e('login-status').textContent)};
const signIn=()=>e('login').dispatchEvent(new w.Event('submit',{cancelable:true}));
w.eval(fs.readFileSync(new URL('../production_history/static/app.js',import.meta.url),'utf8'));
await until(()=>!e('viewer').hidden&&!e('sign-in').disabled);
e('logout').click();assert.ok(e('sign-in').disabled);signIn();assert.equal(count,0);
release({ok:false});await until(()=>!e('retry-sign-out').hidden);signIn();assert.equal(count,0);
e('retry-sign-out').click();assert.equal(logoutCount,2);assert.ok(e('sign-in').disabled);
release({ok:true});await until(()=>!e('sign-in').disabled);signIn();await until(()=>!e('viewer').hidden);
assert.equal(count,1);
 w.close();
console.log('PASS: delayed sign-out, failed sign-out and retry, then successful staff sign-in.');
