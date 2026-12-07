import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createInterface} from 'node:readline';
import {once} from 'node:events';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright');
const packedModule=process.env.CUSTOMU_TEST_CHROMIUM_MODULE?await import(process.env.CUSTOMU_TEST_CHROMIUM_MODULE):null;
const packedChromium=packedModule&&(packedModule.default??packedModule);
const fixture=spawn(process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3',['tests/test_hosted_inventory_staging.py','serve'],{stdio:['ignore','pipe','inherit']});
let browser;
try{
 const lines=createInterface({input:fixture.stdout});
 const [origin]=await once(lines,'line');
 browser=await chromium.launch({executablePath:packedChromium?await packedChromium.executablePath():process.env.CUSTOMU_BROWSER||'/usr/bin/chromium',
                                headless:true,args:packedChromium?packedChromium.args:['--no-sandbox']});
 const context=await browser.newContext();
 const host=new URL(origin);
 await context.addCookies([{name:'__Host-cu_staging_077',value:'fictional-admin',domain:host.hostname,path:'/',secure:true,httpOnly:true,sameSite:'Strict'}]);
 const page=await context.newPage();
 const posts=[],errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 page.on('request',req=>{if(req.method()==='POST')posts.push(req.url());});
 const url=origin+'/inventory';
 await page.goto(url);
 const scan=page.getByRole('textbox',{name:'Scan barcode or search'});
 await scan.fill('unknown-barcode');
 await scan.press('Enter');
 await page.getByText('No stock items match.',{exact:false}).waitFor();
 await scan.fill('CU-T-00000001');
 await scan.press('Enter');
 await page.waitForURL('**/inventory/12200000-0000-4000-8000-000000000001?mode=test&action=view');
 await page.getByText('Match found. Stock count unchanged.',{exact:true}).waitFor();
 assert.equal(await page.locator('#item-name').textContent(),'Mug');
 assert.equal(await page.locator('#item-variant').textContent(),'White 11 oz');
 assert.equal(await page.locator('#stock').textContent(),'21.000 each');
 assert.equal(await page.locator('#movement-form').isVisible(),false);
 assert.deepEqual(posts,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS: Enter opens matching item in original Inventory UI, unknown barcode stays in search, no stock writes.');
}finally{
 if(browser)await browser.close();
 fixture.kill();
}
