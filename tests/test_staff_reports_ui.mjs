// Local reporting scenarios only. All records and sessions are fictional.
import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const source=name=>readFileSync('production_history/static/'+name,'utf8');
const html=source('staff_reports.html').replace('</head>','<link rel="stylesheet" href="/workspace.css"><script src="/shell.js" defer></script></head>');
const rubric=JSON.parse(readFileSync('supabase/migrations/20261230183000_reporting_actions_184.sql','utf8').split('$json$')[1]);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
async function scenario(manager,width){
 const page=await browser.newPage({viewport:{width,height:740}});
 page.setDefaultTimeout(4500);
 const errors=[],calls=[],employee_id=randomUUID(),id=randomUUID(),quarter='2031 Q2',lane=manager?'monthly':'weekly';
 page.on('pageerror',e=>errors.push(e.message));
 const path='/api/hr/reports',base='https://reports.invalid';
 let today='2031-04-01',conflict=true;
 const measures=[{key:'checks',label:'Order checks',weight:15,target:95,hint:'Check the finished work.'}];
 const people=[{employee_id,label:'Fictional <mark>employee</mark>',lane}];
 const definitions={[lane]:{measures,fields:[{key:'decision',label:'Decision needed',hint:'Sample',required:true}]}};
 const report={id,employee_id,lane,starts:'2031-03-01',ends:'2031-03-31',due_at:'2031-04-02T16:00:00Z',first_submitted_at:null,waived:false,
  state:'draft',version:1,status:'Upcoming',quarter,credit:null,decision:'',urgent:false,loss_cents:0,errors:0,
  fields:{},evidence:{},entries:[],metrics:{groups:[{title:'Work orders',items:[{label:'Completed jobs',value:'3'}],
    links:[{label:'Sample order',href:'/jobs?mode=live'},{label:'Invalid',href:'//other.invalid'}]}]},note:''};
 if(manager)Object.assign(report,{state:'submitted',status:'On time',credit:1,first_submitted_at:'2031-04-01T16:00:00Z',
   errors:2,reprints:1,loss_cents:1200,causes:[{category:'Reprint',cause:'Feed roller'}],decision:'Check priority',fields:{decision:'Check priority'},urgent:true,evidence:{checks:{passed:8,eligible:10}}});
 const scores=[quarter,'2031 Q1'].map(q=>({employee_id,quarter:q,total:95.25,due:2,on_time:2,late:0,missed:0,pending_review:0,
  role_score:95,report_points:5,measures:[{...measures[0],passed:19,eligible:20,rate:95}]}));
 const closures=[];
 const history=[{version:1,actor:'Example staff',at:report.due_at,action:'save',note:'Test <img src=x>'}];
 let denied=false;
 await page.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname,reply=(json,status=200)=>route.fulfill({json,status});
  if(url.origin!==base){errors.push('Foreign navigation');return route.abort();}
  if(p==='/hr/reports')return route.fulfill({contentType:'text/html',body:html});
  if(p==='/staff-reports.js'||p==='/shell.js')return route.fulfill({contentType:'text/javascript',body:source(p==='/shell.js'?'workspace-shell.js':'staff_reports.js')});
  if(p==='/workspace.css')return route.fulfill({contentType:'text/css',body:source('workspace.css')});
  if(p==='/api/session')return reply({me:{role:manager?'admin':'production',email:'staff@example.invalid'}});
  if(denied)return reply({error:'ACCESS_DENIED'},403);
  if(p===path&&request.method()==='GET'){
   const reports=[report];
   if(manager)reports.push({...report,id:randomUUID(),starts:'2031-02-01',ends:'2031-02-28',state:'acknowledged',urgent:false});
   return reply({today,manager,people,reports,scores,definitions,closures});
  }
  if(p===path+'/'+id)return reply({report,history});
  if(p===path&&request.method()==='POST'){
   const payload=request.postDataJSON();calls.push(payload);
   if(payload.op==='close_day'){closures.push(payload);return reply({ok:true});}
   if(payload.id!==id||payload.version!==report.version)return reply({error:'VERSION_CONFLICT'},409);
   if(payload.op==='submit'&&conflict){conflict=false;return reply({error:'VERSION_CONFLICT'},409);}
   Object.assign(report,payload,{version:report.version+1});
   if(payload.op==='submit')Object.assign(report,{state:'submitted',status:'On time',first_submitted_at:report.due_at});
   if(payload.op==='acknowledge')report.state='acknowledged';
   if(payload.op==='waive')report.waived=true;
   if(payload.op==='restore')report.waived=false;
   return reply({ok:true});
  }
  return route.abort();
 });
 const button=name=>page.getByRole('button',{name,exact:true});
 const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile width');
 const complete=async msg=>page.locator('#status').filter({hasText:msg}).waitFor();
 try{
  await page.goto(base+'/hr/reports'+(manager?'':'?id='+id));
  if(manager){
   await page.getByText('2 reports cite “Feed roller”').waitFor();
   await button('Review').click();
   assert.equal(await button('Save draft').count(),0);
   await page.getByLabel('Order checks successes').fill('9');
   await button('Acknowledge report').click();
   assert.deepEqual(calls,[]);
   await page.getByLabel(/Review or exception note/).fill('Verified with corrected counts');
   await button('Acknowledge report').click();await complete('acknowledged');
   assert.deepEqual(calls[0].evidence,{checks:{passed:9,eligible:10}});
   await page.getByText('Deadline and waiver').click();
   await page.getByLabel(/Review or exception note/).fill('Approved leave');
   page.on('dialog',d=>d.accept());
   await button('Waive report').click();await complete('waived');
   await page.getByLabel(/Review or exception note/).fill('Corrected dates');
   await button('Restore report').click();await complete('restored');
  }else{
   await button('Submit report').waitFor();
   assert.equal(await button('Acknowledge report').count(),0);
   await button('Submit report').click();
   assert.deepEqual(calls,[]);
   assert.equal(await page.locator('[name=decision]').getAttribute('aria-invalid'),'true');
   await page.fill('[name=decision]','Review order');
   await page.check('input[type=checkbox]');
   await button('Add entry').click();
   await page.getByLabel('Job or reference').fill('X-234');
   await page.getByLabel('Category').selectOption('Reprint');
   await page.getByLabel('Cause or feedback').fill('Paper jam');
   await page.getByLabel(/Corrective action/).fill('Maintenance scheduled');
   await page.getByLabel(/Estimated loss/).fill('12.25');
   await page.getByLabel('Order checks successes').fill('6');
   await page.getByLabel('Order checks eligible').fill('5');
   await button('Submit report').click();assert.deepEqual(calls,[]);
   await page.getByLabel('Order checks eligible').fill('6');
   await noOverflow();
   await button('Save draft').click();await complete('Draft saved');
   assert.equal(calls[0].urgent,true);assert.equal(calls[0].entries[0].cost,'12.25');
   await button('Submit report').click();await page.locator('#feedback').filter({hasText:'changed'}).waitFor();
   assert.equal(await page.inputValue('[name=decision]'),'Review order');
   await button('Submit report').click();await complete('submitted');
   assert.equal(await button('Submit report').count(),0);
   assert.equal(calls[2].version,2);
  }
  assert.equal(await page.getByText('Download PDF').getAttribute('href'),path+'/'+id+'/pdf');
  assert.equal(await page.locator('#reports a[href*="other.invalid"]').count(),0);
  await page.getByText('Report history').click();
  assert.equal(await page.locator('#reports img, #reports mark').count(),0);
  await noOverflow();await button('All reports').click();
  await button('Quarterly scores').click();
  await page.getByText('95.25%',{exact:true}).first().waitFor();
  await noOverflow();
  if(manager){
   await button('Working days').click();
   await page.getByLabel('Closed on').fill('2031-04-07');
   await page.getByLabel('Reason',{exact:true}).fill('Inventory count');
   await button('Add closure').click();await complete('updated');
   assert.equal(calls.at(-1).op,'close_day');
  }else assert.equal(await button('Working days').count(),0);
  await button('Reports').click();await noOverflow();
  denied=true;
  await button('Refresh').click();await page.locator('#workspace').waitFor({state:'hidden'});
  assert.equal(await page.textContent('#surface'),'');
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
}
async function completeRubric(lane){
 const page=await browser.newPage({viewport:{width:375,height:814}});
 const employee_id=randomUUID(),id=randomUUID(),endpoint='/api/hr/reports';
 const def=rubric[lane],calls=[],errors=[];
 const report={employee_id,id,lane,starts:'2031-04-01',ends:lane==='monthly'?'2031-04-30':'2031-04-07',version:1,
   state:'draft',due_at:'2031-05-02T16:00:00Z',status:'Upcoming',metrics:{groups:[]},fields:{},evidence:{},entries:[]};
 const data={today:'2031-03-28',manager:false,definitions:rubric,people:[{employee_id,label:'Training example',lane}],reports:[report],scores:[],closures:[]};
 page.setDefaultTimeout(4000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/hr/reports')return route.fulfill({contentType:'text/html',body:html});
  if(path==='/staff-reports.js'||path==='/shell.js')return route.fulfill({contentType:'text/javascript',body:source(path==='/shell.js'?'workspace-shell.js':'staff_reports.js')});
  if(path==='/workspace.css')return route.fulfill({contentType:'text/css',body:source('workspace.css')});
  if(path==='/api/session')return route.fulfill({json:{me:{role:'production',email:'example@example.invalid'}}});
  if(path===endpoint&&req.method()==='GET')return route.fulfill({json:data});
  if(path===endpoint+'/'+id)return route.fulfill({json:{report,history:[]}});
  if(path===endpoint&&req.method()==='POST'){
   const payload=req.postDataJSON();calls.push(payload);
   report.state='submitted';
   return route.fulfill({json:{ok:true}});
  }
  return route.abort();
 });
 try{
  const visit=()=>page.goto('https://reports.invalid/hr/reports?id='+id);
  await visit();await page.getByText(/You can start this draft/).waitFor();
  assert.equal(await page.locator('#report-content').count(),0);
  data.today='2031-04-03';
  await visit();await page.getByText('Save draft',{exact:true}).waitFor();
  assert.equal(await page.getByText('Submit report',{exact:true}).isEnabled(),false);
  data.today='2031-05-01';report.state='returned';report.note='Please add references.';
  await visit();await page.getByText('Resubmit report',{exact:true}).waitFor();
  for(const field of def.fields)await page.fill('[name='+field.key+']','Verified reference');
  for(const m of def.measures){
   await page.getByLabel(m.label+' successes',{exact:true}).fill('0');
   await page.getByLabel(m.label+' eligible',{exact:true}).fill('0');
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByText('Resubmit report',{exact:true}).click();
  await page.locator('#status').filter({hasText:'submitted'}).waitFor();
  assert.equal(calls.length,1);assert.equal(calls[0].op,'submit');
  assert.deepEqual(Object.keys(calls[0].evidence),def.measures.map(m=>m.key));
  assert.deepEqual(Object.keys(calls[0].fields),def.fields.map(f=>f.key));
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
}
try{await completeRubric('weekly');await completeRubric('monthly');await scenario(false,390);await scenario(true,1280);await scenario(true,375);
 console.log('PASS private staff reports, mobile layout, draft, urgent, validation, conflicts, review, overrides, closures, scores, session reset.');
}finally{await browser.close();}
