// Synthetic scanner events, private inventory fixtures and no outside requests.
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const source=file=>readFileSync('production_history/static/'+file);
const site='https://inventory.example.invalid';
const files={'/colour-wheel.js':'colour-wheel.js','/stock-colours.js':'stock-colours.js','/inventory.js':'inventory.js','/stock-catalogue.js':'stock_catalogue.js',
 '/barcode-input.js':'barcode-input.js','/workspace.css':'workspace.css'};
const items=['9.000',null,'0.000','0.000'].map((quantity,i)=>({
 id:randomUUID(),barcode:'CU-S-5100000'+i,is_test:false,active:i!==3,version:1,
 data:{name:'Example cup '+i,variant:'Green <small>',unit:'each',location:'Tray A',reorder_level:2},
 aliases:i===0?['00012345600012','PKG-a+b#1']:[],uncounted:quantity===null,quantity
}));
const current=items[0], errors=[],requests=[];
let role='admin', access={};
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(4000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.context().setOffline(true);
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(req.method()!=='GET'||url.origin!==site){
   errors.push('Unexpected request '+req.method()+' '+path);return route.abort();
  }
  if(files[path])return route.fulfill({body:source(files[path]),contentType:path.endsWith('.js')?'text/javascript':'text/css'});
  if(path==='/inventory'||path.startsWith('/inventory/'))return route.fulfill({contentType:'text/html',
   body:source('inventory.html').toString().replace('</head>','<link rel="stylesheet" href="/workspace.css"></head>')});
  if(path==='/api/session')return route.fulfill({json:{me:{user_id:'example',email:'test@example.invalid',role,permissions:access}}});
  if(path==='/api/inventory'){
   requests.push(url.search);
   const q=(url.searchParams.get('q')||'').toLowerCase(),state=url.searchParams.get('state');
   const data=items.filter(i=>(state==='all'||state==='active'&&i.active||state==='uncounted'&&i.uncounted)
    &&[i.barcode,...i.aliases,i.data.name].some(v=>v.toLowerCase().includes(q)));
   return route.fulfill({json:{data,total:data.length,uncounted:1}});
  }
  const card=items.find(i=>path==='/api/inventory/'+i.id);
  if(card)return route.fulfill({json:{data:card,total:0,history:[]}});
  errors.push(path);return route.abort();
 });
 const el=id=>page.locator('#'+id),search=el('search'),dialog=el('scan-popup');
 const go=async(code='')=>{
  await page.goto(site+'/inventory?mode=live'+(code?'#scan='+encodeURIComponent(code):''));
  await el('search').waitFor();
  if(code)await dialog.waitFor();
  else await page.waitForFunction(()=>!document.getElementById('search').disabled);
  assert.equal(new URL(page.url()).hash,'');
 };
 const choose=async action=>page.locator('[data-scan-action="'+action+'"]').click();
 const choices=()=>page.locator('[data-scan-action]').evaluateAll(ns=>ns.map(n=>n.dataset.scanAction));
 const scan=async code=>{await search.fill(code);await search.press('Enter');await dialog.waitFor();};
 const cancel=async()=>{
  await el('scan-cancel').click();
  await page.waitForFunction(()=>document.activeElement.id==='search');
 };
 await go();
 assert.equal(await el('scan-action').inputValue(),'ask');
 await el('state').selectOption('uncounted');
 await page.locator('#rows input').first().check();
 await scan(current.aliases[1].toLowerCase());
 assert.equal(await el('scan-title').innerText(),current.data.name);
 assert.equal(await el('scan-variant').innerText(),'Green <small>');
 assert.equal(await el('scan-balance').innerText(),'9 each on hand');
 assert.match(await el('scan-barcode').innerText(),/CU-S-51000000/);
 assert.deepEqual(await choices(),['view','receive','issue','count','edit','labels']);
 await page.keyboard.press('Enter');
 assert(await dialog.isVisible());
 await cancel();
 assert.equal(await el('state').inputValue(),'uncounted');
 assert(await page.locator('#rows input').first().isChecked());
 assert(await el('print-selected').isEnabled());
 // Scanners with no Enter / Tab suffix can still send a complete, valid GTIN.
 await page.keyboard.type(current.aliases[0]);await dialog.waitFor();
 assert.match(await el('scan-barcode').innerText(),/00012345600012/);
 await cancel();
 await page.evaluate(()=>document.activeElement.blur());
 await page.keyboard.type(current.barcode);await page.keyboard.press('Enter');
 await dialog.waitFor();
 await choose('count');await page.waitForFunction(()=>document.activeElement.id==='quantity');
 assert.equal(await el('movement-kind').inputValue(),'count');
 assert.equal(await el('quantity').inputValue(),'');
 await go(current.aliases[1]);
 await choose('edit');await page.waitForFunction(()=>document.activeElement.id==='name');
 assert.equal(await el('name').inputValue(),current.data.name);
 await go(current.barcode);await choose('labels');
 await page.waitForFunction(()=>document.activeElement.id==='labels');
 assert.match(await el('labels').getAttribute('href'),/labels\.pdf/);
 console.log('PASS exact packaging matches across filters, cancel, selection, keyboard burst, dashboard handoff and admin shortcuts');

 await page.setViewportSize({width:360,height:700});
 role='office';access={'inventory.view':true,'inventory.receive':true,'inventory.issue':true};
 await go();
 await search.fill('Example cup');await search.press('Enter');
 await page.waitForFunction(()=>document.getElementById('count').textContent.includes('3 stock items')&&!document.getElementById('search').disabled);
 assert(!await dialog.isVisible());
 await scan(items[3].barcode);
 assert.match(await el('scan-scope').innerText(),/ARCHIVED/);
 assert.deepEqual(await choices(),['view']);
 await page.keyboard.press('Escape');
 await page.waitForFunction(()=>document.activeElement.id==='search');
 assert.equal(await search.inputValue(),'Example cup');
 await scan('111222333444');
 assert.deepEqual(await choices(),[]);
 assert.match(await el('scan-note').innerText(),/Link barcode/);
 await cancel();
 await scan('CU-T-10000000');
 assert.match(await el('scan-balance').innerText(),/TEST/);
 await cancel();
 await scan(items[1].barcode);
 assert.deepEqual(await choices(),['view','opening','labels']);
 assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().right<=window.innerWidth));
 await cancel();await scan(items[2].barcode);
 assert.deepEqual(await choices(),['view','receive','labels']);
 await choose('receive');await page.waitForFunction(()=>document.activeElement.id==='quantity');
 assert.equal(await el('movement-kind').inputValue(),'receive');
 access={'inventory.view':true};
 await go(current.barcode);
 assert.deepEqual(await choices(),['view','labels']);
 await cancel();
 await el('scan-action').selectOption('view');
 await search.fill(current.aliases[0]);await search.press('Enter');
 await el('summary').waitFor();
 assert.equal(await el('stock').innerText(),'9 each');
 assert(!await el('movement-form').isVisible());
 assert(requests.length>0);assert.deepEqual(errors,[]);
 console.log('PASS role-aware choices, locked or empty items, unknown and wrong-mode guidance, mobile fit, optional direct lookup, zero writes');
}finally{await browser.close();}
