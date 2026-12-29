// Imported catalogue headers sometimes describe the price option poorly.
import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const doc=new JSDOM('<section id="price"></section>',{runScripts:'outside-only'});
const w=doc.window,root=w.document.getElementById('price');
w.eval(readFileSync('production_history/static/pricing-picker.js','utf8'));
const picker=w.CustomUPricingPicker.mount({root,editable:()=>true,api:async()=>{throw Error('unexpected call');},
 run:fn=>fn(),onAdd:()=>{throw Error('unexpected add');}});
const select=n=>root.querySelector('[data-pricing=axis'+n+']');
const option=(...values)=>({values,price:'3.99'});
const open=(name,axes,options,variant)=>{
 picker.open({active:true,data:{name,unit:'Each',pricing:{mode:'matrix',quantity_axis:-1,axes,options}}},
  {variant,transform:x=>x});
};
for(const label of ['Attribute 1','Attribute 2','Attribute 3','Application','Print']){
 open('Example container',[{label,values:['8oz.','14oz.']}],[option('8oz.'),option('14oz.')],'14oz.');
 assert.equal(select(0).value,'14oz.');
}
open('Sample decoration',[{label:'Print',values:['Front','Both']}],[option('Front'),option('Both')],'Front');
assert.equal(select(0).value,'');
for(const name of ['T-Shirts','Long Sleeve T-Shirts']){
 const axes=[{label:'Size',values:['XS-XL','S-XL','2XL']},{label:'Print Area',values:['Front','Both']},
  {label:'Type',values:['Cotton','Polyester']}];
 const rows=[option('XS-XL','Front','Cotton'),option('S-XL','Both','Polyester'),option('2XL','Both','Polyester')];
 for(const [fabric,size] of [['Cotton','XS-XL'],['Polyester','S-XL']]){
  open(name,axes,rows,'M - '+fabric+' - White');
  assert.equal(select(0).value,size);
  assert.equal(select(1).value,'');
  assert.equal(root.querySelector('button[aria-pressed=true]').textContent,fabric);
 }
}
doc.window.close();
console.log('PASS grouped shirt sizes, fabric, imported attributes, capacities and explicit decoration selection.');
