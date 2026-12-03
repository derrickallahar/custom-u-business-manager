import {JSDOM,VirtualConsole} from 'jsdom';import fs from 'node:fs';import assert from 'node:assert/strict';
const fixture=JSON.parse(fs.readFileSync('/tmp/proof135_fixture.json')),wait=()=>new Promise(r=>setTimeout(r,50));
const response=(data,status=200)=>({ok:status===200,status,json:async()=>structuredClone(data)});
async function setup(){
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',err=>errors.push(err));
 const dom=new JSDOM(fs.readFileSync('production_history/static/proofs.html','utf8'),{url:'https://example.invalid/proofs/new',runScripts:'outside-only',virtualConsole:vc}),w=dom.window,e=id=>w.document.getElementById(id),calls=[];
 const state={hangUpload:false,saveError:false,getError:false,saved:null};w.structuredClone=structuredClone;w.URL.createObjectURL=()=> 'blob:fixture';w.URL.revokeObjectURL=()=>{};w.confirm=()=>true;
 const nativeTimer=w.setTimeout.bind(w);w.setTimeout=(fn,ms,...args)=>nativeTimer(fn,ms===45000?25:ms,...args);
 w.fetch=async(url,opt={})=>{const b=opt.body?JSON.parse(opt.body):null;calls.push({url,b});
  if(url==='/api/session')return response({me:{role:'admin',email:'designer@example.invalid'}});
  if(url==='/api/proofs')return response({data:[],defaults:{prepared_by:'Fixture Designer',prepared_title:'Designer'}});
  if(url.startsWith('/api/customers?'))return response({data:[{id:fixture.row.id,active:true,data:{name:'Fixture Customer'}}]});
  if(url==='/api/proofs/image'){if(state.hangUpload)return new Promise((resolve,reject)=>opt.signal.addEventListener('abort',()=>reject(new Error('aborted'))));return response({image:fixture.image});}
  if(url==='/api/proofs/save'){if(state.saveError)return response({error:'PROOF_BUSY'},429);state.saved={...fixture.row,id:b.id,data:b.data,customer_id:b.customer_id};return response({data:state.saved});}
  if(url.startsWith('/api/proofs/'))return state.getError?response({error:'PROVIDER_UNAVAILABLE'},503):response({data:state.saved,images:[fixture.image],current_version:1,revisions:[{version:1}],emails:[],responses:[]});
  throw Error(url);
 };
 w.eval(fs.readFileSync('production_history/static/proofs.js','utf8'));await wait();
 assert.equal(e('default-width').type,'number');assert.equal(e('default-height').type,'number');assert.match(e('date').value,/^\d{4}-\d{2}-\d{2}$/);
 e('find-customer').click();await wait();e('customer-results').querySelector('button').click();e('title').value='Proof for testing';
 const upload=async(count=1)=>{const file=new w.File([Buffer.from(fixture.image.content_base64,'base64')],'Artwork.webp',{type:'image/webp'});Object.defineProperty(e('upload'),'files',{value:Array(count).fill(file),configurable:true});e('upload').dispatchEvent(new w.Event('change'));assert.ok(e('upload-preview').querySelector('img'));await wait();await wait();};
 return {dom,w,e,calls,state,errors,upload};
}
// Actual Save clicks, not synthetic submit events: required fields produce local feedback; dimensions survive save/reload.
{
 const {dom,w,e,calls,state,errors,upload}=await setup();e('default-width').value='33.5';e('default-height').value='81';await upload(2);
 assert.equal(e('image-0-width').value,'33.5');assert.equal(e('image-1-height').value,'81');assert.equal(e('upload-preview').children.length,0);
 e('title').value='';e('save').click();assert.equal(calls.filter(x=>x.url==='/api/proofs/save').length,0);assert.match(e('save-status').textContent,/Proof title/);assert.equal(w.document.activeElement.id,'title');
 e('title').value='Proof for testing';e('image-1-height').value='0';e('save').click();assert.equal(calls.filter(x=>x.url==='/api/proofs/save').length,0);assert.match(e('save-status').textContent,/Height/);
 // Read current control values even if the browser did not emit input events.
 e('image-1-height').value='72';e('image-1-width').value='24';state.saveError=true;e('save').click();await wait();assert.equal(e('save').disabled,false);assert.equal(e('proof-fields').disabled,false);assert.equal(e('items').children.length,2);assert.match(e('save-status').textContent,/try again/);
 state.saveError=false;e('save').click();await wait();assert.equal(state.saved.data.items[1].height,'72');assert.equal(state.saved.data.items[1].width,'24');assert.equal(e('image-1-height').value,'72');assert.equal(e('saved-actions').hidden,false);assert.equal(e('save-status').dataset.kind,'success');
 const saves=calls.filter(x=>x.url==='/api/proofs/save');assert.equal(saves.length,2);assert.equal(saves[0].b.id,saves[1].b.id);assert.equal(e('preview').target,'_blank');assert.match(e('download').href,/download=1/);assert.deepEqual(errors,[]);dom.window.close();
}
// Stalled upload: show a local image immediately, release the greyed-out controls, and retry safely.
{
 const {dom,e,calls,state,errors,upload}=await setup();state.hangUpload=true;e('default-width').value='20';e('default-height').value='30';await upload();
 assert.match(e('image-status').textContent,/timed out/);assert.equal(e('proof-fields').disabled,false);assert.equal(e('save').disabled,false);assert.equal(e('retry-upload').hidden,false);assert.equal(e('items').children.length,0);assert.match(e('upload-preview').textContent,/not added/);
 e('save').click();assert.equal(calls.filter(x=>x.url==='/api/proofs/save').length,0);assert.match(e('save-status').textContent,/Retry image upload/);
 state.hangUpload=false;e('retry-upload').click();await wait();await wait();assert.equal(e('items').children.length,1);assert.equal(e('image-0-height').value,'30');assert.equal(e('retry-upload').hidden,true);e('save').click();await wait();assert.ok(state.saved);assert.deepEqual(errors,[]);dom.window.close();
}
// Apply dimensions after upload, and distinguish a confirmed save from a failed follow-up read.
{
 const {dom,e,state,errors,upload}=await setup();await upload();e('default-width').value='8.5';e('default-height').value='11';e('default-units').value='in';e('apply-dimensions').click();assert.equal(e('image-0-width').value,'8.5');assert.equal(e('image-0-height').value,'11');state.getError=true;e('save').click();await wait();assert.ok(state.saved);assert.match(e('save-status').textContent,/was saved, but/);assert.equal(e('proof-fields').disabled,false);assert.deepEqual(errors,[]);dom.window.close();
}
// Add more than two in separate batches, mix measured and unmeasured, and keep the proof saveable after an oversized selection.
{
 const {dom,w,e,calls,state,errors,upload}=await setup();
 assert.equal(e('upload').multiple,true);
 await upload(2);await upload(2);
 assert.equal(e('items').children.length,4);assert.match(e('image-status').textContent,/4 of 8/);
 assert.equal(e('image-0-width').required,false);
 e('image-0-width').value='24';e('save').click();
 assert.match(e('save-status').textContent,/enter both Width and Height/);
 assert.equal(calls.filter(x=>x.url==='/api/proofs/save').length,0);
 e('image-0-height').value='36';e('image-2-width').value='15';e('image-2-height').value='10';
 [...e('items').children[2].querySelectorAll('button')].find(b=>b.textContent==='Clear size').click();
 assert.equal(e('image-2-width').value,'');assert.equal(e('image-2-height').value,'');
 const file=new w.File([Buffer.from(fixture.image.content_base64,'base64')],'Artwork.webp',{type:'image/webp'});
 Object.defineProperty(e('upload'),'files',{value:Array(5).fill(file),configurable:true});
 e('upload').dispatchEvent(new w.Event('change'));assert.match(e('image-status').textContent,/4 more/);
 e('save').click();await wait();
 assert.deepEqual(state.saved.data.items.map(i=>[i.width,i.height]),[['24','36'],['',''],['',''],['','']]);
 assert.equal(e('items').children.length,4);assert.equal(e('saved-actions').hidden,false);
 assert.deepEqual(errors,[]);dom.window.close();
}
console.log('PASS proof save regressions: real button clicks, visible field validation, dimensions before/after upload, multiple image sizes, retry after failed save, hanging upload timeout/retry, immediate local preview, confirmed save versus failed reload.');
