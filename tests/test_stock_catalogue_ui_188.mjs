// Browser fixtures only. No session, production data, barcode printer or server.
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const dir='production_history/static/';
const inventory=readFileSync(dir+'inventory.html','utf8').replace(/<script[^>]*><\/script>/g,'');
const html=inventory.replace('</head>','<link rel="stylesheet" href="/workspace.css"></head>')
 .replace('</body>','<script src="/stock_catalogue.js"></script></body>');
const cup={name:'Fixture cup',category:'Drinks',id:randomUUID(),code:'SAMPLE-11',unit:'Each',
 can_prepare:true,requires_variant:true,axes:[{label:'Size',values:['10oz.','16oz.']},{label:'Qty',values:['100','1000']}],
 items:[{id:randomUUID(),variant:'10oz.',active:true,barcode:'CU-T-88888888'}]};
const shirt={...cup,id:randomUUID(),name:'Fixture jersey',code:'SAMPLE-12',items:[],
 axes:[{label:'Type',values:['Cotton','Polyester']},{label:'Print Area',values:['Chest','Back']},
 {label:'Size',values:['S-XL','4XL-5XL','M','L']}]};
const service={...cup,id:randomUUID(),name:'Example design',code:'SAMPLE-13',items:[],
 can_prepare:false,reason:'Sales option only.'};
const roll={...cup,id:randomUUID(),name:'Example foil <img src=x>',code:'SAMPLE-14',items:[],
 requires_variant:false,axes:[],unit:'Unknown'};
const created=randomUUID();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
 const p=await browser.newPage({viewport:{width:375,height:790}});
 await p.context().setOffline(true);
 p.setDefaultTimeout(4500);
 const failures=[],requests=[],writes=[],dialogs=[];
 let fail=false,accept=true;
 p.on('pageerror',error=>failures.push(error.message));
 p.on('dialog',async dialog=>{dialogs.push(dialog.message());await (accept?dialog.accept():dialog.dismiss());});
 await p.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(path==='/inventory')return route.fulfill({body:html,contentType:'text/html'});
  if(path==='/workspace.css'||path==='/stock_catalogue.js')return route.fulfill({
   body:readFileSync(dir+path.slice(1)),contentType:path.endsWith('css')?'text/css':'text/javascript'});
  if(path==='/api/inventory/catalogue'&&req.method()==='GET'){
   const mode=url.searchParams.get('mode');requests.push(mode);
   if(fail)return route.fulfill({status:503,json:{}});
   return route.fulfill({json:{data:mode==='live'?[shirt,roll]:[service,cup,shirt,roll]}});
  }
  if(path==='/api/inventory/stocktake'&&req.method()==='POST'){
   writes.push(req.postDataJSON());
   if(fail)return route.fulfill({status:503,json:{}});
   return route.fulfill({json:{data:{id:created},existing:false}});
  }
  failures.push(req.method()+' '+path);return route.abort();
 });
 await p.goto('https://example.invalid/inventory');
 await p.evaluate(()=>{
  const get=id=>document.getElementById(id);
  if(!get('stock-catalogue')){
   const mount=document.createElement('div');mount.id='stock-catalogue';get('filters').after(mount);
  }
  get('workspace').hidden=false;
  window.opened=[];window.reports=[];
  window.StockCatalogue.init({
   api:async (path,body)=>{
    const response=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    if(!response.ok)throw Error('Fixture service unavailable');
    return response.json();
   },
   mode:()=>get('mode').value,
   openItem:id=>window.opened.push(id),
   report:message=>window.reports.push(message)
  });
 });
 const picker=p.locator('#stock-catalogue');
 const btn=name=>picker.getByRole('button',{name,exact:typeof name==='string'});
 const input=name=>picker.getByLabel(name);
 const fit=async()=>assert.ok(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.getBoundingClientRect().right<=innerWidth));
 const open=async()=>{await btn('Add from catalogue').click();await input('Search catalogue').waitFor();};
 assert.deepEqual(requests,[]);
 fail=true;
 await btn('Add from catalogue').click();
 await btn('Retry').waitFor();fail=false;await btn('Retry').click();
 await input('Search catalogue').waitFor();
 assert.deepEqual(requests,['test','test']);
 assert.equal(await picker.locator('img').count(),0);
 await fit();
 await input('Search catalogue').fill('88888888');
 assert.equal(await picker.locator('.catalogue-choice:visible').count(),1);
 await btn(/Fixture cup/).click();
 assert.equal(await btn('1000').count(),0);
 await btn('10oz.').click();
 assert.ok(await btn('Prepare TEST item').isDisabled());
 await input('Size').fill('10 OZ');
 assert.ok(await btn('Prepare TEST item').isDisabled());
 await btn(/CU-T-88888888/).click();
 assert.deepEqual(await p.evaluate(()=>window.opened),[cup.items[0].id]);
 await btn('← Products').click();
 await input('Search catalogue').fill('sample-13');
 await btn(/Example design/).click();
 assert.match(await picker.innerText(),/Sales option only/);
 assert.equal(await btn('Prepare TEST item').count(),0);
 await btn('← Products').click();await input('Search catalogue').fill('');
 await btn(/Fixture jersey/).click();
 assert.doesNotMatch(await picker.innerText(),/Chest|S-XL|4XL-5XL|Print Area/);
 await btn('M').click();
 assert.ok(await btn('Prepare TEST item').isDisabled());
 await btn('Cotton').click();await input('Colour').fill('  Ocean   blue  ');
 await input('Colour').press('Enter');
 assert.deepEqual(writes,[]);
 await fit();
 accept=false;await btn('Prepare TEST item').click();
 assert.deepEqual(writes,[]);
 assert.match(dialogs[0],/TEST[\s\S]*M - Cotton - Ocean blue/);
 accept=true;
 await btn('Prepare TEST item').click();
 await p.waitForFunction(()=>window.opened.length===2);
 assert.deepEqual(writes,[{op:'prepare',mode:'test',product_id:shirt.id,variant:'M - Cotton - Ocean blue',
  kind:'item',unit:'each',confirm:true}]);
 assert.equal(await p.evaluate(()=>window.opened.at(-1)),created);
 await p.evaluate(()=>{document.getElementById('mode').value='live';window.StockCatalogue.reset();});
 assert.equal(await p.evaluate(()=>window.StockCatalogue.isOpen()),false);
 assert.equal(await picker.locator('.catalogue-choice').count(),0);
 await open();
 assert.equal(requests.at(-1),'live');
 assert.doesNotMatch(await picker.innerText(),/Fixture cup/);
 await p.setViewportSize({width:1250,height:830});
 await fit();
 await btn(/Example foil/).click();
 assert.ok(await btn('Prepare LIVE item').isDisabled());
 await input('Physical variant').fill('Matte silver');
 await input('Stock type').selectOption('material');await input('Count by').selectOption('ft');
 fail=true;
 await btn('Prepare LIVE item').click();
 await picker.getByRole('alert').waitFor();
 assert.equal(await p.evaluate(()=>window.opened.length),2);
 assert.deepEqual(writes.at(-1),{op:'prepare',mode:'live',product_id:roll.id,variant:'Matte silver',
  kind:'material',unit:'ft',confirm:true});
 await p.evaluate(()=>window.StockCatalogue.reset(true));
 assert.ok(await picker.isHidden());
 assert.ok(!(await picker.textContent()).includes('Matte silver'));
 assert.deepEqual(failures,[]);
 console.log('PASS catalogue picker, permissions reset, existing variants, duplicate checks, physical axes, explicit TEST/LIVE, retries and mobile layout.');
}finally{await browser.close();}
