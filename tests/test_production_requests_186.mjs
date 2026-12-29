// Offline regression for the combined production board. All traffic is mocked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright';

const fixture=id=>'11111111-1111-4111-8111-'+String(id).padStart(12,'0');
const job={id:fixture(1),number:'CU-J-00000001',is_test:false,status:'planning',
 source:{customer_name:'Example Studio',title:'Existing production job',workflow_162:{phase:'planning'}},
 details:{priority:'normal',assigned_to:'Fixture lead',due_date:'2040-01-01'}};
const brief={id:fixture(2),serial:100,kind:'graphic_request',client:'Example Studio',
 title:'Sign <img src=x> '+ 'z'.repeat(85),priority:'urgent',status:'submitted',due_date:'2020-01-02',
 assignee:fixture(3),owner_label:'Fixture lead',teammates:[fixture(4)],job_id:job.id,job_number:job.number};
const live=[brief,
 {...brief,id:fixture(5),serial:101,kind:'event_order',title:'A & B stand',priority:'high',status:'accepted',job_id:null,job_number:null},
 ...Array.from({length:11},(_,i)=>({...brief,id:fixture(10+i),serial:102+i,kind:'work_order',title:'Print '+i,
  assignee:null,owner_label:null,teammates:[],job_id:null,job_number:null,status:'needs_info',priority:'normal'}))];
const practice={...brief,id:fixture(30),serial:999,title:'Practice artwork',job_id:null,job_number:null};
const dir='production_history/static/';
const html=fs.readFileSync(dir+'jobs.html','utf8').replace('</head>',
 '<link rel="stylesheet" href="/workspace.css"><script src="/workspace-shell.js" defer></script></head>');
