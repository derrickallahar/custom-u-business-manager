import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {chromium} from 'playwright';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const calls=[],errors=[];
 const client=randomUUID(),ids=[randomUUID(),randomUUID()];
 const snapshots=ids.map((id,i)=>({id,source:i?'legacy':'native',number:'X'+i,balance:2300,
  title:'Fictional',document_version:i?0:1,revision:0,due:'2026-10-13',refund_due:0}));
 const account={id:client,name:'Example <mark>Client</mark>',active:true,balance:4600,overdue:4600,open_count:2};
 page.on('pageerror',e=>errors.push(e));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname,mode=url.searchParams.get('mode');
  if(path.startsWith('/customer-accounts'))return route.fulfill({contentType:path.endsWith('js')?'text/javascript':'text/html',body:fs.readFileSync('production_history/static'+path+(path.endsWith('js')?'':'.html'),'utf8')});
  if(path==='/api/customer-accounts/shopvox-review')return route.fulfill({json:{date:'2025-01-01',items:[
   {number:'A5',customer:'Test <mark>Shop</mark>',invoice_date:'2024-10-20',credit:500,total:2000,paid:2000,balance:-500},
   {number:'A6',customer:'Second',invoice_date:'2024-10-21',credit:0,total:2000,paid:1000,balance:1000}]}});
  if(path==='/api/session')return route.fulfill({json:{me:{role:'admin'}}});
  if(path==='/api/customer-accounts')return route.fulfill({json:{mode,rows:[account],count:1,
   dashboard:{billed:2300,balance:4600,overdue:4600,imported:2300,refund_due:0}}});
  if(path==='/api/customer-accounts/'+client)return route.fulfill({json:{mode,customer:account,today:'2026-12-18',record:true,admin:true,
   invoices:snapshots,payments:[],quotes:[],jobs:[],transfers:[]}});
  if(path==='/api/customer-accounts/transfer'){
   const data=req.postDataJSON();calls.push(data);
   if(calls.length===1)return route.abort();
   return route.fulfill({json:{existing:true,receipt:{id:data.id}}});
  }
  return route.abort();
 });
 await page.goto('https://account.test/customer-accounts');
 await page.click('#shopvox-review summary');
 await page.waitForSelector('#shopvox-review td:has-text("A5")');
 assert.equal(await page.locator('#shopvox-review td:has-text("A6")').count(),0);
 await page.selectOption('#shopvox-review select','all');
 await page.fill('#shopvox-review input','second');
 await page.waitForSelector('#shopvox-review td:has-text("A6")');
 assert.equal(await page.locator('#shopvox-review td:has-text("A5")').count(),0);
 await page.click('#shopvox-review summary');
 await page.locator('#rows button').click();
 await page.click('#split summary');
 assert.equal(await page.locator('mark').count(),0);
 await page.fill('#amount','13.21');
 await page.fill('#reference','TEST REF');
 await page.fill('#apply-0','8.10');await page.fill('#apply-1','5.12');
 await page.check('#confirm');
 assert.equal(await page.isDisabled('#post'),true);
 await page.fill('#apply-1','5.11');
 assert.equal(await page.isChecked('#confirm'),false);
 await page.check('#confirm');
 assert.equal(await page.isDisabled('#post'),false);
 await page.click('#post');
 await page.waitForSelector('#message:has-text("unconfirmed")');
 await page.click('#post');
 await page.waitForSelector('#notice a');
 assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
 assert.equal(calls[0].total,1321);
 assert.equal(calls[0].mode,'live');assert.equal(calls[0].customer_id,client);
 assert.deepEqual(calls[0].lines.map(x=>x.amount),[810,511]);
 assert.ok((await page.getAttribute('#notice a','href')).includes(calls[0].id));
 await page.setViewportSize({width:390,height:844});
 await page.click('#split summary');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.selectOption('#mode','test');await page.waitForSelector('#test:not([hidden])');
 assert.equal(await page.locator('#shopvox-review').count(),0);
 await page.click('#rows button');await page.click('#split summary');
 assert.equal(await page.textContent('#post'),'Record TEST transfer');
 assert.equal(await page.inputValue('#amount'),'');assert.deepEqual(errors,[]);
 console.log('PASS accounts UI · totals, reset, escaped names, mobile layout, retry token and test lane.');
}finally{await browser.close();}
