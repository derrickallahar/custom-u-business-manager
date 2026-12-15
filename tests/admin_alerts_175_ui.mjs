// Run with node tests/admin_alerts_175_ui.mjs and Playwright Chromium.
// All navigation and notification traffic stays on the fictional localhost app.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import {once} from 'node:events';
const {chromium}=createRequire(import.meta.url)('playwright');
const script=fs.readFileSync('production_history/static/admin-notifications.js','utf8');
const css=['workspace','workspace-alerts'].map(name=>fs.readFileSync('production_history/static/'+name+'.css','utf8')).join('\n');
const uid=n=>'17500000-0000-4000-8000-'+String(n).padStart(12,'0');
const row=(n,kind,seen=false)=>({
 id:String(n),kind,seen,employee:'Example '+n,source_id:uid(n),
 detail:kind==='training'?{course_id:uid(n),course_title:'Example course '+n,course_edition:1,passed:true,score:95}:
  {start_date:'2026-12-17',start_time:kind==='early_start'?'08:30':undefined},
 request_status:kind==='training'?null:'pending'
});
const alerts=[row(4,'training',true),row(3,'training'),row(2,'time_off'),row(1,'early_start')];
const actions=[],errors=[];
let failRead=false,failRefresh=false,email=true,deny=false,delayNext=false,releasePoll;
let signalDelayed;
const delayed=new Promise(resolve=>{signalDelayed=resolve;});
const server=http.createServer(async(req,res)=>{
 const send=(status,mime,body)=>{res.writeHead(status,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store'});res.end(body);};
 const json=(payload,status=200)=>send(status,'application/json',JSON.stringify(payload));
 const {pathname:path,searchParams}=new URL(req.url,'http://127.0.0.1');
 if(path==='/')return send(200,'text/html',`<!doctype html><meta name="viewport" content="width=device-width">
  <style>body{font:16px system-ui}${css}</style>
  <section id="viewer"><div id="cu-quote-notice">Quote responses</div></section>
  <script src="/workspace-assets/admin-notifications.js?v=175"></script>`);
 if(path==='/workspace-assets/admin-notifications.js')return send(200,'text/javascript',script);
 if(path.startsWith('/hr'))return send(200,'text/html','<h1>Example detail</h1>');
 if(path==='/api/admin-notifications'){
  if(deny)return json({error:'ACCESS_DENIED'},403);
  if(failRefresh){failRefresh=false;return json({error:'UNAVAILABLE'},503);}
  // Also exercise a mixed read/unread response from the older endpoint.
  const read=searchParams.get('folder')==='read';
  const before=searchParams.get('before');
  const history=alerts.filter(r=>r.seen).sort((a,b)=>(b.read_at||'').localeCompare(a.read_at||''));
  const offset=before?history.findIndex(item=>item.id===before)+1:0;
  const snapshot=structuredClone({data:read?history.slice(offset,offset+2):alerts,has_more:read&&history.length>offset+2,unread:alerts.filter(r=>!r.seen).length,
   confirmed_email:'admin@example.invalid',email_enabled:email,email_available:true,has_queued:true});
  if(delayNext){delayNext=false;await new Promise(resolve=>{releasePoll=resolve;signalDelayed();});}
  return json(snapshot);
 }
 if(path==='/api/admin-notifications/action'&&req.method==='POST'){
  let body='';for await(const chunk of req)body+=chunk;
  const action=JSON.parse(body);actions.push(action);
  if(action.op==='seen'){
   if(failRead){failRead=false;return json({error:'UNAVAILABLE'},503);}
   const item=alerts.find(a=>a.id===action.id);
   if(!item)return json({error:'INVALID_REQUEST'},400);
   item.seen=true;item.read_at=new Date(Date.UTC(2026,11,15,15,actions.length)).toISOString();
  }else if(action.op==='preference')email=action.enabled;
  else return json({error:'INVALID_REQUEST'},400);
  return json({saved:true});
 }
 return send(404,'text/plain','');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
const page=await browser.newPage({viewport:{width:1080,height:850}});
page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));
const box=page.locator('#cu-admin-alerts'),items=box.locator('li');
const count=async n=>{
 await box.getByRole('heading',{name:'Admin notifications'+(n?' · '+n+' unread':''),exact:true}).waitFor();
 assert.equal(await items.count(),n);
};
const item=n=>items.filter({hasText:'Example '+n});
const read=n=>item(n).getByRole('button',{name:'Mark read'});
const folder=name=>box.getByRole('button',{name,exact:true});
const choose=async name=>{
 await folder(name).click();
 await box.locator('[data-folder="'+name+'"][aria-pressed="true"]').waitFor();
};
const poll=()=>page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
try{
 await page.goto(base+'/');await count(3);
 assert.equal(await item(4).count(),0);
 assert.equal(await folder('Unread').getAttribute('aria-pressed'),'true');
 assert.equal(await box.getByRole('checkbox').isChecked(),true);
 assert.equal(await box.getByText('Send queued alert emails').count(),1);
 assert.deepEqual(actions,[]);
 await choose('Read');assert.equal(await item(4).count(),1);
 assert.equal(await box.getByText('Mark read').count(),0);
 await choose('Unread');await count(3);
 assert.deepEqual(actions,[]);
 // Real native navigation must complete the read even though the document unloads.
 await item(3).getByRole('link').click();
 await page.waitForURL(base+'/hr/training/'+uid(3)+'?results=1');
 await page.goBack();await count(2);
 assert.deepEqual(actions,[{op:'seen',id:'3'}]);
 await item(2).getByRole('link').press('Enter');
 await page.waitForURL(base+'/hr?view=requests&date=2026-12-17&request='+uid(2));
 await page.goBack();await count(1);
 assert.equal(await item(1).count(),1);
 await page.setViewportSize({width:390,height:844});
 assert.ok(await box.evaluate(el=>el.scrollWidth<=el.clientWidth));
 failRead=true;await read(1).click();
 await box.getByText(/Could not mark/).waitFor();
 assert.ok(await read(1).isEnabled());await count(1);
 // A slow pre-read response must not restore a dismissed notification.
 delayNext=true;
 await poll();await delayed;
 failRefresh=true;await read(1).click();
 await box.getByText('No unread notifications.').waitFor();
 await box.getByText('Could not refresh admin alerts.').waitFor();
 const finished=page.waitForResponse(r=>r.url()===base+'/api/admin-notifications'&&r.status()===200);
 releasePoll();await finished;await count(0);
 await page.reload();await count(0);
 await choose('Read');
 assert.equal(await items.count(),2);assert.equal(await item(1).count(),1);
 assert.match(await item(1).textContent(),/Read Dec 15, 2026/);
 assert.ok(await box.evaluate(el=>el.scrollWidth<=el.clientWidth));
 await box.getByRole('button',{name:'Older'}).click();
 await item(4).waitFor();assert.equal(await item(1).count(),0);
 await box.getByRole('button',{name:'Newer'}).click();await item(1).waitFor();
 await item(1).getByRole('link').click();
 await page.waitForURL(base+'/hr?view=requests&date=2026-12-17&request='+uid(1));
 await page.goto(base+'/');await count(0);
 assert.equal(await folder('Unread').getAttribute('aria-pressed'),'true');
 assert.equal(await page.locator('#cu-quote-notice').count(),1);
 assert.deepEqual(actions.map(a=>a.id),['3','2','1','1']);
 assert.ok(actions.every(p=>p.op==='seen'));
 alerts.unshift(row(5,'training'));await poll();await count(1);
 const [newTab]=await Promise.all([page.context().waitForEvent('page'),item(5).getByRole('link').click({button:'middle'})]);
 await newTab.waitForURL(base+'/hr/training/'+uid(5)+'?results=1');
 await newTab.close();await count(0);
 assert.equal(actions.filter(a=>a.id==='5').length,1);
 await choose('Read');await item(5).waitFor();await choose('Unread');await count(0);
 await box.getByRole('checkbox').click();await box.getByText('Email alerts are off.').waitFor();
 assert.equal(email,false);
 assert.deepEqual(actions.at(-1),{op:'preference',enabled:false});
 deny=true;await poll();await box.waitFor({state:'detached'});
 assert.deepEqual(errors,[]);
 console.log('PASS · Unread and Read folders, older and newer pages, native links, back navigation, keyboard, new tab, failed save, stale poll, mobile, email preferences, access loss.');
}catch(err){console.error(errors,await page.locator("body").innerText().catch(()=>""));throw err;}finally{
 releasePoll?.();await browser.close();server.closeAllConnections();server.close();
}
