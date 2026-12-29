// Mock every page, API call and user. No connection to a workspace or mail server.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';

const asset=extension=>readFileSync('production_history/static/staff_reports.'+extension,'utf8');
const api='/api/hr/reports',base='https://example.invalid/hr/reports',employee_id=randomUUID();
const row=(cadence,starts,ends,submit_from,due_at)=>({
 id:randomUUID(),employee_id,lane:'weekly',cadence,starts,ends,submit_from,due_at,
 state:'draft',status:'Upcoming',credit:null,version:1,fields:{},entries:[],evidence:{},metrics:{groups:[]},
 queue_counts:{checks:{passed:2,eligible:3,exceptions:[]}}
});
const december=row('monthly','2026-12-01','2026-12-31','2026-12-31','2026-12-31T22:00:00Z');
const january=row('monthly','2027-01-01','2027-01-31','2027-01-29','2027-01-29T22:00:00Z');
const weekly=row('weekly','2027-01-04','2027-01-10','2027-01-11','2027-01-11T15:00:00Z');
const legacy=row('weekly','2027-01-25','2027-01-31',undefined,'2027-02-01T15:00:00Z');
const february=row('monthly','2027-02-01','2027-02-28','2027-02-26','2027-02-26T22:00:00Z');
const sameDay=row('weekly','2027-02-01','2027-02-07','2027-02-08','2027-02-08T15:00:00Z');
const reports=[december,january,weekly,legacy,february,sameDay];
const definitions={
 weekly:{fields:[{key:'stock',label:'Inventory',required:true}],measures:[{key:'checks',label:'Order checks',weight:10,target:90}]},
 monthly:{fields:[{key:'graphics',label:'Proofs',required:true}],measures:[]}
};
const data={today:'2026-12-29',reports,definitions,manager:false,scores:[],closures:[],
 people:[{employee_id,label:'Fictional operator',lane:'weekly'}]};
