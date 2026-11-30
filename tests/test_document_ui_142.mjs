import {JSDOM,VirtualConsole} from 'jsdom';import fs from 'node:fs';import assert from 'node:assert/strict';
const F=JSON.parse(fs.readFileSync('/tmp/documents142_cases.json'));const tick=()=>new Promise(r=>setTimeout(r,10));
async function boot(kind,role='admin',amend=false){
 const area=kind==='quote'?'quotes':'invoices',rec=structuredClone(F[kind]),requests=[],errors=[];let failure=null,financial=false,dirty=false,saved=null;
 const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('navigation'))errors.push(e);});
 const dom=new JSDOM(fs.readFileSync('production_history/static/'+area+'.html','utf8'),{url:'https://example.invalid/'+area,runScripts:'outside-only',virtualConsole:vc}),w=dom.window;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};w.confirm=()=>true;
 w.fetch=async(path,opt={})=>{const p=opt.body?JSON.parse(opt.body):Object.fromEntries(new URL(path,'https://example.invalid').searchParams);requests.push(p);let d;
 if(p.op==='inspect')d={version:rec.version,can_change:true,financial_history:financial,linked_invoices:0,linked_jobs:0};
 else if(p.op==='customers')d={data:[{id:F.second,name:'Correct Customer'}]};
 else if(p.op==='customer')d={data:{id:F.second,name:'Correct Customer',address:'Correct billing address',email:'correct@example.invalid',tax_id:'CORRECT-VAT'},contacts:[{id:F.contact,name:'Correct Contact'}]};
 else if(failure)return {ok:false,status:409,json:async()=>({error:failure})};
 else d={data:{...rec,version:rec.version+1}};
 return {ok:true,status:200,json:async()=>d};};
 w.eval(fs.readFileSync('production_history/static/document-actions.js','utf8'));
 const el=id=>w.document.getElementById(id);let status='';const ui=w.CustomUDocumentActions.mount({root:el('document-actions'),deletedLink:el('deleted-documents-link'),kind,record:()=>rec,access:()=>({role,permissions:{[area+'.amend']:amend,[area+'.edit']:true}}),busy:()=>false,dirty:()=>dirty,status:v=>status=v,saved:r=>saved=r});
 const buttons=[...el('document-actions').children];return {dom,w,el,rec,requests,errors,ui,buttons,setFailure:v=>failure=v,setFinancial:v=>financial=v,setDirty:v=>dirty=v,getSaved:()=>saved,getStatus:()=>status};
}
for(const kind of ['quote','invoice']){
 for(const [role,amend,hidden] of [['office',false,true],['office',true,false],['admin',false,false]]){const x=await boot(kind,role,amend);assert.equal(x.buttons[0].hidden,hidden);assert.equal(x.buttons[1].hidden,role!=='admin');assert.equal(x.el('deleted-documents-link').hidden,role!=='admin');x.dom.window.close();}
 const x=await boot(kind),{w,requests}=x;x.setDirty(true);x.buttons[0].click();await tick();assert.equal(w.document.querySelector('dialog'),null);assert.match(x.getStatus(),/Save or cancel/);x.setDirty(false);
 x.buttons[0].click();await tick();let dlg=w.document.querySelector('dialog');assert.ok(dlg.open);assert.equal(requests.filter(r=>r.op==='change_customer').length,0);
 [...dlg.querySelectorAll('button')].find(b=>b.textContent==='Search').click();await tick();[...dlg.querySelectorAll('button')].find(b=>b.textContent==='Correct Customer').click();await tick();
 assert.match(dlg.textContent,/Correct billing address/);assert.equal(dlg.querySelector('select').value,'');dlg.querySelector('select').value=F.contact;
 if(kind==='invoice')assert.equal(dlg.querySelectorAll('select')[1].value,'vat_invoice');
 const form=dlg.querySelector('form');form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.equal(requests.filter(r=>r.op==='change_customer').length,0,'Confirmation is required');
 dlg.querySelector('[type=checkbox]').checked=true;x.setFailure('VERSION_CONFLICT');form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.match(dlg.textContent,/document changed/);assert.ok(dlg.open);assert.equal(dlg.querySelector('select').value,F.contact);
 x.setFailure(null);form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.equal(w.document.querySelector('dialog'),null);assert.equal(x.getSaved().version,x.rec.version+1);const sent=requests.find(r=>r.op==='change_customer');assert.equal(sent.customer_id,F.second);assert.equal(sent.contact_id,F.contact);assert.equal(sent.confirm,true);
 x.setFinancial(true);x.buttons[1].click();await tick();dlg=w.document.querySelector('dialog');assert.match(dlg.textContent,/payment, credit or refund history/);assert.equal(dlg.querySelector('form'),null);x.ui.clear();assert.equal(w.document.querySelector('dialog'),null);x.setFinancial(false);x.buttons[1].click();await tick();dlg=w.document.querySelector('dialog');dlg.querySelector('textarea').value='Created by mistake';dlg.querySelector('[type=checkbox]').checked=true;dlg.querySelector('form').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.equal(requests.filter(r=>r.op==='delete').length,1);assert.equal(requests.find(r=>r.op==='delete').reason,'Created by mistake');assert.equal(x.errors.length,0);x.dom.window.close();
}
// Deleted documents requires an explicit restore click and confirmation.
for(const role of ['admin','office']){
 const dom=new JSDOM(fs.readFileSync('production_history/static/deleted-documents.html','utf8'),{url:'https://example.invalid/deleted-documents?kind=quote',runScripts:'outside-only'}),w=dom.window,requests=[];let confirm=false,restored=false;
 w.confirm=()=>confirm;w.fetch=async(path,opt={})=>{let d;if(path==='/api/session')d={me:{role}};else{const p=opt.body?JSON.parse(opt.body):Object.fromEntries(new URL(path,'https://example.invalid').searchParams);requests.push(p);if(p.op==='restore')restored=true;d={data:restored?[]:[{...F.deleted,customer:'Correct Customer',title:'Fixture'}]};}return {ok:true,status:200,json:async()=>d};};
 w.eval(fs.readFileSync('production_history/static/document-actions.js','utf8'));w.eval(fs.readFileSync('production_history/static/deleted-documents.js','utf8'));await tick();
 if(role==='office'){assert.equal(w.document.getElementById('workspace').hidden,true);assert.equal(requests.length,0);}else{assert.equal(requests.filter(r=>r.op==='restore').length,0);const b=w.document.querySelector('#rows button');b.click();await tick();assert.equal(restored,false);confirm=true;b.click();await tick();assert.equal(restored,true);assert.equal(w.document.querySelectorAll('#rows article').length,0);assert.match(w.document.getElementById('status').textContent,/restored/);}dom.window.close();
}
console.log('PASS 142 UI: draft/final permissions, admin-only deletion, unsaved edits guard, customer/contact selection, billing details, confirmation, stale response with retained fields, financial protection and explicit restoration.');
