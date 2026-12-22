/* Inventory: server-authoritative balances and retry-safe, explicit stock writes. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id),params=new URLSearchParams(location.search),newPage=location.pathname==='/inventory/new';
 const itemId=/^\/inventory\/([a-f0-9-]{36})$/.exec(location.pathname)?.[1],detailPage=newPage||!!itemId;
 const key='customu-inventory-pending-122',fields=['name','variant','kind','unit','location','reorder_level','notes'];
 const errors={INVALID_OPENING:'Check the opening quantity. Use zero or a positive number with up to three decimal places.',ACCESS_DENIED:'Inventory access ended. Sign in again or ask your administrator to check access.',NOT_FOUND:'This stock record was not found.',INVALID_ITEM:'Check the item name, stock unit, low-stock level and field lengths.',INVALID_REQUEST:'Check the entered values and try again.',REASON_REQUIRED:'Enter a reason of at least three characters.',INVALID_QUANTITY:'Enter a quantity greater than zero.',WHOLE_UNITS_REQUIRED:'This item uses whole units. Enter a whole number.',VERSION_CONFLICT:'Stock or item details changed. Refresh the saved item, review the current quantity, and try again.',INSUFFICIENT_STOCK:'There is not enough stock for this issue. Refresh and check the quantity.',ITEM_INACTIVE:'Reactivate this item before recording stock.',STOCK_REMAINS:'Stock must be zero before this item can be archived.',UNIT_LOCKED:'This stock unit already has movement history. Create a new item to use another unit.',MODE_LOCKED:'TEST/LIVE mode cannot change after an item is created.',ID_CONFLICT:'This request ID belongs to different saved information. Refresh and check the movement history.',NO_CHANGE:'The counted quantity already matches the current stock.',QUANTITY_LIMIT:'This quantity exceeds the supported stock limit.'};
 let me=null,busy=false,dirty=false,record=null,page=1,total=0,historyPage=1,historyTotal=0,pending=null,timer=null,newId=crypto.randomUUID();
 function mode(){return record?(record.is_test?'test':'live'):$('mode').value;}
 const can=k=>me?.role==='admin'||me?.permissions?.['inventory.'+k]===true;
 const canCreate=()=>can('view')&&can('receive')&&can('issue');
 const canSave=()=>newPage?canCreate():me?.role==='admin'&&!!record;
 function status(text,error=false){
  $('status').textContent=text;$('status').dataset.error=String(error);
  $('item-warning').hidden=!error||$('item-form').hidden;
  $('item-warning').textContent=$('item-warning').hidden?'':text;
 }
 function forget(){try{sessionStorage.removeItem(key);}catch{}}
 function clearPending(){pending=null;forget();$('pending').hidden=true;}
 function clear(){me=null;record=null;dirty=false;clearPending();clearInterval(timer);$('workspace').hidden=true;for(const id of ['rows','history','identity','item-name','item-variant','item-location','stock','item-barcode','pending-text'])$(id).replaceChildren();for(const id of [...fields,'opening-quantity','reference','reason'])$(id).value='';window.CustomUShell?.clear();}
 async function api(path,body){
  let r,data;try{r=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});}catch{throw Error('Connection interrupted. The save is not confirmed. Use the saved-request button to check and retry safely.');}
  try{data=await r.json();}catch{throw Error('The response could not be read. The save is not confirmed. Use the saved-request button to check and retry safely.');}
  if(!r.ok){if(r.status===401||r.status===403)clear();const error=Error(errors[data.error]||'Inventory could not be loaded or saved. Check the connection and that inventory setup is installed.');error.definitive=r.status>=400&&r.status<500;error.code=data.error;throw error;}return data;
 }
 function controls(){
  $('workspace').querySelectorAll('button,input,select,textarea').forEach(e=>e.disabled=busy||!!pending);
  $('retry').disabled=busy||!pending;
  $('prev').disabled=busy||!!pending||page===1;$('next').disabled=busy||!!pending||page*50>=total;
  $('history-prev').disabled=busy||!!pending||historyPage===1;$('history-next').disabled=busy||!!pending||historyPage*50>=historyTotal;
  $('new-item').hidden=!canCreate()||!!pending;
  $('new-item').href='/inventory/new?mode='+mode();
  $('add-another').hidden=!canCreate()||!!pending||!record;
  $('add-another').href='/inventory/new?mode='+mode();$('edit-item').hidden=me?.role!=='admin';
  $('item-fields').disabled=busy||!!pending||!canSave();
  $('active-row').hidden=me?.role!=='admin';
  $('active').disabled=busy||!!pending||me?.role!=='admin';
  $('unit').disabled=busy||!!pending||historyTotal>0;
  $('movement-fields').disabled=busy||!!pending||!record?.active||!$('movement-kind').options.length;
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
  if(newPage||itemId!==r.data.id){location.assign('/inventory/'+r.data.id+'?mode='+(r.data.is_test?'test':'live'));return;}
  $('item-form').hidden=true;historyPage=1;await loadDetail();
  $('quantity').value='1';$('reason').value='';$('reference').value='';
  status(r.existing?'This request was already saved. Stock was not recorded twice.':'Saved and verified. Current stock and movement history are shown.');
 }
 function quantityText(q){return String(Number(q));}
 function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
 function sync(id,at){$(id).textContent='Checked '+new Date(at||Date.now()).toLocaleTimeString()+'. Stock refreshes every 5 seconds while this page is visible and no entries are being edited.';}
 function movementOptions(){
  const old=$('movement-kind').value;$('movement-kind').replaceChildren();
  for(const [value,label,allowed] of [['receive','Receive / return stock',can('receive')],['issue','Issue / remove stock',can('issue')],['count','Correct to counted quantity',me?.role==='admin']])if(allowed){const o=node('option',label);o.value=value;$('movement-kind').append(o);}
  if([...$('movement-kind').options].some(o=>o.value===old))$('movement-kind').value=old;
  const wanted=params.get('action');if(!record&&['receive','issue'].includes(wanted)&&[...$('movement-kind').options].some(o=>o.value===wanted))$('movement-kind').value=wanted;
  $('movement-form').hidden=!record?.active||!$('movement-kind').options.length;movementHelp();
 }
 function movementHelp(){const counted=$('movement-kind').value==='count';$('movement-help').textContent=counted?'Enter the actual total counted on the shelf. The difference is saved as an administrator correction with your reason.':'Enter how much to add or remove, using this item’s stock unit. Job and purchase references are recorded in the history.';}
 async function list(navigate=false){
  const r=await api('/api/inventory?'+new URLSearchParams({mode:mode(),q:$('search').value.trim(),state:$('state').value,page}));
  if(!Array.isArray(r.data)||!Number.isInteger(r.total))throw Error('The stock list could not be verified.');
  total=r.total;$('rows').replaceChildren();
  if(navigate){const exact=r.data.find(i=>i.barcode.toLowerCase()===$('search').value.trim().toLowerCase());if(exact){location.assign('/inventory/'+exact.id+'?'+new URLSearchParams({mode:mode(),action:$('scan-action').value}));return;}}
  for(const item of r.data){const tr=node('tr'),td=node('td'),a=node('a',item.data.name);a.href='/inventory/'+item.id+'?mode='+mode();td.append(a,node('div',item.data.variant));tr.append(td,node('td',item.data.location||'—'),node('td',quantityText(item.quantity)+' '+item.data.unit),node('td',quantityText(item.data.reorder_level)));const low=Number(item.quantity)<=Number(item.data.reorder_level);const state=node('td',!item.active?'Archived':low?'Low stock':'Available');if(item.active&&low)state.className='low';tr.append(state);$('rows').append(tr);}
  if(!r.data.length){const tr=node('tr'),td=node('td',canCreate()?'No stock items match. Select Add New Item to create one.':'No stock items match.');td.colSpan=5;tr.append(td);$('rows').append(tr);}
  $('count').textContent=total+(total===1?' stock item':' stock items')+' · Page '+page;$('mode-note').textContent=mode()==='test'?'TEST stock — practice entries only. These quantities are separate from your actual stock.':'LIVE stock — actual inventory. Record only items physically received, used, returned or removed.';
  sync('sync',r.checked_at);
 }
 async function loadDetail(){
  const r=await api('/api/inventory/'+itemId+'?page='+historyPage);
  if(!r.data||r.data.id!==itemId||!Array.isArray(r.history))throw Error('The saved stock record could not be verified.');
  const first=!record;record=r.data;historyTotal=r.total;
  $('summary').hidden=false;$('history-card').hidden=false;$('item-name').textContent=record.data.name;$('item-variant').textContent=record.data.variant;
  $('item-location').textContent='Location: '+(record.data.location||'Not set');$('stock').textContent=quantityText(record.quantity)+' '+record.data.unit;
  $('stock-note').textContent=!record.active?'Archived':Number(record.quantity)<=Number(record.data.reorder_level)?'At or below low-stock level '+quantityText(record.data.reorder_level):'Low-stock level '+quantityText(record.data.reorder_level);
  $('item-mode').textContent=record.is_test?'TEST stock — practice only':'LIVE stock — actual inventory';$('item-barcode').textContent='Barcode: '+record.barcode;
  $('back').href='/inventory?mode='+mode();$('labels').href='/api/inventory/'+record.id+'/labels.pdf';$('label-sheet').href='/api/inventory/'+record.id+'/labels.pdf?layout=sheet&copies=20';
  movementOptions();if(first&&['receive','issue'].includes(params.get('action'))&&[...$('movement-kind').options].some(o=>o.value===params.get('action')))$('movement-kind').value=params.get('action');movementHelp();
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
  $('item-form').hidden=false;dirty=false;controls();$('name').focus();
 }
 $('filters').onsubmit=e=>{e.preventDefault();run(async()=>{page=1;await list(true);});};
 $('mode').onchange=()=>run(async()=>{page=1;history.replaceState(null,'','/inventory?mode='+mode());await list();});
 $('state').onchange=()=>run(async()=>{page=1;await list();});$('refresh').onclick=()=>run(()=>list());
 $('prev').onclick=()=>run(async()=>{page--;await list();});$('next').onclick=()=>run(async()=>{page++;await list();});
 $('history-prev').onclick=()=>run(async()=>{historyPage--;await loadDetail();});$('history-next').onclick=()=>run(async()=>{historyPage++;await loadDetail();});
 $('edit-item').onclick=()=>edit();$('cancel-edit').onclick=()=>{if(leave()){dirty=false;if(newPage)location.assign('/inventory?mode='+mode());else $('item-form').hidden=true;}};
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
  const body=newPage?
   {op:'create',id:newId,is_test:mode()==='test',active,data,opening_quantity:opening}:
   {op:'save',id:record.id,version:record.version,is_test:record.is_test,active,data};
  if(persist('/api/inventory/save',body))run(writePending);
 };
 $('movement-form').onsubmit=e=>{e.preventDefault();if(!record||pending||busy)return;if(!persist('/api/inventory/move',{op:'move',id:record.id,request_id:crypto.randomUUID(),version:record.version,kind:$('movement-kind').value,quantity:$('quantity').value.trim(),reference:$('reference').value.trim(),reason:$('reason').value.trim(),confirm:true}))return;run(writePending);};
 $('retry').onclick=()=>run(writePending);
 $('reload').onclick=()=>{if(leave())run(async()=>{dirty=false;$('item-form').hidden=true;await loadDetail();status('Saved stock refreshed. Review your quantity before recording.');});};
 $('logout').onclick=()=>{if(leave())run(async()=>{await api('/api/logout',{});clear();status('Signed out.');});};
 window.addEventListener('beforeunload',e=>{if(dirty||pending){e.preventDefault();e.returnValue='';}});
 run(async()=>{
  const s=await api('/api/session');me=s.me;if(!can('view')){clear();throw Error('Ask your administrator to enable inventory access.');}
  for(const o of [...$('scan-action').options])if(o.value!=='view'&&!can(o.value))o.remove();$('identity').textContent=me.email;$('workspace').hidden=false;$('mode').value=params.get('mode')==='live'?'live':'test';$('list-card').hidden=detailPage;$('detail').hidden=!detailPage;
  try{const saved=JSON.parse(sessionStorage.getItem(key)||'null');if(saved&&saved.owner===(me.user_id||me.email)&&['/api/inventory/save','/api/inventory/move'].includes(saved.path)&&saved.body&&typeof saved.body.id==='string')pending=saved;else forget();}catch{forget();}
  if(itemId)await loadDetail();else if(newPage){$('back').href='/inventory?mode='+mode();
   if(!canCreate())throw Error('Adding items requires all three inventory permissions. Ask your administrator to check access.');
   edit(true);}else await list();
  pendingUI();status(pending?'A previous stock request needs confirmation. Use the retained request above.':newPage?'Enter the item and opening count. No scanner is needed.':'Inventory ready.');
  timer=setInterval(()=>{if(document.hidden||busy||dirty||pending||!me||newPage||!$('item-form').hidden)return;run(()=>itemId?loadDetail():list());},5000);
 });
})();
