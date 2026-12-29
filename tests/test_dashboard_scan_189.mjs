// Exercise a keyboard scanner on the signed-in dashboard and the Inventory
// handoff. All pages run locally and every request is intercepted.
import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root='production_history/static/';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
const origin='https://inventory.example.invalid';
const label='CU-S-99999998',pack='036000291452',alias='Demo+5&6';
const item={id:randomUUID(),barcode:label,is_test:false,active:true,uncounted:false,
 data:{name:'Fictional bottle',variant:'Blue',unit:'each',location:'Demo',reorder_level:'1'},
 quantity:'3',aliases:[pack,alias]};
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(4000);
 await page.context().setOffline(true);
 const errors=[],queried=[];
 let allowed=true;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()!=='GET'||url.origin!==origin){errors.push(req.method()+' '+url.pathname);return route.abort();}
  const path=url.pathname;
  if(path==='/workspace-assets/brand/custom-u-logo.png')return route.fulfill({body:readFileSync(root+'brand/custom-u-logo.png'),contentType:'image/png'});
  if(path==='/api/session')return route.fulfill({json:{crm_enabled:true,me:{user_id:'fixture',role:'office',
   permissions:{'inventory.view':allowed,'inventory.receive':allowed}}}});
  if(path==='/api/inventory'){
   queried.push(url.searchParams.get('q'));
   return route.fulfill({json:{data:[item],page:1,uncounted:0,total:1}});
  }
  const file=({'/':'index.html','/inventory':'inventory.html','/stock-catalogue.js':'stock_catalogue.js'})[path]||path.slice(1);
  if(!['index.html','inventory.html','stock_catalogue.js','colour-wheel.js','stock-colours.js','app.js','inventory.js','barcode-input.js'].includes(file)){
   errors.push(path);return route.abort();
  }
  return route.fulfill({body:readFileSync(root+file),contentType:file.endsWith('.js')?'text/javascript':'text/html'});
 });
 const home=async()=>{
  await page.goto(origin+'/');
  await page.locator('#viewer').waitFor();
  assert.equal(await page.locator('#open-stock-scanner').isVisible(),allowed);
 };
 const check=async(code,suffix)=>{
  await home();
  await page.keyboard.type(code);
  if(suffix)await page.keyboard.press(suffix);
  await page.locator('#scan-popup[open]').waitFor();
  assert.equal(queried.at(-1),code);
  assert.equal(page.url(),origin+'/inventory?mode=live');
  assert.equal(await page.locator('#scan-title').innerText(),item.data.name);
  assert.equal(await page.locator('[data-scan-action="edit"]').count(),0);
 };
 await check(label,'Enter');await check(pack,null);await check(alias,'Tab');
 await home();
 // Normal typing in a focused field must never become a second lookup.
 await page.evaluate(()=>{
  const field=document.createElement('input');field.id='ordinary-field';document.body.append(field);field.focus();
 });
 await page.keyboard.type(label);await page.keyboard.press('Enter');
 assert.equal(await page.locator('#ordinary-field').inputValue(),label);
 assert.equal(page.url(),origin+'/');
 await page.locator('#open-stock-scanner').click();
 await page.locator('#search').waitFor();
 assert.equal(page.url(),origin+'/inventory?mode=live');
 allowed=false;
 await home();
 await page.keyboard.type(label);await page.keyboard.press('Enter');
 assert.equal(page.url(),origin+'/');
 assert.deepEqual(errors,[]);
 console.log('PASS Dashboard label, supplier, Tab, Enter, no suffix, input isolation, permissions, URL cleanup and read-only requests.');
}finally{await browser.close();}
