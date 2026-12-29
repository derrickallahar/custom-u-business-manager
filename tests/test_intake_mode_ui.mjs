import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
const html=fs.readFileSync('production_history/static/intake_requests.html','utf8');
const js=fs.readFileSync('production_history/static/intake_requests.js','utf8');
for(const mode of ['test','live']) for(const [route,kind] of [['New production work order','work_order'],['New graphic request','graphic_request'],['New event work order','event_order']]){
 const w=new JSDOM(html,{url:'https://fictional.invalid/jobs/requests?mode='+mode,runScripts:'outside-only'}).window;
 const d=w.document,btn=t=>[...d.querySelectorAll('button')].find(b=>b.textContent===t),uid='16600000-0000-4000-8000-000000000001';let record,saveCount=0,attachmentPosts=0,retryId,files=[];
 const wait=async f=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error(d.querySelector('#status').textContent);};
 const reply=(status,body)=>({status,ok:status===200,json:async()=>body});
 w.fetch=async(url,opt)=>{
  if(url.startsWith('/api/jobs/requests')){const u=new URL(url,'https://fictional.invalid');assert.equal(u.searchParams.get('mode'),mode);url=u.pathname;}
  if(url==='/api/session')return reply(200,{me:{user_id:uid,role:'admin'}});
  if(url==='/api/jobs/requests'&&opt.method==='GET')return reply(200,{own_create:true,graphic_create:true,editor:true,staff:[],data:record?[{...record,...record.details}]:[]});
  if(url==='/api/jobs/requests'&&opt.method==='POST'){
   saveCount++;const p=JSON.parse(opt.body);assert.equal(p.kind,kind);record={...p,requester:uid,serial:1,status:'draft',version:1};return reply(200,{data:record,history:[]});
  }
  if(url.endsWith('/attachments')){
   assert.ok(record);assert.ok(url.includes(record.id));
   if(opt.method==='GET')return reply(200,{can_add:true,items:files});
   attachmentPosts++;
   assert.equal(opt.headers['Content-Type'],'application/json');const p=JSON.parse(opt.body);
   if(p.content){
    assert.equal(Buffer.from(p.content,'base64').toString(),'SAMPLE');const id=p.attachment_id;
    if(p.name==='Sample.pdf'){if(!retryId){retryId=id;return reply(503,{error:'TEMPORARY'});}assert.equal(id,retryId);}
    files.push({id,kind:'file',name:p.name,size:Buffer.from(p.content,'base64').length});
   }else files.push({id:p.attachment_id,kind:'link',name:p.name,url:p.url});
   return reply(200,{saved:true});
  }
  throw Error(url);
 };
 w.eval(js);await wait(()=>btn(route));
 assert.equal(d.querySelector('#back-to-production').getAttribute('href'),'/jobs?mode='+mode);
 btn(route).click();await wait(()=>d.querySelector('#request-attachments input[type=file]'));
 assert.match(d.querySelector('#request-attachments').textContent,/Nothing uploads until you save/);
 const file=d.querySelector('input[type=file]');
 Object.defineProperty(file,'files',{value:[new w.File(['SAMPLE'],'Sample.pdf'),new w.File(['SAMPLE'],'Logo.png'),new w.File(['SAMPLE'],'Layout.jpg'),new w.File(['SAMPLE'],'Clip.mp4')]});
 file.dispatchEvent(new w.Event('change',{bubbles:true}));
 d.querySelector('[aria-label="Link label"]').value='Reference';
 d.querySelector('[aria-label="HTTPS link"]').value='https://example.invalid/design';
 assert.equal(attachmentPosts,0);assert.equal(saveCount,0);
 const form=d.querySelector('#intake-form');form.elements.title.value='Sample draft';
 form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
 await wait(()=>btn('Retry pending attachments'));assert.equal(saveCount,1);assert.equal(files.length,4);
 assert.match(d.querySelector('#request-attachments').textContent,/Sample.pdf \(pending\)/);
 await new Promise(r=>setTimeout(r,5));btn('Retry pending attachments').click();
 await wait(()=>!btn('Retry pending attachments'));assert.equal(saveCount,1);assert.equal(files.length,5);
 assert.equal(attachmentPosts,6);
 const existing=d.querySelector('#request-attachments input[type=file]');assert.equal(existing.multiple,true);
 Object.defineProperty(existing,'files',{value:[new w.File(['SAMPLE'],'Map.png'),new w.File(['SAMPLE'],'Back.jpg')]});
 await new Promise(r=>setTimeout(r,5));btn('Attach selected files').click();await wait(()=>files.length===7);
 assert.equal(saveCount,1);assert.equal(attachmentPosts,8);
 assert.deepEqual(files.map(f=>f.name).sort(),['Back.jpg','Clip.mp4','Layout.jpg','Logo.png','Map.png','Reference','Sample.pdf']);
 w.close();
}
console.log('PASS: all three forms keep every request and attachment call in its chosen mode; batch retries do not create duplicates.');
