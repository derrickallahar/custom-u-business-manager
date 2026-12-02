import assert from 'node:assert/strict';
import fs from 'node:fs';import http from 'node:http';
import {createRequire} from 'node:module';import {randomUUID} from 'node:crypto';
import {setup,uid} from './fixture.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright');
const binary=require(process.env.CUSTOMU_TEST_CHROMIUM_MODULE);
const {db,as,rpc}=await setup();
const label='Fictional staging preview';
const html=fs.readFileSync('production_history/static/team.html','utf8').replace('<main>','<main><p class="notice">'+label+'</p>');
const js=fs.readFileSync('production_history/static/team.js','utf8');
const email=n=>`staff${n}@test.example.invalid`;
let queue=Promise.resolve();
const asActor=(n,fn)=>{const run=queue.then(async()=>{await as(n);return fn();});queue=run.catch(()=>{});return run;};
await asActor(3,()=>rpc({op:'submit_identifiers',request_id:randomUUID(),nib_number:'FICTIONAL-123',drivers_license_number:'',passport_number:''},true));
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1'),send=(value,status=200,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(type==='application/json'?JSON.stringify(value):value);};
 const actor=Number(req.headers['x-fixture-role']||2);
 try{
  if(url.pathname==='/team')return send(html,200,'text/html');
  if(url.pathname==='/team.js')return send(js,200,'text/javascript');
  if(url.pathname==='/api/session')return send({me:{email:email(actor),user_id:uid(actor),role:actor===1?'admin':'office'}});
  if(url.pathname==='/api/team'||url.pathname==='/api/team/action'){
   let p=Object.fromEntries(url.searchParams);
   if(req.method==='POST'){let raw='';for await(const buf of req)raw+=buf;p=JSON.parse(raw);}
   const data=await asActor(actor,()=>rpc(p,!['status','submit_first_sign_in'].includes(p.op)));
   const s=data.error?(data.error==='ACCESS_DENIED'?403:409):200;
   return send(data,s);
  }
  return send({error:'NOT_FOUND'},404);
 }catch(error){console.error(error.message);return send({error:'FIXTURE_FAILED'},500);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=`http://127.0.0.1:${server.address().port}/team`;
const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
const out=process.argv[2]||'/tmp/customu-first-sign-in-preview.png';
try{
 const page=await browser.newPage({viewport:{width:1200,height:980},extraHTTPHeaders:{'x-fixture-role':'2'}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url+'#setup');
 await page.getByRole('heading',{name:'Your first-sign-in details'}).waitFor();
 const form=page.locator('#intake-form');
 assert.equal(await page.getByRole('tab',{name:'Employee profiles'}).count(),0);
 assert.equal(await form.locator('#intake-identifiers').isVisible(),true);
 await page.screenshot({path:out,fullPage:true});
 await form.getByLabel('Date of birth').fill('1994-09-15');
 await form.getByLabel('Full name').fill('Test Contact');
 await form.getByLabel('Relationship to you').fill('Sibling');
 await form.getByLabel('Phone number').fill('+1 (242) 555-0132');
 await form.getByLabel('NIB number').fill('FICTIONAL-123');
 const [sent]=await Promise.all([page.waitForRequest(r=>r.url().endsWith('/api/team/action')),form.getByRole('button',{name:'Submit details to HR'}).click()]);
 assert.equal(sent.postDataJSON().op,'submit_first_sign_in');
 await page.getByText('Your details were submitted to HR.',{exact:false}).waitFor();
 assert.equal(await page.getByRole('tab',{name:'My first-sign-in details'}).count(),0);
 await page.reload();
 await page.getByRole('heading',{name:'Team messages'}).waitFor();
 const legacy=page;
 await legacy.setExtraHTTPHeaders({'x-fixture-role':'3'});
 await legacy.goto(url+'?test=existing#setup');
 const old=legacy.locator('#intake-form');
 await old.waitFor();
 assert.equal(await old.locator('#intake-identifiers').isVisible(),true);
 assert.match(await legacy.locator('#intake-intro').textContent(),/even if you submitted/);
 await old.getByLabel('Date of birth').fill('1986-02-12');
 await old.getByLabel('Full name').fill('Another Fixture Contact');
 await old.getByLabel('Relationship to you').fill('Parent');
 await old.getByLabel('Phone number').fill('242-555-0133');
 await old.getByLabel('NIB number').fill('FICTIONAL-456');
 const [topup]=await Promise.all([legacy.waitForRequest(r=>r.url().endsWith('/api/team/action')),old.getByRole('button',{name:'Submit details to HR'}).click()]);
 assert.equal(topup.postDataJSON().nib_number,'FICTIONAL-456');
 await legacy.getByText('Your details were submitted to HR.',{exact:false}).waitFor();
 const admin=page;
 await admin.setExtraHTTPHeaders({'x-fixture-role':'1'});
 await admin.goto(url+'?test=hr#employees');
 await admin.locator('#employee').selectOption(uid(2),{timeout:10000}).catch(async error=>{console.error(await admin.locator('#status').textContent(),await admin.locator('#identity').textContent());throw error;});
 const profile=admin.locator('#profile-form');
 await profile.locator('[name="emergency_name"]').first().waitFor();
 assert.equal(await profile.locator('[name="emergency_name"]').first().inputValue(),'Test Contact');
 assert.equal(await profile.locator('[name="birth_date"]').first().inputValue(),'1994-09-15');
 await admin.close();
 assert.deepEqual(errors,[]);
 console.log('PASS browser: new form visible, all four fields submit, legacy accounts redo the form, admin profile shows saved details.');
}finally{await browser.close();server.close();await db.close();}
