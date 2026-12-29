// Playwright with offline fixtures. Only the existing price calculator may POST.
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const origin='https://sales.example.invalid';
const asset=name=>readFileSync('production_history/static/'+name,'utf8');
const profile={name:'Fictional shop',default_vat_rate:'10.00',quote_terms:'',validity_days:30,default_deposit_percent:'0'};
const customer=randomUUID(),docId=randomUUID();
const flat={id:randomUUID(),active:true,version:3,data:{name:'Fixture case',description:'Sample insert',
 unit:'Each',unit_price:'8.40',vat_rate:'10.00',finish:'Linen',placement:'Outer'}};
const configurable={id:randomUUID(),active:true,version:7,data:{name:'Fixture cup',unit:'Each',unit_price:'',
 vat_rate:'0.00',description:'',finish:'',placement:'',pricing:{mode:'matrix',quantity_axis:-1,basis:'each',minimum:'0.00',
  axes:[{label:'Size',values:['Small','Large']},{label:'Print',values:['Front','Both']}],
  options:[{values:['Small','Front'],price:'2.00'},{values:['Large','Front'],price:'4.00'},
   {values:['Large','Both'],price:'5.00'}]}}};
const card=(barcode,product,variant)=>({id:randomUUID(),barcode,variant,unit:'each',
 matched_by:product?'catalogue':null,product_id:product?.id??null,uncounted:!!product?.data.pricing,name:product?.data.name||'Unlinked sample'});
const item=card('CU-S-00000021',flat,'Blue'),cup=card('CU-S-00000022',configurable,'Large');
const unlinked=card('CU-S-00000023',null,'Wide'),practice=card('CU-T-00000024',flat,'Green');
const alias='009871234567',missing='000100010001';
const stock=new Map([item,cup,unlinked,practice].map(i=>[i.barcode,i]));
stock.set(alias,item);

