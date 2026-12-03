import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {JSDOM} from 'jsdom';

const read=f=>fs.readFileSync('production_history/static/'+f,'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const employee='16300000-0000-4000-8000-000000000020',disabled='16300000-0000-4000-8000-000000000021';
const alex={id:employee,name:'Alex Example',employee_status:'former',ended_on:'2026-10-20'};
const old={id:disabled,name:'Fictional Previous Staff',employee_status:'inactive_account'};
const active={id:'16300000-0000-4000-8000-000000000022',name:'Fictional Current Staff',employee_status:'staff'};
const dom=(file,path)=>new JSDOM(read(file),{url:'https://payroll.example.invalid'+path,runScripts:'outside-only'});
for(const admin of [true,false]){
 const ui=dom('team.html','/team#employees'),w=ui.window,$=id=>w.document.getElementById(id);
 Object.defineProperty(w.crypto,'randomUUID',{value:randomUUID});
 let rows=[old],peopleQueries=0,writes=[];
 w.fetch=async (path,opt)=>{
  if(path==='/api/session')return response({me:{role:admin?'admin':'office',email:'tester@example.invalid'},payroll_enabled:true});
  if(path==='/api/team?op=status')return response({admin,manager:true,user_id:active.id});
  if(path==='/api/team?op=directory')return response({people:[]});
  if(path==='/api/payroll/action'){
   const p=JSON.parse(opt.body);
   if(p.op==='former_list'){peopleQueries++;return response({people:rows});}
   if(p.op==='former_save'){writes.push(p);rows=[old,alex];return response({data:alex});}
  }
  throw Error(path);
 };
 w.eval(read('team.js'));await tick();
 assert.equal($('former-employees').hidden,!admin);
 assert.equal(peopleQueries,admin?1:0);
 if(admin){
  assert.match($('former-list').textContent,/Existing staff account.*Sign-in inactive/);
  assert.ok([...$('former-list').querySelectorAll('a')].some(a=>a.href.endsWith('?employee='+disabled)));
  $('former-add').open=true;
  const form=$('former-form');form.elements.employee_name.value=alex.name;form.elements.ended_on.value=alex.ended_on;
  form.querySelector('button').click();form.querySelector('button').click();await tick();
  assert.equal(writes.length,1);
  assert.deepEqual(Object.fromEntries(Object.entries(writes[0]).filter(([key])=>key!=='request_id')),{op:'former_save',employee_name:alex.name,ended_on:alex.ended_on});
  assert.match($('former-status').textContent,/No invitation was sent/);
  assert.match($('former-list').textContent,/Former employee · Payroll only/);
  assert.ok([...$('former-list').querySelectorAll('a')].some(a=>a.href.endsWith('?new_for='+employee)));
 }
 ui.window.close();
}
{
 const ui=dom('payroll.html','/hr/payroll?new_for='+employee),w=ui.window,$=s=>w.document.querySelector(s);
 const sample=JSON.parse(fs.readFileSync('/tmp/payroll158/example.json'));
 let requested=[];
 w.fetch=async(path,opt)=>{
  if(path==='/api/session')return response({me:{role:'admin',email:'tester@example.invalid'},payroll_enabled:true});
  const p=JSON.parse(opt.body);requested.push(p);
  if(p.op==='home')return response({admin:true,payroll:true,manage_profiles:true,people:[active,alex,old],grants:[],openings:[],runs:[]});
  if(p.op==='prefill')return response({...sample.pre,data:{...sample.pre.data,employee_name:alex.name,base_pay:1250,base_rate:1250}});
  if(p.op==='preview')return response(sample.calc);
  throw Error(p.op);
 };
 w.eval(read('payroll.js'));await tick();
 assert.equal($('#employee').value,employee);assert.match($('#employee').selectedOptions[0].textContent,/Alex Example · Former/);
 assert.equal($('#pay-month').value,'2026-10');assert.equal($('#pay-month').max,'2026-10');
 assert.match($('#salary-display').textContent,/1,250/);
 assert.ok(requested.some(p=>p.op==='prefill'&&p.employee_id===employee&&p.period_end==='2026-10-31'));
 $('[data-tab="access"]').click();await tick();
 assert.deepEqual([...$('#access-user').options].map(o=>o.value),[active.id]);
 ui.window.close();
}
console.log('PASS former employee browser: admin-only team controls, idempotent click, pay profile links, earlier month, former people omitted from access grants.');
