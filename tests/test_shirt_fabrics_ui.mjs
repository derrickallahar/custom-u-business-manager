// Offline checks with deliberately fictional sizes, print areas and rates.
import {JSDOM,VirtualConsole} from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const asset=name=>fs.readFileSync('production_history/static/'+name,'utf8');
const id='17800000-0000-4000-8000-000000000001';
const option=(size,area,fabric,price)=>({values:[size,area,fabric],price});
function fixture(name){
 const axes=[{label:'Size',values:['A','B','C']},{label:'Print Area',values:['A1','B2']},{label:'Type',values:['Cotton','Polyester']}];
 const options=[option('B','B2','Polyester','8.01'),option('A','A1','Cotton','7.03'),
  option('B','A1','Cotton','9.09'),option('C','A1','Polyester','6.06'),option('B','B2','Cotton','0.00'),
  option('A','A1','Polyester',''),option('B','A1','Polyester','4.02')];
 return {id,active:true,version:2,data:{code:'TEST-SHIRT',name,description:'',category:'Test',unit:'Each',finish:'',placement:'',
  vat_rate:'0.00',unit_price:'',pricing:{mode:'matrix',axes,options,quantity_axis:-1,basis:'each',minimum:'0.00'}}};
}
const flush=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
async function boot(area,product){
 const errors=[],requests=[],vc=new VirtualConsole();
 vc.on('jsdomError',err=>errors.push(err.message));
 const url='https://fixture.example.invalid/'+area+'/'+(area==='products'?id:'new');
 const dom=new JSDOM(asset(area+'.html'),{url,runScripts:'outside-only',virtualConsole:vc});
 const w=dom.window,el=id=>w.document.getElementById(id);
 const profile={name:'Test studio',quote_terms:'',default_deposit_percent:'0',default_vat_rate:'0',validity_days:30};
 w.confirm=()=>true;
 w.fetch=async(path,opts={})=>{
  const body=opts.body&&JSON.parse(opts.body);let data;
  if(body)requests.push({path,body});
  if(path==='/api/session')data={me:{role:'admin',email:'example@example.invalid'},crm_enabled:true};
  else if(path==='/api/quotes/profile')data={data:{data:profile}};
  else if(path==='/api/invoices/defaults')data={terms:''};
  else if(path==='/api/invoices/sources?op=setup')data={profile:{data:profile}};
  else if(path.startsWith('/api/invoices/sources?op=customers')||path.endsWith('/images'))data={data:[],total:0};
  else if(path.startsWith('/api/products?'))data={data:[product],total:1};
  else if(path==='/api/products/'+id)data={data:product};
  else if(path==='/api/products/save')data={data:{...product,data:body.data,version:3},supplier:{id,data:body.supplier,version:1}};
  else if(path==='/api/products/configured-price'){
   const row=product.data.pricing.options.find(o=>JSON.stringify(o.values)===body.option);
   if(!row||!(Number(row.price)>0))throw Error('Unpriced choice');
   const net=Math.round(Number(row.price)*100)*Number(body.pieces);
   data={product_id:id,version:2,net_cents:net,vat_cents:0,total_cents:net,
    line:{description:row.values.join(' '),unit:'Job',quantity:'1',unit_price:(net/100).toFixed(2),vat_rate:'0.00'}};
  }else{errors.push(path);throw Error('Unexpected request');}
  return {ok:true,json:async()=>structuredClone(data)};
 };
 w.eval(asset('pricing-picker.js'));w.eval(asset(area+'.js'));await flush();
 const click=async b=>{assert.ok(b&&!b.disabled,el('status').textContent);b.click();await flush();assert.deepEqual(errors,[]);};
 return {w,el,requests,click};
}
for(const name of ['T-Shirts','Long Sleeve T-Shirts']){
 for(const area of ['quotes','invoices']){
  const p=fixture(name),{el,w,requests,click}=await boot(area,p),root=el('pricing-picker');
  const field=key=>root.querySelector('[data-pricing="'+key+'"]');
  const options=key=>[...field(key).options].map(o=>o.value).filter(Boolean);
  const select=(key,value)=>{field(key).value=value;field(key).dispatchEvent(new w.Event('input',{bubbles:true}));};
  const button=label=>[...root.querySelectorAll('button')].find(b=>b.textContent===label);
  const pick=()=>click(el('product-results').querySelector('button'));
  await click(el(area==='quotes'?'find-product':'product-search-button'));await pick();
  const calc=button('Calculate price'),add=button('Add priced item');
  assert.ok(calc.disabled&&add.disabled&&field('axis0').disabled);
  assert.equal(w.document.activeElement,button('Cotton'));
  await click(button('Polyester'));assert.deepEqual(options('axis0'),['B','C']);
  select('axis0','C');select('axis1','A1');await click(calc);assert.ok(!add.disabled);
  await click(button('Cotton'));assert.ok(add.disabled&&calc.disabled);
  assert.equal(field('axis0').value,'');assert.deepEqual(options('axis0'),['A','B']);
  select('axis0','B');assert.deepEqual(options('axis1'),['A1']);
  select('axis1','A1');select('pieces','3');await click(calc);
  assert.match(root.textContent,/Cotton · 3 × BSD 9.09 each/);
  assert.deepEqual(JSON.parse(requests.at(-1).body.option),['B','A1','Cotton']);
  await click(button('Polyester'));assert.ok(add.disabled);
  assert.equal(field('axis0').value,'B');assert.equal(field('axis1').value,'A1');
  select('axis1','B2');await click(calc);assert.match(root.textContent,/Polyester · 3 × BSD 8.01 each/);
  await click(button('Cotton'));assert.equal(field('axis1').value,'');
  assert.ok(calc.disabled&&add.disabled);
  select('axis0','A');select('axis1','A1');await click(calc);await click(add);
  const lines=el(area==='quotes'?'lines':'direct-lines');
  assert.equal(lines.querySelector('[data-field="description"]').value,'A A1 Cotton');
  assert.equal(lines.querySelector('[data-field="unit_price"]').value,'21.09');
  await pick();assert.ok(calc.disabled&&add.disabled);assert.equal(button('Cotton').getAttribute('aria-pressed'),'false');
  await click(button('Close pricing'));
  p.data.name='Other matrix';await pick();
  assert.equal(button('Cotton'),undefined);
  assert.deepEqual(options('axis2'),['Cotton']);
  w.close();
 }
 const p=fixture(name),{el,w,requests,click}=await boot('products',p);
 const tables=el('pricing-options').querySelectorAll('.shirt-prices');
 assert.equal(tables.length,3);
 assert.deepEqual([...tables[0].querySelectorAll('thead th')].map(cell=>cell.textContent),['A','Cotton','Polyester']);
 assert.equal(el('pricing-options').querySelectorAll('[data-matrix-index]').length,p.data.pricing.options.length);
 const input=tables[1].rows[1].cells[1].querySelector('input');
 assert.equal(input.value,'9.09');input.value='2.37';
 await click(el('save'));
 assert.equal(requests.length,1);
 const expected=structuredClone(p.data.pricing);expected.options[2].price='2.37';
 assert.deepEqual(requests[0].body.data.pricing,expected);
 assert.match(el('status').textContent,/Product saved/);
 w.close();
}
console.log('PASS · Fabric choices, dependent sizes and print areas, pricing requests, item prices and product editor indices.');
