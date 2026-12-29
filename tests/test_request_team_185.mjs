// Exercise the shipped request UI using local fictional records only.
import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const dir='production_history/static/intake_requests.';
const origin='https://example.invalid',base='/api/jobs/requests';
try{
 for(const [name,kind,service,width,mode] of [
  ['production work order','work_order','printing',390,'live'],
  ['event work order','event_order','event_setup',1200,'test'],
  ['graphic request','graphic_request','design',390,'test']
 ]){
  const page=await browser.newPage({viewport:{width,height:770}});
  page.setDefaultTimeout(4500);
  const me=randomUUID(),a=randomUUID(),b=randomUUID(),c=randomUUID();
  const directory=[{id:a,label:'Art desk'},{id:b,label:'Press desk'},{id:c,label:'Finishing desk'}];
  const writes=[],errors=[];
  let user=me,record=null,retry=true;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;
   const reply=(json,status=200)=>route.fulfill({json,status});
   if(url.origin!==origin)throw Error('Unexpected origin');
   if(path==='/jobs/requests')return route.fulfill({contentType:'text/html',body:fs.readFileSync(dir+'html')});
   if(path==='/intake-requests.js')return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(dir+'js')});
   const editor=user===me;
   if(path==='/api/session')return reply({me:{role:editor?'admin':'production',user_id:user,full_name:'Example staff'}});
   assert.equal(url.searchParams.get('mode'),mode);
   const history=record?.assignee?[{action:'route',status:'submitted',at:'2027-03-02T15:00:00Z',note:'Owner account '+record.assignee+' · Teammates '+record.teammates.join(', ')}]:[];
   if(req.method()==='GET'){
    if(path===base)return reply({staff:editor?directory:[],editor,live_available:true,own_create:editor,graphic_create:editor,data:record?[{...record,...record.details}]:[]});
    if(path===base+'/'+record?.id)return reply({data:record,history});
    if(path===base+'/'+record?.id+'/attachments')return reply({items:[],can_add:false});
   }
   if(path===base&&req.method()==='POST'){
    const body=req.postDataJSON();
    writes.push(body);
    if(body.op==='save'){
     record={id:body.id,kind:body.kind,serial:12,details:body.details,requester:me,version:body.version+1,assignee:null,teammates:[],status:'draft'};
    }else if(body.op==='submit'||body.op==='route'){
     if(body.op==='submit'&&retry){retry=false;return reply({error:'STAFF_NOT_AVAILABLE'},400);}
     record={...record,version:body.version+1,assignee:body.assignee,teammates:body.teammates,status:'submitted'};
    }else throw Error('Unexpected mutation');
    return reply({data:record,history});
   }
   throw Error('Unexpected request '+path);
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const team=id=>page.locator('[name="teammates"][value="'+id+'"]');
  const lead=page.locator('#submit-owner');
  const goto=()=>page.goto(origin+'/jobs/requests?mode='+mode+(record?'&id='+record.id:''));
  await goto();await button('New '+name).click();
  for(const [key,value] of Object.entries({title:'Test',client:'Example',due_date:'2030-03-28',description:'Fictional setup'}))await page.fill('[name='+key+']',value);
  await page.check('[value='+service+']');
  if(kind==='event_order'){
   await page.fill('[name=event_location]','Test venue');
   await page.fill('[name=event_date]','2030-03-28');
   await page.fill('[name=event_start]','09:30');
  }
  await team(a).check();await team(b).check();await team(c).check();
  await button('Submit request').click();
  assert.match(await page.locator('#request-feedback').innerText(),/Choose a lead/);
  assert.deepEqual(writes,[]);
  await lead.selectOption(a);
  assert.equal(await team(a).isChecked(),false);
  assert.equal(await team(a).isDisabled(),true);
  await button('Save draft').click();
  await page.locator('#request-feedback').getByText(/Draft saved/).waitFor();
  assert.equal(writes[0].kind,kind);assert.equal('teammates' in writes[0],false);
  assert.equal(await lead.inputValue(),a);
  assert.equal(await team(b).isChecked(),true);
  assert.equal(await team(c).isChecked(),true);
  await page.fill('[name=notes]','Keep the supporting crew.');
  await button('Submit request').click();
  await page.locator('#request-feedback').getByText(/active accounts/).waitFor();
  assert.equal(await lead.inputValue(),a);assert.equal(await team(b).isChecked(),true);
  await button('Submit request').click();
  await page.locator('#route-owner').waitFor();
  for(const submitted of writes.filter(x=>x.op==='submit')){
   assert.equal(submitted.assignee,a);assert.deepEqual(submitted.teammates,[b,c]);
  }
  await page.locator('#queue').getByText(/Press desk, Finishing desk/).waitFor();
  assert.match(await page.locator('.team-list').innerText(),/Press desk, Finishing desk/);
  await page.evaluate(()=>{window.print=()=>{};});
  await button(kind==='graphic_request'?'Print request':'Print checklist').click();
  assert.match(await page.locator('#print-sheet').textContent(),/Teammates: Press desk, Finishing desk/);
  await page.selectOption('#route-owner',b);
  assert.equal(await team(b).isChecked(),false);
  assert.equal(await team(a).isDisabled(),false);
  await button('Assign owner').click();
  await page.locator('#detail').getByText(/Owner: Press desk/).waitFor();
  assert.equal(writes.at(-1).op,'route');assert.deepEqual(writes.at(-1).teammates,[c]);
  user=c;record.status='accepted';await goto();
  await page.getByText(/You are a teammate/).waitFor();
  assert.equal(await button('Mark request complete').count(),0);
  assert.equal(await button('Assign owner').count(),0);
  const text=await page.locator('#detail').textContent();
  assert.match(text,/Example staff \(you\)/);
  assert.ok(!text.includes(b)&&!text.includes(c)&&!text.includes('Press desk'));
  user=b;await goto();await button('Mark request complete').waitFor();
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('PASS all request types, lead requirement, teammate promotion, draft, retry, roster, printing and restricted teammate view');
}finally{await browser.close();}
