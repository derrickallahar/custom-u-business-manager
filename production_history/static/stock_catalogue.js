/* Product selection only. The server resolves the product, assigns the barcode
   and arbitrates concurrent requests. Quantities stay on the count screen. */
(() => {
 'use strict';
 let host, toggle, panel, context, epoch=0;
 const make=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
 };
 function button(text,action,cls){
  const b=make('button',text,cls);b.type='button';b.onclick=action;return b;
 }
 function field(title,input){
  const label=make('label',title);label.append(input);return label;
 }
 function styles(){
  if(document.getElementById('catalogue-picker-styles'))return;
  const style=make('style');style.id='catalogue-picker-styles';
  style.textContent=`
#stock-catalogue{margin:14px 0;overflow-wrap:anywhere;min-width:0}
#stock-catalogue>button{color:#a5192b;border-color:#e0b3bc;font-weight:600}
#stock-catalogue button{max-width:100%;overflow-wrap:anywhere}
#catalogue-panel{border:1px solid #dce1e8;border-radius:10px;padding:16px;margin-top:10px;background:#f6f7fa}
#catalogue-panel h3,#catalogue-panel p{margin:8px 0}
#catalogue-panel label{min-width:0;font-size:14px;font-weight:600}
#catalogue-panel input,#catalogue-panel select{font-size:16px;font-weight:400;background:white;min-width:0;max-width:100%;color:inherit}
#catalogue-panel .catalogue-fields{display:grid;gap:0 12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr))}
#catalogue-panel .catalogue-list{max-height:21rem;overflow:auto;scroll-padding:6px;padding:4px;display:grid;gap:6px}
#catalogue-panel .catalogue-choice{display:flex;gap:6px 14px;align-items:center;justify-content:space-between;flex-wrap:wrap;text-align:left;width:100%;border-color:#dce1e8;padding:12px}
#catalogue-panel .catalogue-choice:hover{border-color:#b72030}
#catalogue-panel .catalogue-choice>span{min-width:0}
#catalogue-panel small{display:block;font-size:13px;color:#596473}
#catalogue-panel .catalogue-mark{color:#8e2332;font-size:14px;font-weight:600}
#catalogue-panel .catalogue-error{color:#a5192b;font-weight:600}
#catalogue-panel .catalogue-hint{padding:4px 8px;font-weight:500;font-size:14px;margin:5px 5px 0 0}
#catalogue-panel .catalogue-current{padding:12px;background:white;border-radius:6px;margin:12px 0}
#catalogue-panel .catalogue-current p{margin:0}
@media(max-width:480px){#catalogue-panel{padding:12px}#catalogue-panel .primary{width:100%}}
`;document.head.append(style);
 }
 function reset(hide=false){
  ++epoch;
  if(!host)return;
  panel.replaceChildren();panel.hidden=true;
  toggle.disabled=false;toggle.setAttribute('aria-expanded','false');toggle.textContent='Add from catalogue';
  host.hidden=hide;
 }
 function init(options){
  context=options;host=document.getElementById('stock-catalogue');
  styles();
  toggle=button('',()=>panel.hidden?load():reset());
  toggle.setAttribute('aria-controls','catalogue-panel');
  panel=make('section');panel.id='catalogue-panel';panel.setAttribute('aria-label','Inventory catalogue');
  host.replaceChildren(toggle,panel);reset();
 }
 const clean=value=>String(value||'').trim().replace(/\s+/g,' ');
 const key=value=>clean(value).normalize('NFKC').toLowerCase();
 const variantKey=value=>key(value).replace(/(\d)\s*(oz|ml)\.?(?=\s|[·–—-]|$)/g,'$1$2').replace(/\s*[-·–—]\s*/g,'-');
 // Pricing axes (print method, quantity breaks, artwork placement) do not
 // describe separate physical stock. Keep free text for unlisted shelf sizes.
 function physicalAxes(product){
  const fields=new Map();
  for(const axis of product.axes||[]){
   const label=key(axis.label);
   if(!/^(size|capacity|width|length|height|material|fabric|type|stock|colou?r|style|weight|thickness)$/.test(label))continue;
   const name=/^colou?r$/.test(label)?'Colour':clean(axis.label);
   const values=(axis.values||[]).map(clean).filter(v=>v&&!/^(?:[2-9]?x*[sml])\s*(?:[-–—]|to)\s*[2-9]?x*[sml]$/i.test(v));
   fields.set(name,[...new Set(values)]);
  }
  const rank=k=>/^(type|material|fabric)$/i.test(k)?1:k==='Colour'?2:0;
  return [...fields].sort(([a],[b])=>rank(a)-rank(b));
 }
 async function load(){
  const token=++epoch, {api,mode,openItem,report}=context;
  const scope=mode(), current=()=>token===epoch&&mode()===scope;
  const caption=scope.toUpperCase();
  toggle.textContent='Close catalogue';toggle.setAttribute('aria-expanded','true');
  panel.hidden=false;
  const message=make('p','Loading catalogue…');message.setAttribute('role','status');
  panel.replaceChildren(message);
  let products;
  try{
   const response=await api('/api/inventory/catalogue?mode='+encodeURIComponent(scope));
   if(!current())return;
   if(!Array.isArray(response.data))throw Error('Invalid catalogue response');
   products=response.data.slice().sort((a,b)=>Number(b.can_prepare)-Number(a.can_prepare)||a.name.localeCompare(b.name));
  }catch(error){
   if(!current())return;
   message.textContent='Could not load the product catalogue.';
   panel.append(button('Retry',load));return;
  }
  const list=make('div'),editor=make('div'),search=make('input'),show=make('select');
  const results=make('div',undefined,'catalogue-list'),filters=make('div',undefined,'catalogue-fields');
  const summary=make('p',undefined,'muted');summary.setAttribute('role','status');
  search.type='search';search.autocomplete='off';search.placeholder='Product, category, code or variant';
  for(const [label,value] of [['All products','all'],['Can add to inventory','stock'],['Already in inventory','linked']])
   show.add(new Option(label,value));
  filters.append(field('Search catalogue',search),field('Show products',show));
  list.append(filters,summary,results);editor.hidden=true;
  panel.replaceChildren(make('h3','Add from catalogue · '+caption),list,editor);
  function choose(product,source){
   if(!current())return;
   const linked=product.items||[];
   list.hidden=true;editor.hidden=false;
   const back=button('← Products',()=>{
    editor.replaceChildren();editor.hidden=true;list.hidden=false;source.focus();
   });
   const heading=make('h3',product.name);heading.tabIndex=-1;
   editor.replaceChildren(back,heading,make('small',[product.category,product.code].filter(Boolean).join(' · ')));
   heading.focus();
   if(linked.length){
    editor.append(make('p','Open an existing item to keep its barcode and history.'));
    const links=make('div',undefined,'catalogue-list');
    for(const item of linked){
     const entry=button('',()=>{if(current())openItem(item.id);},'catalogue-choice');
     const info=make('span',item.variant||product.name);
     info.append(make('small',item.barcode));
     entry.append(info,make('span',item.active?'Open item':'View archived item','catalogue-mark'));
     links.append(entry);
    }
    editor.append(links);
   }
   if(product.can_prepare!==true){
    editor.append(make('p',product.reason||'This is a sales option. Choose a physical item or material to count.','muted'));
    return;
   }
   const controls=make('fieldset'),inputs=make('div',undefined,'catalogue-fields');
   const axes=physicalAxes(product),fields=[],mustSpecify=[];
   const required=!!product.requires_variant||!!linked.length||!!axes.length;
   controls.append(make('legend',linked.length?'Add another physical variant':'New stock item'));
   if(axes.length&&!axes.some(([label])=>label==='Colour'))axes.push(['Colour',[]]);
   if(!axes.length)axes.push(['Physical variant',[]]);
   for(const [label,values] of axes){
    const input=make('input');input.maxLength=120;input.autocomplete='off';
    input.required=values.length>1||(required&&axes.length===1);
    if(input.required)mustSpecify.push({input,label});
    input.placeholder=label==='Colour'?'Actual colour'+(input.required?'':' (optional)'):label==='Physical variant'?'Size, colour or material':'Enter the actual '+label.toLowerCase();
    const wrap=make('div');wrap.append(field(label+(input.required?' *':''),input));fields.push(input);
    if(values.length>8){
     const hints=make('datalist');hints.id='catalogue-hints-'+fields.length;
     for(const value of values)hints.append(new Option(value,value));
     input.setAttribute('list',hints.id);wrap.append(hints);
    }else for(const value of values)wrap.append(button(value,()=>{input.value=value;preview();},'catalogue-hint'));
    inputs.append(wrap);
   }
   function selector(id,title){
    const select=make('select');
    for(const o of document.getElementById(id).options)select.add(new Option(o.text,o.value));
    inputs.append(field(title,select));return select;
   }
   const kind=selector('kind','Stock type'),unit=selector('unit','Count by');
   const suggested=key(product.unit);
   if([...unit.options].some(o=>o.value===suggested))unit.value=suggested;
   else{unit.add(new Option('Choose a unit',''),0);unit.value='';}
   kind.value=unit.value&&unit.value!=='each'?'material':'item';
   const review=make('div',undefined,'catalogue-current'),name=make('strong'),note=make('p',undefined,'muted');
   review.append(name,note);
   const save=button('Prepare '+caption+' item',prepare,'primary');
   const status=make('p',undefined,'catalogue-error');status.setAttribute('role','alert');
   controls.append(inputs,review,status,save);
   editor.append(controls);
   const variant=()=>fields.map(input=>clean(input.value)).filter(Boolean).join(' - ');
   function preview(){
    const v=variant();
    const existing=linked.find(item=>variantKey(item.variant)===variantKey(v));
    const missing=mustSpecify.find(({input})=>!clean(input.value));
    const reason=existing?'This variant already has a barcode. Open the existing item above.':
     missing?'Enter the '+missing.label.toLowerCase()+' for this item.':
     required&&!v?'Enter the actual size, colour or material.':
     v.length>120?'Shorten the variant to 120 characters.':
     !unit.value?'Choose how to count this stock.':'';
    name.textContent=[product.name,v].filter(Boolean).join(' · ');
    note.textContent=reason||'A new barcode will be ready for the first count. No quantity is added yet.';
    save.disabled=!!reason;
    status.textContent='';
    return !reason;
   }
   controls.oninput=preview;controls.onchange=preview;preview();
   async function prepare(){
    if(!current()||controls.disabled||!preview())return;
    const value=variant();
    if(!window.confirm('Create an uncounted '+caption+' stock item?\n\n'+name.textContent+'\nCount by '+unit.selectedOptions[0].text))return;
    controls.disabled=true;back.disabled=true;toggle.disabled=true;
    try{
     const result=await api('/api/inventory/stocktake',{op:'prepare',mode:scope,product_id:product.id,
      variant:value,unit:unit.value,kind:kind.value,confirm:true});
     if(!current())return;
     if(!result?.data?.id)throw Error('The item could not be verified.');
     report(result.existing?'Opening the existing stock item.':'Barcode ready. Enter the first count when ready.');
     openItem(result.data.id);
    }catch(error){
     if(current())status.textContent=error.definitive?error.message:'The new barcode was not confirmed. Reopen the catalogue to check for an existing item before trying again.';
    }finally{
     if(current()){controls.disabled=false;back.disabled=false;toggle.disabled=false;}
    }
   }
  }
  function filter(){
   const words=key(search.value).split(' ');
   const matches=products.filter(p=>{
    if(show.value==='stock'&&!p.can_prepare||show.value==='linked'&&!p.items?.length)return false;
    const haystack=key([p.name,p.category,p.code,...(p.items||[]).flatMap(i=>[i.variant,i.barcode])].join(' '));
    return words.every(word=>haystack.includes(word));
   });
   summary.textContent=matches.length?matches.length+' product'+(matches.length===1?'':'s')+' · Choose an item to see variants and barcodes.':'No products match these filters.';
   results.replaceChildren();
   for(const product of matches){
    const entry=button('',()=>choose(product,entry),'catalogue-choice');
    const info=make('span');info.append(make('strong',product.name),make('small',[product.category,product.code].filter(Boolean).join(' · ')));
    const count=product.items?.length||0;
    const label=count?count+' in inventory':product.can_prepare?'Choose':'Details only';
    entry.append(info,make('span',label,'catalogue-mark'));results.append(entry);
   }
   results.scrollTop=0;
  }
  search.oninput=filter;show.onchange=filter;filter();search.focus();
 }
 window.StockCatalogue={init,reset,isOpen:()=>!!host&&!host.hidden&&!panel.hidden};
})();
