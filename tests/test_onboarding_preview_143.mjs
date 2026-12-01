import fs from 'node:fs';import assert from 'node:assert/strict';import {JSDOM,VirtualConsole} from 'jsdom';
const path=process.argv[2];if(!path)throw Error('Provide the built staging preview HTML');
const html=fs.readFileSync(path,'utf8'),fixture=JSON.parse(fs.readFileSync('/tmp/onboarding143-fixtures.json','utf8')),calls=[],errors=[];
let epoch=0;const virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',e=>errors.push(e.message));
const dom=new JSDOM(html,{url:'file:///CustomU-Onboarding-Staging.html',runScripts:'dangerously',virtualConsole,beforeParse(w){
 w.AbortSignal.timeout=()=>undefined;
 w.fetch=async(url,opts)=>{calls.push({url,opts});const body=JSON.parse(opts.body);let data;
  assert.ok(url.startsWith('https://vgzvihrimfalvdfqpvuk.supabase.co/'));
  if(url.includes('grant_type=password')){assert.equal(body.email,'alex@onboarding.example.invalid');data={access_token:'fictional-token-'+(++epoch),refresh_token:'fictional-refresh',expires_at:Math.floor(Date.now()/1000)+3600};}
  else if(url.endsWith('/logout'))data={};
  else{assert.equal(opts.headers.Authorization,'Bearer fictional-token-'+epoch);assert.equal(body.payload.op,'home');data={...fixture.home,admin:false,manager:false,templates:[],people:[],plans:[]};}
  return {ok:true,status:200,json:async()=>data};
 };
}});
const w=dom.window,tick=()=>new Promise(r=>setTimeout(r,20));await tick();
assert.equal(calls.length,0);assert.equal(w.document.getElementById('workspace').hidden,true);
const form=w.document.querySelector('#preview-login form');form.querySelector('input').value='fictional-password';form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
assert.equal(calls.length,2);assert.equal(w.document.getElementById('workspace').hidden,false);assert.equal(form.querySelector('input').value,'');
assert.equal(w.document.getElementById('preview-login').hidden,true);w.document.getElementById('logout').click();await tick();
assert.equal(calls.length,3);assert.equal(w.document.getElementById('workspace').hidden,true);assert.equal(w.document.getElementById('content').textContent,'');assert.equal(w.document.getElementById('preview-login').hidden,false);
assert.equal(errors.length,0,errors.join('\n'));assert.ok(!html.includes('service_role'));assert.ok(!html.includes('manager.custom-u.com'));assert.ok(!html.includes('localStorage'));dom.window.close();
console.log('PASS packaged preview: file-origin startup; explicit fictional sign-in; staging endpoint only; no stored password/session; logout clears task data; no script errors.');
