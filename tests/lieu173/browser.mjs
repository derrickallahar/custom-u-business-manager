// Chromium renders the actual app with requests routed exclusively to local test data.
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {fixture,employee,uid} from './fixture.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const {db,as,payroll,hr,lieu,month}=await fixture();
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
const page=await browser.newPage({viewport:{width:1190,height:960}});
page.setDefaultTimeout(5500);
const root='https://hr.example.invalid',errors=[],writes=[];
let admin=true,loseResponse=false;
const shot=async (id,name)=>{if(process.env.LIEU_SHOTS)await page.locator(id).screenshot({path:process.env.LIEU_SHOTS+'/'+name+'.png'});};
const wait=async(id,text)=>page.locator(id).filter({hasText:text}).waitFor({state:'visible'});
try{
 const employee_id=employee;
 for(const p of [
  {op:'pay_profile_save',employee_id,employee_name:'Alex Example',version:0,reason:''},
  {op:'salary_save',id:randomUUID(),employee_id,effective_from:'2026-01-01',effective_to:null,monthly_salary:1600,reason:'Test salary'},
  {op:'nib_category_save',employee_id,effective_from:'2026-01-01',category:'ordinary',reason:'Test category'}
 ])assert.ok(!(await payroll({request_id:randomUUID(),...p})).error);
 page.on('pageerror',err=>errors.push(err.message));
 await page.clock.setFixedTime(new Date('2026-12-15T21:00:00Z'));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname,q=url.searchParams;
  if(url.origin!==root)return route.abort();
  const files={'/hr':'hr.html','/hr.js':'hr.js','/hr/payroll':'payroll.html','/payroll.js':'payroll.js'};
  if(Object.hasOwn(files,path))return route.fulfill({path:'production_history/static/'+files[path]});
  if(path==='/mileage-nav-168.js')return route.fulfill({contentType:'text/javascript',body:''});
  const p=req.postDataJSON();
  let value;
  if(path==='/api/session')value={me:{user_id:uid(admin?10:11),role:admin?'admin':'office',email:'test@example.invalid'},payroll_enabled:true};
  else if(path==='/api/payroll/action')value=await payroll(p);
  else if(path==='/api/hr'){
   value=await hr({op:'view',from:q.get('from'),to:q.get('to')});
   for(const r of value.records.filter(r=>r.kind==='shift')){
    r.totals=JSON.parse(execFileSync('python3',['-B','-c','import sys,json,attendance_rules as a; print(json.dumps(a.attendance(*json.load(sys.stdin))))'],
     {cwd:'production_history',input:JSON.stringify([r.data,value.now]),encoding:'utf8'}));
   }
  }
  else if(path==='/api/hr/lieu')value=await month(q.get('day'),q.get('employee'));
  else if(path==='/api/hr/action'){
   writes.push(p);value=p.op==='lieu_decide'?await hr(p):await lieu(p);
   if(loseResponse){loseResponse=false;return route.abort();}
  }else return route.fulfill({status:404,body:''});
  return route.fulfill({status:value.error?409:200,json:value});
 });
 await page.goto(root+'/hr/payroll');
 await page.click('#open-lieu');
 await page.locator('#lieu-card').waitFor();
 assert.equal(await page.locator('#tab-leave').getAttribute('aria-selected'),'true');
 const input=name=>page.locator('#lieu-form [name="'+name+'"]');
 assert.equal(await input('employee_id').locator('option[value="'+uid(13)+'"]').count(),0);
 await input('employee_id').selectOption(employee);
 await input('day').fill('2026-12-12');
 await wait('#lieu-before','0h 0m');
 await input('hours').fill('6');await input('reason').fill('Approved weekend work');
 await wait('#lieu-after','6h 0m');
 loseResponse=true;await page.click('#lieu-save');await page.click('#retry-action');
 await wait('#lieu-before','6h 0m');
 assert.equal(writes[0].request_id,writes[1].request_id);
 assert.equal((await month()).entries.length,1);
 assert.ok(await page.locator('#lieu-save').isDisabled());
 await page.locator('[value="use_lieu"]').check();
 await input('day').fill('2026-12-14');
 await input('hours').fill('7');await input('reason').fill('Approved afternoon off');
 await wait('#lieu-feedback','not enough');assert.ok(await page.locator('#lieu-save').isDisabled());
 await input('hours').fill('4');await wait('#lieu-after','2h 0m');
 await shot('#lieu-card','before');
 await page.setViewportSize({width:390,height:844});
 for(const id of ['#lieu-card','#lieu-history .scroll'])assert.ok(await page.locator(id).evaluate(e=>e.scrollWidth<=e.clientWidth));
 await shot('#lieu-card','mobile');
 await page.click('#lieu-save');await wait('#lieu-before','2h 0m');
 await wait('#lieu-history','Used 4h 0m');
 assert.equal((await payroll({op:'home'})).runs.length,0);
 await page.setViewportSize({width:1190,height:960});
 await shot('#lieu-card','saved');
 await page.click('#lieu-payroll');await page.click('#new');
 if(await page.inputValue('#employee')!==employee){
  const prefill=page.waitForResponse(r=>r.url().endsWith('/api/payroll/action')&&r.request().postDataJSON()?.op==='prefill');
  await page.selectOption('#employee',employee);await prefill;
 }
 await wait('#salary-display','1,600');
 await page.locator('[data-field="hours_worked"]').fill('156');
 await page.click('#run-tab-lieu');
 await wait('#lieu-applied',/^4/);await wait('#lieu-credited',/^160/);
 assert.equal(await page.inputValue('#lieu-hours'),'');assert.equal(await page.inputValue('#lieu-minutes'),'');
 await shot('#run-panel-lieu','payroll');
 assert.equal((await payroll({op:'home'})).runs.length,0);
 await page.goto(root+'/hr?view=lieu');
 await input('employee_id').selectOption(employee);
 await wait('#lieu-before','2h 0m');
 await page.locator('#lieu-history details summary').first().click();
 await page.locator('#lieu-history details input').first().fill('Incorrect date');
 await page.getByRole('button',{name:'Confirm cancellation'}).click();
 await wait('#lieu-before','6h 0m');
 await wait('#lieu-history','cancelled');
 await input('employee_id').selectOption(uid(12));await wait('#lieu-before','0h 0m');
 assert.equal(await page.locator('#lieu-history table').count(),0);
 const shift=await hr({op:'shift_add',request_id:randomUUID(),employee_id:uid(12),
  start:'2026-12-12T10:00:00-05:00',end:'2026-12-12T11:45:00-05:00',reason:'Test weekend'});
 assert.ok(shift.data);
 await input('day').fill('2026-12-12');
 await wait('#lieu-save','Approve shift credit');
 assert.equal(await input('hours').inputValue(),'1');
 assert.equal(await input('minutes').inputValue(),'45');
 assert.ok(await input('hours').evaluate(e=>e.readOnly));
 await input('reason').fill('Approved weekend shift');
 await page.click('#lieu-save');
 await wait('#lieu-before','1h 45m');
 await wait('#lieu-feedback','already recorded');
 assert.equal(writes.at(-1).op,'lieu_decide');
 assert.ok(await page.locator('#lieu-save').isDisabled());
 await as(11);admin=false;await page.goto(root+'/hr?view=lieu');
 await page.locator('#workspace').waitFor();
 await page.click('#tab-leave');assert.ok(await page.locator('#lieu-card').isHidden());
 assert.deepEqual(errors,[]);
 console.log('PASS · Payroll shortcut, actual HR form, mobile layout, lost-response retry, employee switch, reversal, staff access, 156h + 4h automatic in unsaved preview.');
}catch(e){
 console.error(await page.locator('#status').textContent().catch(()=>''),errors,await page.locator('body').innerText().then(t=>t.slice(0,680)).catch(()=>''));
 throw e;
}finally{await browser.close();await db.close();}
