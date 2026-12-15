// Offline UI exercise. The separate Python tests cover pricing and PDF generation.
import {JSDOM,VirtualConsole} from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const asset=name=>fs.readFileSync('production_history/static/'+name,'utf8');
const profile={currency:'BSD',name:'Fixture',email:'office@example.invalid',quote_terms:'',validity_days:30,default_vat_rate:'10.00',default_deposit_percent:'0.00'};
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const item=JSON.parse(fs.readFileSync('production_history/catalogue_starters.json','utf8')).find(p=>p.data.name==='UV Printing');
const id=item.id;

async function boot(area){
 const errors=[],requests=[],vc=new VirtualConsole();
 vc.on('jsdomError',e=>errors.push(e));
 const dom=new JSDOM(asset(area+'.html'),{url:'https://example.invalid/'+area+'/'+(area==='products'?id:'new'),runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,el=id=>w.document.getElementById(id);
 w.confirm=()=>true;
 const product={...item,active:true,version:2,data:{...item.data,unit:'Print',unit_price:'0.40',vat_rate:'10.00',pricing:{mode:'fixed',minimum:'0.00',options:[]}},
   uv_pricing:{enabled:true,source_version:3,retail_minimum:'0.50',cost_per_ml:'1.19',setup_fees:['0','10','25','50']}};
 const supplier={id,version:3,data:{cost:'1.19',currency:'BSD'}};
 w.fetch=async(url,opt={})=>{
  let result;
  const body=opt.body&&JSON.parse(opt.body);
  requests.push({url,body});
  if(url==='/api/session')result={me:{role:'admin',email:profile.email,permissions:{}},crm_enabled:true};
  else if(url==='/api/quotes/profile')result={data:{data:profile},default_terms:''};
  else if(url==='/api/invoices/defaults')result={terms:''};
  else if(url==='/api/invoices/sources?op=setup')result={profile:{data:profile}};
  else if(url.startsWith('/api/invoices/sources?op=customers')||url.endsWith('/images'))result={data:[],total:0};
  else if(url.startsWith('/api/products?'))result={data:[{id,data:product.data}],total:1};
  else if(url==='/api/products/'+id)result={data:product,supplier};
  else if(url==='/api/products/save'){
   result={data:{...product,data:body.data,version:3},supplier:{id,data:body.supplier,version:4}};
  }else if(url==='/api/products/configured-price'){
   if(!!body.width!==!!body.height)return {ok:false,status:400,json:async()=>({error:'INVALID_UV_SIZE'})};
   const common={vat_rate:'10.00',discount_percent:'0',finish:'',placement:''},fee=Number(body.setup_fee);
   const lines=[{...common,description:'UV Printing'+(body.width?'\nPrint size: '+body.width+' × '+body.height+' in':''),quantity:body.pieces,unit:'Each',unit_price:'0.40'}];
   if(fee)lines.push({...common,description:'UV Printing setup fee',quantity:'1',unit:'Job',unit_price:fee.toFixed(2)});
   const net=40*Number(body.pieces)+100*fee;
   result={product_id:id,version:2,lines,net_cents:net,vat_cents:net/10,total_cents:net+net/10,total_ml:'2',minimum_applied:true};
  }else{errors.push(new Error('Unexpected request '+url));throw errors.at(-1);}
  return {ok:true,status:200,json:async()=>structuredClone(result)};
 };
 w.eval(asset('pricing-picker.js'));
 w.eval(asset(area+'.js'));
 await tick();
 const check=()=>assert.equal(errors.length,0,errors.map(e=>e.stack).join('\n'));
 check();
 return {w,el,product,requests,check};
}
for(const area of ['quotes','invoices']){
 const {w,el,product,requests,check}=await boot(area);
 const root=el('pricing-picker'),lines=el(area==='quotes'?'lines':'direct-lines');
 const field=key=>root.querySelector('[data-pricing="'+key+'"]');
 const fill=(key,value)=>{field(key).value=value;field(key).dispatchEvent(new w.Event('input',{bubbles:true}));};
 const [calculate,add,close]=root.querySelectorAll('button');
 const click=async button=>{assert.ok(button&&!button.disabled,el('status').textContent);button.click();await tick();check();};
 await click(el(area==='quotes'?'find-product':'product-search-button'));
 const pick=async()=>{await click(el('product-results').querySelector('button'));assert.ok(!root.hidden,el('status').textContent);};
 await pick();
 assert.deepEqual([...field('setup_fee').options].map(o=>o.value),['0','10','25','50']);
 assert.equal(field('setup_fee').value,'0');
 assert.equal(field('cost_per_ml').value,'1.19');
 assert.match(root.textContent,/1–9 items BSD 0\.50 · 10\+ items BSD 0\.40/);
 fill('pieces','200');fill('ml_per_item','0.01');fill('width','1.5');
 await click(calculate);
 assert.ok(add.disabled);
 assert.match(root.textContent,/both print width and height/);
 fill('height','1.5');fill('setup_fee','25');
 await click(calculate);
 assert.match(root.textContent,/115\.50/);
 fill('cost_per_ml','1.23');
 assert.ok(add.disabled);
 await click(calculate);
 await click(add);
 assert.ok(root.hidden,el('status').textContent);
 assert.equal(lines.children.length,2);
 const value=(i,k)=>lines.children[i].querySelector('[data-field="'+k+'"]').value;
 assert.equal(value(0,'quantity'),'200');
 assert.equal(value(0,'unit_price'),'0.40');
 assert.equal(value(0,'unit'),'Each');
 assert.equal(value(0,'description'),'UV Printing\nPrint size: 1.5 × 1.5 in');
 assert.equal(value(1,'quantity'),'1');
 assert.equal(value(1,'unit_price'),'25.00');
 assert.match(value(1,'description'),/setup fee/);
 assert.equal(requests.at(-1).body.cost_per_ml,'1.23');
 assert.doesNotMatch(JSON.stringify([...lines.querySelectorAll('[data-field]')].map(i=>i.value)),/1\.23|0\.01|mL|supplier/);
 await pick();
 assert.equal(field('setup_fee').value,'0');assert.equal(field('width').value,'');assert.equal(field('cost_per_ml').value,'1.19');
 fill('pieces','100');fill('ml_per_item','0.02');await click(calculate);await click(add);
 assert.equal(lines.children.length,3);
 assert.equal(value(2,'description'),'UV Printing');
 await pick();
 fill('pieces','100');fill('ml_per_item','0.01');await click(calculate);
 product.uv_pricing.source_version++;
 await click(add);
 assert.match(root.textContent,/pricing changed/);
 assert.equal(lines.children.length,3);
 await click(close);
 while(lines.children.length<99)lines.append(lines.children[0].cloneNode(true));
 await pick();
 fill('pieces','100');fill('ml_per_item','0.01');fill('setup_fee','50');
 await click(calculate);await click(add);
 assert.match(root.textContent,/up to 100 items/);
 assert.equal(lines.children.length,99);
 await click(close);
 product.uv_pricing.enabled=false;product.data.pricing.mode='area';
 await pick();
 assert.ok(field('ml_per_item').disabled&&field('cost_per_ml').disabled&&field('setup_fee').disabled);
 assert.ok(!field('width').disabled);
 assert.equal(field('cost_per_ml').value,'');
 w.close();
}
{
 const {w,el,requests,check}=await boot('products');
 assert.equal(el('pricing-mode').value,'uv');
 assert.match(el('price-label').textContent,/per printed item/);
 assert.equal(el('s-cost').value,'1.19');
 assert.equal(el('p-unit').value,'Print');
 assert.ok(el('p-unit').disabled);
 el('s-cost').value='1.23';
 el('save').click();
 await tick();check();
 const saved=requests.find(r=>r.url==='/api/products/save')?.body;
 assert.ok(saved,el('status').textContent);
 assert.equal(saved.data.pricing.mode,'fixed');
 assert.equal(saved.data.unit,'Print');
 assert.equal(saved.data.unit_price,'0.40');
 assert.equal(saved.supplier.cost,'1.23');
 assert.equal(saved.supplier_version,3);
 assert.doesNotMatch(JSON.stringify(saved.data),/1\.23|uv_pricing/);
 assert.match(el('status').textContent,/Product saved/);
 w.close();
}
console.log('UV staff controls, product settings, quote and invoice previews, optional sizing, setup, revalidation, line limits and privacy passed.');
