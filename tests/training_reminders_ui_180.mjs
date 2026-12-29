import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import fs from 'node:fs';
const script=fs.readFileSync('production_history/static/training-reminders.js','utf8');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try {
 const p=await browser.newPage({viewport:{width:360,height:640}});
 let payload={user_id:'example',today:'2031-02-10',pending:[
   {id:'a',title:'Test <img onerror=alert()>',due:'2031-02-12'},{id:'b',title:'Test B',due:null}]};
 let requests=0;
 await p.route('**/*',r=>{
   if (r.request().url()==='https://example.invalid/api/training/reminders') {
     requests++;return r.fulfill({json:payload});
   }
   return r.fulfill({contentType:'text/html',body:'<section id="workspace"></section>'});
 });
 await p.goto('https://example.invalid/');
 await p.addScriptTag({content:script});
 const emit=(event,user_id='example')=>p.evaluate(([event,user_id])=>window.dispatchEvent(new CustomEvent(event,{detail:{user_id}})),[event,user_id]);
 const notice=p.locator('#cu-training-reminder');
 await emit('cu-team-status');
 await notice.waitFor();
 assert.match(await notice.innerText(),/2 outstanding · Due 12 Feb 2031/);
 assert.equal(await notice.locator('img').count(),0);
 assert.equal(await notice.getByText('Continue',{exact:false}).getAttribute('href'),'/hr/training/a');
 await emit('cu-team-status');assert.equal(requests,1);
 payload.pending[0].due='2031-02-09';
 await emit('cu-training-changed');
 await notice.getByText('1 overdue',{exact:false}).waitFor();
 payload.pending=[];
 await emit('cu-training-changed');
 await notice.waitFor({state:'detached'});
 await p.waitForTimeout(150);
 assert.equal(await notice.count(),0);
 payload.pending=[{id:'c',title:'C',due:'2031-02-10'}];
 await emit('cu-training-changed');await notice.waitFor();
 assert.match(await notice.innerText(),/Due today/);
 await emit('cu-team-clear');assert.equal(await notice.count(),0);
 await emit('cu-team-status','different');await p.waitForTimeout(150);assert.equal(await notice.count(),0);
 console.log('PASS mobile training reminder, due dates, course link, clear after completion, logout and session switch.');
}finally{await browser.close();}
