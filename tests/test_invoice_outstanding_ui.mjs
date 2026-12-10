import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM,VirtualConsole} from 'jsdom';

const asset=name=>fs.readFileSync('production_history/static/'+name,'utf8');
const tick=()=>new Promise(r=>setTimeout(r,5));
async function until(f){for(let i=0;i<240;i++){if(f())return;await tick();}throw Error('Invoice filter UI did not settle');}
const json=(data,status=200)=>({ok:status===200,status,json:async()=>structuredClone(data)});
const fixture=(n,status,balance)=>({id:'f-'+n,number:String(n),customer:'Fictional Customer',title:'Practice invoice',status,is_test:false,
 invoice_date:'2026-11-25',due_date:'2026-12-15',total_cents:2200,balance_cents:balance,payment_state:balance===0?'paid':balance<2200?'part_paid':'unpaid'});
const current=[fixture(111,'issued',2200),fixture(112,'issued',800)];
const viewOnly=[...current,fixture(113,'issued',0),fixture(114,'draft',null)];
for(const role of ['admin','office']){
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
 const dom=new JSDOM(asset('invoices.html'),{url:'https://fixture.example.invalid/invoices',runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,d=w.document,el=id=>d.getElementById(id),calls=[],archiveCalls=[];
 let fail=false,empty=false,archive=false;
 w.CustomUShopVox={clear(){},mount(){},start(){},onlyArchive:()=>archive,append:async p=>archiveCalls.push(p)};
 w.fetch=async url=>{
  const parsed=new URL(url,w.location.href);const {pathname,searchParams}=parsed;
  if(pathname==='/api/session')return json({me:{role,permissions:{'invoices.view':true},email:'viewer@example.invalid'},crm_enabled:true});
  if(pathname==='/api/invoices/defaults')return json({terms:''});
  assert.equal(pathname,'/api/invoices');
  calls.push(Object.fromEntries(searchParams));
  if(fail)return json({error:'CONNECTION'},503);
  const filtered=searchParams.get('balance')==='outstanding';
  return json({data:filtered?(empty?[]:current):viewOnly,total:filtered?(empty?0:2):102,page:Number(searchParams.get('page'))});
 };
 try{
  w.eval(asset('invoices.js'));
  await until(()=>el('count').textContent==='102 documents · Page 1'&&!el('next').disabled);
  assert.equal(el('balance-filter').value,'all');
  el('next').click();await until(()=>el('count').textContent==='102 documents · Page 2');
  const beforeArchive=archiveCalls.length;
  if(role==='admin'){archive=true;el('document-source').value='shopvox';}
  const change=(id,value)=>{el(id).value=value;el(id).dispatchEvent(new w.Event('change',{bubbles:true}));};
  change('balance-filter','outstanding');
  await until(()=>el('count').textContent==='2 outstanding invoices · Page 1');
  assert.deepEqual(calls.at(-1),{q:'',page:'1',sort:'date',balance:'outstanding'});
  assert.equal(el('rows').rows.length,2);
  assert.match(el('rows').textContent,/BSD 8\.00 · Part paid/);
  assert.equal(el('next').disabled,true);
  assert.equal(el('document-source').disabled,true);
  assert.equal(el('outstanding-scope').hidden,false);
  assert.equal(el('outstanding-imported').hidden,role!=='admin');
  assert.equal(archiveCalls.length,beforeArchive);
  change('invoice-sort','number');
  await until(()=>calls.at(-1)?.sort==='number'&&!el('invoice-sort').disabled);
  el('search').value='Fictional Customer';
  el('search').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  await until(()=>calls.at(-1)?.q==='Fictional Customer'&&!el('search-button').disabled);
  assert.deepEqual(calls.at(-1),{q:'Fictional Customer',page:'1',sort:'number',balance:'outstanding'});
  fail=true;el('search-button').click();
  await until(()=>el('status').textContent.includes('not confirmed')&&!el('search-button').disabled);
  assert.equal(el('rows').rows.length,0);
  fail=false;empty=true;el('search-button').click();
  await until(()=>el('count').textContent==='0 outstanding invoices · Page 1'&&!el('balance-filter').disabled);
  assert.match(el('rows').textContent,/No outstanding invoices match your search/);
  change('balance-filter','all');
  await until(()=>el('outstanding-scope').hidden&&!el('balance-filter').disabled);
  assert.equal(el('document-source').disabled,false);
  assert.equal(archiveCalls.length,beforeArchive+1);
  if(role==='admin')assert.equal(el('document-source').value,'shopvox');
  else assert.ok(!('balance' in calls.at(-1)));
  assert.deepEqual(errors,[]);
 }finally{w.close();}
}
console.log('PASS outstanding UI: All default, Outstanding only, part-paid balance, page reset, search and sort, empty/error states, ordinary and archive scopes.');
