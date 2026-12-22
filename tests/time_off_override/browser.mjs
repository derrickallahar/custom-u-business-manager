// Real HR page, synthetic staff and isolated PostgreSQL. No external network.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {setup,uid} from './fixture.mjs';
const {db,hr,as,override,change,month}=await setup();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
const page=await browser.newPage({viewport:{width:1230,height:960}});
page.setDefaultTimeout(6500);
const root='https://hr.example.invalid',errors=[],writes=[];
let actor=10,drop=false,deny=false,accept=true;
const editor=page.locator('form.leave-override');
const field=name=>editor.locator('[name="'+name+'"]');
const open=()=>page.locator('.open-override').click();
const save=()=>editor.locator('button[type=submit]').click();
const wait=async(selector,text)=>page.locator(selector).filter({hasText:text}).waitFor();
const shot=async name=>{
 if(process.env.HR_SHOTS){
  // Avoid moving a focused numeric field out of view during a full-form screenshot.
  await page.evaluate(()=>document.activeElement.blur());
  await editor.screenshot({path:process.env.HR_SHOTS+'/'+name+'.png'});
 }
};
try {
 assert(!(await change('earn_lieu',{day:'2026-12-12',lieu_minutes:240})).error);
 await as(11);
 const r=(await hr({op:'leave_request',request_id:randomUUID(),leave_type:'Vacation',start_date:'2026-12-16',end_date:'2026-12-16',reason:'School event'})).data;
 await as(actor);
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',async dialog=>{if(accept)await dialog.accept();else await dialog.dismiss();});
 await page.clock.setFixedTime(new Date('2026-12-18T20:00:00Z'));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname,q=url.searchParams;
  if(url.origin!==root)return route.abort();
  if(path==='/hr'||path==='/hr.js')return route.fulfill({path:'production_history/static/'+(path==='/hr'?'hr.html':'hr.js')});
  if(path==='/mileage-nav-168.js')return route.fulfill({contentType:'text/javascript',body:''});
  let value;
  if(path==='/api/session')value={me:{user_id:uid(actor),role:actor===10?'admin':'office',email:'example@example.invalid'},payroll_enabled:true};
  else if(path==='/api/hr')value=await hr({op:'view',from:q.get('from'),to:q.get('to')});
  else if(path==='/api/hr/lieu')value=await month(q.get('day'),q.get('employee'));
  else if(path==='/api/hr/audit/'+r.id)value=await hr({op:'audit',id:r.id});
  else if(path==='/api/hr/action'){
   const p=req.postDataJSON();writes.push(p);
   if(deny)return route.fulfill({status:403,json:{error:'ACCESS_DENIED'}});
   value=await override(p);
   if(drop){drop=false;return route.abort();}
  }else return route.fulfill({status:404,body:''});
  return route.fulfill({status:value.error?409:200,json:value});
 });
 await page.goto(root+'/hr?view=requests');
 await wait('#leave-list','School event');
 assert(await page.getByRole('button',{name:'Approve',exact:true}).isDisabled());
 await open();
 assert.equal(await field('status').inputValue(),'pending');
 await field('status').selectOption('approved');
 assert(await field('allow_short_notice').isVisible());
 await field('note').fill('Family event approved');
 await save();assert.equal(writes.length,0);
 await field('allow_short_notice').check();
 await shot('desktop');
 accept=false;await save();assert.equal(writes.length,0);
 accept=true;drop=true;await save();
 await page.locator('#retry-action').click();
 await wait('#override-saved','approved');
 assert.deepEqual(writes[0],writes[1]);
 await wait('#leave-list','notice exception');
 await page.setViewportSize({width:375,height:780});
 await open();await field('leave_type').selectOption('Time in lieu');
 await field('hours').fill('5');await field('minutes').fill('15');
 await field('note').fill('Count leave against the bank');
 assert(!(await field('allow_short_notice').isVisible()));
 await save();await wait('.override-error','not enough');
 await field('hours').fill('2');
 await wait('.override-effect','1h 45m');
 assert(await editor.evaluate(f=>f.scrollWidth<=f.clientWidth));
 await shot('mobile');
 await save();await wait('#override-saved','2h 15m');
 await wait('#lieu-balances','1h 45m');
 await page.locator('#leave-list').getByText('View history',{exact:true}).click();
 await wait('#history','Family event approved');await wait('#history','Count leave against the bank');
 await open();await field('leave_type').selectOption('Personal');
 await field('start_time').fill('14:30');await field('status').selectOption('declined');
 await field('start_date').fill('2026-12-21');await field('end_date').fill('2026-12-21');
 await field('note').fill('New dates need review');
 await save();await wait('#override-saved','declined');
 assert.equal(writes.at(-1).start_time,'14:30');assert(!('lieu_minutes' in writes.at(-1)));
 await page.getByText('View saved request').click();await wait('#leave-list','New dates need review');
 await open();await field('status').selectOption('pending');await field('note').fill('Please review');
 deny=true;await save();await page.locator('#workspace').waitFor({state:'hidden'});
 assert.equal(await editor.count(),0);assert.equal(await page.locator('#history').textContent(),'');
 actor=11;await as(actor);await page.reload();await wait('#leave-list','New dates need review');
 assert.equal(await page.locator('.open-override').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: desktop and mobile, short notice, confirmation, retry, balance, history, future dates, access loss, staff isolation.');
}finally{await browser.close();await db.close();}
