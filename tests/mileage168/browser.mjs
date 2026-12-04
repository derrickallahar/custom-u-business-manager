import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root='production_history/static/';
const html=fs.readFileSync(root+'mileage.html','utf8').replace(/<script[^>]*><\/script>/,'');
const js=fs.readFileSync(root+'mileage.js','utf8');const amt=3.11;
const dom=new JSDOM(html,{url:'https://fixture.test/hr/mileage/test',runScripts:'outside-only'});
const w=dom.window, d=w.document, $=id=>d.getElementById(id);
let opList=[],caseState='submitted',cash=false,printed='';
const claim={id:'fixture-claim',owner:'driver',revision:1},trip={trip:'2026-11-30',vehicle_name:'Fictional vehicle',purpose:'Synthetic business delivery',unit:'km',opening:1000,closing:1020,miles:12.4274,amount:amt,mpg:24,price:6,price_date:'2026-11-30',price_source:'Fixture'};
w.fetch=async (_url,o)=>{
 const p=JSON.parse(o.body);opList.push(p);
 const out={
 home:{admin:true,user_id:'receiver',vehicles:[],staff:[{id:'driver',name:'Fictional driver'}]},
 list:{claims:[{...claim,...trip,state:caseState}]},
 get:{claim:{...claim,state:caseState},trip,settlement:cash?{method:'cash',state:'pending'}:null,history:[]},
 review:{state:'approved'},cash:{method:'cash',state:'pending'}
 }[p.op];
 if(p.op==='review')caseState='approved';
 if(p.op==='cash')cash=true;
 return {ok:true,json:async()=>out};
};
w.print=()=>{assert.ok(d.body.classList.contains('voucher'));printed=$('voucher-lines').textContent;};
const wait=async target=>{for(let i=0;i<60;i++){if(target())return;await new Promise(r=>setTimeout(r,10));}throw Error('Expected UI state not reached.');};
w.eval(js);
await wait(()=>$('workflow').hidden===false);
assert.equal($('mode').textContent,'TEST · Fictional records only');
$('claims').querySelector('button').click();
await wait(()=>$('review').hidden===false);
assert.match($('opening-caption').textContent,/1000 km/);
assert.match($('closing-caption').textContent,/1020 km/);
assert.match($('opening').src,/\/opening\.jpg$/);
assert.equal($('approve').disabled,true);
$('opening').dispatchEvent(new w.Event('load'));
assert.equal($('approve').disabled,true);
$('closing').dispatchEvent(new w.Event('load'));
await wait(()=>$('approve').disabled===false);
for(const name of ['opening_verified','closing_verified'])$('review').elements[name].checked=true;
$('review').dispatchEvent(new w.SubmitEvent('submit',{cancelable:true,submitter:$('approve')}));
await wait(()=>$('settle').hidden===false);
assert.ok(opList.some(x=>x.op==='review'&&x.opening_verified&&x.closing_verified));
$('choose-cash').click();
await wait(()=>$('print-cash').hidden===false);
assert.equal($('cash-confirm').hidden,true);
$('print-cash').click();
assert.match(printed,/Fictional driver[\s\S]*B\$3\.11[\s\S]*Not for disbursement/);
assert.equal($('payroll').hidden,true);assert.equal(d.body.classList.contains('voucher'),false);
w.close();console.log('Passed UI fixture: labelled photo pairs, review follows both loads, cash voucher, TEST never offers payout.');
