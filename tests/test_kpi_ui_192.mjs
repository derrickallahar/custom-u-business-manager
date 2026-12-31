// Offline fixtures exercise the annual changeover, access modes and grade display.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const source=ext=>readFileSync('production_history/static/staff_reports.'+ext,'utf8');
const endpoint='/api/hr/reports',url='https://testing.invalid/hr/reports';
const measures=[
 ['cash_balance','Daily cash balance'],
 ['terminal_settlement','Daily card terminal settlement'],
 ['weekly_reconciliation','Weekly invoice and expense reconciliation']
].map(([key,label])=>({key,label,weight:5,target:100}));
const reportDefs={weekly:{fields:[],measures:[]},monthly:{fields:[],measures:[]}};
const finance={weekly:{fields:[{key:'financial_checks',label:'Financial checks',required:true}],measures}};
const training={due:3,on_time:1,late:1,missed:1,pending:2,points:3.33,items:[
 {title:'Onboarding <mark>A</mark>',due_date:'2027-01-08',completed_at:'2027-01-09T04:59:59Z',status:'On time'},
 {title:'Quality',due_date:'2027-01-09',completed_at:'2027-01-10T05:00:00Z',status:'Late'},
 {title:'Safety',due_date:'2027-01-10',status:'Missed'},
 {title:'Inventory',due_date:'2027-02-17',status:'Pending'},
 {title:'Workflow',due_date:'2027-02-18',completed_at:'2027-01-20T19:00:00Z',status:'Completed early'}
]};
const empty={due:0,on_time:0,late:0,missed:0,pending:0,points:null,items:[]};
async function exercise(manager){
 const employee_id=randomUUID(),other=randomUUID();
 const make=(starts,ends,submit_from,cadence='monthly')=>({
  id:randomUUID(),employee_id,starts,ends,submit_from,cadence,lane:'weekly',state:'draft',
  version:1,fields:{},evidence:{},entries:[],metrics:{groups:[]},due_at:submit_from+'T22:00:00Z',
  status:'Missed',credit:0,deadline_quarter:starts<'2027'?'2026 Q4':'2027 Q1'
 });
 const month=make('2027-01-01','2027-01-31','2027-01-29'),week=make('2027-01-04','2027-01-10','2027-01-11','weekly');
 const earlier=make('2026-12-01','2026-12-31','2026-12-31');
 const score={employee_id,quarter:'2027 Q1',report_points:0,role_score:90,role_points:76.5,role_max:85,
  due:2,on_time:0,late:0,missed:2,pending_review:0,training,measures:[],total:79.83,provisional:true};
 const data={manager,today:'2027-02-05',definitions:reportDefs,reports:[month,week,earlier],
  people:[{employee_id,label:'Sample admin assistant',lane:'weekly'}],undated:[{employee_id,title:'Optional <img src=x>'}],
  scores:[score,{...score,quarter:'2026 Q4',training:undefined,total:85.5}]};
 if(manager){
  data.people.push({employee_id:other,label:'Sample operator',lane:'monthly'});
  data.scores.push({...score,employee_id:other,training:empty,report_points:null,due:0,missed:0,role_max:100,role_points:90,total:90});
  month.state='submitted';month.evidence=Object.fromEntries(measures.map(m=>[m.key,{passed:1,eligible:1}]));
 }
 const errors=[],writes=[];
 const page=await browser.newPage({viewport:{width:manager?1260:360,height:830},timezoneId:'Asia/Tokyo'});
 await page.context().setOffline(true);page.setDefaultTimeout(4000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/hr/reports')return route.fulfill({contentType:'text/html',body:source('html')});
  if(path==='/staff-reports.js')return route.fulfill({contentType:'text/javascript',body:source('js')});
  if(path===endpoint&&req.method()==='GET')return route.fulfill({json:data});
  if(path===endpoint&&req.method()==='POST'){
   writes.push(req.postDataJSON());return route.fulfill({json:{ok:true}});
  }
  const row=data.reports.find(r=>endpoint+'/'+r.id===path);
  if(row)return route.fulfill({json:{report:{...row,training:row===earlier?undefined:row===week?empty:training},today:data.today,
   definitions:row===earlier?reportDefs:finance,history:[]}});
  errors.push(path);return route.abort();
 });
 const go=async row=>{
  await page.goto(url+(row?'?id='+row.id:''));
  await page.locator(row?'a[download]':'.reminder').waitFor();
 };
 const button=name=>page.getByRole('button',{name,exact:true});
 const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const contains=async value=>assert.ok((await page.innerText('#surface')).includes(value),value);
 await go();await contains('Role KPIs 85 points');await contains('settle all required card terminals');
 await button('Quarterly scores').click();await contains('76.50 / 85');await contains('3.33 / 10');await contains('0.00 / 5');
 await page.locator('summary').filter({hasText:'Training · 1 on time'}).click();
 await contains('Jan 8, 2027, 11:59 PM');await contains('Completed early');await contains('Due 17 Feb 2027');
 await page.locator('summary').filter({hasText:'Reports · 0 on time · 0 late · 2 missed'}).click();
 await contains('0 / 1 credit');
 await page.locator('summary').filter({hasText:'Training without a deadline'}).click();
 await contains('Optional <img src=x>');assert.equal(await page.locator('img,mark').count(),0);await fits();
 if(manager){
  await page.getByLabel('Employee').selectOption(other);
  await contains('90.00 / 100');await contains('No training deadlines this quarter');
  assert.doesNotMatch(await page.innerText('#surface'),/Optional <img/);
  assert.equal(await page.locator('h2').filter({hasText:'Sample admin assistant'}).count(),0);
  await button('Reports').click();assert.doesNotMatch(await page.innerText('#surface'),/settle all required/);
 }else{
  await page.getByRole('combobox',{name:'Quarter'}).selectOption('2026 Q4');
  await contains('Role KPIs carry 95 points');
 }
 await go(earlier);assert.equal(await page.locator('[name=financial_checks]').count(),0);
 assert.equal(await page.locator('.measure').count(),0);
 await go(month);await contains('Quarterly scores count each deadline once');
 assert.equal(await page.locator('.measure').count(),3);await fits();
 const eligible=i=>page.getByLabel(measures[i].label+' eligible',{exact:true});
 assert.equal(await eligible(0).getAttribute('max'),'31');
 assert.equal(await eligible(2).getAttribute('max'),'5');
 if(manager){
  await button('Acknowledge report').click();await page.getByText('Report acknowledged.',{exact:true}).waitFor();
  assert.deepEqual(writes[0].evidence,month.evidence);
 }else{
  await go(week);await contains('No training deadlines in this period');
  assert.equal(await eligible(2).getAttribute('max'),'1');
  assert.equal(await eligible(1).getAttribute('max'),'7');
  await page.fill('[name=financial_checks]','Balanced and logged.');
  for(const [i,m] of measures.entries()){
   await eligible(i).fill(i===2?'2':'5');await page.getByLabel(m.label+' successes',{exact:true}).fill('1');
  }
  await button('Submit report').click();await contains('from 0 to 1.');assert.equal(writes.length,0);
  await eligible(2).fill('1');await button('Submit report').click();
  await page.getByText('Report submitted for review.',{exact:true}).waitFor();
  assert.deepEqual(Object.keys(writes[0].evidence),measures.map(m=>m.key));assert.ok(!('training' in writes[0]));
 }
 assert.deepEqual(errors,[]);await page.close();
}
try{
 await exercise(false);await exercise(true);
 console.log('PASS employee and manager KPIs, December compatibility, deadline breakdowns, finance limits and mobile layout.');
}finally{await browser.close();}
