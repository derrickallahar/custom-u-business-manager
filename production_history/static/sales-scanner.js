/* Keyboard barcode reader for draft sales documents. Lookup is read-only.
   No barcode, stock count or internal product ID is saved on the document. */
'use strict';
(() => {
 const messages={
  NOT_FOUND:'No matching barcode. Link the printed code to the item in Inventory, or try its Custom U label.',
  INVALID_CODE:'Enter one barcode without spaces.',
  ITEM_INACTIVE:'This item is archived. Ask an administrator to review it in Inventory.',
  PRODUCT_INACTIVE:'This product is archived. Check the sales catalogue before adding it.',
  REQUEST_FAILED:'Barcode lookup is unavailable. Try again.',
  WRONG_MODE:'This barcode belongs to another stock mode. Check the document mode and the label.'
 };
 function mount({kind,api,can,draft,mode,busy,lines,append,search,pricing,area,status}){
  const el=id=>document.getElementById(id),trigger=el('scan-product');
  if(!trigger)return;
  const style=document.createElement('style');
  style.textContent=`
#sales-scan-dialog{width:min(450px,94vw);max-height:90dvh;overflow:auto;border:1px solid #d8dfe8;padding:24px;border-radius:14px;color:#20242a;box-shadow:0 22px 70px #11182742}
#sales-scan-dialog::backdrop{background:#161e30a8}
#sales-scan-dialog h2,#sales-scan-dialog p{margin:0 0 12px}
#sales-scan-dialog .actions{margin:14px 0 0;display:flex;gap:8px;flex-wrap:wrap}
#sales-scan-dialog input{width:100%;min-width:0;display:block;margin-top:5px;font-size:16px}
#sales-scan-dialog label{display:block;font-weight:600;margin:12px 0}
#sales-result{white-space:pre-line;overflow-wrap:anywhere;background:#f4f6fa;border-radius:8px;padding:12px;line-height:1.55}
#sales-message{overflow-wrap:anywhere;font-size:15px}
#sales-message[data-error=true],#sales-hint{color:#a2162a}
#sales-hint{display:block;font-size:14px}
#scan-product{display:inline-flex;gap:9px;align-items:center;margin:4px 0 12px}
#scan-product::before{content:'';display:inline-block;width:21px;height:15px;background:repeating-linear-gradient(90deg,currentColor 0 2px,transparent 2px 4px,currentColor 4px 5px,transparent 5px 7px)}
#scan-product[hidden],#sales-scan-dialog [hidden],#sales-hint:empty{display:none!important}
@media print{#scan-product,#sales-hint,#sales-scan-dialog{display:none!important}}
`;
  document.head.append(style);
  const dialog=document.createElement('dialog');
  dialog.id='sales-scan-dialog';dialog.setAttribute('aria-labelledby','sales-title');
  dialog.innerHTML=`
   <h2 id="sales-title">Scan barcode</h2>
   <p class="muted">Scan a Custom U label or a linked supplier barcode. Adding an item leaves stock unchanged.</p>
   <label>Barcode<input id="sales-code" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
   <button type="button" id="sales-lookup">Find item</button>
   <hr>
   <p id="sales-message" role="status"></p>
   <div id="sales-result" hidden></div>
   <label hidden>Quantity<input id="sales-qty" type="number" min="0.001" step="0.001" max="1000000" inputmode="decimal"></label>
   <label hidden>Selling price per unit (BSD before VAT)<input id="sales-price" type="number" min="0" max="1000000" step="0.01" inputmode="decimal"></label>
   <div class="actions"><button type="button" class="primary" id="sales-add" hidden></button>
    <button type="button" id="sales-custom" hidden>Add as custom item</button>
    <button type="button" id="sales-cancel">Cancel</button></div>`;
  document.body.append(dialog);
  const input=el('sales-code'),qty=el('sales-qty'),price=el('sales-price'),add=el('sales-add'),custom=el('sales-custom');
  const note=el('sales-message'),result=el('sales-result'),lookup=el('sales-lookup'),hint=el('sales-hint');
  let match=null,revision=0,timer,scope=null,currentDraft=null,loading=false;
  const allowed=()=>!!draft()&&draft().status==='draft'&&can('inventory.view')&&can('products.view')&&
   can(kind+'s.view')&&can(kind+'s.'+(draft().version?'edit':'create'));
  const ready=()=>allowed()&&!busy()&&!dialog.open&&!document.querySelector('dialog[open]');
  const valid=()=>draft()===currentDraft&&scope===mode()&&allowed()&&dialog.open;
  function message(text,error=false){note.textContent=text;note.dataset.error=String(error);}
  function lock(value){
   loading=value;lookup.disabled=add.disabled=custom.disabled=qty.disabled=price.disabled=value;
   input.readOnly=value;
  }
  function reset(){
   clearTimeout(timer);revision++;match=null;lock(false);result.textContent='';message('');
   result.hidden=add.hidden=custom.hidden=qty.parentNode.hidden=price.parentNode.hidden=true;
   price.value='';qty.value='1';
  }
  function clear(){
   reset();currentDraft=null;scope=null;input.value='';hint.textContent='';
   if(dialog.open)dialog.close();
  }
  function update(){
   trigger.hidden=!allowed();trigger.disabled=busy()||trigger.hidden;
   if(dialog.open&&!valid())clear();
   if(mode()||trigger.hidden)hint.textContent='';
  }
  function open(code=''){
   if(!ready())return;
   reset();hint.textContent='';
   if(!mode()){
    const msg='Choose TEST or LIVE under Document mode before scanning.';
    status(msg);hint.textContent=msg;el('mode').focus();return;
   }
   if(lines.children.length>=100){hint.textContent='This draft already has 100 items.';return;}
   scope=mode();currentDraft=draft();
   el('sales-title').textContent='Scan barcode · '+scope.toUpperCase();
   input.value=code;dialog.showModal();input.focus();
   if(code)find();
  }
  async function resolve(code,token){
   const args=new URLSearchParams({code,mode:scope,document:kind});
   const stock=(await api('/api/inventory/sales-scan?'+args)).data;
   if(token!==revision||!valid())return;
   if(!stock?.id||!stock.name||!stock.barcode||stock.product_id===undefined)throw Error('Item could not be verified. Please scan again.');
   const product=stock.product_id?(await api('/api/products/'+encodeURIComponent(stock.product_id))).data:null;
   if(token!==revision||!valid())return;
   if(stock.product_id&&(!product?.active||product.id!==stock.product_id||!product.data?.name))throw Error(messages.PRODUCT_INACTIVE);
   const type=!product?'custom':product.data.pricing?'pricing':area()?.accepts(product.id)?'area':'flat';
   if(type==='flat'&&!/^[0-9]{1,7}(\.[0-9]{1,2})?$/.test(product.data.unit_price))throw Error('Review this product’s selling price in Products before adding it.');
   return {stock,product,type,code};
  }
  function review(found){
   match=found;
   const {stock,product,type}=match,d=product?.data;
   const details=[[stock.name,stock.variant].filter(Boolean).join(' · ')];
   if(stock.matched_by==='name'||d&&d.name!==stock.name)details.push('Catalogue match · '+d.name);
   if(type==='flat')details.push('BSD '+d.unit_price+' / '+d.unit+' before VAT · VAT '+d.vat_rate+'%');
   if(type==='custom')details.push('Stock unit · '+stock.unit);
   if(stock.uncounted)details.push('First stock count pending');
   result.textContent=details.join('\n');result.hidden=add.hidden=false;
   qty.parentNode.hidden=type!=='flat'&&type!=='custom';
   custom.hidden=price.parentNode.hidden=type!=='custom';
   add.textContent=type==='flat'?'Add to '+kind:type==='custom'?'Find saved product':'Configure price';
   message(type==='custom'?'No linked selling price. Find a saved product or enter a price for this draft.':
    type==='flat'?'Review the item and quantity before adding.':'Check the options and quantity in the price calculator.');
  }
  async function find(){
   if(loading||!valid())return;
   reset();
   const token=revision,code=input.value.trim();
   if(!/^[!-~]{1,120}$/.test(code))return message(messages.INVALID_CODE,true);
   lock(true);message('Looking up the barcode…');
   try{
    const found=await resolve(code,token);
    if(found)review(found);
   }catch(e){if(token===revision)message(e.message,true);}
   finally{if(token===revision){lock(false);input.focus();input.select();}}
  }
  function checkLength(text){
   if(text.length>1000)throw Error('The complete description is too long. Shorten it in Products or add a custom line.');
   return text;
  }
  function transform(stock,expected,owner){
   return line=>{
    if(!allowed()||mode()!==expected||draft()!==owner)throw Error('This draft changed. Scan the item again.');
    const variant=stock.variant?.trim();
    const present=line.description.split(/[·\n]/).some(v=>v.trim().toLowerCase()===variant?.toLowerCase());
    const extra=variant&&!present?'\nVariant · '+variant:'';
    return {...line,description:checkLength(line.description+extra),_scanMode:expected};
   };
  }
  async function apply(asCustom=false){
   if(!match||!valid()||loading)return;
   const {stock,type,product,code}=match;
   if(code!==input.value.trim()){reset();return;}
   if(type==='custom'&&!asCustom){clear();search(stock.name);return;}
   if(type==='flat'||type==='custom'){
    if(!/^[0-9]{1,7}(\.[0-9]{1,3})?$/.test(qty.value)||!qty.checkValidity()){message('Enter a valid quantity greater than zero.',true);qty.focus();return;}
    if(asCustom&&(!/^[0-9]{1,7}(\.[0-9]{1,2})?$/.test(price.value)||!price.checkValidity())){message('Enter the selling price before VAT, with up to two decimal places.',true);price.focus();return;}
   }
   clearTimeout(timer);
   const token=revision;
   lock(true);message('Checking current details…');
   try{
    const fresh=await resolve(code,token);
    if(!fresh)return;
    if(JSON.stringify(fresh)!==JSON.stringify(match)){
     const previousQty=qty.value;reset();review(fresh);qty.value=previousQty;message('This item or its pricing changed. Review it before continuing.',true);return;
    }
    if(lines.children.length>=100)throw Error('This draft already has 100 items.');
    if(type==='pricing'||type==='area'){
     const picker=type==='pricing'?pricing():area();
     if(!picker)throw Error('Refresh the page to load the pricing controls.');
     const scan={variant:stock.variant,mode:scope,transform:transform(stock,scope,currentDraft)};
     picker.open(type==='pricing'?product:product.id,scan);
     clear();
     status('Check the scanned variant, select the remaining options and calculate the price.');return;
    }
    const d=product?.data;
    const description=checkLength([d?.name||stock.name,stock.variant,d?.description].filter(Boolean).join('\n'));
    const line={description,quantity:qty.value,unit:d?.unit||stock.unit,unit_price:d?.unit_price??price.value,
     vat_rate:d?.vat_rate,finish:d?.finish,placement:d?.placement};
    append(line,scope);clear();
    const msg='Added '+line.quantity+' × '+(d?.name||stock.name)+'. Review the draft before saving.';
    hint.textContent=msg;status(msg);
   }catch(e){if(token===revision){reset();message(e.message,true);}}
   finally{if(token===revision)lock(false);}
  }
  trigger.onclick=()=>open();
  el('sales-cancel').onclick=clear;
  dialog.oncancel=e=>{e.preventDefault();clear();};
  lookup.onclick=find;
  add.onclick=()=>apply(false);custom.onclick=()=>apply(true);
  input.oninput=()=>{
   if(loading)return;
   reset();
   if(/^CU-[ST]-\d{8,}$/i.test(input.value.trim())||window.CustomUBarcodeInput?.isPackage?.(input.value.trim()))timer=setTimeout(find,240);
  };
  input.onkeydown=e=>{
   if(e.key==='Enter'||(e.key==='Tab'&&!e.shiftKey&&!match&&input.value.trim())){
    e.preventDefault();if(!e.repeat&&!loading)find();
   }
  };
  window.CustomUBarcodeInput?.listen({allowed:ready,onScan:open});
  update();
  return {clear,update};
 }
 window.CustomUSalesScanner={mount,messages};
})();
