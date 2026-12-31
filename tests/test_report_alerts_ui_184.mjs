import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import fs from 'node:fs';
const script=fs.readFileSync('production_history/static/report_reminders.js','utf8');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try {
 const p=await browser.newPage({viewport:{width:360,height:640}});
 p.setDefaultTimeout(3000);
 const pending={id:'fictional',lane:'weekly',due_at:'2027-03-01T15:00:00Z',event:'soon'};
 const payload={enrolled:true,user_id:'example',pending:[pending]};
 let requests=0;
 await p.route('**/*',r=>{
   if (r.request().url()==='https://example.invalid/api/hr/report-alerts') {
     requests++;return r.fulfill({json:payload});
   }
   return r.fulfill({contentType:'text/html',body:'<section id="workspace"></section>'});
 });
 await p.goto('https://example.invalid/');
 await p.addScriptTag({content:script});
 const emit=(event,user_id='example')=>p.evaluate(([event,user_id])=>window.dispatchEvent(new CustomEvent(event,{detail:{user_id}})),[event,user_id]);
 const notice=p.locator('#cu-report-reminder');
 await emit('cu-team-status');
 await notice.waitFor();
 const shortcuts=p.locator('#cu-kpi-link');
 await shortcuts.waitFor();
 assert.equal(await shortcuts.locator('a').last().getAttribute('href'),'/hr/reports?view=quarterly');
 assert.match(await shortcuts.innerText(),/Role KPIs 85 points · Training 10 · Reports 5/);
 assert.match(await notice.innerText(),/Weekly report · Due soon · Mar 1.*10:00 AM Nassau/);
 assert.equal(await notice.locator('a').getAttribute('href'),'/hr/reports?id=fictional');
 await emit('cu-team-status');assert.equal(requests,1);
 for(const [event,title] of [['late','Overdue'],['review','Ready for review'],['returned','Correction requested'],['urgent','Urgent flag'],['escalation','Staff report overdue']]){
  pending.event=event;await emit('cu-reports-changed');
  await notice.getByText(title,{exact:false}).waitFor();
 }
 payload.pending=[];
 await emit('cu-reports-changed');await notice.waitFor({state:'detached'});
 await p.waitForTimeout(100);
 assert.equal(await notice.count(),0);
 payload.pending=[
  {...pending,event:'today',lane:'weekly',due_at:'2027-05-31T14:00:00Z'},
  {...pending,id:'monthly-sample',event:'today',lane:'monthly',due_at:'2027-05-31T21:00:00Z'}
 ];
 await emit('cu-reports-changed');await notice.waitFor();
 const links=notice.locator('a');
 assert.equal(await links.count(),2);
 assert.match(await links.first().innerText(),/Weekly report · Due today · May 31.*10:00 AM Nassau/);
 assert.match(await links.last().innerText(),/Monthly report · Due today · May 31.*5:00 PM Nassau/);
 assert.equal(await links.last().getAttribute('href'),'/hr/reports?id=monthly-sample');
 payload.pending.shift();
 await emit('cu-reports-changed');
 await notice.getByText(/Weekly report/).waitFor({state:'detached'});
 assert.equal(await links.count(),1);
 assert.equal(await links.first().getAttribute('href'),'/hr/reports?id=monthly-sample');
 await emit('cu-team-clear');assert.equal(await notice.count(),0);assert.equal(await shortcuts.count(),0);
 payload.enrolled=false;
 await emit('cu-team-status');await notice.waitFor();
 assert.equal(await shortcuts.count(),0);
 await emit('cu-team-status','different');await p.waitForTimeout(100);assert.equal(await notice.count(),0);
 console.log('PASS mobile report alerts, due dates, flagged reports, submission, correction, review, logout and account changes.');
}finally{await browser.close();}