const writes=[],errors=[];
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
 const page=await browser.newPage({viewport:{width:375,height:820},timezoneId:'Asia/Tokyo'});
 await page.context().setOffline(true);
 page.setDefaultTimeout(4500);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/hr/reports')return route.fulfill({contentType:'text/html',body:asset('html')});
  if(path==='/staff-reports.js')return route.fulfill({contentType:'text/javascript',body:asset('js')});
  if(path===api&&req.method()==='GET')return route.fulfill({json:data});
  const report=reports.find(r=>path===api+'/'+r.id);
  if(report)return route.fulfill({json:{report,today:data.today,history:[]}});
  if(path===api&&req.method()==='POST'){
   const payload=req.postDataJSON(),item=reports.find(r=>r.id===payload.id);
   writes.push(payload);Object.assign(item,payload,{version:item.version+1});
   if(payload.op==='submit')Object.assign(item,{state:'submitted',status:'On time',first_submitted_at:item.due_at});
   return route.fulfill({json:{ok:true}});
  }
  errors.push(path);return route.abort();
 });
 const go=async r=>{
  await page.goto(base+(r?'?id='+r.id:''));
  await page.locator(r?'#surface a[download]':'.record').first().waitFor();
 };
 const button=name=>page.getByRole('button',{name,exact:true});
 const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await go();
 assert.equal(await page.locator('.record').filter({hasText:'Monthly report'}).count(),3);
 await page.getByLabel('Schedule').selectOption('weekly');
 assert.equal(await page.locator('.record').count(),3);
 assert.ok((await page.locator('.record').first().innerText()).includes('Weekly report'));
 await page.getByLabel('Schedule').selectOption('monthly');
 assert.equal(await page.locator('.record').count(),3);
 await page.locator('.record').first().getByText('Open',{exact:true}).click();
 await button('Save draft').waitFor();
 assert.equal(await page.innerText('#title'),'Monthly report');
 assert.equal(await page.locator('[name=graphics]').count(),0);
 assert.equal(await page.getByLabel('Order checks eligible').inputValue(),'3');
 assert.ok(await button('Submit report').isDisabled());
 assert.match(await page.innerText('#surface'),/Dec 31, 2026, 5:00 PM Nassau time/);
 assert.match(await page.innerText('#surface'),/Submission opens on 31 Dec 2026/);
 await page.fill('[name=stock]','Reviewed inventory');
 await button('Save draft').click();
 await page.getByText('Draft saved.',{exact:true}).waitFor();
 assert.equal(writes[0].op,'save');
 await fits();
 data.today='2026-12-31';
 await go(december);
 assert.ok(await button('Submit report').isEnabled());
 await button('Submit report').click();
 await page.getByText('Report submitted for review.',{exact:true}).waitFor();
 assert.deepEqual(writes[1].fields,{stock:'Reviewed inventory'});
 assert.deepEqual(writes[1].evidence,{checks:{passed:2,eligible:3}});
 assert.equal(writes[1].op,'submit');
 await go(january);
 assert.equal(await button('Save draft').count(),0);
 data.today='2027-01-10';
 await go(weekly);
 assert.ok(await button('Submit report').isDisabled());
 data.today='2027-01-11';
 await go(weekly);
 assert.equal(await page.innerText('#title'),'Weekly report');
 assert.ok(await button('Submit report').isEnabled());
 data.today='2027-01-29';
 await go(january);
 assert.match(await page.innerText('#surface'),/1 Jan 2027 – 31 Jan 2027/);
 assert.match(await page.innerText('#surface'),/Jan 29, 2027, 5:00 PM Nassau time/);
 assert.match(await page.innerText('#surface'),/full calendar month/);
 assert.ok(await button('Submit report').isEnabled());
 await fits();
 await go(legacy);
 assert.ok(await button('Submit report').isDisabled());
 await page.getByText('Submission opens on 1 Feb 2027.').waitFor();
 data.today='2027-02-01';
 await go(legacy);
 assert.ok(await button('Submit report').isEnabled());
 await go();
 assert.equal(await page.locator('.record').filter({hasText:/^.*1 Feb 2027 – /s}).count(),2);
 await button('Quarterly scores').click();
 await page.getByText(/Both deadlines count/).waitFor();
 for(const report of [weekly,january])Object.assign(report,{
  state:'submitted',first_submitted_at:report.due_at,loss_cents:500,errors:1,reprints:1,urgent:true
 });
 data.manager=true;
 await go();
 const alerts=page.locator('.highlight');
 assert.match(await alerts.innerText(),/Weekly report/);
 assert.match(await alerts.innerText(),/Monthly report/);
 assert.equal(await page.locator('summary').filter({hasText:'B$5.00 reported'}).count(),2);
 assert.doesNotMatch(await page.innerText('#surface'),/B\$10\.00 reported/);
 assert.match(await page.locator('.record').first().innerText(),/Fictional operator · (Weekly|Monthly) report/);
 await fits();
 await page.setViewportSize({width:1240,height:850});
 await fits();
 // The monthly-only employee keeps the design form and a 5 p.m. deadline after the DST change.
 const april=row('monthly','2027-04-01','2027-04-30','2027-04-30','2027-04-30T21:00:00Z');
 april.lane='monthly';
 data.manager=false;
 data.today='2027-04-30';
 data.people[0].lane='monthly';
 reports.splice(0,reports.length,april);
 await go();
 assert.equal(await page.getByLabel('Schedule').count(),0);
 await button('Open').click();
 await page.locator('[name=graphics]').waitFor();
 assert.equal(await page.locator('[name=stock]').count(),0);
 assert.match(await page.innerText('#surface'),/Apr 30, 2027, 5:00 PM Nassau time/);
 assert.ok(await button('Submit report').isEnabled());
 assert.deepEqual(errors,[]);
 console.log('PASS monthly and weekly reports for one role, due-day submission, month-end weekend, Nassau dates, draft, queue evidence, review and overlapping periods.');
}finally{await browser.close();}
