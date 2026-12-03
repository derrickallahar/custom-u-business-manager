import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const file=f=>fs.readFileSync(new URL(f,import.meta.url),'utf8');
const dom=new JSDOM(file('../production_history/static/jobs.html'),{url:'https://fixture.invalid/jobs',runScripts:'outside-only'});
const w=dom.window, e=id=>w.document.getElementById(id), calls=[];
w.confirm=()=>true;
const id='16200000-0000-4000-8000-000000000022';
let j={id,number:'CU-TEST-J-00000022',is_test:true,status:'planning',version:1,quote_id:null,source:{customer_name:'Internal',title:'Fixture job',lines:[],workflow_162:{phase:'planning',origin:'none',internal:true}},details:{priority:'normal',assigned_to:'',due_date:'',instructions:'',customer_reference:'',artwork_reference:'',customer_approved:false,artwork_approved:false}};
let exists=false;
const ok=d=>({ok:true,status:200,json:async()=>d});
w.fetch=async(path,opts={})=>{
 const b=opts.body?JSON.parse(opts.body):null;calls.push([path,b]);
 if(path==='/api/session')return ok({me:{role:'admin',email:'tester@example.test'}});
 if(path.includes('/pickup'))return ok({pickup:null,preview_only:true});
 if(path.startsWith('/api/jobs?'))return ok({data:exists?[j]:[],count:0,counts:{},total:Number(exists)});
 if(path==='/api/jobs/'+id)return ok({data:j,gate:{ready:false,code:'CURRENT_PROOF_NOT_APPROVED'},history:[]});
 if(path==='/api/jobs/workflow'){
  if(b.op==='sources')return ok({data:[],total:0});
  if(b.op==='create'){assert.equal(b.kind,'none');assert.equal(b.title,'Fixture job');assert.equal(b.is_test,true);assert.equal(b.internal,true);exists=true;return ok({data:j});}
  if(b.op==='advance'){assert.equal(b.action,'intake');assert.equal(b.value,'custom_u');j.source.workflow_162.phase='design';j.version+=1;return ok({data:j});}
 }
 throw Error('Unexpected '+path);
};
w.eval(file('../production_history/static/jobs.js'));
const wait=async pred=>{for(let i=0;i<40;i++){if(pred())return;await new Promise(r=>setTimeout(r,5));}throw Error(e('status').textContent);};
const submit=id=>e(id).dispatchEvent(new w.Event('submit',{cancelable:true}));
await wait(()=>!e('new-job').hidden&&!e('new-job').disabled);
e('new-job').click();await wait(()=>!e('source-options').hidden&&!e('source-kind').disabled);
e('source-kind').value='none';e('source-kind').dispatchEvent(new w.Event('change'));await wait(()=>!e('standalone').hidden&&!e('standalone-title').disabled);
e('standalone-title').value='Fixture job';e('standalone-internal').checked=true;submit('standalone');
await wait(()=>!e('workflow-panel').hidden&&!e('workflow-submit').disabled);
assert.equal(e('move-form').hidden,true);
assert.equal(e('customer-approval-fields').hidden,true);
e('workflow-action').value='intake';e('workflow-action').dispatchEvent(new w.Event('change'));e('workflow-value').value='custom_u';
e('workflow-reason').value='Design a printed sign';e('workflow-confirm').checked=true;
submit('workflow-step');await wait(()=>e('workflow-stage').textContent.includes('Custom U design')&&!e('workflow-submit').disabled);
assert.match(e('workflow-action').options[0].textContent,/internal proof review/i);
assert.deepEqual(calls.filter(([p])=>p==='/api/jobs/workflow').map(([,b])=>b.op),['sources','create','advance']);
console.log('Production screen fixture passed: standalone creation, no legacy bypass control, saved design step.');w.close();