function fixture(area,status,fromQuote){
 const data={title:'Sample bill',currency:'BSD',quote_date:'2026-01-01',valid_until:'2026-01-31',
  deposit_percent:'0',notes:'',terms:'',subtotal_cents:100,discount_cents:0,tax_cents:10,total_cents:110,deposit_cents:0,
  lines:[{description:'Keep this line',quantity:'1',unit:'Each',unit_price:'1.00',vat_rate:'10',finish:'',placement:'',
          discount_percent:'0',discount_cents:0,net_cents:100,tax_cents:10}]};
 const quote={id:docId,version:2,number:'SAMPLE-1',status,data,customer_id:customer,customer_snapshot:{name:'Fixture buyer'},
  seller_snapshot:profile,contact_id:null,contact_snapshot:null};
 if(area==='quotes')return quote;
 return {id:docId,version:2,status,number:'SAMPLE-2',is_test:false,quote_id:fromQuote?randomUUID():null,
  quote_snapshot:{...quote,source:fromQuote?'quote':'direct'},
  details:{invoice_date:'2026-01-01',supply_date:'',due_date:'2026-01-01',tax_codes:['T'],
           document_type:'',billing_address:'',billing_tax_id:'',notes:'',terms:''}};
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
async function check(area){
 const invoice=area==='invoices',kind=invoice?'invoice':'quote',page=await browser.newPage({viewport:{width:1200,height:860}});
 const failures=[],scans=[],calculations=[],products=[];
 const perms={'products.view':true,'inventory.view':true,[area+'.view']:true,[area+'.create']:true,[area+'.edit']:true};
 const me={role:'office',email:'staff@example.invalid',permissions:perms};
 let document=fixture(area,'draft',false),current=structuredClone(flat),mode='live',failNext=false;
 await page.context().setOffline(true);
 page.setDefaultTimeout(4500);
 page.on('pageerror',e=>failures.push(e.message));
 page.on('dialog',dialog=>dialog.accept());
 await page.route('**/*',async route=>{
  const request=route.request(),u=new URL(request.url()),path=u.pathname,q=u.searchParams;
  const json=(body,status=200)=>route.fulfill({json:body,status});
  const unexpected=()=>{failures.push(request.method()+' '+path);return route.abort();};
  if(u.origin!==origin)return unexpected();
  if(request.method()==='POST'&&path==='/api/products/configured-price'){
   const body=request.postDataJSON();calculations.push(body);
   if(body.product_id!==configurable.id||body.version!==configurable.version||
      body.option!==JSON.stringify(['Large','Both'])||body.pieces!=='4')return unexpected();
   return json({product_id:body.product_id,version:body.version,net_cents:2000,vat_cents:0,total_cents:2000,
    line:{description:'Fixture cup · Large · Both · 4 pieces',unit:'Job',quantity:'1',unit_price:'20.00',vat_rate:'0.00'}});
  }
  if(request.method()!=='GET')return unexpected();
  if(path==='/'+area||path==='/'+area+'/new'){
   const html=asset(area+'.html').replace('</head>','<link rel="stylesheet" href="/workspace.css"></head>');
   return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
  }
  if(path==='/workspace.css')return route.fulfill({contentType:'text/css',body:asset('workspace.css')});
  if(/^\/[a-z-]+\.js$/.test(path))return route.fulfill({contentType:'text/javascript',body:asset(path.slice(1))});
  if(path==='/api/session')return json({me,crm_enabled:true});
  if(path==='/api/quotes/profile')return json({data:{data:profile}});
  if(path==='/api/invoices/defaults')return json({terms:''});
  if(path==='/api/invoices/sources'&&q.get('op')==='setup')return json({profile:{data:profile}});
  if(path==='/api/invoices/sources'||path==='/api/'+area||path==='/api/quote-responses')return json({data:[],total:0,page:1});
  if(path==='/api/'+area+'/'+docId)return json({data:document});
  if(path==='/api/products'){products.push(q.get('q'));return json({data:[],total:0,page:1});}
  if(path==='/api/products/'+flat.id)return json({data:current});
  if(path==='/api/products/'+configurable.id)return json({data:configurable});
  if(path==='/api/inventory/sales-scan'){
   const code=q.get('code');scans.push(code);
   if(q.get('mode')!==mode||q.get('document')!==kind||!code)return unexpected();
   if(failNext){failNext=false;return json({error:'REQUEST_FAILED'},503);}
   const data=stock.get(code);
   if(!data)return json({error:'NOT_FOUND'},404);
   if((mode==='test')!==(data===practice))return json({error:'WRONG_MODE'},409);
   return json({data});
  }
  return unexpected();
 });
 const el=id=>page.locator('#'+id),dialog=el('sales-scan-dialog'),trigger=el('scan-product');
 const code=el('sales-code'),add=el('sales-add'),qty=el('sales-qty'),result=el('sales-result');
 const lines=el(invoice?'direct-lines':'lines').locator('> .line');
 const read=()=>lines.evaluateAll(nodes=>nodes.map(n=>Object.fromEntries([...n.querySelectorAll('[data-field]')].map(f=>[f.dataset.field,f.value]))));
 async function visit(saved=false){
  await page.goto(origin+'/'+area+(saved?'?id='+docId:'/new'));
  await el(invoice?'form':'quote-form').waitFor();
  await page.waitForFunction(()=>!document.querySelector('#search-button').disabled);
  assert.deepEqual(failures,[]);
 }
 async function begin(){
  await trigger.click();await dialog.waitFor();
  assert.ok(await code.evaluate(input=>input===document.activeElement));
 }
 async function scan(value,key='Enter'){
  await code.fill(value);
  if(key)await code.press(key);else await el('sales-lookup').click();
 }
 async function found(variant){
  await result.getByText(variant,{exact:false}).first().waitFor();
  await add.waitFor();
 }
 async function cancel(){await el('sales-cancel').click();await dialog.waitFor({state:'hidden'});}
 async function confirm(){await add.click();await dialog.waitFor({state:'hidden'});}
 async function blocked(){
  assert.ok(await trigger.isHidden()||await trigger.isDisabled());
  const count=scans.length;
  await page.evaluate(()=>document.activeElement.blur());
  await page.keyboard.type(item.barcode);await page.keyboard.press('Enter');
  assert.equal(await dialog.isVisible(),false);assert.equal(scans.length,count);
 }
 try{
  await visit();
  if(invoice){
   await trigger.click();
   assert.equal(await dialog.isVisible(),false);
   assert.match(await el('sales-hint').innerText(),/TEST.*LIVE/);
   assert.equal(scans.length,0);
   await el('mode').selectOption(mode);
  }
  const blank=await read();
  assert.equal(blank.length,1);
  // Keystrokes meant for a text area must never start a global scanner.
  const text=lines.first().locator('[data-field="description"]');
  await text.click();await page.keyboard.type(item.barcode);await page.keyboard.press('Enter');
  assert.equal(await dialog.isVisible(),false);assert.equal(scans.length,0);
  await text.fill('');
  await begin();await scan(missing);
  await el('sales-message').filter({hasText:/no match|not found/i}).waitFor();
  assert.equal(scans.at(-1),missing);assert.deepEqual(await read(),blank);
  assert.ok(await add.isHidden()||await add.isDisabled());
  await scan(practice.barcode);
  await el('sales-message').filter({hasText:/mode/i}).waitFor();
  assert.deepEqual(await read(),blank);
  await scan(alias);await found('Blue');
  assert.equal(scans.at(-1),alias);assert.deepEqual(await read(),blank);
  await code.fill('X');
  assert.ok(await add.isHidden()||await add.isDisabled());
  await cancel();assert.deepEqual(await read(),blank);

  // A matched item must be revalidated at Add even after a successful scan.
  await begin();await scan(alias);await found('Blue');
  current.active=false;await add.click();
  await el('sales-message').filter({hasText:/archived|inactive/i}).waitFor();
  assert.deepEqual(await read(),blank);await cancel();current.active=true;
  await page.setViewportSize({width:390,height:844});
  await begin();await scan(item.barcode,null);await found('Blue');
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().right<=innerWidth));
  await qty.fill('0');await add.click();
  assert.equal(await dialog.isVisible(),true);assert.deepEqual(await read(),blank);
  await qty.fill('3');await confirm();
  const first=await read();
  assert.equal(first.length,1);
  assert.match(first[0].description,/Fixture case/);assert.match(first[0].description,/Blue/);
  assert.equal(first[0].quantity,'3');assert.equal(first[0].unit_price,'8.40');
  assert.equal(first[0].unit,'Each');assert.equal(first[0].vat_rate,'10.00');
  assert.equal(first[0].finish,'Linen');assert.equal(first[0].placement,'Outer');
  assert.match(await el('totals').innerText(),/27\.72/);
  if(invoice)assert.equal(await lines.first().locator('[data-tax]').inputValue(),'T');

  await begin();await scan(unlinked.barcode);await found('Wide');await confirm();
  await page.waitForFunction(()=>document.querySelector('#product-search').value!=='');
  assert.equal(await el('product-search').inputValue(),unlinked.name);
  await page.waitForFunction(()=>!document.querySelector('#scan-product').disabled);
  assert.equal(products.at(-1),unlinked.name);
  assert.deepEqual(await read(),first);
  await page.setViewportSize({width:1200,height:860});
  await begin();failNext=true;await scan(alias);
  await page.locator('#sales-message[data-error=true]').waitFor();
  assert.ok(await add.isHidden()||await add.isDisabled());
  await scan(cup.barcode);await found('Large');await confirm();
  const picker=el('pricing-picker'),field=key=>picker.locator('[data-pricing="'+key+'"]');
  await picker.waitFor();assert.deepEqual(await read(),first);
  assert.equal(await field('axis0').inputValue(),'Large');
  await field('axis0').selectOption('Small');
  await picker.getByRole('button',{name:'Calculate price',exact:true}).click();
  await el('status').filter({hasText:/Large/}).waitFor();
  assert.equal(calculations.length,0);
  await field('axis0').selectOption('Large');
  await field('axis1').selectOption('Both');await field('pieces').fill('4');
  await picker.getByRole('button',{name:'Calculate price',exact:true}).click();
  await picker.getByRole('button',{name:'Add priced item',exact:true}).click();
  await picker.waitFor({state:'hidden'});
  assert.equal(calculations.length,2);assert.deepEqual(calculations[0],calculations[1]);
  const second=await read();
  assert.equal(second.length,2);assert.deepEqual(second[0],first[0]);
  assert.match(second[1].description,/Large/);assert.equal(second[1].unit_price,'20.00');
  assert.equal(second[1].quantity,'1');assert.equal(second[1].unit,'Job');
  assert.match(await el('totals').innerText(),/47\.72/);
  assert.deepEqual(failures,[]);
  console.log('PASS '+area+' · alias, unlinked search, retry, mobile, exact variants, quantities, tax and calculator');
  await begin();await scan(unlinked.barcode);await found('Wide');
  assert.equal(await el('sales-price').inputValue(),'');
  await el('sales-custom').click();
  assert.equal(await dialog.isVisible(),true);assert.deepEqual(await read(),second);
  await qty.fill('2');await el('sales-price').fill('7.60');await el('sales-custom').click();
  await dialog.waitFor({state:'hidden'});
  const custom=await read();assert.equal(custom.length,3);
  assert.match(custom[2].description,/Unlinked sample/);assert.match(custom[2].description,/Wide/);
  assert.equal(custom[2].quantity,'2');assert.equal(Number(custom[2].unit_price),7.6);
  assert.equal(Number(custom[2].vat_rate),10);

  // A changed price must be presented for review before a new line is written.
  await begin();await scan(alias);await found('Blue');
  current={...flat,version:4,data:{...flat.data,unit_price:'9.30'}};
  await add.click();
  await el('sales-message').filter({hasText:/chang/i}).waitFor();
  assert.deepEqual(await read(),custom);
  await cancel();
  if(invoice){
   await visit();mode='test';await el('mode').selectOption(mode);
   await begin();await scan(practice.barcode);await found('Green');
   assert.equal(scans.at(-1),practice.barcode);await confirm();
   await el('mode').selectOption('live');assert.equal(await el('mode').inputValue(),'test');
   assert.match(await el('status').innerText(),/remove scanned lines/i);
   await lines.first().getByRole('button',{name:'Remove item'}).click();
   assert.deepEqual(await read(),blank);
   mode='live';await el('mode').selectOption(mode);assert.equal(await el('mode').inputValue(),mode);
  }

  // Saved drafts use edit rights. Existing lines and the editor's changes survive a scan.
  perms[area+'.create']=false;
  await visit(true);await text.fill('Existing unsaved description');
  await page.evaluate(()=>document.activeElement.blur());
  await page.keyboard.type(item.barcode);await page.keyboard.press('Enter');await found('Blue');
  await confirm();
  const saved=await read();assert.equal(saved.length,2);
  assert.equal(saved[0].description,'Existing unsaved description');assert.equal(saved[1].unit_price,'9.30');
  for(const perm of ['inventory.view','products.view',area+'.edit']){
   perms[perm]=false;await visit(true);await blocked();perms[perm]=true;
  }
  me.role='admin';
  document=fixture(area,'issued',false);await visit(true);await blocked();
  if(invoice){document=fixture(area,'draft',true);await visit(true);await blocked();}
  assert.deepEqual(failures,[]);
  console.log('PASS '+area+' · manual price, stale price, keyboard scan, draft edits, permissions, locked records, no stock or document writes');
 }catch(e){
  console.error({area,failures,scans,status:await el('status').textContent(),
   scan:await dialog.count()?await dialog.innerText():'Scanner missing'});
  throw e;
 }finally{await page.close();}
}
try{for(const area of ['quotes','invoices'])await check(area);}
finally{await browser.close();}
