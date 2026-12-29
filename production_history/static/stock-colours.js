/* Each colour has a permanent inventory ID, barcode and movement history.
   Keep a whole batch together, even if the save response is interrupted. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const normal=s=>String(s??'').trim().replace(/\s+/g,' ');
 const key=s=>normal(s).toLowerCase();
 const joined=(...parts)=>parts.map(normal).filter(Boolean).join(' - ');
 const element=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
 };
 const amount=/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?$/;
 const integral=unit=>['each','sheet','box','pack','roll'].includes(unit);
 const units={each:'items',sheet:'sheets',box:'boxes',pack:'packs',roll:'rolls'};
 const quantityText=(value,unit)=>{
  const name=Number(value)===1?(unit==='each'?'item':unit):units[unit]||unit;
  return Number(value).toLocaleString('en-US',{maximumFractionDigits:3})+' '+name;
 };
 const total=(items,unit)=>{
  const milli=items.reduce((sum,item)=>sum+Math.round(Number(item.quantity)*1000),0);
  const count=items.length+(items.length===1?' colour':' colours');
  if(items.some(i=>i.unit&&i.unit!==unit))return count+' · Mixed units';
  return count+' · '+quantityText(milli/1000,unit)+' total';
 };
 const hexOrNull=value=>/^#[0-9A-F]{6}$/i.test(value)?value.toUpperCase():null;
 const palette=document.createElement('canvas').getContext('2d');
 function namedColour(value){
  const name=key(value).replace(/ /g,'');
  if(!palette||!/^[a-z]+$/.test(name)||/^(transparent|currentcolor|inherit|initial|revert|unset)$/.test(name)||!CSS.supports('color',name))return null;
  palette.fillStyle='transparent';palette.fillStyle=name;
  return hexOrNull(palette.fillStyle);
 }
 function swatch(chip,value,hex){
  const exact=hexOrNull(hex),shade=exact||namedColour(value);
  chip.style.backgroundColor=shade||'';
  chip.hidden=!shade;
  chip.title=exact||'Suggested from the colour name';
 }
 function mount({api,mode,report,canCreate,record,template,print,owner,openItem,onSaved}){
  const wheel=window.ColourWheel?.mount();
  const summary=$('colour-summary'),dialog=element('dialog'),styles=element('style');
  dialog.id='colour-dialog';
  dialog.setAttribute('aria-labelledby','colour-title');
  styles.textContent=`
#colour-dialog{width:min(760px,calc(100% - 24px));max-width:none;max-height:92vh;max-height:92dvh;border:0;padding:0;border-radius:14px;color:#22262e;box-shadow:0 18px 70px #16223644;overflow:auto}
#colour-dialog::backdrop{background:#18223280}
#colour-dialog header,#colour-dialog footer{padding:18px 22px}
#colour-dialog h2,#colour-summary h3{margin:0 0 5px;line-height:1.3}
#colour-dialog p,#colour-summary p{margin:6px 0}
#colour-dialog header{border-bottom:1px solid #dde1e7}
#colour-dialog .colour-body{padding:14px 22px;background:#f7f8fa}
#colour-dialog footer{position:sticky;bottom:0;border-top:1px solid #dde1e7;background:white;z-index:1}
#colour-dialog .colour-line,#colour-summary .colour-line{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
#colour-dialog .colour-line button,#colour-summary button{min-height:42px}
#colour-dialog #colour-scope,#colour-summary-total{color:#9c1728;font-weight:700}
#colour-dialog #colour-scope{font-size:13px;letter-spacing:.03em}
#colour-dialog fieldset{margin:0;min-width:0;border:none;padding:0}
#colour-dialog input{max-width:100%;min-width:0;width:100%;margin:4px 0 0;padding:10px;font-size:16px;font-weight:400;color:#222;background:white;scroll-margin-block:40px 170px}
#colour-dialog label{font-size:14px;font-weight:600;margin:0;min-width:0}
#colour-dialog .colour-row{display:grid;grid-template-columns:1.4fr auto 1fr 1.25fr auto;align-items:end;gap:10px;margin-bottom:14px}
#colour-dialog .choose-shade,#colour-summary .edit-shade{display:inline-flex;align-items:center;justify-content:center;gap:7px;font-size:14px;padding:8px;min-height:44px;color:#303744;font-weight:600}
#colour-dialog .choose-shade{width:130px}
#colour-dialog .choose-shade::before,#colour-summary .edit-shade::before{content:'';width:18px;height:18px;flex-shrink:0;border-radius:50%;background:radial-gradient(circle closest-side,white,transparent),conic-gradient(red,yellow,lime,cyan,blue,magenta,red);box-shadow:inset 0 0 0 1px #0001}
#colour-summary .colour-name{display:flex;align-items:flex-start;flex-direction:column;gap:4px}
#colour-summary .shade-code{font:14px ui-monospace,monospace;color:#475061;padding-left:28px}
#colour-dialog .colour-remove{padding:10px;font-size:14px;background:none;border:0;color:#9c1728}
#colour-dialog #colour-style-label{display:block;margin-bottom:14px}
#colour-dialog #colour-warning{background:#fff1cf;padding:9px 12px;border-radius:6px;margin-top:12px}
#colour-dialog #colour-error{color:#a61d2d;font-weight:600;margin:0 0 10px}
#colour-dialog #colour-error:empty{display:none}
#colour-dialog #colour-preview{margin-top:0;overflow-wrap:anywhere;font-weight:600}
#colour-dialog .muted,#colour-summary .muted{font-size:14px}
#colour-summary{overflow-wrap:anywhere}
#colour-summary .colour-entry{display:grid;grid-template-columns:1.3fr 1fr 1fr minmax(84px,auto) 112px;align-items:center;gap:10px;padding:12px 0;border-top:1px solid #e3e6ec}
#colour-summary .colour-entry:not(:has(.edit-shade)){grid-template-columns:1.3fr 1fr 1fr minmax(84px,auto)}
#colour-summary .colour-entry a{font-weight:600}
#colour-summary .colour-entry[aria-current=true]{background:#fff6f7}
#colour-summary .colour-items{margin-top:14px}
#colour-summary .colour-chip,#colour-dialog .colour-chip{display:inline-block;vertical-align:middle;width:22px;height:22px;border-radius:50%;margin-right:6px;border:1px solid #0003}
#colour-dialog .colour-chip{margin-left:6px}
@media(max-width:760px){
 #colour-dialog header,#colour-dialog footer,#colour-dialog .colour-body{padding:14px}
 #colour-dialog .colour-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;border-bottom:1px solid #dde1e7;padding-bottom:12px}
 #colour-dialog .choose-shade{width:100%;padding-inline:4px;gap:4px}
 #colour-dialog .colour-remove{justify-self:end}
 #colour-dialog footer .colour-line .colour-line{width:100%;flex-wrap:nowrap}
 #colour-dialog footer button{flex:1 1 auto;padding:10px 6px}
 #colour-summary .colour-entry,#colour-summary .colour-entry:not(:has(.edit-shade)){grid-template-columns:minmax(0,1fr) auto}
 #colour-summary .edit-shade{grid-column:2;grid-row:2/4}
 #colour-summary .colour-entry strong{grid-column:2;grid-row:1}
 #colour-summary .colour-entry small{grid-column:1}
}
@media print{#colour-dialog,#colour-summary button{display:none}}
`;
  document.head.append(styles);
  dialog.innerHTML=`
   <header>
    <div id="colour-scope"></div>
    <h2 id="colour-title">Add colours</h2>
    <p id="colour-preview"></p>
    <p class="muted">Each colour gets its own barcode and stock count. Enter 0 for an empty shelf. Use the optional wheel or enter a hex code to match a shade.</p>
    <p id="colour-warning" hidden></p>
   </header>
   <div class="colour-body">
    <fieldset id="colour-fields">
     <label id="colour-style-label">Additional style (optional)<input id="colour-style" maxlength="120" autocomplete="off" placeholder="e.g. Convex"></label>
     <div id="colour-rows"></div>
     <div class="colour-line">
      <button id="colour-add-row" type="button">+ Add another colour</button>
      <span class="muted">Up to 24 colours at a time</span>
     </div>
    </fieldset>
   </div>
   <footer>
    <p id="colour-error" role="alert"></p>
    <div class="colour-line">
     <strong id="colour-total" aria-live="polite"></strong>
     <div class="colour-line"><button type="button" id="colour-cancel">Cancel</button>
     <button type="button" id="colour-save" class="primary">Save colours</button></div>
    </div>
   </footer>`;
  document.body.append(dialog);
  const rows=$('colour-rows'),style=$('colour-style'),save=$('colour-save'),cancel=$('colour-cancel');
  const add=$('colour-add-row'),error=$('colour-error'),storage='customu-colour-pending-190';
  let info=null,draft=null,pending=null,busy=false,epoch=0,signature='';
  function draftKey(){
   return storage+':'+JSON.stringify([owner(),mode(),record()?.id||null]);
  }
  function forget(){
   if(pending)try{sessionStorage.removeItem(pending.key);}catch{}
   pending=null;
  }
  function clear(){
   wheel?.close();
   epoch++;forget();busy=false;draft=null;info=null;signature='';
   if(dialog.open)dialog.close();
   rows.replaceChildren();summary.replaceChildren();summary.hidden=true;
   style.value='';error.textContent='';
   for(const id of ['colour-preview','colour-total','colour-warning'])$(id).textContent='';
  }
  function base(){
   if(pending)return pending.body.base_variant;
   return draft.grouped?draft.base:joined(draft.base,style.value);
  }
  function values(){
   return [...rows.children].map(row=>({
    colour:normal(row.querySelector('[data-field=colour]').value),
    quantity:row.querySelector('[data-field=quantity]').value.trim(),
    location:row.querySelector('[data-field=location]').value.trim(),
    ...(row.dataset.hex?{hex:row.dataset.hex}:{})
   }));
  }
  function update(){
   const list=values(),complete=list.filter(r=>amount.test(r.quantity));
   $('colour-preview').textContent=[draft.fields.name,base()].filter(Boolean).join(' · ');
   $('colour-total').textContent=complete.length===list.length?total(list,draft.fields.unit):
    complete.length+' of '+list.length+' quantities entered';
   [...rows.children].forEach((row,i)=>{
    const remove=row.querySelector('.colour-remove');
    remove.disabled=list.length===1;
    remove.setAttribute('aria-label','Remove colour '+(i+1));
    row.setAttribute('aria-label','Colour '+(i+1));
    const shade=row.querySelector('.choose-shade');
    shade.textContent=list[i].hex||'Pick shade';
    shade.setAttribute('aria-label','Pick shade for '+(list[i].colour||'colour '+(i+1))+(list[i].hex?' '+list[i].hex:''));
    swatch(row.querySelector('.colour-chip'),list[i].colour,list[i].hex);
   });
   add.disabled=list.length>=24;
   $('colour-fields').disabled=busy||!!pending;
   cancel.disabled=save.disabled=busy;
   cancel.textContent=pending?'Close':'Cancel';
   save.textContent=busy?'Saving…':pending?'Check and retry':'Save colours';
  }
  function addRow(data={}){
   if(rows.children.length>=24)return;
   const row=element('div',null,'colour-row');
   row.setAttribute('role','group');
   if(hexOrNull(data.hex))row.dataset.hex=hexOrNull(data.hex);
   for(const [id,title,max] of [['colour','Colour',60],['quantity','Quantity',13],['location','Location',120]]){
    const label=element('label',title),input=element('input');
    input.dataset.field=id;input.maxLength=max;input.autocomplete='off';
    input.required=id!=='location';
    input.value=data[id]??(id==='location'?draft.fields.location||'':'');
    if(id==='quantity')input.inputMode=integral(draft.fields.unit)?'numeric':'decimal';
    if(id==='colour'){
     input.placeholder='Colour name';const chip=element('span',null,'colour-chip');chip.setAttribute('aria-hidden','true');label.append(chip);
    }
    if(id==='location')input.placeholder='Optional';
    label.append(input);row.append(label);
    if(id==='colour'){
     const choose=element('button',null,'choose-shade');
     choose.type='button';choose.hidden=!wheel;
     choose.onclick=()=>{
      if(!draft||busy||pending)return;
      const name=normal(input.value);
      wheel.open({name:name||draft.fields.name,hex:row.dataset.hex||null,suggested:namedColour(name),
       onApply:hex=>{
        if(hex)row.dataset.hex=hex;else delete row.dataset.hex;
        update();
       }});
     };
     row.append(choose);
    }
   }
   const remove=element('button','Remove','colour-remove');remove.type='button';
   remove.onclick=()=>{
    if(busy||pending||rows.children.length===1)return;
    const next=row.previousElementSibling||row.nextElementSibling;
    row.remove();error.textContent='';update();next.querySelector('input').focus();
   };
   row.append(remove);rows.append(row);
   return row;
  }
  add.onclick=()=>{
   if(!draft||busy||pending)return;
   const row=addRow();
   if(row){error.textContent='';update();row.querySelector('input').focus();}
  };
  $('colour-fields').oninput=()=>{if(!busy&&!pending){error.textContent='';update();}};
  function open(){
   const item=record();
   if(dialog.open||busy||!canCreate()||(item&&!item.active))return;
   const fields=pending?.body.template||template();
   if(!fields||!normal(fields.name)){
    report('Enter the item name before adding colours.',true);$('name')?.focus();return;
   }
   if(!item&&!pending&&(!amount.test(fields.reorder_level)||integral(fields.unit)&&!Number.isInteger(Number(fields.reorder_level)))){
    report('Check the low-stock level before adding colours.',true);$('reorder_level')?.focus();return;
   }
   draft={fields,grouped:!!info?.items?.length,base:info?.items?.length?info.base_variant:fields.variant,version:item?.version??null,
          owner:owner(),mode:mode(),id:item?.id||null};
   error.textContent='';rows.replaceChildren();style.value='';
   $('colour-style-label').hidden=!item||draft.grouped||!!pending;
   $('colour-scope').textContent=mode().toUpperCase()+' · '+(units[fields.unit]||fields.unit);
   const warning=$('colour-warning');
   warning.hidden=!item||item.uncounted||Number(item.quantity)===0;
   warning.textContent=warning.hidden?'':'This item already has '+quantityText(item.quantity,fields.unit)+' on hand. Leave those out of the new counts.';
   if(pending){
    for(const r of pending.body.rows)addRow(r);
    error.textContent='A previous save needs confirmation. Check and retry the same quantities safely.';
   }else addRow();
   update();dialog.showModal();
   (pending?save:rows.querySelector('input')).focus();
  }
  function close(){
   if(busy)return;
   if(!pending&&(normal(style.value)||values().some(v=>v.colour||v.hex||v.quantity||v.location!==(draft.fields.location||'')))&&
      !confirm('Discard the unsaved colours and quantities?'))return;
   draft=null;dialog.close();
   if(pending)report('A colour save is unconfirmed. Select Add colours to retry the saved request.',true);
  }
  cancel.onclick=close;
  dialog.oncancel=e=>{e.preventDefault();close();};
  $('add-colours').onclick=$('new-colours').onclick=open;
  function validate(){
   const list=values(),names=new Set((info?.items||[]).map(i=>key(i.colour)));
   for(const [idx,row] of list.entries()){
    const fail=(field,msg)=>{
     error.textContent='Row '+(idx+1)+' · '+msg;
     rows.children[idx].querySelector('[data-field='+field+']').focus();
     return null;
    };
    if(!row.colour)return fail('colour','Enter a colour name.');
    if(names.has(key(row.colour)))return fail('colour','This colour already exists. Check this list and archived items.');
    names.add(key(row.colour));
    if(joined(base(),row.colour).length>120)return fail('colour','Shorten the size, style or colour to fit 120 characters.');
    if(!amount.test(row.quantity))return fail('quantity','Enter the actual quantity, including 0 for none.');
    if(integral(draft.fields.unit)&&!Number.isInteger(Number(row.quantity)))return fail('quantity','This item uses whole units.');
   }
   return list;
  }
  save.onclick=async()=>{
   if(busy||!draft||!canCreate()||draft.mode!==mode()||draft.owner!==owner()||draft.id!==(record()?.id||null))return;
   if(!pending){
    const list=validate();if(!list)return;
    const details=[$('colour-preview').textContent,...list.map(r=>[r.colour,r.hex,quantityText(r.quantity,draft.fields.unit)].filter(Boolean).join(' · '))];
    if(!confirm('Save '+total(list,draft.fields.unit)+' in '+mode().toUpperCase()+' inventory?\n\n'+details.join('\n')))return;
    const body={mode:mode(),request_id:crypto.randomUUID(),source_id:draft.id,version:draft.version,
      base_variant:base(),template:draft.id?null:draft.fields,rows:list,confirm:true};
    const storageKey=draftKey();
    try{sessionStorage.setItem(storageKey,JSON.stringify(body));}
    catch{error.textContent='Allow session storage so a save can be retried safely.';return;}
    pending={body,key:storageKey};
   }
   const token=++epoch,body=pending.body;
   busy=true;error.textContent='';update();
   let result;
   try{
    result=await api('/api/inventory/colours',body);
    if(epoch!==token)return;
    if(!Array.isArray(result?.data?.items)||!Array.isArray(result.created_ids)||
      new Set(result.created_ids).size!==body.rows.length||result.created_ids.length!==body.rows.length||
      !result.created_ids.every(id=>result.data.items.some(item=>item.id===id&&item.barcode)))throw Error();
   }catch(e){
    if(epoch!==token)return;
    busy=false;
    if(e.definitive){
     if(draft.id&&!draft.grouped)style.value=body.base_variant.slice(normal(draft.base).length).replace(/^ - /,'');
     $('colour-style-label').hidden=!draft.id||draft.grouped;
     forget();error.textContent=e.message;
    }else error.textContent='Save not confirmed. Check and retry the same request to avoid counting twice.';
    update();return;
   }
   busy=false;forget();draft=null;dialog.close();onSaved(result);
  };
  function editShade(item){
   if(!item.active||!canCreate()||busy||pending)return;
   const previous=hexOrNull(item.hex),scope=mode(),user=owner(),token=epoch;
   wheel.open({name:joined(item.name,item.variant||item.colour),hex:previous,suggested:namedColour(item.colour),
    onApply:async hex=>{
     if(hex===previous)return;
     if(token!==epoch||user!==owner()||scope!==mode()||!canCreate())throw Error('Refresh the item before saving this shade.');
     let result;
     try{
      result=await api('/api/inventory/colours/shade',{id:item.id,mode:scope,previous,hex});
     }catch(e){
      if(e.definitive)throw e;
      throw Error('The shade save was not confirmed. Retry or refresh the item to check.');
     }
     if(token!==epoch)return;
     const changed=result?.data?.items?.find(i=>i.id===item.id);
     if(!changed||changed.hex!==hex)throw Error('Refresh the item to check its saved shade.');
     show(result.data);
     report(item.colour+(hex?' shade saved.':' custom shade cleared.'));
    }});
  }
  function show(next){
   info=next;
   if(!dialog.open&&!pending&&canCreate()){
    const storageKey=draftKey();
    try{
     const body=JSON.parse(sessionStorage.getItem(storageKey)||'null');
     if(body?.request_id&&body.mode===mode()&&body.source_id===(record()?.id||null)&&
        Array.isArray(body.rows)&&body.rows.length>0&&body.rows.length<=24){
      pending={key:storageKey,body};open();
     }
    }catch{}
   }
   const current=record()?.id;
   const nextSignature=JSON.stringify([next,current]);
   if(nextSignature===signature)return;
   signature=nextSignature;summary.replaceChildren();
   summary.hidden=!next?.items?.length;
   if(summary.hidden)return;
   const active=next.items.filter(i=>i.active),head=element('div',null,'colour-line');
   const title=element('div');
   title.append(element('h3','Stock by colour'));
   if(next.base_variant)title.append(element('span',next.base_variant,'muted'));
   const count=element('strong',total(active,active[0]?.unit||next.items[0].unit));count.id='colour-summary-total';
   head.append(title,count);summary.append(head);
   const items=element('div',null,'colour-items');
   for(const item of next.items){
    const row=element('div',null,'colour-entry'),link=element('a',item.colour);
    if(item.id===current)row.setAttribute('aria-current','true');
    const chip=element('span',null,'colour-chip');chip.setAttribute('aria-hidden','true');
    swatch(chip,item.colour,item.hex);link.prepend(chip);
    link.href='/inventory/'+encodeURIComponent(item.id)+'?mode='+mode();
    link.onclick=e=>{
     if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
     e.preventDefault();openItem(item.id);
    };
    const name=element('div',null,'colour-name');
    name.append(link);
    if(hexOrNull(item.hex))name.append(element('span',item.hex,'shade-code'));
    row.append(name,element('small',item.barcode,'muted'),element('span',item.location||'—','muted'),
      element('strong',item.active?quantityText(item.quantity,item.unit):'Archived'));
    if(item.active&&wheel&&canCreate()){
     const edit=element('button',item.hex?'Edit shade':'Set shade','edit-shade');
     edit.type='button';edit.setAttribute('aria-label',edit.textContent+' for '+item.colour);
     edit.onclick=()=>editShade(item);row.append(edit);
    }
    items.append(row);
   }
   summary.append(items);
   const actions=element('div',null,'colour-line');
   actions.append(element('p','The total includes active colours only.','muted'));
   if(active.length&&active.length<=100){
    const labels=element('button','Print colour labels');labels.type='button';labels.id='colour-print';
    labels.onclick=()=>print(active.map(item=>item.id));actions.append(labels);
   }
   summary.append(actions);
  }
  return {open,show,clear,isOpen:()=>dialog.open||!!pending||!!wheel?.isOpen()};
 }
 window.StockColours={mount};
})();
