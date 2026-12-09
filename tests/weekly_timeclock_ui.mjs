// Render the actual HR screen with the sanitized responses from the local SQL/API suite.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM,VirtualConsole} from 'jsdom';

const fixture=JSON.parse(fs.readFileSync(process.env.WEEKLY_TEST_FIXTURE,'utf8'));
const content=name=>fs.readFileSync('production_history/static/'+name,'utf8');
for(const [role,state] of Object.entries(fixture)){
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',err=>errors.push(err));
 const dom=new JSDOM(content('hr.html'),{url:'https://weekly-fixture.example.invalid/hr',runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,d=w.document,e=id=>d.getElementById(id),isAdmin=role==='admin';
 try {
  w.fetch=async(url,options={})=>{
    assert.ok(!options.body,'The weekly report or filter attempted a write');
    const payload=url==='/api/session'?{me:{user_id:state.user_id,email:role+'@example.invalid',role:isAdmin?'admin':'office'},crm_enabled:true}:state;
    return {ok:true,status:200,json:async()=>structuredClone(payload)};
  };
  w.eval(content('hr.js'));
  for(let i=0;i<30&&e('workspace').hidden;i++)await new Promise(r=>setTimeout(r,5));
  assert.equal(e('workspace').hidden,false);
  const table=e('weekly-attendance');
  const values=()=>[...table.querySelectorAll('tbody tr')].map(tr=>[...tr.cells].map(td=>td.textContent));
  assert.match(table.innerHTML,/Late minutes/);
  assert.equal(table.querySelectorAll('input,textarea,select,button').length,0);
  assert.equal(e('manual-shift').hidden,!isAdmin);
  if(isAdmin){
   assert.equal(values().length,2);
   const link=table.querySelector('a[href="#manual-shift"]');
   assert.ok(link);link.click();assert.equal(e('manual-shift').open,true);
   assert.ok(table.querySelector('a[href="#time-records"]'));
   e('person-filter').value=fixture.alice.user_id;e('person-filter').dispatchEvent(new w.Event('change'));
   assert.equal(values().length,1);
   assert.equal(values()[0][3],'25');
  }else{
   assert.equal(values().length,1);
   assert.equal(values()[0][2],role==='alice'?'25':'9');
   assert.equal(table.querySelectorAll('a').length,0);
  }
  assert.deepEqual(errors,[]);
 }finally{w.close();}
}
console.log('PASS weekly UI: read-only table, own report only, administrator filter and Time Records shortcuts, and late minutes.');
