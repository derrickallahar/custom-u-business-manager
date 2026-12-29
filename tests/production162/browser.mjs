import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const invoice='00000000-1111-4111-a123-111111111111';
const sample={id:'22222222-1111-4222-a123-111111111111',number:'CU-J-00000001',status:'planning',is_test:false,version:1,source:{customer_name:'Example',title:'Two locations',invoice_number:'TEST-1',invoice_id:invoice,lines:['East site','Install at east','West site','Install at west'].map(description=>({description,quantity:1,unit:'item'})),workflow_162:{phase:'planning',origin:'invoice'}},details:{priority:'normal',due_date:'2030-08-07',assigned_to:'tester@example.invalid',instructions:'Test brief'}};
const dir='production_history/static/';
const html=fs.readFileSync(dir+'jobs.html','utf8').replace('</head>','<script src="/new-page.js" defer></script></head>');
try{
 const p=await browser.newPage({viewport:{width:380,height:690}});p.setDefaultTimeout(4500);
 let errors=[],role='admin',created=null,source=null,requestMode=null,unavailable=false;
 const assigned={kind:'graphic_request',title:'Flyer <img src=x>',assignee:'fixture-lead',teammates:['fixture-member'],client:'Sample studio',priority:'urgent',
  due_date:'2030-08-06',serial:420,status:'submitted',id:'00000000-1111-4111-a123-222222222222'};
 p.on('pageerror',e=>errors.push(String(e)));p.on('dialog',d=>d.accept());
 await p.route('**/*',route=>{
  const request=route.request(),path=new URL(request.url()).pathname,body=request.postDataJSON()||{};
  const json=payload=>route.fulfill({json:payload});
  if(path.endsWith('.js'))return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(dir+path.slice(1),'utf8')});
  if(!path.startsWith('/api/'))return route.fulfill({contentType:'text/html',body:html});
  if(path==='/api/session')return json({me:{role,email:'tester@example.invalid',permissions:{'jobs.view':true,'jobs.progress':true}}});
  if(path==='/api/jobs/workflow'){
   switch(body.op){
   case 'capabilities':return json({live_enabled:true,can_approve_start:true});
   case 'sources':source=body;return json({data:[{id:invoice,number:'TEST-1',title:'Two locations',customer:'Example'}],total:1});
   case 'create':created=body;return json({data:sample});
   case 'materials':return json({data:[]});
   case 'costs':return json({revenue:5500,costs:null});
   case 'profit':return json({total:1,counts:{planning:1},data:[{...sample,revenue:5500,costs:{materials:1000,labour:500,other_cost:700}}]});
   case 'mine':return json({total:1,counts:{planning:1},data:[sample]});
   }
  }
  if(path==='/api/jobs/requests/mine'){
   requestMode=new URL(request.url()).searchParams.get('mode');
   if(request.method()!=='GET')errors.push('Unexpected request write');
   if(unavailable)return route.fulfill({status:503,json:{}});
   return json(requestMode==='live'?{data:[assigned],total:1}:{data:[],total:0});
  }
  if(path==='/api/jobs')return json({total:1,counts:{planning:1},data:[sample]});
  if(path.endsWith('/pickup'))return json({pickup:null,preview_only:true});
  if(path==='/api/jobs/'+sample.id)return json({data:sample,history:[],gate:{code:'FINALISED_QUOTE_REQUIRED'}});
  errors.push(path+' '+body.op);return route.fulfill({status:404,json:{}});
 });
 await p.goto('https://example.invalid/jobs/new?mode=live&invoice='+invoice);
 await p.locator('#source-rows button').click();
 assert.equal(source.kind,'invoice');assert.equal(source.invoice,invoice);
 await p.locator('#job-cost-panel').waitFor();
 assert.equal(created.is_test,false);assert.equal(created.source_id,invoice);
 assert.equal(await p.locator('#job-lines tr').count(),4);
 assert.equal(await p.locator('#workflow-action').inputValue(),'intake');
 await p.goto('https://example.invalid/jobs?mode=live&report=1');
 await p.locator('#board table').waitFor();
 assert.match(await p.locator('#board').innerText(),/B\$33\.00/);
 role='staff';
 assert.equal(requestMode,null);
 await p.goto('https://example.invalid/jobs?mode=live&mine=1');
 const requests=p.locator('#mine-requests');
 await requests.locator('a').waitFor();
 assert.equal(requestMode,'live');
 assert.match(await requests.innerText(),/teammate.*2 people assigned/);
 assert.equal(await requests.locator('a').getAttribute('href'),'/jobs/requests?mode=live&id='+assigned.id);
 assert.equal(await requests.locator('img').count(),0);
 assert.match(await requests.innerText(),/Graphic request #420.*Flyer <img src=x>.*Urgent.*Submitted/s);
 await p.selectOption('#mode','test');
 await requests.getByText('No open requests assigned to you.').waitFor();
 assert.equal(requestMode,'test');
 assert.equal(await requests.locator('a').count(),0);
 assert.equal(await p.locator('#requests-link').getAttribute('href'),'/jobs/requests?mode=test');
 unavailable=true;
 await p.selectOption('#mode','live');
 await requests.getByText(/Could not load assigned requests/).waitFor();
 assert.equal(await p.locator('#mine-board a').count(),1);
 unavailable=false;
 await p.locator('#filters button').click();
 await requests.locator('a').waitFor();
 await p.locator('#mine-board a').waitFor();assert.match(await p.locator('#mine-board').innerText(),/Choose artwork source/);
 assert.equal(await p.locator('#job-lane [value=profit]').count(),0);
 await p.locator('#mine-board a').click();await p.locator('#workflow-panel').waitFor();
 assert.equal(await p.locator('#job-cost-panel').isVisible(),false);assert.equal(await p.locator('#material-panel').isVisible(),false);
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile jobs, finalised invoice, separate installation lines, cost report, My Work requests, mode isolation, retry and staff restrictions.');
}finally{await browser.close()}