const js=fs.readFileSync(dir+'jobs.js','utf8');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try {
 const p=await browser.newPage({viewport:{width:1366,height:860}});
 p.setDefaultTimeout(5000);
 await p.context().setOffline(true);
 const errors=[],calls=[];
 let failure=0,role='admin',liveEnabled=true;
 p.on('pageerror',e=>errors.push(String(e)));
 await p.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  const reply=json=>route.fulfill({json});
  if(path==='/jobs')return route.fulfill({contentType:'text/html',body:html});
  if(path==='/jobs.js')return route.fulfill({contentType:'text/javascript',body:js});
  if(path==='/workspace.css')return route.fulfill({contentType:'text/css',body:fs.readFileSync(dir+'workspace.css')});
  if(path==='/workspace-shell.js')return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(dir+'workspace-shell.js')});
  if(path==='/workspace-assets/brand/custom-u-logo.png')return route.fulfill({status:204});
  if(path==='/api/session')return reply({crm_enabled:true,me:{user_id:fixture(4),role,email:'test@example.invalid',permissions:{'jobs.view':true}}});
  if(path==='/api/jobs/workflow'){
   const {op}=req.postDataJSON();
   if(op==='capabilities')return reply({live_enabled:liveEnabled});
   if(op==='mine'||op==='profit')return reply({data:[],counts:{},total:0});
  }
  if(path==='/api/jobs'&&req.method()==='GET'){
   const show=url.searchParams.get('mode')==='live'&&!url.searchParams.get('q');
   return reply({data:show?[job]:[],counts:{planning:Number(show)},total:Number(show)});
  }
  if(path==='/api/jobs/requests/mine'&&req.method()==='GET')return reply({data:[],total:0});
  if(path==='/api/jobs/requests/board'&&req.method()==='GET'){
   const {mode,q='',kind='',page}=Object.fromEntries(url.searchParams);
   calls.push({mode,q,kind,page});
   if(failure)return route.fulfill({status:failure,json:{error:'UNAVAILABLE'}});
   const rows=(mode==='test'?[practice]:live).filter(r=>(!kind||kind===r.kind)&&r.title.includes(q));
   return reply({data:rows.slice((page-1)*12,page*12),total:rows.length,page:Number(page),page_size:12});
  }
  errors.push(req.method()+' '+path);
  return route.fulfill({status:404,json:{}});
 });
 const panel=p.locator('#board-requests'),links=panel.locator('a[href*="/jobs/requests?"][href*="id="]');
 const refresh=()=>p.locator('#filters button[type=submit]').click();
 const link=(r,mode='live')=>panel.locator('a[href="/jobs/requests?mode='+mode+'&id='+r.id+'"]');
 const fits=async()=>{
  for(const id of ['#board-requests','#request-list']){
   assert.ok(await p.locator(id).evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=window.innerWidth),id);
  }
 };
 // Only the bare production board defaults to LIVE when enabled.
 const production='https://manager.custom-u.com/jobs';
 await p.goto(production);
 await link(brief).waitFor();
 assert.equal(await p.inputValue('#mode'),'live');
 await p.selectOption('#mode','test');
 await link(practice,'test').waitFor();
 assert.equal(p.url(),production+'?mode=test');
 await p.reload();
 await link(practice,'test').waitFor();
 assert.equal(await p.inputValue('#mode'),'test');
 liveEnabled=false;
 await p.goto(production);
 await link(practice,'test').waitFor();
 liveEnabled=true;
 await p.goto('https://example.invalid/jobs');
 await link(practice,'test').waitFor();
 await p.goto('https://example.invalid/jobs?mode=live');
 await link(brief).waitFor();
 assert.deepEqual(calls.at(-1),{mode:'live',q:'',kind:'',page:'1'});
 assert.equal(await links.count(),12);
 assert.match(await p.locator('#requests-count').innerText(),/13/);
 assert.ok(await p.locator('#requests-prev').isDisabled()||await p.locator('#requests-prev').isHidden());
 assert.equal(await panel.locator('img').count(),0);
 const text=await panel.innerText();
 for(const label of ['Graphic request #100','Event work order #101','Production work order #102',
    'Sign <img src=x>','Fixture lead + 1 teammate (including you)','Overdue','Urgent','Submitted','Accepted','Needs information','Unassigned']){
  assert.ok(text.includes(label),label);
 }
 assert.match(await panel.locator('a[href="/jobs?mode=live&id='+job.id+'"]').innerText(),/CU-J-00000001/);
 assert.equal(await p.locator('#board button').count(),1);
 assert.match(await p.locator('#page-info').innerText(),/^1 LIVE job/);
 await p.locator('#cu-sidebar').waitFor();
 await fits();
 await p.setViewportSize({width:375,height:720});
 await p.click('#jump-requests');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'board-requests');
 await p.click('#jump-jobs');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'counts');
 await fits();
 await p.click('#requests-next');
 await link(live.at(-1)).waitFor();
 assert.equal(await links.count(),1);
 assert.equal(calls.at(-1).page,'2');
 assert.ok(await p.locator('#requests-next').isDisabled()||await p.locator('#requests-next').isHidden());
 assert.match(await p.locator('#page-info').innerText(),/Page 1 of 1/);
 await p.click('#requests-prev');
 await link(brief).waitFor();
 assert.equal(calls.at(-1).page,'1');
 await p.selectOption('#request-kind','event_order');
 await link(brief).waitFor({state:'detached'});
 await link(live[1]).waitFor();
 assert.equal(await links.count(),1);
 assert.equal(calls.at(-1).kind,'event_order');
 assert.ok(await p.locator('#requests-pager').isHidden());
 await p.selectOption('#request-kind','');
 await link(brief).waitFor();
 await p.fill('#search','A & B');
 await refresh();
 await link(brief).waitFor({state:'detached'});
 await link(live[1]).waitFor();
 assert.equal(calls.at(-1).q,'A & B');
 assert.equal(await p.locator('#board button').count(),0);
 await p.fill('#search','missing artwork');
 await refresh();
 await panel.getByText(/No open requests match/).waitFor();
 assert.equal(await links.count(),0);
 await p.fill('#search','');
 await p.selectOption('#mode','test');
 await link(practice,'test').waitFor();
 assert.equal(calls.at(-1).mode,'test');
 assert.equal(await links.count(),1);
 assert.doesNotMatch(await panel.innerText(),/Graphic request #100|Event work order #101/);
 const before=calls.length;
 await p.selectOption('#job-lane','mine');
 await p.locator('#mine-requests').waitFor();
 assert.equal(await panel.isVisible(),false);
 assert.equal(await p.isVisible('#board-shortcuts'),false);
 await p.selectOption('#job-lane','profit');
 await p.locator('#cost-export').waitFor();
 assert.equal(await panel.isVisible(),false);
 assert.equal(await p.isVisible('#board-shortcuts'),false);
 assert.equal(calls.length,before);
 await p.selectOption('#job-lane','all');
 await link(practice,'test').waitFor();
 failure=503;
 await p.selectOption('#mode','live');
 await panel.getByText(/could not load|unavailable|unable to load/i).first().waitFor();
 assert.equal(await links.count(),0);
 assert.match(await p.locator('#board').innerText(),/Existing production job/);
 failure=0;
 await refresh();
 await link(brief).waitFor();
 role='staff';
 await p.reload();
 await link(brief).waitFor();
 assert.equal(await p.locator('#new-job').isVisible(),false);
 failure=401;
 await refresh();
 await p.locator('#workspace').waitFor({state:'hidden'});
 assert.equal(await links.count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: Production requests, job and request links, desktop and mobile, filtering, paging, modes, lanes, retry and session expiry.');
} finally {
 await browser.close();
}
