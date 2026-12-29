/* Inventory: server-authoritative balances and retry-safe, explicit stock writes. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id),params=new URLSearchParams(location.search),newPage=location.pathname==='/inventory/new';
 const itemId=/^\/inventory\/([a-f0-9-]{36})$/.exec(location.pathname)?.[1],detailPage=newPage||!!itemId;
 const key='customu-inventory-pending-122',fields=['name','variant','kind','unit','location','reorder_level','notes'];
 const selected=new Set();
 const dashboardScan=detailPage?null:new URLSearchParams(location.hash.slice(1)).get('scan');
 if(dashboardScan!==null)history.replaceState(history.state,'',location.pathname+location.search);
 const errors={
  INVALID_SHADE:'Enter a six-digit hex colour, for example #3478BD.',
  SHADE_CONFLICT:'This shade changed. Close the colour wheel and refresh the item before trying again.',
  INVALID_COLOUR:'Check colour names, locations and the combined size and colour length.',
  DUPLICATE_COLOUR:'That colour already has an item. Check other colours and archived items. No new counts were added.',
  GROUP_CHANGED:'The base item has changed. Refresh its details and check the name, size and unit.',
  GROUP_EXISTS:'This colour group already exists. Open an existing colour and select Add colours.',
  ALREADY_COUNTED:'This item already has an opening count. Refresh the item to check it.',
  CODE_IN_USE:'This barcode is already linked to another item. Scan it on the inventory page to check.',
  INVALID_CODE:'Enter a supplier code without spaces. Custom U codes are reserved.',
  ALIAS_LIMIT:'This item has 20 linked barcodes. An administrator can unlink old codes.',
  RESERVED_VARIANT:'This variant has a reserved barcode. Check existing and archived items.',
  DUPLICATE_VARIANT:'Another stock item has that variant. Check existing and archived items.',
  VARIANT_REQUIRED:'Enter a physical variant, such as size or colour.',
  NOT_STOCKABLE:'This product is not available for stock. Check its catalogue entry.',
  INVALID_LABEL_REQUEST:'Select between 1 and 100 different active items.',
  INVALID_OPENING:'Check the opening quantity. Use zero or a positive number with up to three decimal places.',ACCESS_DENIED:'Inventory access ended. Sign in again or ask your administrator to check access.',NOT_FOUND:'This stock record was not found.',INVALID_ITEM:'Check the item name, stock unit, low-stock level and field lengths.',INVALID_REQUEST:'Check the entered values and try again.',REASON_REQUIRED:'Enter a reason of at least three characters.',INVALID_QUANTITY:'Enter a quantity greater than zero.',WHOLE_UNITS_REQUIRED:'This item uses whole units. Enter a whole number.',VERSION_CONFLICT:'Stock or item details changed. Refresh the saved item, review the current quantity, and try again.',INSUFFICIENT_STOCK:'There is not enough stock for this issue. Refresh and check the quantity.',ITEM_INACTIVE:'Reactivate this item before recording stock.',STOCK_REMAINS:'Stock must be zero before this item can be archived.',UNIT_LOCKED:'This stock unit already has movement history. Create a new item to use another unit.',MODE_LOCKED:'TEST/LIVE mode cannot change after an item is created.',ID_CONFLICT:'This request ID belongs to different saved information. Refresh and check the movement history.',NO_CHANGE:'The counted quantity already matches the current stock.',QUANTITY_LIMIT:'This quantity exceeds the supported stock limit.'};
 let colourSource=false;
 const colourReminder=()=>colourSource?' Count only units that are not already listed by colour.':'';
 let me=null,busy=false,dirty=false,record=null,page=1,total=0,historyPage=1,historyTotal=0,pending=null,timer=null,newId=crypto.randomUUID();
 function mode(){return record?(record.is_test?'test':'live'):$('mode').value;}
 const can=k=>me?.role==='admin'||me?.permissions?.['inventory.'+k]===true;
 const canCreate=()=>can('view')&&can('receive')&&can('issue');
 const canSave=()=>newPage?canCreate():me?.role==='admin'&&!!record;
 const colours=window.StockColours?.mount({
  api,mode,report:status,owner:()=>me?.user_id||me?.email,record:()=>record,
  canCreate:()=>canCreate()&&!pending,
  template:()=>record?.data||Object.fromEntries(fields.map(f=>[f,$(f).value.trim()])),
  print:ids=>run(()=>printSelection(ids)),
  openItem:id=>{if(!busy&&!dirty&&!pending)location.assign('/inventory/'+id+'?mode='+mode());
                else status('Save or discard unsaved entries before changing colour.',true);},
  onSaved:r=>{
   dirty=false;
   location.assign('/inventory/'+r.created_ids[0]+'?mode='+mode()+'#colour-summary');
  }
 });
 $('new-colours').addEventListener('click',e=>{
  if(Number($('opening-quantity').value)!==0||!$('active').checked){
   e.stopImmediatePropagation();
   status('Select Active and set the single opening quantity to 0 before entering separate colour counts.',true);
  }
 },true);
 $('add-colours').addEventListener('click',e=>{
  if(dirty||!$('item-form').hidden||$('supplier-code').value){
   e.stopImmediatePropagation();status('Finish the current entry or refresh the saved item before adding colours.',true);
  }
 },true);
 function status(text,error=false){
  $('status').textContent=text;$('status').dataset.error=String(error);
  $('first-warning').hidden=!error||$('first-count').hidden;
  $('first-warning').textContent=$('first-warning').hidden?'':text;
  $('item-warning').hidden=!error||$('item-form').hidden;
  $('item-warning').textContent=$('item-warning').hidden?'':text;
 }
 function forget(){try{sessionStorage.removeItem(key);}catch{}}
 function clearPending(){pending=null;forget();$('pending').hidden=true;}
 function clear(){colours?.clear();clearScan();selected.clear();window.StockCatalogue?.reset(true);$('code-list').replaceChildren();$('supplier-code').value=$('opening-count').value=$('opening-location').value='';me=null;record=null;dirty=false;clearPending();clearInterval(timer);$('workspace').hidden=true;for(const id of ['rows','history','identity','item-name','item-variant','item-location','stock','item-barcode','pending-text'])$(id).replaceChildren();for(const id of [...fields,'opening-quantity','reference','reason'])$(id).value='';window.CustomUShell?.clear();}
 async function api(path,body){
  let r,data;try{r=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});}catch{throw Error('Connection interrupted. The save is not confirmed. Use the saved-request button to check and retry safely.');}
  try{data=await r.json();}catch{throw Error('The response could not be read. The save is not confirmed. Use the saved-request button to check and retry safely.');}
  if(!r.ok){if(r.status===401||r.status===403)clear();const error=Error(errors[data.error]||'Inventory could not be loaded or saved. Check the connection and that inventory setup is installed.');error.definitive=r.status>=400&&r.status<500;error.code=data.error;throw error;}return data;
 }
 function controls(){
  $('workspace').querySelectorAll('button,input,select,textarea').forEach(e=>{if(!e.closest('#stock-catalogue'))e.disabled=busy||!!pending;});
  $('stock-catalogue').inert=busy||!!pending;
  $('add-colours').hidden=!colours||!canCreate()||!!pending||!record?.active;
  $('new-colour-actions').hidden=$('new-colours').hidden=!colours||!newPage||!canCreate()||!!pending;
  $('delete-item').hidden=me?.role!=='admin'||!record?.active;
  $('restore-item').hidden=me?.role!=='admin'||!record||record.active;
  $('retry').disabled=busy||!pending;
  $('prev').disabled=busy||!!pending||page===1;$('next').disabled=busy||!!pending||page*50>=total;
  $('history-prev').disabled=busy||!!pending||historyPage===1;$('history-next').disabled=busy||!!pending||historyPage*50>=historyTotal;
  $('new-item').hidden=!canCreate()||!!pending;
  $('new-item').href='/inventory/new?mode='+mode();
  $('add-another').hidden=!canCreate()||!!pending||!record;
  $('add-another').href='/inventory/new?mode='+mode();$('edit-item').hidden=me?.role!=='admin';
  $('item-fields').disabled=busy||!!pending||!canSave();
  $('active-row').hidden=me?.role!=='admin'||!newPage;
  $('active').disabled=busy||!!pending||me?.role!=='admin';
  $('unit').disabled=busy||!!pending||historyTotal>0;
  $('movement-fields').disabled=busy||!!pending||!record?.active||!$('movement-kind').options.length;
  selectionControls();
 }
 async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){status(e.message,true);}finally{busy=false;controls();}}
 function leave(){return (!dirty&&!pending)||confirm(pending?'A stock request is not confirmed. Stay here to check it, or leave and resume it later?':'Discard unsaved inventory entries?');}
 function pendingUI(){
  $('pending').hidden=!pending;if(!pending)return;
  $('pending-text').textContent='Request '+(pending.body.request_id||pending.body.id)+' is retained. Retry uses the same request ID, so an already-saved movement is kept once.';
 }
 function persist(path,body){const next={owner:me.user_id||me.email,path,body};try{sessionStorage.setItem(key,JSON.stringify(next));}catch{status('This browser could not retain a safe retry record. Free browser storage or use another approved browser before saving.',true);return false;}pending=next;pendingUI();return true;}
 async function writePending(){
  if(!pending)return;const saved=pending;
  let r;try{r=await api(saved.path,saved.body);}catch(e){if(e.definitive&&me)clearPending();throw e;}
  if(!r.data||r.data.id!==saved.body.id||!Number.isInteger(r.data.version))throw Error('The save could not be confirmed. Retry the retained request safely.');
  if(saved.body.op==='opening'&&(r.data.uncounted!==false||r.data.is_test!==(saved.body.mode==='test')||
     (!r.existing&&Number(r.data.quantity)!==Number(saved.body.quantity))))throw Error('Opening stock was not confirmed. Use the retained request to check it.');
  if(['edit','save'].includes(saved.body.op)&&r.data.active!==saved.body.active)throw Error('The item status could not be confirmed. Retry the saved request.');
  if(saved.body.op==='move'&&r.movement?.id!==saved.body.request_id)throw Error('The movement was not confirmed. Retry the retained request safely.');
  if(saved.body.op==='create'){
   const b=saved.body;
   if(!r.data.barcode||r.data.is_test!==b.is_test||
     (Number(b.opening_quantity)>0&&(r.movement?.id!==b.id||r.movement?.item_id!==b.id||
       r.movement?.kind!=='receive'||Number(r.movement?.quantity)!==Number(b.opening_quantity)))){
    throw Error('The new item and opening count could not be verified. Retry the retained request safely.');
   }
  }
  clearPending();dirty=false;
  if(newPage||itemId!==r.data.id||mode()!==(r.data.is_test?'test':'live')){location.assign('/inventory/'+r.data.id+'?mode='+(r.data.is_test?'test':'live'));return;}
  $('item-form').hidden=true;historyPage=1;await loadDetail();
  $('quantity').value='1';$('reason').value='';$('reference').value='';
  if(['edit','save'].includes(saved.body.op)&&!record.active){status('Removed from active inventory. Restore it from Archived items.');return;}
  status(r.existing?'This request was already saved. Stock was not recorded twice.':'Saved and verified. Current stock and movement history are shown.');
 }
 function quantityText(q){return q==null?'Uncounted':String(Number(q));}
 function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
 function sync(id,at){$(id).textContent='Checked '+new Date(at||Date.now()).toLocaleTimeString()+'. Stock refreshes every 5 seconds while idle. Refresh pauses during scanning and editing.';}
 function movementOptions(){
  const old=$('movement-kind').value;$('movement-kind').replaceChildren();
  for(const [value,label,allowed] of [['receive','Receive / return stock',can('receive')],['issue','Issue / remove stock',can('issue')],['count','Correct to counted quantity',me?.role==='admin']])if(allowed){const o=node('option',label);o.value=value;$('movement-kind').append(o);}
  if([...$('movement-kind').options].some(o=>o.value===old))$('movement-kind').value=old;
  $('movement-form').hidden=!record?.active||record.uncounted||!$('movement-kind').options.length;movementHelp();
 }
 function movementHelp(){const counted=$('movement-kind').value==='count';$('movement-help').textContent=counted?'Enter the actual total counted on the shelf. The difference is saved as an administrator correction with your reason.':'Enter how much to add or remove, using this item’s stock unit. Job and purchase references are recorded in the history.';$('movement-help').textContent+=colourReminder();}
 let listGeneration=0,scanTimer,shownPage=1,shownSearch='';
 const popup=$('scan-popup');
 function clearScan(){
  if(popup.open)popup.close();
  for(const id of ['scan-title','scan-variant','scan-balance','scan-location','scan-barcode','scan-note','scan-actions'])$(id).replaceChildren();
 }
 function openAction(item,action){
  if(popup.open)popup.close();
  location.assign('/inventory/'+item.id+'?'+new URLSearchParams({mode:mode(),action}));
 }
 function scanPopup(item,code){
  // Keep the existing list and selection intact when a scan is cancelled.
  page=shownPage;
  $('search').value=shownSearch;
  const actions=$('scan-actions');
  const offer=(action,label)=>{
   const b=node('button',label);
   b.type='button';b.dataset.scanAction=action;
   if(!actions.children.length)b.className='primary';
   b.onclick=()=>{if(me&&!pending&&!busy&&popup.open)openAction(item,action);};
   actions.append(b);
  };
  clearScan();
  $('scan-scope').textContent=mode().toUpperCase()+' · '+(item?(item.active?'ITEM FOUND':'ARCHIVED ITEM'):'BARCODE LOOKUP');
  $('scan-title').textContent=item?.data.name||'Barcode not found';
  $('scan-variant').textContent=item?.data.variant||'';
  $('scan-barcode').textContent=item&&item.barcode.toLowerCase()!==code.toLowerCase()?
   code+' · '+item.barcode:code;
  if(item){
   $('scan-location').textContent=item.data.location||'';
   $('scan-balance').textContent=item.uncounted?'Awaiting first count':quantityText(item.quantity)+' '+item.data.unit+' on hand';
   $('scan-note').textContent=item.active?'Choose an action. Scanning alone leaves stock unchanged.':
    me.role==='admin'?'Open the item to restore it.':'Ask an administrator to restore this item.';
   offer('view',item.active?'View item':'View archived item');
   if(item.active){
    if(item.uncounted){
     if(canCreate())offer('opening','First stock count');
    }else{
     if(can('receive'))offer('receive','Receive stock');
     if(can('issue')&&Number(item.quantity)>0)offer('issue','Issue stock');
     if(me.role==='admin')offer('count','Correct count');
    }
    if(me.role==='admin')offer('edit','Edit item details');
    offer('labels','Barcode labels');
   }
  }else{
   const wrong=generatedCode.test(code)&&(/^CU-T-/i.test(code)!==(mode()==='test'));
   $('scan-balance').textContent=wrong?'This label belongs to '+(mode()==='test'?'LIVE':'TEST')+' stock.':'No item is linked to this code.';
   $('scan-note').textContent=wrong?'Change Records, then scan again.':
    generatedCode.test(code)?'Check the printed code and try again.':
    canCreate()?'Find the saved item by name. Under Supplier barcodes, scan this code and select Link barcode.':'Ask a stock manager to link this code to a saved item.';
  }
  $('scan-cancel').textContent=item?'Cancel':'Back to search';
  popup.showModal();
  $('scan-title').focus();
 }
 $('scan-cancel').onclick=()=>popup.close();
 popup.onclose=()=>{
  if(popup.open)return;
  clearScan();
  if(listReady()){selectionControls();$('search').focus();$('search').select();}
 };
 // Landing on a form is only a shortcut. Its normal permission, quantity,
 // confirmation and version checks still apply on save.
 function focusAction(){
  if(!record||!me||pending||busy||!record.active)return;
  const action=params.get('action');
  if(action==='edit'&&me.role==='admin'){edit();return;}
  if(action==='labels'){$('labels').focus();return;}
  if(action==='opening'&&!$('first-count').hidden){$('opening-count').focus();return;}
  if(!['receive','issue','count'].includes(action))return;
  const kind=$('movement-kind');
  if($('movement-form').hidden||![...kind.options].some(o=>o.value===action)){
   status('Check the item and its current stock before choosing an action.',true);return;
  }
  kind.value=action;movementHelp();
  if(action==='count')$('quantity').value='';
  $('quantity').focus();$('quantity').select();
 }
 const labelLimit=100;
 const generatedCode=/^CU-[ST]-\d{8,}$/i;
 const listReady=()=>!detailPage&&!!me&&!busy&&!pending&&!popup.open&&!$('workspace').hidden;
 function selectionControls(){
  if(detailPage)return;
  const locked=!listReady(),full=selected.size>=labelLimit;
  let available=0;
  for(const box of $('rows').querySelectorAll('input[type=checkbox]')){
   const active=box.dataset.active==='true';
   box.checked=active&&selected.has(box.value);
   box.disabled=locked||!active||(full&&!box.checked);
   if(active&&!box.checked)available++;
  }
  $('select-page').disabled=locked||!available||full;
  $('clear-selection').disabled=locked||!selected.size;
  $('print-selected').disabled=locked||!selected.size||selected.size>labelLimit;
  $('selection-count').textContent=selected.size+' of '+labelLimit+' labels selected';
  $('prev').disabled=locked||page<=1;
  $('next').disabled=locked||page*50>=total;
 }
 async function printSelection(ids=[...selected]){
  const scope=mode();
  if(!ids.length||ids.length>labelLimit)return;
  const response=await fetch('/api/inventory/labels.pdf',{method:'POST',cache:'no-store',credentials:'same-origin',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:scope,ids})});
  if(response.status===401||response.status===403){clear();throw Error(errors.ACCESS_DENIED);}
  if(response.status===404)throw Error('A selected item is unavailable. Clear the selection and refresh the stock list.');
  if(!response.ok||response.headers.get('Content-Type')?.split(';')[0]!=='application/pdf')throw Error('Could not prepare the label sheet. Check your selection and try again.');
  const blob=await response.blob();
  if(!me||scope!==mode())return;
  if(!blob.size)throw Error('The label sheet was empty. Please try again.');
  const link=node('a');
  link.href=URL.createObjectURL(blob);link.download='Stock-'+scope+'-labels.pdf';
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  status('Label sheet ready. Print at actual size on letter paper.');
 }
 async function list(navigate=false,background=false,scanner=false){
  const generation=++listGeneration,scope=mode(),search=$('search'),q=search.value.trim(),state=$('state').value,pg=page;
  const current=()=>generation===listGeneration&&!!me&&scope===mode()&&state===$('state').value&&pg===page&&q===search.value.trim()
   &&(!background||(listReady()&&document.activeElement!==search&&!window.StockCatalogue?.isOpen()&&!$('rows').contains(document.activeElement)));
  async function fetchRows(filter){
   let result;
   try{result=await api('/api/inventory?'+new URLSearchParams({stocktake:'1',mode:scope,q,state:filter,page:pg}));}
   catch(error){if(current()||!me)throw error;return;}
   if(!current())return;
   if(!Array.isArray(result.data)||!Number.isInteger(result.total)||!Number.isInteger(result.uncounted)||
     result.data.some(i=>i.is_test!==(scope==='test')))throw Error('The stock list could not be verified.');
   return result;
  }
  // The server places exact barcodes first. Check the full mode so a stock
  // filter or an archived record cannot hide an exact match.
  const lookup=navigate&&/^[!-~]{1,120}$/.test(q);
  let r=await fetchRows(lookup?'all':state);
  if(!r)return;
  if(lookup){
   const code=q.toLowerCase(),exact=r.data.find(i=>[i.barcode,...(i.aliases||[])].some(c=>c.toLowerCase()===code));
   if(exact){
    const action=$('scan-action').value;
    if(action==='view'||(exact.active&&!exact.uncounted&&['receive','issue'].includes(action)&&can(action)&&
        (action!=='issue'||Number(exact.quantity)>0)))openAction(exact,action);
    else scanPopup(exact,q);
    return;
   }
   if(generatedCode.test(q)||(!r.total&&(scanner||/^[0-9]{6,}$/.test(q)))){scanPopup(null,q);return;}
   if(state!=='all'&&r.total){r=await fetchRows(state);if(!r)return;}
  }
  shownSearch=q;shownPage=pg;
  total=r.total;
  const body=document.createDocumentFragment();
  for(const item of r.data){
   const tr=node('tr'),pick=node('td'),box=node('input'),td=node('td'),a=node('a',item.data.name);
   box.type='checkbox';box.value=item.id;box.dataset.active=String(item.active);
   box.setAttribute('aria-label','Print label for '+[item.data.name,item.data.variant,item.barcode].filter(Boolean).join(' · '));
   if(!item.active)selected.delete(item.id);
   pick.append(box);a.href='/inventory/'+item.id+'?mode='+scope;
   const code=node('small',item.barcode);code.className='muted';
   td.append(a,node('div',item.data.variant),code);
   const low=item.active&&!item.uncounted&&Number(item.quantity)<=Number(item.data.reorder_level);
   const label=node('td',!item.active?'Archived':item.uncounted?'Uncounted':low?'Low stock':'Available');
   if(low)label.className='low';
   tr.append(pick,td,node('td',item.data.location||'—'),node('td',item.uncounted?'—':quantityText(item.quantity)+' '+item.data.unit),
    node('td',item.uncounted?'—':quantityText(item.data.reorder_level)),label);
   body.append(tr);
  }
  if(!r.data.length){
   const tr=node('tr'),td=node('td',q?'No matching items. Check the barcode, record mode and filters.':
    state==='uncounted'?'No items are waiting for a first count.':canCreate()?'No stock items match. Select Add New Item to create one.':'No stock items match.');
   td.colSpan=6;tr.append(td);body.append(tr);
  }
  $('rows').replaceChildren(body);
  $('count').textContent=total+(total===1?' stock item':' stock items')+' · Page '+page;
  $('progress').textContent=r.uncounted+' awaiting a first count · '+scope.toUpperCase();
  $('mode-note').textContent=scope==='test'?'TEST stock — practice entries only. These quantities are separate from your actual stock.':'LIVE stock — actual inventory. Record only items physically received, used, returned or removed.';
  sync('sync',r.checked_at);selectionControls();
  if(background)return;
  if(navigate&&q&&!r.data.length)status('No match in '+scope.toUpperCase()+'. Check the Show filter or open the item by name to link its supplier barcode.',true);
  else status('Inventory ready.');
  // run() re-enables the scanner after the foreground request finishes.
  setTimeout(()=>{
   if(current()&&listReady()&&matchMedia('(pointer:fine)').matches&&document.activeElement===document.body&&!window.StockCatalogue?.isOpen()){
    search.focus({preventScroll:true});if(q)search.select();
   }
  },0);
 }
 function bindList(){
  if(detailPage)return;
  const search=$('search');
  const refreshList=(next,navigate=false,scanner=false)=>{
   clearTimeout(scanTimer);
   if(!listReady())return;
   page=next;run(()=>list(navigate,false,scanner));
  };
  $('filters').onsubmit=e=>{e.preventDefault();refreshList(1,true);};
  window.CustomUBarcodeInput?.listen({
   allowed:()=>listReady()&&!window.StockCatalogue?.isOpen(),
   onScan:code=>{
    if(!listReady()||window.StockCatalogue?.isOpen()||!/^[!-~]{1,120}$/.test(code))return;
    search.value=code;refreshList(1,true,true);
   }
  });
  // In the dedicated search field, Enter and Find submit immediately.
  // Also support fast scanners configured for Tab or no suffix.
  let previousKey=0,burst=0;
  search.onkeydown=e=>{
   if(!listReady()||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
   const now=performance.now();
   if((e.key==='Tab'||e.key==='Enter')&&!e.shiftKey&&burst>=4&&now-previousKey<80){
    e.preventDefault();refreshList(1,true,true);
   }
   if(e.key.length===1){burst=now-previousKey<80?burst+1:1;previousKey=now;}
  };
  search.onblur=()=>{clearTimeout(scanTimer);burst=0;};
  search.oninput=e=>{
   clearTimeout(scanTimer);
   const q=search.value.trim();
   const supplier=burst===q.length&&window.CustomUBarcodeInput?.isPackage?.(q);
   if(!listReady()||e.isComposing||(!generatedCode.test(q)&&!supplier))return;
   scanTimer=setTimeout(()=>{if(document.activeElement===search)refreshList(1,true,true);},220);
  };
  $('mode').onchange=()=>{
   if(!listReady())return;
   ++listGeneration;selected.clear();total=0;search.value=shownSearch='';shownPage=1;
   for(const id of ['rows','count','progress','mode-note','sync'])$(id).replaceChildren();
   if(!$('stock-catalogue').hidden)window.StockCatalogue?.reset();
   history.replaceState(null,'','/inventory?mode='+mode());
   refreshList(1);
  };
  $('scan-action').onchange=()=>{if(listReady()){search.focus();search.select();}};
  $('state').onchange=()=>refreshList(1);
  $('refresh').onclick=()=>refreshList(page);
  $('prev').onclick=()=>{if(page>1)refreshList(page-1);};
  $('next').onclick=()=>{if(page*50<total)refreshList(page+1);};
  $('rows').onchange=e=>{
   const box=e.target;
   if(!listReady()||box.type!=='checkbox'||box.disabled||box.dataset.active!=='true')return;
   if(!box.checked)selected.delete(box.value);
   else if(selected.size<labelLimit)selected.add(box.value);
   selectionControls();
  };
  $('select-page').onclick=()=>{
   if(!listReady())return;
   const boxes=[...$('rows').querySelectorAll('input[data-active=true]:not(:checked)')];
   if(boxes.length+selected.size>labelLimit){status('Select individual labels or clear your selection. A batch holds up to 100 labels.',true);return;}
   boxes.forEach(box=>selected.add(box.value));selectionControls();
  };
  $('clear-selection').onclick=()=>{if(listReady()){selected.clear();selectionControls();}};
  $('print-selected').onclick=()=>{if(listReady())run(printSelection);};
 }

 async function loadDetail(){
  const r=await api('/api/inventory/'+itemId+'?stocktake=1&mode='+mode()+'&page='+historyPage);
  if(!r.data||r.data.id!==itemId||r.data.is_test!==(mode()==='test')||!Array.isArray(r.history))throw Error('The saved stock record could not be verified.');
  record=r.data;historyTotal=r.total;colourSource=r.colours?.source_id===record.id;colours?.show(r.colours||null);
  $('summary').hidden=false;$('history-card').hidden=false;$('item-name').textContent=record.data.name;$('item-variant').textContent=record.data.variant;
  $('item-location').textContent='Location: '+(record.data.location||'Not set');$('stock').textContent=record.uncounted?'Uncounted':quantityText(record.quantity)+' '+record.data.unit;
  $('stock-note').textContent=!record.active?'Archived':record.uncounted?'Awaiting the first count in '+record.data.unit:Number(record.quantity)<=Number(record.data.reorder_level)?'At or below low-stock level '+quantityText(record.data.reorder_level):'Low-stock level '+quantityText(record.data.reorder_level);
  if(record.active&&colourSource)$('stock-note').textContent+=' · Separate from stock by colour.';
  $('item-mode').textContent=record.is_test?'TEST stock — practice only':'LIVE stock — actual inventory';$('item-barcode').textContent='Barcode: '+record.barcode;
  $('back').href='/inventory?mode='+mode();$('labels').href='/api/inventory/'+record.id+'/labels.pdf?stocktake=1&mode='+mode();$('label-sheet').href='/api/inventory/'+record.id+'/labels.pdf?layout=sheet&copies=20&stocktake=1&mode='+mode();showDetails();
  movementOptions();
  $('history').replaceChildren();
  for(const m of r.history){const tr=node('tr'),who=node('td',new Date(m.happened_at).toLocaleString());who.append(node('div',m.actor_label));tr.append(who,node('td',{receive:'Received',issue:'Issued',count:'Count correction'}[m.kind]),node('td',quantityText(m.delta)+' '+record.data.unit),node('td',quantityText(m.after_quantity)));const note=node('td',(m.reference?m.reference+'\n':'')+m.reason);note.className='history-note';tr.append(note);$('history').append(tr);}
  if(!r.history.length){const tr=node('tr'),td=node('td','No stock movements yet.');td.colSpan=5;tr.append(td);$('history').append(tr);}
  $('history-count').textContent=historyTotal+(historyTotal===1?' movement':' movements')+' · Page '+historyPage;sync('detail-sync',r.checked_at);
 }
 function edit(initial=false){if(!canSave()||(!initial&&!leave()))return;$('item-warning').hidden=true;for(const f of fields)$(f).value=record?.data[f]??({kind:'item',unit:'each',reorder_level:'0'}[f]||'');$('active').checked=record?.active??true;$('editor-title').textContent=record?'Edit stock item':'Add New Item';
  $('opening-row').hidden=!newPage;
  $('opening-quantity').required=newPage;
  $('create-mode').hidden=!newPage;
  if(newPage){
   $('create-mode').textContent=(mode()==='live'?'LIVE — actual inventory. ':'TEST — practice stock only. ')+
    'Saving generates one barcode for this item. A positive count is recorded as an opening receipt.';
   $('save-item').textContent='Save & Generate Barcode';
  }
  $('item-form').hidden=false;dirty=false;$('first-count').hidden=$('codes').hidden=$('movement-form').hidden=true;controls();$('name').focus();
 }
 function stockSave(data,active){
  if(record.uncounted){
   if(persist('/api/inventory/stocktake',{op:'edit',mode:mode(),id:record.id,version:record.version,active,data,confirm:true}))run(writePending);
  }else if(persist('/api/inventory/save',{op:'save',id:record.id,version:record.version,is_test:record.is_test,active,data}))run(writePending);
 }
 function changeActive(active){
  if(!record||busy||pending||me?.role!=='admin'||record.active===active)return;
  if(!active&&Number(record.quantity)>0){
   const message='This item still has '+quantityText(record.quantity)+' '+record.data.unit+' on hand. Record any stock issued or correct the count with a reason. You can delete the item once the balance is zero.';
   $('archive-note').hidden=false;$('archive-note').textContent=message;status(message,true);return;
  }
  const name=[record.data.name,record.data.variant].filter(Boolean).join(' · ');
  if(!leave()||!confirm((active?'Restore ':'Delete ')+name+(active?' to active ':' from ')+mode().toUpperCase()+' inventory?\n\n'+
    (active?'The same barcode and history will be used.':'The item moves to Archived items. Its barcode and stock history are kept. This does not change the product catalogue.')))return;
  stockSave(record.data,active);
 }
 $('delete-item').onclick=()=>changeActive(false);
 $('restore-item').onclick=()=>changeActive(true);
 function showDetails(){
  $('archive-note').hidden=true;
  $('labels').hidden=$('label-sheet').hidden=!record.active;
  $('first-count').hidden=!record.active||!record.uncounted||!canCreate();
  $('first-help').textContent='Count in '+record.data.unit+'. Confirming saves the opening quantity once. An administrator can correct it later.'+colourReminder();
  $('first-warning').hidden=true;
  if(!dirty){
   $('opening-count').value='';$('opening-location').value=record.data.location||'';
  }
  $('codes').hidden=!record.active||!canCreate();
  showCodes(record.aliases||[]);
 }
 function showCodes(codes){
  $('code-list').replaceChildren();
  for(const code of codes){
   const li=node('li',code);
   if(me.role==='admin'){
    const remove=node('button','Unlink');remove.type='button';remove.onclick=()=>link('unlink',code);
    li.append(remove);
   }
   $('code-list').append(li);
  }
 }
 function codeStatus(msg,error=false){$('code-status').className=error?'low':'';$('code-status').textContent=msg;}
 function link(op,code){
  if(!canCreate()||!record?.active||busy||pending)return;
  if(!/^[!-~]{1,120}$/.test(code)||/^CU-/i.test(code)){codeStatus(errors.INVALID_CODE,true);return;}
  if(!confirm((op==='link'?'Link '+code+' to ':'Unlink '+code+' from ')+[record.data.name,record.data.variant].filter(Boolean).join(' · ')+' ('+mode().toUpperCase()+')?'))return;
  run(async()=>{
   try{
    const r=await api('/api/inventory/stocktake',{op,mode:mode(),id:record.id,confirm:true,code});
    if(!r.ok)throw Error('Refresh the item to verify this barcode.');
    const check=await api('/api/inventory/'+record.id+'?stocktake=1&mode='+mode());
    const aliases=check.data?.aliases;
    if(!Array.isArray(aliases)||aliases.some(x=>x.toLowerCase()===code.toLowerCase())!==(op==='link'))throw Error('Refresh the item to verify this barcode.');
    record.aliases=aliases;showCodes(aliases);$('supplier-code').value='';
    codeStatus(op==='link'?'Barcode linked. Scan it on the inventory page.':'Barcode unlinked.');
   }catch(e){codeStatus(e.definitive?e.message:'Refresh this item to check the saved barcodes before retrying.',true);}
  });
 }
 $('supplier-code').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();codeStatus('Choose Link barcode to confirm this code.');}};
 $('link-code').onclick=()=>link('link',$('supplier-code').value.trim());
 $('first-count').oninput=()=>{dirty=true;$('first-warning').hidden=true;};
 $('first-count').onsubmit=e=>{
  e.preventDefault();
  if(!record?.uncounted||!record.active||busy||pending||!canCreate())return;
  const quantity=$('opening-count').value.trim(),location=$('opening-location').value.trim();
  if(!/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?$/.test(quantity))return status(errors.INVALID_OPENING,true);
  if(['each','sheet','box','pack','roll'].includes(record.data.unit)&&!Number.isInteger(Number(quantity)))return status(errors.WHOLE_UNITS_REQUIRED,true);
  if(!confirm('Confirm '+quantity+' '+record.data.unit+' on hand for '+[record.data.name,record.data.variant].filter(Boolean).join(' · ')+' in '+mode().toUpperCase()+' inventory?'))return;
  if(persist('/api/inventory/stocktake',{op:'opening',mode:mode(),id:record.id,version:record.version,quantity,location,confirm:true}))run(writePending);
 };

 bindList();
 $('history-prev').onclick=()=>run(async()=>{historyPage--;await loadDetail();});$('history-next').onclick=()=>run(async()=>{historyPage++;await loadDetail();});
 $('edit-item').onclick=()=>edit();$('cancel-edit').onclick=()=>{if(leave()){dirty=false;if(newPage)location.assign('/inventory?mode='+mode());else{$('item-form').hidden=true;showDetails();movementOptions();}}};
 $('item-form').oninput=()=>{
  dirty=true;
  if(!$('item-warning').hidden)status('Review the item details before saving.');
 };$('movement-form').oninput=()=>{dirty=true;};$('movement-kind').onchange=movementHelp;
 $('item-form').onsubmit=e=>{
  e.preventDefault();
  if(pending||busy||!canSave())return;
  const data={};
  for(const f of fields)data[f]=$(f).value.trim();
  const active=me.role==='admin'?$('active').checked:true;
  const opening=$('opening-quantity').value.trim();
  if(newPage){
   if(!/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?$/.test(opening)){
    status(errors.INVALID_OPENING,true);$('opening-quantity').focus();return;
   }
   if(Number(opening)>0&&!active){
    status('An item with opening stock must be active.',true);$('active').focus();return;
   }
   if(['each','sheet','box','pack','roll'].includes(data.unit)&&!Number.isInteger(Number(opening))){
    status(errors.WHOLE_UNITS_REQUIRED,true);$('opening-quantity').focus();return;
   }
  }
  if(!newPage){stockSave(data,record.active);return;}
  const body=
   {op:'create',id:newId,is_test:mode()==='test',active,data,opening_quantity:opening};
  if(persist('/api/inventory/save',body))run(writePending);
 };
 $('movement-form').onsubmit=e=>{e.preventDefault();if(!record?.active||record.uncounted||pending||busy)return;if(!persist('/api/inventory/move',{op:'move',id:record.id,request_id:crypto.randomUUID(),version:record.version,kind:$('movement-kind').value,quantity:$('quantity').value.trim(),reference:$('reference').value.trim(),reason:$('reason').value.trim(),confirm:true}))return;run(writePending);};
 $('retry').onclick=()=>run(writePending);
 $('reload').onclick=()=>{if(leave())run(async()=>{dirty=false;$('item-form').hidden=true;await loadDetail();status('Saved stock refreshed. Review your quantity before recording.');});};
 $('logout').onclick=()=>{if(leave())run(async()=>{await api('/api/logout',{});clear();status('Signed out.');});};
 window.addEventListener('beforeunload',e=>{if(dirty||pending){e.preventDefault();e.returnValue='';}});
 run(async()=>{
  const s=await api('/api/session');me=s.me;if(!can('view')){clear();throw Error('Ask your administrator to enable inventory access.');}
  for(const o of [...$('scan-action').options])if(!['ask','view'].includes(o.value)&&!can(o.value))o.remove();$('identity').textContent=me.email;$('workspace').hidden=false;$('mode').value=(params.get('mode')==='live'||!newPage&&!params.has('mode')&&location.hostname==='manager.custom-u.com')?'live':'test';$('list-card').hidden=detailPage;$('detail').hidden=!detailPage;
  try{const saved=JSON.parse(sessionStorage.getItem(key)||'null');if(saved&&saved.owner===(me.user_id||me.email)&&['/api/inventory/save','/api/inventory/move','/api/inventory/stocktake'].includes(saved.path)&&saved.body&&typeof saved.body.id==='string')pending=saved;else forget();}catch{forget();}
  if(itemId)await loadDetail();else if(newPage){$('back').href='/inventory?mode='+mode();
   if(!canCreate())throw Error('Adding items requires all three inventory permissions. Ask your administrator to check access.');
   edit(true);colours?.show(null);}else{
   if(canCreate()&&(me.role==='admin'||me.permissions?.['products.view'])&&!pending)
    window.StockCatalogue?.init({api,mode,openItem:id=>location.assign('/inventory/'+id+'?mode='+mode()),report:status});
   await list();
   if(!pending&&dashboardScan!==null&&/^[!-~]{1,120}$/.test(dashboardScan)){
    $('search').value=dashboardScan;
    await list(true,false,true);
   }
  }
  pendingUI();status(pending?'A previous stock request needs confirmation. Use the retained request above.':newPage?'Enter the item and opening count. No scanner is needed.':'Inventory ready.');
  timer=setInterval(()=>{
   if(document.hidden||popup.open||colours?.isOpen()||busy||dirty||pending||!me||newPage||!$('item-form').hidden||window.StockCatalogue?.isOpen()||
      document.activeElement?.matches('input,textarea,select')||$('supplier-code').value)return;
   if(itemId)run(loadDetail);
   else list(false,true).catch(e=>{if(!busy)status(e.message,true);});
  },5000);
 }).then(()=>{
  if(location.hash==='#colour-summary'&&!$('colour-summary').hidden){
   $('colour-summary').scrollIntoView({block:'start'});
   history.replaceState(history.state,'',location.pathname+location.search);
  }
  focusAction();
 });
})();
