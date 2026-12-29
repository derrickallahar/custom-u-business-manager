// Offline browser regression. Synthetic inventory, staff permissions and HTTP responses.
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const site='https://inventory.example.invalid';
const source=file=>readFileSync('production_history/static/'+file);
const scripts={'/inventory.js':'inventory.js','/stock-catalogue.js':'stock_catalogue.js',
 '/barcode-input.js':'barcode-input.js','/colour-wheel.js':'colour-wheel.js','/stock-colours.js':'stock-colours.js'};
const base={id:randomUUID(),barcode:'CU-S-00190000',active:true,quantity:null,is_test:false,uncounted:true,
 version:0,aliases:[],product_id:randomUUID(),data:{name:'Sample travel cup',variant:'16 oz',kind:'item',
 unit:'each',location:'Tray A',reorder_level:'1',notes:''}};
const cards=new Map([[base.id,base]]),groups=new Map(),results=new Map();
const calls=[],prints=[],errors=[];
let full=true,role='office',drop=true,accept=true;
function save(body){
 const saved=results.get(body.request_id);
 if(saved)return {...saved,existing:true};
 const original=cards.get(body.source_id),template=original?.data||body.template;
 const info=groups.get(body.source_id)||{base_variant:body.base_variant,source_id:body.source_id,items:[]};
 const created_ids=[];
 for(const row of body.rows){
  const id=randomUUID(),is_test=body.mode==='test';
  const barcode=(is_test?'CU-T-':'CU-S-')+String(190000+cards.size).padStart(8,'0');
  const variant=[body.base_variant,row.colour].filter(Boolean).join(' - ');
  const data={...template,variant,location:row.location};
  const quantity=Number(row.quantity).toFixed(3);
  cards.set(id,{id,barcode,is_test,quantity,active:true,version:1,uncounted:false,aliases:[],data});
  info.items.push({id,barcode,colour:row.colour,quantity,active:true,variant,
   name:data.name,unit:data.unit,location:data.location});
  created_ids.push(id);groups.set(id,info);
 }
 if(original)groups.set(original.id,info);
 const response={data:info,created_ids,existing:false};
 results.set(body.request_id,response);
 return response;
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
 const page=await browser.newPage({viewport:{width:1220,height:850}});
 await page.context().setOffline(true);
 page.setDefaultTimeout(4500);
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>accept?d.accept():d.dismiss());
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  const fail=()=>{errors.push(req.method()+' '+path);return route.abort();};
  if(url.origin!==site)return fail();
  if(req.method()==='POST'){
   const body=req.postDataJSON();
   if(path==='/api/inventory/labels.pdf'){
    prints.push(body);return route.fulfill({contentType:'application/pdf',body:'%PDF-1.4 fixture'});
   }
   if(path!=='/api/inventory/colours')return fail();
   calls.push(body);
   const reply=save(body);
   if(drop){drop=false;return route.abort();}
   return route.fulfill({json:reply});
  }
  if(req.method()!=='GET')return fail();
  if(scripts[path])return route.fulfill({body:source(scripts[path]),contentType:'text/javascript'});
  if(path==='/workspace.css')return route.fulfill({body:source('workspace.css'),contentType:'text/css'});
  if(path.startsWith('/inventory/'))return route.fulfill({contentType:'text/html',
   body:source('inventory.html').toString().replace('</head>','<link rel="stylesheet" href="/workspace.css"></head>')});
  if(path==='/api/session')return route.fulfill({json:{me:{role,user_id:'fixture',email:'staff@example.invalid',
   permissions:{'inventory.view':true,'inventory.receive':true,'inventory.issue':full,'products.view':true}}}});
  const id=path.split('/').at(-1),card=cards.get(id);
  if(path==='/api/inventory/'+id&&card){
   if(url.searchParams.get('mode')!==(card.is_test?'test':'live'))return fail();
   return route.fulfill({json:{data:card,total:0,history:[],colours:groups.get(id)??null}});
  }
  return fail();
 });
 const el=id=>page.locator('#'+id),dlg=el('colour-dialog'),summary=el('colour-summary');
 const rows=page.locator('.colour-row'),field=(n,key)=>rows.nth(n).locator('[data-field='+key+']');
 const submit=()=>el('colour-save').click();
 const open=async(id,mode='live')=>{
  await page.goto(site+'/inventory/'+id+'?mode='+mode);
  await el(id==='new'?'item-form':'summary').waitFor();
  await page.waitForFunction(()=>!document.getElementById('logout').disabled);
 };
 const visibleFit=async node=>assert(await node.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&
  n.getBoundingClientRect().right<=window.innerWidth+1));
 const row=async(n,colour,quantity,location)=>{
  await field(n,'colour').fill(colour);await field(n,'quantity').fill(quantity);
  await field(n,'location').fill(location);
 };
 const rejectSave=async()=>{
  const before=calls.length;
  if(await el('colour-save').isEnabled())await submit();
  assert.equal(calls.length,before);assert(await dlg.isVisible());
 };
 await open(base.id);
 assert.equal(await el('stock').innerText(),'Uncounted');
 await el('add-colours').click();await dlg.waitFor();
 assert.equal(await rows.count(),1);
 await el('colour-style').fill('Tall');
 await row(0,'Cobalt','6','Shelf A');
 await el('colour-add-row').click();
 await row(1,' COBALT ','5','Shelf B');await rejectSave();
 await row(1,'Amber','0.5','Shelf B');await rejectSave();
 await row(1,'Amber','0','Shelf B');
 await el('colour-add-row').click();await row(2,'Fern','8','Shelf C');
 await el('colour-add-row').click();await rows.last().locator('.colour-remove').click();
 assert.equal(await rows.count(),3);
 assert.match(await el('colour-total').innerText(),/\b14\b/);
 accept=false;await submit();accept=true;
 assert.equal(calls.length,0);assert(await dlg.isVisible());
 // Simulate a committed transaction with a lost response. Retry must be exact.
 await submit();await el('colour-save').filter({hasText:/retry/i}).waitFor();
 assert(await field(0,'quantity').isDisabled());
 const first=calls[0];
 assert.equal(first.mode,'live');assert.equal(first.source_id,base.id);
 assert.equal(first.version,0);assert.equal(first.base_variant,'16 oz - Tall');
 assert.equal(first.template,null);assert.equal(first.confirm,true);
 assert.match(first.request_id,/^[a-f0-9-]{36}$/);
 assert.deepEqual(first.rows,[
  {colour:'Cobalt',quantity:'6',location:'Shelf A'},
  {colour:'Amber',quantity:'0',location:'Shelf B'},
  {colour:'Fern',quantity:'8',location:'Shelf C'}]);
 await page.reload();await dlg.waitFor();
 await el('colour-save').filter({hasText:/retry/i}).waitFor();
 assert.equal(await field(2,'quantity').inputValue(),'8');
 assert(await field(2,'quantity').isDisabled());
 await submit();await page.waitForURL('**/inventory/'+results.get(first.request_id).created_ids[0]+'?mode=live*');
 await summary.waitFor();
 assert.equal(calls.length,2);assert.deepEqual(calls[1],first);
 assert.equal(results.size,1);
 const info=groups.get(base.id);
 assert.equal(new URL(page.url()).pathname,'/inventory/'+info.items[0].id);
 assert.equal(new URL(page.url()).searchParams.get('mode'),'live');
 assert.equal(await el('stock').innerText(),'6 each');
 assert.doesNotMatch(await el('movement-help').innerText(),/already listed by colour/);
 assert.match(await el('colour-summary-total').innerText(),/\b14\b/);
 for(const item of info.items){
  assert((await summary.innerText()).includes(item.barcode));
  assert((await summary.innerText()).includes(item.colour));
 }
 const download=page.waitForEvent('download');
 await el('colour-print').click();await download;
 assert.equal(prints[0].mode,'live');
 assert.deepEqual(prints[0].ids.slice().sort(),info.items.map(i=>i.id).sort());
 await summary.locator('a[href*="'+info.items[1].id+'"]').first().click();
 await el('summary').waitFor();
 assert.equal(await el('stock').innerText(),'0 each');
 assert.match(await el('item-variant').innerText(),/16 oz - Tall - Amber/);
 await el('add-colours').click();await dlg.waitFor();
 assert(!await el('colour-style').isVisible());
 await row(0,'cobalt','4','Tray B');await rejectSave();await el('colour-cancel').click();
 await open(base.id);
 assert.equal(await el('stock').innerText(),'Uncounted');
 assert.match(await el('first-help').innerText(),/already listed by colour/);
 assert.equal(calls.length,2);
 console.log('PASS full-access colour entry, duplicate and fractional checks, cancellation, lost response, totals, zero balance and labels');
 // An ordinary manual item should not post a second, uncoloured parent.
 await page.setViewportSize({width:360,height:760});
 role='admin';await open('new','test');
 await el('name').fill('Example journal');await el('variant').fill('Pocket');
 await el('location').fill('Demo shelf');await el('reorder_level').fill('2');
 await el('new-colours').click();await dlg.waitFor();
 assert(!await el('colour-style').isVisible());
 await row(0,'Indigo','7','Demo shelf');
 await el('colour-add-row').click();await row(1,'Pale green','3','Demo bin');
 await visibleFit(dlg);await submit();await summary.waitFor();await visibleFit(summary);
 assert.equal(calls.length,3);
 const manual=calls.at(-1);
 assert.equal(manual.source_id,null);assert.equal(manual.version,null);
 assert.equal(manual.mode,'test');assert.equal(manual.base_variant,'Pocket');
 assert.equal(manual.template.name,'Example journal');assert.equal(manual.template.variant,'Pocket');
 assert.equal(manual.template.reorder_level,'2');assert.equal(manual.template.unit,'each');
 assert.equal(new URL(page.url()).searchParams.get('mode'),'test');
 assert.match(await el('colour-summary-total').innerText(),/\b10\b/);
 assert.equal(await el('stock').innerText(),'7 each');
 assert.match(await el('item-barcode').innerText(),/CU-T-/);
 assert.equal(cards.size,6);
 console.log('PASS manual colour set, mobile layout, no extra base item and TEST isolation');
 full=false;role='office';await open(base.id);
 assert(!await el('add-colours').isVisible());
 assert(await summary.isVisible());
 assert.match(await el('colour-summary-total').innerText(),/\b14\b/);
 assert(!await el('new-colours').isVisible());
 full=true;info.items[2].active=false;
 await open(base.id);
 assert.match(await el('colour-summary-total').innerText(),/\b6\b/);
 const pdf=page.waitForEvent('download');
 await el('colour-print').click();await pdf;
 assert.deepEqual(prints[1].ids.slice().sort(),info.items.filter(i=>i.active).map(i=>i.id).sort());
 assert.equal(calls.length,3);assert.deepEqual(errors,[]);
 console.log('PASS partial rights, read-only summary and exclusion of archived stock from totals and label batches');
}finally{await browser.close();}
