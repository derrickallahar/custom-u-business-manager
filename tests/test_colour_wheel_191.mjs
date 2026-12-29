// Browser-only regression with fictional TEST stock. Deny all unhandled requests.
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const site='https://wheel.example.invalid',source=name=>readFileSync('production_history/static/'+name);
const assets=['barcode-input.js','stock-colours.js','colour-wheel.js','inventory.js','workspace.css'];
const group={source_id:null,base_variant:'Large',items:[]},cards=new Map();
const writes=[],errors=[];
let full=true,role='office';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
try{
 const page=await browser.newPage({viewport:{width:1110,height:800},hasTouch:true});
 await page.context().setOffline(true);
 page.setDefaultTimeout(5000);
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',d=>d.accept());
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  const fail=()=>{errors.push(req.method()+' '+path);return route.abort();};
  if(url.origin!==site)return fail();
  if(req.method()==='POST'){
   const body=req.postDataJSON();
   writes.push(body);
   if(path==='/api/inventory/colours'){
    for(const {colour,quantity,location,hex} of body.rows){
     const id=randomUUID(),barcode='CU-T-0019100'+cards.size;
     const data={...body.template,location,variant:body.base_variant+' - '+colour};
     cards.set(id,{id,barcode,quantity,data,is_test:true,active:true,uncounted:false,version:1,aliases:[]});
     group.items.push({id,barcode,colour,quantity,location,active:true,hex:hex??null,
                       name:data.name,unit:data.unit,variant:data.variant});
    }
    return route.fulfill({json:{data:group,created_ids:[...cards.keys()],existing:false}});
   }
   const item=group.items.find(i=>i.id===body.id);
   if(path!=='/api/inventory/colours/shade'||!item)return fail();
   if(body.previous!==item.hex)return route.fulfill({status:409,json:{error:'SHADE_CONFLICT'}});
   item.hex=body.hex;
   return route.fulfill({json:{data:group}});
  }
  if(req.method()!=='GET')return fail();
  const file=path==='/stock-catalogue.js'?'stock_catalogue.js':path.slice(1);
  if(assets.includes(file)||file==='stock_catalogue.js')
   return route.fulfill({body:source(file),contentType:file.endsWith('.css')?'text/css':'text/javascript'});
  if(path.startsWith('/inventory/'))return route.fulfill({contentType:'text/html',body:source('inventory.html')
   .toString().replace('</head>','<link rel="stylesheet" href="/workspace.css"></head>')});
  if(path==='/api/session')return route.fulfill({json:{me:{role,user_id:'fixture',email:'team@example.invalid',
   permissions:{'inventory.view':true,'inventory.receive':true,'inventory.issue':full}}}});
  const id=path.split('/').at(-1);
  if(path==='/api/inventory/'+id&&cards.has(id)&&url.searchParams.get('mode')==='test')
   return route.fulfill({json:{data:cards.get(id),total:0,history:[],colours:group}});
  return fail();
 });

 const el=id=>page.locator('#'+id),picker=el('shade-dialog'),wheel=el('shade-wheel');
 const hex=el('shade-hex'),brightness=el('shade-brightness'),apply=el('shade-apply');
 const row=n=>page.locator('.colour-row').nth(n),entry=n=>page.locator('.colour-entry').nth(n);
 const chip=node=>node.locator('.colour-chip').evaluate(n=>getComputedStyle(n).backgroundColor);
 const fit=async node=>assert(await node.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&
  n.getBoundingClientRect().left>=-1&&n.getBoundingClientRect().right<=innerWidth+1));
 const fill=async(n,colour,quantity)=>{
  await row(n).locator('[data-field=colour]').fill(colour);
  await row(n).locator('[data-field=quantity]').fill(quantity);
 };
 await page.goto(site+'/inventory/new?mode=test');
 await el('name').fill('Sample folder');await el('variant').fill('Large');
 await el('new-colours').click();await fill(0,'Teal','5');
 await row(0).locator('.choose-shade').click();await wheel.waitFor();
 const {x,y,width:w,height:h}=await wheel.boundingBox();
 await page.mouse.click(x+w/2,y+h/2);
 const centre=await hex.inputValue();
 await page.mouse.down();await page.mouse.move(x+w*.94,y+h/2,{steps:5});await page.mouse.up();
 const edge=await hex.inputValue();
 assert.notEqual(edge,centre);
 await wheel.press('ArrowLeft');assert.notEqual(await hex.inputValue(),edge);
 await brightness.press('Home');assert.equal(await hex.inputValue(),'#000000');
 await brightness.press('End');assert.notEqual(await hex.inputValue(),'#000000');
 await hex.fill('#000000');
 await page.mouse.click(x+w-1,y+h/2);
 assert.equal(await hex.inputValue(),'#FF0000');
 await hex.fill('#010203');
 assert.equal(await el('shade-preview').evaluate(n=>n.style.backgroundColor),'rgb(1, 2, 3)');
 await hex.fill('#GGGGGG');
 if(await apply.isEnabled())await apply.click();
 assert(await picker.isVisible());
 await hex.fill('12a3f0');await apply.click();
 assert.equal(await chip(row(0)),'rgb(18, 163, 240)');
 await row(0).locator('.choose-shade').click();
 assert.equal(await hex.inputValue(),'#12A3F0');
 await hex.fill('#FFFF00');await el('shade-cancel').click();
 assert.equal(await chip(row(0)),'rgb(18, 163, 240)');
 console.log('PASS drag, keyboard, brightness, validation, exact shade and cancel');

 await page.setViewportSize({width:320,height:690});
 await el('colour-add-row').click();await fill(1,'Ice mist','0');
 await row(1).locator('.choose-shade').tap();
 await fit(picker);await fit(wheel);
 await wheel.tap();await page.keyboard.press('Escape');
 await picker.waitFor({state:'hidden'});
 assert(await el('colour-dialog').isVisible());await fit(el('colour-dialog'));
 assert.equal(writes.length,0);
 await el('colour-save').click();await el('colour-summary').waitFor();
 assert.equal(writes.length,1);assert.equal(writes[0].mode,'test');
 assert.deepEqual(writes[0].rows,[{colour:'Teal',quantity:'5',location:'',hex:'#12A3F0'},
                                 {colour:'Ice mist',quantity:'0',location:''}]);
 assert.equal(await chip(entry(0)),'rgb(18, 163, 240)');
 await fit(el('colour-summary'));
 console.log('PASS narrow touch layout, Escape and optional shades per item');

 const {id,barcode}=group.items[0];
 const edit=()=>entry(0).locator('.edit-shade').click();
 await page.reload();await edit();
 assert.equal(await hex.inputValue(),'#12A3F0');
 // A teammate edits the same swatch after the picker opened.
 group.items[0].hex='#EEDD11';
 await hex.fill('#c2d3e4');await apply.click();
 await picker.getByText(/shade changed/i).waitFor();
 assert.equal(group.items[0].hex,'#EEDD11');
 assert.deepEqual(writes[1],{id,mode:'test',previous:'#12A3F0',hex:'#C2D3E4'});
 await el('shade-cancel').click();await page.reload();await edit();
 assert.equal(await hex.inputValue(),'#EEDD11');
 await hex.fill('#c2d3e4');await apply.click();await picker.waitFor({state:'hidden'});
 assert.deepEqual(writes[2],{id,mode:'test',previous:'#EEDD11',hex:'#C2D3E4'});
 assert.equal(await chip(entry(0)),'rgb(194, 211, 228)');
 role='admin';await page.reload();await edit();assert.equal(await hex.inputValue(),'#C2D3E4');
 await el('shade-clear').click();await picker.waitFor({state:'hidden'});
 assert.deepEqual(writes[3],{id,mode:'test',previous:'#C2D3E4',hex:null});
 assert.equal(await chip(entry(0)),'rgb(0, 128, 128)');
 assert.equal(await el('stock').innerText(),'5 each');
 assert((await el('item-barcode').innerText()).includes(barcode));
 role='office';full=false;await page.reload();await el('colour-summary').waitFor();
 assert.equal(await page.locator('.edit-shade:visible').count(),0);
 assert.equal(writes.length,4);assert.deepEqual(errors,[]);
 console.log('PASS edit conflict, full-access edit, admin clear, stock preserved and read-only access');
}finally{await browser.close();}
