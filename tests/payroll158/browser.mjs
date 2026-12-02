import assert from 'node:assert/strict';
import fs from 'node:fs';import http from 'node:http';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright');
const binary=require(process.env.CUSTOMU_TEST_CHROMIUM_MODULE);
const example=JSON.parse(fs.readFileSync('/tmp/payroll158/example.json'));
const html=fs.readFileSync('production_history/static/payroll.html','utf8').replace('<p id="status"','<p class="notice">STAGING PREVIEW · Fictional employee · Production payroll unchanged</p><p id="status"');
const script=fs.readFileSync('production_history/static/payroll.js','utf8'),eid='14900000-0000-4000-8000-000000000011';
let submitted=null,data=null,calls=[],savedName=null;
const server=http.createServer(async(req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 const send=(type,data,status=200)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(type==='application/json'?JSON.stringify(data):data);};
 if(path==='/hr/payroll')return send('text/html',html);
 if(path==='/payroll.js')return send('text/javascript',script);
 if(path==='/workspace-assets/brand/custom-u-logo.png')return send('image/png',fs.readFileSync('production_history/static/brand/custom-u-logo.png'));
 if(path==='/api/session')return send('application/json',{me:{email:'reviewer@example.invalid'},payroll_enabled:true});
 if(path==='/api/payroll/action'){
  let body='';for await(const b of req)body+=b;const p=JSON.parse(body);calls.push(p);
  if(p.op==='pay_profile')return send('application/json',{profile:savedName?{employee_name:savedName,version:1}:null,employee_name:example.pre.data.employee_name,rates:[],history:[],nib_categories:[]});
  if(p.op==='pay_profile_save'){assert.ok(!('staff_id' in p));savedName=p.employee_name;return send('application/json',{data:{employee_name:savedName}});}
  if(p.op==='home')return send('application/json',{payroll:true,admin:false,manage_profiles:true,people:[{name:'Alex Example (fictional)',id:eid}],runs:[]});
  if(p.op==='prefill'){const pre=structuredClone(example.pre);delete pre.data.attendance;delete pre.data.lieu_minutes;pre.data.deductions=[];pre.data.commission_amount=0;return send('application/json',pre);}
  if(p.op==='preview'){
   data=p.data;const actual=data.attendance.hours_worked,requested=data.manual_lieu_minutes??0,lieu=actual==null?0:Math.min(requested/60,Math.max(0,160-actual));
   const remaining=actual==null?null:Math.max(0,160-actual-lieu),unpaid=remaining??0,amount=unpaid*10;
   const gross=1600+data.commission_amount-amount,other=data.deductions.reduce((n,l)=>n+(l.amount??0),0),nib=Math.round(gross*4.65)/100;
   const monthlyPaid=actual==null?null:160-remaining;
   const calc={...example.calc,earned_base:monthlyPaid===null?null:monthlyPaid*10,base_paid_hours:monthlyPaid,gross,commission:data.commission_amount,other_deductions:other,employee_nib:nib,net:gross-nib-other,total_deductions:nib+other,
    time_coverage:{...example.calc.time_coverage,approved_lieu_minutes:0,source:data.manual_lieu_minutes==null?'hr_auto':'manual_approved',manual_lieu_minutes:data.manual_lieu_minutes,applied_lieu_minutes:lieu*60,lieu_hours:lieu,remaining_hours:remaining,monthly_paid_hours:monthlyPaid,unused_lieu_minutes:actual==null?null:requested-lieu*60,excess_regular_hours:actual==null?null:Math.max(0,actual-160),worked_plus_lieu:actual==null?null:actual+lieu,unpaid_hours:unpaid,unpaid_adjustment:amount}};
   return send('application/json',calc);
  }
  if(p.op==='save'){submitted=p.data;return send('application/json',{data:{id:p.id}});}
  if(p.op==='run')return send('application/json',{run:{id:p.id,data:submitted,status:'draft',employee_id:eid,period_start:'2026-11-01',period_end:'2026-11-30',calculation:example.calc,salary_snapshot:example.pre.salary},history:[]});
 }
 return send('text/plain','',404);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const b=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
try{
 const page=await b.newPage({viewport:{width:1160,height:950}});
 const errs=[];page.on('pageerror',e=>errs.push(e.message));
 await page.clock.setFixedTime(new Date('2026-11-25T15:00:00Z'));
 await page.goto(`http://127.0.0.1:${server.address().port}/hr/payroll`);
 await page.getByRole('button',{name:'Employee pay profiles'}).click();
 await page.locator('#profile-employee-name').waitFor();
 await page.locator('#profile-employee-name').fill('Alex Payroll Example');
 assert.equal(await page.locator('#profile-staff-id').count(),0);
 await page.getByRole('button',{name:'Save pay profile'}).click();
 await page.getByText('HR pay profile saved.',{exact:false}).waitFor();
 assert.equal(savedName,'Alex Payroll Example');
 await page.getByRole('button',{name:'Pay runs'}).click();
 await page.locator('#new').click();
 assert.match(await page.locator('#salary-display').textContent(),/1,600/);
 const monthHours=page.getByLabel('Hours worked this month');
 assert.equal(await monthHours.inputValue(),'');
 await monthHours.fill('40');
 await page.waitForFunction(()=>document.querySelector('#earned-base-amount').textContent==='B$ 400.00');
 assert.match(await page.locator('#monthly-hours-summary').textContent(),/40 h base hours paid/);
 if(process.argv[2])await page.screenshot({path:process.argv[2]+'/Custom-U-Forty-Hours-Preview.png',fullPage:true});
 await monthHours.fill('158');
 await page.getByRole('link',{name:'Add approved time in lieu'}).click();
 await page.getByLabel('Approved lieu hours to use').fill('4');
 await page.waitForFunction(()=>document.querySelector('#lieu-credited').textContent==='160 h');
 assert.equal(await page.locator('#lieu-worked').textContent(),'158 h');
 assert.equal(await page.locator('#lieu-applied').textContent(),'2 h');
 assert.equal(await page.locator('#lieu-unused').textContent(),'2 h');
 if(process.argv[2])await page.screenshot({path:process.argv[2]+'/Custom-U-Lieu-Overage-Preview.png',fullPage:true});
 await page.getByRole('button',{name:'Use automatic HR hours'}).click();
 await page.getByRole('tab',{name:'Pay details'}).click();
 assert.equal(await monthHours.inputValue(),'158');
 await page.getByLabel('Hours worked this month').fill('152');
 await page.getByLabel('Days absent').fill('1');
 await page.getByLabel('Approved commission (B$)').fill('20');
 await page.locator('#leave-section summary').click();
 const un=page.locator('[data-leave="unpaid"]');
 await un.locator('select').selectOption('personal');await un.locator('input').fill('1');
 await page.getByRole('tab',{name:'Time in Lieu'}).click();
 await page.waitForFunction(()=>document.querySelector('#lieu-credited').textContent==='152 h');
 assert.equal(await page.locator('#lieu-available').textContent(),'0 h');
 await page.getByLabel('Approved lieu hours to use').fill('4');
 await page.waitForFunction(()=>document.querySelector('#lieu-credited').textContent==='156 h');
 assert.equal(await page.locator('#lieu-applied').textContent(),'4 h');
 assert.equal(await page.locator('#lieu-remaining').textContent(),'4 h');
 await page.getByRole('button',{name:'Use automatic HR hours'}).click();
 await page.waitForFunction(()=>document.querySelector('#lieu-credited').textContent==='152 h');
 await page.getByLabel('Approved lieu hours to use').fill('4');
 await page.waitForFunction(()=>document.querySelector('#lieu-credited').textContent==='156 h');
 if(process.argv[2])await page.screenshot({path:process.argv[2]+'/Custom-U-Time-in-Lieu-Preview.png',fullPage:true});
 await page.getByRole('tab',{name:'Time in Lieu'}).press('ArrowLeft');
 assert.equal(await page.getByRole('tab',{name:'Deductions'}).getAttribute('aria-selected'),'true');
 assert.equal(await page.locator('#unpaid-amount').textContent(),'− B$ 40.00');
 assert.match(await page.locator('#unpaid-math').textContent(),/4 h.*160/);
 assert.equal(await page.locator('#deduction-base-after').textContent(),'B$ 1,560.00');
 await page.getByRole('button',{name:'Add deduction',exact:true}).click();
 await page.getByLabel('Amount (B$)',{exact:true}).filter({visible:true}).fill('15');
 // The update is visible without waiting for the debounced server request.
 assert.equal(await page.locator('#deduction-base-after').textContent(),'B$ 1,545.00');
 assert.equal(await page.locator('#deduction-net').textContent(),'B$ 1,491.53');
 assert.equal(await page.getByLabel('Description (optional)').filter({visible:true}).inputValue(),'');
 if(process.argv[2])await page.screenshot({path:process.argv[2]+'/Custom-U-Payroll-Deductions-Preview.png',fullPage:true});
 await page.getByRole('tab',{name:'Pay details'}).click();
 assert.equal(await page.getByLabel('Hours worked this month').inputValue(),'152');
 assert.match(await page.locator('#employee-nib-rate').textContent(),/4.65%/);
 assert.match(await page.locator('#employer-nib-rate').textContent(),/6.65%/);
 await page.getByRole('button',{name:'Save draft'}).click();
 await page.getByText('Draft saved.',{exact:true}).waitFor();
 assert.deepEqual(submitted.attendance,{hours_worked:152,days_absent:1,leave:[{category:'personal',days:1}]});
 assert.equal(submitted.manual_lieu_minutes,240);
 await page.getByRole('tab',{name:'Time in Lieu'}).click();
 assert.equal(await page.getByLabel('Approved lieu hours to use').inputValue(),'4');
 assert.deepEqual(submitted.deductions,[{name:'',amount:15}]);
 assert.equal(calls.filter(x=>x.op==='save').length,1);assert.deepEqual(errs,[]);
 console.log('PASS browser 158: 40 hours results in B$400 base, actual remains unchanged, capped lieu extra visible, entry and deduction persist.');
}finally{await b.close();server.close();}
