// Every page and API response is local. No staff accounts or uploads are used.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {chromium} from 'playwright';

const asset=ext=>fs.readFileSync('production_history/static/intake_requests.'+ext,'utf8');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
async function scenario({mode,editor,assign,width,direct=false,fresh=false}){
 const page=await browser.newPage({viewport:{width,height:730}});
 page.setDefaultTimeout(4200);
 const endpoint='/api/jobs/requests',origin='https://fixture.invalid';
 const requester=randomUUID(),owner=randomUUID();
 let id=fresh?null:randomUUID();
 const staff=editor?[{id:owner,label:'Design desk'}]:[];
 const file={id:randomUUID(),kind:'file',name:'example.jpg'};
 let record=fresh?null:{id,serial:4,kind:'graphic_request',status:'draft',requester,assignee:null,
  is_test:mode==='test',version:3,details:{
   title:'Sample artwork',client:'',priority:'normal',due_date:'2030-03-10',description:'Create a card.',
   services:['design'],provided:['artwork'],reviewers:'Review group',final_approver:'Local approver',
   existing_input:'yes',contact:'',department:'',phone:'',email:'',purpose:'',audience:'',materials:'',
   notes:'',file_reference:'',finish_specs:'',budget:'',checklist:'',event_location:'',event_date:'',
   event_start:'',event_end:'',dispatch_lead:'',breakdown_lead:''
  }};
 const writes=[],errors=[],attachments=fresh?[]:[file];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  const reply=(json,status=200)=>route.fulfill({json,status});
  if(url.origin!==origin){errors.push('Unexpected origin');return route.abort();}
  if(path==='/jobs/requests')return route.fulfill({contentType:'text/html',body:asset('html')});
  if(path==='/intake-requests.js')return route.fulfill({contentType:'text/javascript',body:asset('js')});
  if(path==='/api/session')return reply({me:{role:editor&&mode==='live'?'admin':'production',user_id:requester,email:'staff@example.invalid'}});
  if(url.searchParams.get('mode')!==mode)errors.push('Wrong request mode: '+path);
  if(req.method()==='GET'){
   if(path===endpoint)return reply({editor,staff,live_available:true,own_create:true,graphic_create:true,
     data:record?[{...record,...record.details}]:[]});
   if(path===endpoint+'/'+id)return reply({data:record,history:[]});
   if(path===endpoint+'/'+id+'/attachments')return reply({can_add:true,items:attachments});
  }
  if(fresh&&record&&req.method()==='POST'&&path===endpoint+'/'+id+'/attachments'){
   const p=req.postDataJSON();
   if(writes.length!==1||p.name!==file.name||Buffer.from(p.content,'base64').toString()!=='SAMPLE')errors.push('Unexpected upload');
   attachments.push({...file,id:p.attachment_id});
   return reply({saved:true});
  }
  if(req.method()==='POST'&&path===endpoint){
   const p=req.postDataJSON();writes.push(p);
   if(!record&&p.op==='save'&&p.version===0){
    id=p.id;
    record={id,version:0,serial:5,kind:p.kind,requester,status:'draft',assignee:null};
   }
   if(!record)return reply({error:'NOT_FOUND'},404);
   if(p.id!==id||p.version!==record.version)return reply({error:'VERSION_CONFLICT'},409);
   if(p.op==='save')record={...record,details:p.details,version:record.version+1};
   else if(p.op==='submit'&&record.details.client){
    if(attachments.length!==1)errors.push('Attachment missing or duplicated at submission');
    if(fresh&&writes.length===2)return reply({error:'TEMPORARY'},503);
    record={...record,assignee:p.assignee||null,status:'submitted',version:record.version+1};
   }else return reply({error:'INVALID_REQUEST'},400);
   return reply({data:record,history:[]});
  }
  errors.push(req.method()+' '+path);
  return reply({error:'INVALID_REQUEST'},400);
 });
 try{
  await page.goto(origin+'/jobs/requests?mode='+mode+(direct?'&id='+id:''));
  if(fresh){
   await page.getByRole('button',{name:'New graphic request'}).click();
   await page.fill('[name=title]','Sample artwork');
   await page.fill('[name=description]','Create a card.');
   await page.fill('[name=due_date]','2030-03-10');
   await page.check('input[value=design]');
   await page.check('input[value=artwork]');
   await page.fill('[name=reviewers]','Review group');
   await page.fill('[name=final_approver]','Local approver');
   await page.setInputFiles('input[type=file]',{name:file.name,mimeType:'image/jpeg',buffer:Buffer.from('SAMPLE')});
  }else if(!direct)await page.locator('#queue button').first().click();
  const attachment=page.locator('#request-attachments a',{hasText:file.name});
  let original=fresh?null:await attachment.getAttribute('href');
  const submit=page.getByRole('button',{name:'Submit request',exact:true});
  const client=page.locator('#intake-form [name=client]');
  const select=page.locator('#submit-owner');
  if(editor){
   await select.waitFor();
   assert.match(await select.innerText(),/Design desk/);
   assert.ok(await select.evaluate((field,button)=>field.getBoundingClientRect().top<button.getBoundingClientRect().top,
    await submit.elementHandle()),'Choose the owner before submitting');
   if(assign)await select.selectOption(owner);
  }else assert.equal(await select.count(),0);
  await submit.click();
  const feedback=page.locator('#request-feedback[role=status]');
  await feedback.waitFor();
  assert.match(await feedback.innerText(),/client|project/i);
  assert.ok(await client.evaluate(el=>document.activeElement===el),'Focus the missing field');
  assert.deepEqual(writes,[],'Incomplete form should not save or submit');
  await client.fill('Example project');
  await page.fill('[name=notes]','Include the second side.');
  await submit.click();
  if(fresh){
   await feedback.filter({hasText:/Draft saved.*not confirmed/i}).waitFor();
   assert.equal(await client.inputValue(),'Example project');
   assert.equal(await select.inputValue(),owner);
   assert.equal(record.status,'draft');
   original=await attachment.getAttribute('href');
   assert.ok(original.includes(id));
   await page.locator('#queue button').first().waitFor();
   await submit.click();
  }
  await page.locator('#detail .pill',{hasText:'Submitted'}).waitFor();
  assert.deepEqual(writes.map(p=>[p.op,p.version]),fresh?[['save',0],['submit',1],['submit',1]]:[['save',3],['submit',4]]);
  assert.ok(writes.every(p=>p.id===id),'Reuse the same request on retry');
  assert.equal(writes[0].details.client,'Example project');
  assert.equal(writes[0].details.notes,'Include the second side.');
  assert.deepEqual(writes[0].details.services,['design']);
  assert.deepEqual(writes[0].details.provided,['artwork']);
  assert.equal(writes[0].details.reviewers,'Review group');
  assert.equal(writes[0].details.final_approver,'Local approver');
  assert.equal('assignee' in writes[1],assign,'Submit an assignee only when selected');
  assert.equal(record.assignee,assign?owner:null);
  if(assign)assert.match(await page.locator('#detail').innerText(),/Owner: Design desk/);
  assert.equal(await attachment.getAttribute('href'),original);
  assert.equal(await submit.count(),0);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
}
try{
 await scenario({mode:'live',editor:true,assign:true,width:1280});
 await scenario({mode:'test',editor:true,assign:false,width:390});
 await scenario({mode:'live',editor:false,assign:false,width:390,direct:true});
 await scenario({mode:'test',editor:true,assign:true,width:390,fresh:true});
 console.log('PASS new and saved graphic requests, direct link, visible validation, autosave, optional owner, retained photo, safe retry, permissions and mode isolation');
}finally{await browser.close();}
