// Full Flask integration with in-memory owner and guest clients. No network traffic.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const host='https://studio.example.invalid',tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-fixture-'));
const worker=spawn('python3',['-B','tests/test_studio_live.py','browser'],{stdio:['pipe','pipe','inherit']});
const responses=[],errors=[],actions=[];
createInterface({input:worker.stdout}).on('line',line=>responses.shift()(JSON.parse(line)));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
async function pageFor(user,width){
 const ctx=await browser.newContext({acceptDownloads:true,viewport:{width,height:900}});
 ctx.on('page',page=>{
   page.setDefaultTimeout(8000);
   page.on('dialog',d=>d.accept());
   page.on('pageerror',e=>errors.push(e.message));
   page.on('console',m=>{if(m.type()==='error'&&m.text().includes('Content Security Policy'))errors.push(m.text())});
 });
 await ctx.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url());
   if(url.protocol==='file:')return route.continue();
   if(url.origin!==host){errors.push('unexpected host '+url.origin);return route.abort()}
   if(r.method()==='POST')actions.push(url.pathname);
   const data=await new Promise(resolve=>{
     responses.push(resolve);
     worker.stdin.write(JSON.stringify({user,path:url.pathname+url.search,method:r.method(),body:r.postData()?r.postDataJSON():null})+'\n');
   });
   return route.fulfill({status:data.status,headers:{'Content-Security-Policy':data.csp},contentType:data.contentType,body:Buffer.from(data.data,'base64')});
 });
 return ctx.newPage();
}
async function save(p,selector,name) {
 const [download]=await Promise.all([p.waitForEvent('download'),p.locator(selector).first().click()]);
 const file=path.join(tmp,name);await download.saveAs(file);return file;
}
async function upload(p,selector,filename) {
 await p.locator(selector).evaluate(n=>n.click());
 await p.locator('#pick').setInputFiles(filename);
}
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
let page,guest;
try{
 page=await pageFor('owner',1366);
 await page.goto(host+'/studio');
 await page.getByText(/Add a logo, customer name/).waitFor();
 assert.equal(await page.locator('#rate').textContent(),'Price required');
 await page.locator('#details').click();
 await page.getByLabel('Customer name').fill('Demo <demo>');
 await page.getByLabel('Catalogue title').fill('Our collection');
 await page.locator('#ok').click();
 await page.locator('#edit-price').click();
 await click(page,'Find product');
 await page.locator('#fields select').selectOption('0');
 await page.waitForFunction(()=>document.querySelectorAll('#fields input[type=number]')[1]?.value==='8.50');
 await page.locator('#ok').click();
 await page.locator('#turn').press('End');
 assert.equal(await page.locator('#turn-label').innerText(),'180°');
 await page.locator('#front').click();
 const mockup=await save(page,'#download','image.png');
 assert.equal(fs.readFileSync(mockup).readUInt32BE(16),2000);
 await upload(page,'#upload',mockup);
 await page.getByText(/Logo loaded/).waitFor();
 await page.locator('#duplicate').click();
 await page.locator('#finish').selectOption('UV print');
 await page.locator('#apply').click();
 const project=await save(page,'#save','project.json');
 await upload(page,'#open',project);
 await page.getByText('Project restored.').waitFor();
 assert.equal(await page.locator('#products img').count(),2);
 await page.locator('#preview').click();
 await page.getByText('B$467.50 incl. VAT').waitFor();
 await page.waitForFunction(()=>document.querySelector('.offer img')?.naturalWidth===780);
 const exported=await save(page,'#export-client','catalogue.html');
 for(const text of ['INTERNAL_ONLY','"b64":','Upload logo','/api/session','/studio/share','Cove House'])assert(!fs.readFileSync(exported,'utf8').includes(text));
 await page.locator('#share').click();
 await click(page,'Create 2-hour link');
 const link=await page.getByLabel('Private review URL').inputValue();
 guest=await pageFor('guest',375);
 await guest.goto(link);
 await click(guest,'100');
 await click(guest,'Compare options');
 assert.equal(await guest.locator('.variant').count(),2);
 await click(guest,'Choose this option');
 assert.equal(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await click(guest,'Review draft quote →');
 await guest.getByText('B$935.00',{exact:true}).waitFor();
 await click(guest,'Return selection');
 await guest.getByText(/Your selection was recorded/).waitFor();
 await page.reload();
 await page.locator('#review-links').click();
 await click(page,'Review latest selection');
 await page.getByText('B$935.00',{exact:true}).waitFor();
 await click(page,'Prepare quote');
 const url=await page.getByRole('link',{name:/Open unsaved quote/}).getAttribute('href');
 assert.match(url,/^\/quotes\/new\?studio=[a-f0-9]{32}$/);
 const quote=await page.context().newPage();await quote.goto(host+url);
 await quote.getByText(/Studio selection/).first().waitFor();
 assert.equal(await quote.locator('#customer-search').inputValue(),'Demo <demo>');
 assert.equal(await quote.locator('#selected-customer').textContent(),'Choose a customer');
 assert.equal(await quote.locator('#quote-state').textContent(),'Unsaved draft');
 assert.equal(await quote.locator('[data-field=finish]').first().inputValue(),'UV print');
 assert.equal(await quote.locator('[data-field=quantity]').first().inputValue(),'100');
 assert.match(await quote.locator('#totals').textContent(),/935\.00/);
 await quote.locator('#save').click();
 await quote.getByText('Choose a customer first.').waitFor();
 await page.locator('#review-links').click();
 await click(page,'Revoke');
 await page.getByText('No active links.',{exact:false}).waitFor();
 await guest.reload();
 await guest.getByText(/unavailable or expired/).waitFor();
 await guest.goto('file://'+exported);
 await guest.getByText('B$467.50 incl. VAT').waitFor();
 await click(guest,'25');
 await click(guest,'Review draft quote →');
 const selection=await save(guest,'button:has-text("Save selection")','selection.json');
 await upload(page,'#open',project);
 await page.getByText('Project restored.').waitFor();
 await page.locator('#preview').click();
 await upload(page,'#import-choice',selection);
 await page.getByText('B$233.75',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 assert(actions.every(path=>path.startsWith('/studio/')));
 console.log('PASS product price, artwork, editable project, portable selection, private mobile review, revocation, verified draft, customer gate, no external calls or transactions.');
} catch(e) {
 for(const p of [page,guest].filter(Boolean))console.error((await p.locator('body').innerText()).slice(0,470));
 console.error(errors);throw e;
} finally{worker.kill();await browser.close();fs.rmSync(tmp,{recursive:true,force:true});}
