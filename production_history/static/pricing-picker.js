'use strict';
(() => {
 // ShopVox stores each shirt price in Size, Print Area, Type order. The UI
 // can choose fabric first without reordering the stored or submitted values.
 function shirtMatrix(data){
  const p=data?.pricing;
  return p?.mode==='matrix'&&p.quantity_axis===-1&&/^(?:long sleeve )?t[ -]?shirts?$/i.test(data.name)&&
   p.axes.length===3&&p.axes[0].label==='Size'&&p.axes[1].label==='Print Area'&&p.axes[2].label==='Type'&&
   p.axes[2].values.includes('Cotton')&&p.axes[2].values.includes('Polyester');
 }
 function mount({root,api,run,editable,onAdd}){
  if(!root)return null;
  let product=null,result=null,revision=0,focusPending=false,fabric=null,scan=null;
  const fields={};
  const title=document.createElement('h3'),help=document.createElement('p'),inputs=document.createElement('div'),message=document.createElement('p');
  inputs.className='grid';message.setAttribute('role','status');
  root.append(title,help,inputs);
  const fabrics=document.createElement('div');
  fabrics.hidden=true;fabrics.className='actions';fabrics.setAttribute('role','group');fabrics.setAttribute('aria-label','Fabric');
  inputs.before(fabrics);
  function field(key,label,options){
   const lab=document.createElement('label');lab.textContent=label;
   const input=document.createElement(options?'select':'input');
   input.dataset.pricing=key;
   if(['width','height','dimension_unit'].includes(key))lab.className='print-size';
   if(options)for(const [value,text] of options)input.append(new Option(text,value));
   else{input.type='number';input.min='0.001';input.max='100000';input.step='0.001';}
   fields[key]=input;lab.append(input);inputs.append(lab);
   input.oninput=input.onchange=()=>{
    revision++;result=null;
    message.textContent=fabric===null?'Calculate again after changing the inputs.':
     !fabric?'Choose a fabric.':!fields.axis0.value?'Choose a size for '+fabric+'.':
     !fields.axis1.value?'Choose a print area.':'Select Calculate price to review the total.';
    update();
   };
   return input;
  }
  const uvKeys=['ml_per_item','cost_per_ml','setup_fee'];
  const inkMode=()=>!!product?.uv_pricing?.enabled;
  field('width','Width of one piece');field('height','Height of one piece');
  field('dimension_unit','Dimension units',[['in','Inches'],['ft','Feet']]);
  field('option','Priced option',[]);
  field('pieces','Quantity');fields.pieces.min='1';fields.pieces.max='1000000';fields.pieces.step='1';
  field('ml_per_item','Ink per item (mL)');
  field('cost_per_ml','Cost per mL (BSD)');
  field('setup_fee','Setup fee (once)',[]);
  for(const key of ['ml_per_item','cost_per_ml']){
   const input=fields[key];
   input.step=input.min='0.0001';input.inputMode='decimal';input.autocomplete='off';
  }
  fields.cost_per_ml.max='1000000';
  fields.ml_per_item.placeholder='Enter ink usage';
  const calculate=document.createElement('button'),add=document.createElement('button'),close=document.createElement('button');
  for(const [b,text] of [[calculate,'Calculate price'],[add,'Add priced item'],[close,'Close pricing']]){b.type='button';b.textContent=text;root.append(b);}
  root.append(message);root.hidden=true;
  function update(){
   const canEdit=editable();
   for(const i of Object.values(fields))i.disabled=!canEdit||root.hidden||i.closest('label').hidden;
   calculate.disabled=close.disabled=!canEdit;
   if(fabric!==null){
    for(const button of fabrics.querySelectorAll('button'))button.disabled=!canEdit||button.dataset.unpriced==='true';
    fields.axis0.disabled=!canEdit||!fabric;
    fields.axis1.disabled=!canEdit||!fields.axis0.value;
    calculate.disabled=!canEdit||!fabric||!fields.axis0.value||!fields.axis1.value;
   }
   add.disabled=!canEdit||!result;
   if(canEdit&&focusPending)queueMicrotask(()=>{
    const field=fabrics.querySelector('button:enabled')||(product?.data.pricing.mode==='area'?fields.width:product?.data.pricing.mode==='grid'?fields.option:fields.pieces);
    if(focusPending&&product&&editable()&&!field.matches(':disabled')){focusPending=false;field.focus();}
   });
  }
  function clear(){
   scan=null;fabric=null;delete root.dataset.shirt;fabrics.hidden=true;fabrics.replaceChildren();
   revision++;focusPending=false;product=null;result=null;root.hidden=true;title.textContent='';help.textContent='';message.textContent='';fields.option.replaceChildren();fields.setup_fee.replaceChildren();for(const k of Object.keys(fields))if(k.startsWith('axis')){fields[k].closest('label').remove();delete fields[k];}for(const k of ['width','height','pieces',...uvKeys])fields[k].value='';delete root.dataset.uv;update();
  }
  // Match physical choices only. Some imported catalogue axes have generic
  // names. A single exact physical value is safe, a quantity tier is not.
  function scannedValue(axis){
   if(!scan?.variant)return '';
   const tokens=scan.variant.toLowerCase().split(/\s+-\s+|[·,|]/).map(v=>v.trim());
   const physical=/^(size|type|material|fabric|capacity|stock|colou?r|style|application|attribute [0-9]+)$/i.test(axis.label);
   // An older import uses "Print" for container capacities.
   const capacity=/^print$/i.test(axis.label)&&axis.values.every(v=>/^\d+(?:[.]\d+)?\s*(?:fl\s*)?(?:oz[.]?|ml|l)$/i.test(v));
   if(!physical&&!capacity)return '';
   const matches=axis.values.filter(value=>tokens.includes(value.trim().toLowerCase()));
   if(matches.length===1)return matches[0];
   if(fabric&&axis===product.data.pricing.axes[0]){
    const valid=[...fields.axis0.options].map(o=>o.value).filter(v=>v&&fitsScannedSize(v,tokens));
    if(valid.length===1)return valid[0];
   }
   return '';
  }
  function fitsScannedSize(band,tokens){
   const sizes=['xs','s','m','l','xl','2xl','3xl','4xl','5xl','6xl'];
   const picks=tokens.filter(t=>sizes.includes(t));
   if(picks.length!==1)return false;
   const [first,last=first]=band.toLowerCase().split('-');
   return sizes.includes(first)&&sizes.indexOf(first)<=sizes.indexOf(picks[0])&&sizes.indexOf(picks[0])<=sizes.indexOf(last);
  }
  function checkScan(){
   const p=product.data.pricing;
   if(!scan||p.mode!=='matrix')return;
   for(const [i,axis] of p.axes.entries()){
    if(i===p.quantity_axis)continue;
    const expected=scannedValue(axis);
    const actual=fabric!==null&&i===2?fabric:fields['axis'+i].value;
    if(!actual)throw Error('Choose an available '+axis.label+' before calculating.');
    if(fabric&&i===0&&!expected&&scan.variant){
     const tokens=scan.variant.toLowerCase().split(/\s+-\s+|[·,|]/).map(v=>v.trim());
     if(axis.values.some(b=>fitsScannedSize(b,tokens))&&!fitsScannedSize(actual,tokens))
      throw Error('Choose the size range that includes the scanned size.');
    }
    if(expected&&actual!==expected)throw Error('The scanned item requires '+axis.label+' '+expected+'. Review the options or close pricing to choose a different item.');
   }
  }
  function shirtChoices(p){
   const priced=p.options.filter(o=>Number(o.price)>0);
   const size=field('axis0','Size',[]),area=field('axis1','Print area',[]);
   const label=document.createElement('strong');label.textContent='Fabric';
   fabric='';root.dataset.shirt='true';fabrics.hidden=false;fabrics.append(label);
   function choices(input,placeholder,values){
    const old=input.value;
    input.replaceChildren(new Option(placeholder,''),...values.map(v=>new Option(v,v)));
    // Never silently substitute a different size or print area after switching fabric.
    if(values.includes(old))input.value=old;
   }
   function areas(){
    choices(area,'Choose print area',p.axes[1].values.filter(v=>priced.some(o=>
     o.values[2]===fabric&&o.values[0]===size.value&&o.values[1]===v)));
   }
   const invalidate=size.onchange;
   size.oninput=size.onchange=()=>{areas();invalidate();};
   for(const value of p.axes[2].values){
    const button=document.createElement('button');
    button.type='button';button.textContent=value;button.setAttribute('aria-pressed','false');
    const sizes=p.axes[0].values.filter(v=>priced.some(o=>o.values[2]===value&&o.values[0]===v));
    button.dataset.unpriced=String(!sizes.length);
    const choose=()=>{
     if(!sizes.length||fabric===value)return;
     fabric=value;
     for(const b of fabrics.querySelectorAll('button')){
      b.setAttribute('aria-pressed',String(b===button));b.classList.toggle('primary',b===button);
     }
     choices(size,'Choose size',sizes);areas();invalidate();
    };
    button.onclick=()=>{if(editable())choose();};
    fabrics.append(button);
    if(scannedValue(p.axes[2])===value)choose();
   }
   if(!fabric)choices(size,'Choose size',[]);
   const selected=scannedValue(p.axes[0]);
   if(fabric&&selected&&[...size.options].some(o=>o.value===selected))size.value=selected;
   areas();
   inputs.append(fields.pieces.closest('label'));
  }
  function matrixChoices(changed=-1){
   const p=product?.data.pricing;if(p?.mode!=='matrix')return;
   let choices=p.options.filter(o=>Number(o.price)>0);
   p.axes.forEach((axis,i)=>{if(i===p.quantity_axis)return;const input=fields['axis'+i],old=input.value;
    if(i>changed){
     const values=axis.values.filter(v=>choices.some(o=>o.values[i]===v));
     if(values.every(v=>/^\d+$/.test(v)))values.sort((a,b)=>Number(a)-Number(b));
     const matched=scannedValue(axis);
     input.replaceChildren(...values.map(v=>new Option(v,v)));
     if(scan&&values.length>1){input.prepend(new Option('Choose '+axis.label,''));input.value='';}
     if(matched&&values.includes(matched))input.value=matched;
     else if(values.includes(old))input.value=old;
    }
    if(input.value||!scan)choices=choices.filter(o=>o.values[i]===input.value);
   });
  }
  function open(p,scanned=null){
   clear();if(!p?.active||!p.data?.pricing||!editable(true))throw Error('This product is not ready for pricing.');
   scan=scanned;product=p;root.hidden=false;title.textContent=p.data.name;
   const mode=p.data.pricing.mode;
   help.textContent='Prices are before VAT. The complete calculated order is added as 1 Job; dimensions or copy counts are retained in the description. Edit those inputs here, then calculate.';
   const ink=inkMode();
   for(const key of uvKeys)fields[key].closest('label').hidden=!ink;
   for(const key of ['width','height','dimension_unit'])fields[key].closest('label').hidden=!ink&&mode!=='area';
   fields.width.closest('label').firstChild.textContent=ink?'Print width (optional)':'Width of one piece';
   fields.height.closest('label').firstChild.textContent=ink?'Print height (optional)':'Height of one piece';
   if(ink){
    root.dataset.uv='true';
    title.textContent=p.data.name+' · Ink pricing';
    help.textContent='Ink usage and cost stay private. Customers see the price per item and any setup fee. Optional dimensions appear on the document without changing the price.';
    fields.cost_per_ml.value=p.uv_pricing.cost_per_ml;
    for(const fee of p.uv_pricing.setup_fees)fields.setup_fee.append(new Option(fee==='0'?'No setup fee':'BSD '+fee+'.00',fee));
    fields.setup_fee.value='0';
   }
   const order=ink?['pieces','setup_fee','ml_per_item','cost_per_ml','width','height','dimension_unit','option']:['width','height','dimension_unit','option','pieces',...uvKeys];
   for(const key of order)inputs.append(fields[key].closest('label'));
   fields.option.closest('label').hidden=mode!=='grid';
   fields.dimension_unit.value='in';fields.pieces.value='1';
   if(shirtMatrix(p.data)){
    shirtChoices(p.data.pricing);
    help.textContent='Choose a fabric to see available sizes and print areas.';
   }else if(mode==='matrix'){
    p.data.pricing.axes.forEach((axis,i)=>{if(i===p.data.pricing.quantity_axis)return;const input=field('axis'+i,axis.label,[]);input.closest('label').hidden=axis.values.length===1;const change=input.onchange;input.oninput=input.onchange=()=>{matrixChoices(i);change();};});
    matrixChoices();
    help.textContent=p.data.pricing.basis==='quantity'?'Enter the actual order quantity. The rate changes at each minimum quantity threshold; VAT is added separately.':'Choose the product options and quantity. Prices are before VAT.';
   }
   if(mode==='grid')for(const o of p.data.pricing.options.filter(o=>Number(o.price)>0))fields.option.append(new Option(o.label+' · '+o.copies+' copies · BSD '+o.price+' per run',o.label));
   fields.pieces.closest('label').firstChild.textContent=ink?'Quantity':mode==='grid'||p.data.pricing.basis==='run'?'Number of runs':mode==='area'?'Number of pieces':'Quantity ('+p.data.unit+')';
   if(ink){
    const retail=Math.max(Number(p.data.unit_price),Number(p.uv_pricing.retail_minimum)).toFixed(2);
    message.textContent='Minimum per print before VAT · 1–9 items BSD '+retail+' · 10+ items BSD '+p.data.unit_price;
   }else message.textContent=fabric!==null?'Prices are before VAT.':'Enter the order details and calculate the price.';
   if(scan?.variant)title.textContent+=' · '+scan.variant;
   focusPending=true;update();root.scrollIntoView?.({block:'nearest'});
  }
  function body(){
   if(inkMode()){
    const b={product_id:product.id,version:product.version,source_version:product.uv_pricing.source_version};
    for(const key of ['pieces',...uvKeys,'width','height','dimension_unit']){
     const field=fields[key];
     if(field.validity.badInput)throw Error('Check the numbers in the UV Printing fields.');
     b[key]=field.value;
    }
    return b;
   }
   const p=product.data.pricing,mode=p.mode;
   const option=fabric!==null?JSON.stringify([fields.axis0.value,fields.axis1.value,fabric]):
    mode==='matrix'?JSON.stringify(p.axes.map((a,i)=>i===p.quantity_axis?'':fields['axis'+i].value)):
    mode==='grid'?fields.option.value:'';
   return {product_id:product.id,version:product.version,width:mode==='area'?fields.width.value:'',height:mode==='area'?fields.height.value:'',dimension_unit:mode==='area'?fields.dimension_unit.value:'',pieces:fields.pieces.value,option};
  }
  function verifyInk(r,b,current){
   const lines=r.lines,fee=Number(b.setup_fee),line=lines?.[0],setup=lines?.[1];
   const cents=value=>Math.round(Number(value)*100);
   const cost=cents(line?.unit_price),taxRate=cents(current.data.vat_rate);
   const printing=cost*Number(b.pieces),tax=n=>Math.floor((n*taxRate+5000)/10000);
   return Array.isArray(lines)&&lines.length===(fee?2:1)&&line?.unit==='Each'&&line.quantity===b.pieces&&
    Number.isSafeInteger(cost)&&cost>=cents(current.data.unit_price)&&
    lines.every(l=>l.vat_rate===current.data.vat_rate&&l.discount_percent==='0')&&
    (!fee||(setup?.unit==='Job'&&setup.quantity==='1'&&cents(setup.unit_price)===fee*100))&&
    r.net_cents===printing+fee*100&&r.vat_cents===tax(printing)+tax(fee*100);
  }
  async function price(){
   checkScan();
   const start=revision,p=product,b=body(),current=(await api('/api/products/'+p.id)).data;
   if(start!==revision||product!==p)return null;
   if(current.version!==p.version||!current.active||current.uv_pricing?.source_version!==p.uv_pricing?.source_version){result=null;message.textContent='Product pricing changed. Search for this product again to review its current settings.';throw Error(message.textContent);}
   const r=await api('/api/products/configured-price',b);
   if(start!==revision||product!==p||!editable(true))return null;
   if(r?.product_id!==p.id||r.version!==p.version||!Number.isSafeInteger(r.net_cents)||r.net_cents<=0||!Number.isSafeInteger(r.vat_cents)||r.vat_cents<0||r.total_cents!==r.net_cents+r.vat_cents||
      (inkMode()?!verifyInk(r,b,current):r.line?.quantity!=='1'||r.line?.unit!=='Job'||Math.round(Number(r.line.unit_price)*100)!==r.net_cents))throw Error('The price could not be verified. Calculate again.');
   return r;
  }
  const amount=n=>'BSD '+(n/100).toFixed(2);
  function show(r){
   result=r;
   let note='';
   if(fabric!==null){
    const pieces=Number(fields.pieces.value);
    const rate=product.data.pricing.options.find(o=>o.values[2]===fabric&&
     o.values[0]===fields.axis0.value&&o.values[1]===fields.axis1.value);
    if(rate&&Math.round(Number(rate.price)*100)*pieces===r.net_cents){
     note=fabric+' · '+pieces+' × BSD '+rate.price+' each · ';
    }
   }
   if(inkMode()){
    const [print,fee]=r.lines;
    note=print.quantity+' × BSD '+print.unit_price+' each'+(fee?' + BSD '+fee.unit_price+' setup':'')+' · '+r.total_ml+' mL total\n';
    note+=r.minimum_applied?'Minimum applied · ':'Ink cost × '+r.multiplier+' · ';
   }
   message.textContent=note+amount(r.net_cents)+' before VAT + '+amount(r.vat_cents)+' VAT = '+amount(r.total_cents)+'.';
   if(inkMode())message.scrollIntoView?.({block:'nearest'});
   update();
  }
  function submit(adding){
   return run(async()=>{
    if(!product||!editable(true)||(adding&&!result))return;
    const start=revision,previous=result;
    result=null;
    try{
     const r=await price();
     if(!r)return;
     if(!adding){show(r);return;}
     if(JSON.stringify(r)!==JSON.stringify(previous)){
      show(r);message.textContent+=' Price changed. Review it and click Add again.';return;
     }
     const items=inkMode()?[...r.lines]:[r.line];
     if(scan)items[0]=scan.transform(items[0]);
     onAdd(...items);
     clear();
    }catch(error){
     if(start===revision&&product){message.textContent=error.message;update();}
     throw error;
    }
   });
  }
  calculate.onclick=()=>submit(false);
  add.onclick=()=>submit(true);
  root.addEventListener('keydown',event=>{
   if(inkMode()&&event.key==='Enter'&&event.target.tagName==='INPUT'){
    event.preventDefault();if(!calculate.disabled)calculate.click();
   }
  });
  close.onclick=clear;
  return {open,clear,update,clearStock:()=>{if(scan)clear();}};
 }
 window.CustomUPricingPicker={mount,shirtMatrix,messages:{
   PRICING_CHANGED:'The saved price changed. Search for the product again and review its new price.',
   PRICING_UNAVAILABLE:'This product or option has no active price. Review its pricing in Products.',
   INVALID_PRICING_REQUEST:'Review the selected product and pricing inputs, then calculate again.',
   INVALID_PRICING_QUANTITY:'Enter a whole-number quantity from 1 to 1,000,000.',
   INVALID_PRICING_DIMENSIONS:'Enter positive width and height, with at most three decimals, up to 100,000.',
   INVALID_UV_USAGE:'Enter the ink used per printed item in mL, greater than 0 with up to four decimal places.',
   INVALID_UV_COST:'Enter a positive ink cost in BSD per mL with up to four decimal places.',
   INVALID_UV_SIZE:'Enter both print width and height or leave both blank. Use positive sizes with up to three decimal places.',
   INVALID_UV_SETUP:'Select a setup fee from the list, or choose No setup fee.',
   INVALID_PRICING_TOTAL:'The calculated price is below one cent or exceeds BSD 1,000,000. Review the quantity and dimensions.',
   PRICING_DESCRIPTION_TOO_LONG:'Shorten the product description in Products, then select it again.'
  }};
})();
