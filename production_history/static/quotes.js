'use strict';
let documentActions=null;
let editingFinalised=false;
let responseEpoch=0;
const creationPage=location.pathname==='/quotes/new';
let pricingPicker=null,salesScanner=null;
let discountControls=null;

let access102=null;
let flyerPicker=null;
let brochurePicker=null;
let areaPicker=null;
const can102=k=>access102?.role==='admin'||access102?.permissions?.[k]===true;
function nav102(){document.querySelectorAll('a[href]').forEach(a=>{const h=a.getAttribute('href'),area=h.split(/[/?]/)[1];if(['customers','quotes','invoices','payments','products'].includes(area))a.hidden=!can102(area+'.view');if(['staff','credits','statements'].includes(area)||h.startsWith('/customers/import')||h.startsWith('/customers/reviewed-import')||a.textContent.toLowerCase().includes('back up'))a.hidden=access102?.role!=='admin';});}

const el=id=>document.getElementById(id),money=n=>'BSD '+(Number(n)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const lineFields=['description','finish','placement','unit','quantity','unit_price','discount_percent','vat_rate'];
let productPage=1,productTotal=0;
let profile=null,defaultTerms='',record=null,customerId=null,contactRows=[],page=1,busy=false,dirty=false,profileDirty=false,signed=false;
const errors={STUDIO_EXPIRED:'The Studio selection expired or belongs to another account. Return to Studio and prepare it again.',ADMIN_DISCOUNT_REQUIRED:'An administrator must approve this discount. Ask an administrator to save this draft, or use the approved customer discount button and save again.',NUMBERING_EXHAUSTED:'The document numbering limit has been reached. Contact the administrator.',VERSION_CONFLICT:'This record changed in another session. Your draft is still here. Copy your changes before reopening the saved record.',QUOTE_LOCKED:'This quote is finalised and locked. Open it again or copy it to a new draft.',CUSTOMER_INACTIVE:'Choose an active customer.',CONTACT_INVALID:'Choose an active contact belonging to this customer.',BUSINESS_PROFILE_REQUIRED:'Save your business details and quote defaults first.',INVALID_PROFILE:'Check the required business details and percentage fields.',INVALID_QUOTE:'Check the quote dates, title and deposit percentage.',INVALID_LINES:'Check the descriptions, quantities, prices and VAT rates.',INVALID_DATES:'Check the quote and expiry dates.',TAX_ID_REQUIRED:'A VAT ID is required on a quote with VAT. Update business details, then copy this quote to a new draft to use the updated details.',QUOTE_TOO_LARGE:'The quote exceeds the supported total.',BACKUP_WAIT_30_SECONDS:'Wait 30 seconds before downloading another backup.',BACKUP_BUSY:'A backup is running. Try again shortly.'};
function status(s){el('status').textContent=s;}
function clearPrivate(){salesScanner?.clear();documentActions?.clear();responseEpoch++;el('customer-response').hidden=true;el('customer-response-history').replaceChildren();el('customer-response-status').textContent='';editingFinalised=false;window.CustomUShopVox?.clear();flyerPicker?.clear();brochurePicker?.clear();areaPicker?.clear();pricingPicker?.clear();el('product-results').replaceChildren();el('product-count').textContent='';productTotal=0;productPage=1;access102=null;signed=false;record=null;profile=null;customerId=null;contactRows=[];dirty=false;profileDirty=false;el('workspace').hidden=true;el('identity').textContent='';el('count').textContent='';el('rows').replaceChildren();el('lines').replaceChildren();el('customer-results').replaceChildren();el('contact').replaceChildren();el('selected-customer').textContent='';el('quote-heading').textContent='';el('quote-state').textContent='';el('totals').textContent='';el('deposit-total').textContent='';el('snapshot-note').textContent='';el('print').removeAttribute('href');el('create-invoice').removeAttribute('href');el('create-job').removeAttribute('href');el('workspace').querySelectorAll('input,textarea').forEach(x=>{x.value='';});el('quote-form').hidden=true;el('profile-form').hidden=true;el('backup-form').hidden=true;}
async function api(path,body,binary=false){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);try{const r=await fetch(path,{method:body?'POST':'GET',signal:controller.signal,credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});if(!r.ok){let d={};try{d=await r.json();}catch{}if(r.status===401||r.status===403){clearPrivate();throw Error('Access ended. Open the sign-in link to continue.');}throw Error((path.startsWith('/api/inventory/sales-scan?')?window.CustomUSalesScanner?.messages[d.error]:null)||(path==='/api/products/configured-price'?window.CustomUPricingPicker?.messages[d.error]:null)||(path==='/api/products/area-price'?window.CustomUAreaPicker?.messages[d.error]:null)||errors[d.error]||'The result is not confirmed. Reopen saved quotes before retrying; keep any unsaved changes.');}return binary?r:await r.json();}catch(error){if(error.name==='AbortError')throw Error('The connection timed out and loading has stopped. Any open draft is still here. If you were saving, reopen the saved document to check whether it completed before retrying.');throw error;}finally{clearTimeout(timer);}}
function controls(){salesScanner?.update();documentActions?.update();el('save').textContent=editingFinalised?'Save revision':'Save draft';el('download-pdf').hidden=!record?.version;el('download-pdf').disabled=busy;el('edit-finalised').hidden=record?.status!=='issued'||!can102('quotes.amend')||editingFinalised;el('edit-finalised').disabled=busy;el('cancel-revision').hidden=!editingFinalised;el('cancel-revision').disabled=busy;for(const id of ['customer-search','find-customer','contact'])el(id).disabled=busy||editingFinalised;discountControls?.update();window.CustomUDiscounts?.lock(el('lines'),access102?.role==='admin');el('carryover-link').hidden=access102?.role!=='admin';el('email-link').hidden=record?.status!=='issued';el('email-link').href=record?.id?'/email?kind=quote&id='+encodeURIComponent(record.id):'/email';el('product-picker').hidden=!can102('products.view')||(record?.status==='issued'&&!editingFinalised)||!can102(editingFinalised?'quotes.amend':record?.version?'quotes.edit':'quotes.create');el('product-prev').disabled=busy||productPage===1;el('product-next').disabled=busy||productPage*50>=productTotal;
 const editable=!!record&&(record.status==='draft'||editingFinalised)&&can102(editingFinalised?'quotes.amend':record.version?'quotes.edit':'quotes.create');
 el('quote-fields').disabled=busy||!editable;
 el('save').disabled=busy||!editable;
 el('add-line').disabled=busy||!editable||el('lines').children.length>=100;
 updateLineControls(editable);
 el('issue').disabled=!can102('quotes.approve')||busy||dirty||!record||record.status!=='draft'||!el('issue-confirm').checked;el('prev').disabled=busy||page===1;el('next').disabled=busy||!el('next').dataset.more;el('new').hidden=!can102('quotes.create');el('duplicate').hidden=!record?.version||!can102('quotes.create');el('issue-section').hidden=!record?.version||record?.status==='issued'||!can102('quotes.approve');el('create-job').hidden=record?.status!=='issued'||!can102('jobs.create')||!can102('jobs.view');el('create-job').href=record?.id?'/jobs/new?quote='+encodeURIComponent(record.id):'/jobs';el('create-invoice').hidden=!record?.version||!can102('invoices.create')||!can102('invoices.view');el('create-invoice').disabled=busy||dirty||editingFinalised;el('show-profile').hidden=access102?.role!=='admin';el('show-backup').hidden=access102?.role!=='admin';updateProductControls();}
function updateProductControls(){const reason=!record?'Start a new draft to enter product options.':record.status!=='draft'&&!editingFinalised?'Select Edit finalised to change product options.':!can102('products.view')?'Product access is not enabled for this account.':!can102(editingFinalised?'quotes.amend':record.version?'quotes.edit':'quotes.create')?'Your account cannot edit this draft.':busy?'Loading… Product fields will be available when this request finishes.':'';for(const id of ['area-picker','pricing-picker','flyer-picker','brochure-picker']){const root=el(id);if(!root)continue;let notice=root.querySelector('[data-calculator-status]');if(!notice){notice=document.createElement('p');notice.dataset.calculatorStatus='';notice.className='muted';notice.setAttribute('role','status');root.append(notice);}notice.hidden=!reason;notice.textContent=reason;}pricingPicker?.update();flyerPicker?.update();brochurePicker?.update();areaPicker?.update();}
window.addEventListener('pageshow',()=>controls());
async function run(fn){if(busy)return;busy=true;el('workspace').querySelectorAll('button,input,select,textarea').forEach(x=>x.disabled=true);try{controls();await fn();}catch(e){status(e.message);}finally{busy=false;el('workspace').querySelectorAll('button,input,select,textarea').forEach(x=>x.disabled=false);controls();}}
function safeToLeave(){return !(dirty||profileDirty)||window.confirm('Discard your unsaved changes?');}
window.addEventListener('beforeunload',e=>{if(dirty||profileDirty){e.preventDefault();e.returnValue='';}});
function markDirty(){dirty=true;el('issue-confirm').checked=false;controls();}
function scaled(raw,places,max){if(!new RegExp('^[0-9]{1,7}(\\.[0-9]{1,'+places+'})?$').test(raw))throw Error('Enter valid amounts');const [a,b='']=raw.split('.'),n=BigInt(a)*10n**BigInt(places)+BigInt(b.padEnd(places,'0'));if(n>BigInt(max)*10n**BigInt(places))throw Error('Amount too large');return n;}
const half=(n,d)=>(n+d/2n)/d;
function readLines(){return [...el('lines').children].map(box=>Object.fromEntries(lineFields.map(k=>[k,box.querySelector('[data-field="'+k+'"]').value])));}
function totals(){try{let gross=0n,discount=0n,tax=0n;for(const l of readLines()){const q=scaled(l.quantity,3,1000000),u=scaled(l.unit_price,2,1000000);if(q<=0n)throw Error();const g=half(q*u,1000n),d=half(g*scaled(l.discount_percent,2,100),10000n),t=half((g-d)*scaled(l.vat_rate,2,100),10000n);gross+=g;discount+=d;tax+=t;}if(gross+tax>100000000000n)throw Error();const total=gross-discount+tax;el('totals').textContent='Subtotal '+money(gross)+' − discount '+money(discount)+' + VAT '+money(tax)+' = '+money(total);el('deposit-total').textContent='Deposit '+money(half(total*scaled(el('q-deposit_percent').value,2,100),10000n));}catch{el('totals').textContent='Complete the item amounts to calculate totals.';el('deposit-total').textContent='';}}
function field(box,label,key,type,value,attrs={}){const lab=document.createElement('label');lab.textContent=label;const input=document.createElement(type==='textarea'?'textarea':'input');if(type!=='textarea')input.type=type;input.dataset.field=key;input.value=value??'';Object.assign(input,attrs);lab.append(input);box.append(lab);return input;}
function updateLineControls(editable){
 const items=el('lines').children;
 for(let i=0;i<items.length;i++){
  const box=items[i],label='Item '+(i+1)+' of '+items.length;
  const position=box.querySelector('.line-position');
  if(position.textContent!==label){
   position.textContent=label;
   box.setAttribute('aria-label',label);
  }
  box.querySelector('.line-actions').hidden=!editable;
  box.querySelector('.move-up').disabled=i===0;
  box.querySelector('.move-down').disabled=i===items.length-1;
  box.querySelector('.insert-line').disabled=items.length>=100;
 }
}
function moveLine(box,direction,button){
 if(el('quote-fields').disabled||box.parentNode!==el('lines'))return;
 const other=direction<0?box.previousElementSibling:box.nextElementSibling;
 if(!other)return;
 // Move the entire editor, including unsaved inputs. readLines() saves DOM order.
 const y=button.getBoundingClientRect().top;
 if(direction<0)other.before(box);else other.after(box);
 markDirty();
 const position=box.querySelector('.line-position');
 status(position.textContent+'. Save '+(editingFinalised?'the revision':'the draft')+' to keep the new order.');
 // Keep the same control under the pointer for repeated moves on long quotes.
 (button.disabled?position:button).focus({preventScroll:true});
 const delta=button.getBoundingClientRect().top-y;
 if(delta)window.scrollBy({top:delta,behavior:'instant'});
 button.scrollIntoView?.({block:'nearest',behavior:'instant'});
}
function insertBelow(box){
 if(el('quote-fields').disabled||box.parentNode!==el('lines')||el('lines').children.length>=100)return;
 const added=createLine();
 box.after(added);
 markDirty();totals();
 const description=added.querySelector('[data-field="description"]');
 description.focus({preventScroll:true});
 description.scrollIntoView?.({block:'center'});
 status('Item added. Enter the description and price, then save '+(editingFinalised?'the revision.':'the draft.'));
}
function createLine(data={}){
 const box=document.createElement('div');
 box.className='line';
 box.setAttribute('role','group');
 box.append(el('line-toolbar').content.cloneNode(true));
 box.querySelector('.move-up').onclick=e=>moveLine(box,-1,e.currentTarget);
 box.querySelector('.move-down').onclick=e=>moveLine(box,1,e.currentTarget);
 box.querySelector('.insert-line').onclick=()=>insertBelow(box);
 field(box,'Description *','description','textarea',data.description,{required:true,maxLength:1000});
 const specs=document.createElement('div');
 specs.className='grid';
 box.append(specs);
 field(specs,'Finish / branding method','finish','text',data.finish,{maxLength:160});
 field(specs,'Placement','placement','text',data.placement,{maxLength:160});
 const nums=document.createElement('div');
 nums.className='numbers';
 box.append(nums);
 field(nums,'Quantity *','quantity','number',data.quantity??'1',{required:true,min:'0.001',max:'1000000',step:'0.001'});
 field(nums,'Unit *','unit','text',data.unit??'Each',{required:true,maxLength:20});
 field(nums,'Unit price (BSD) *','unit_price','number',data.unit_price??'',{required:true,min:'0',max:'1000000',step:'0.01'});
 field(nums,'Discount (%) *','discount_percent','number',data.discount_percent??'0',{required:true,min:'0',max:'100',step:'0.01'});
 field(nums,'VAT (%) *','vat_rate','number',data.vat_rate??profile?.data.default_vat_rate??'',{required:true,min:'0',max:'100',step:'0.01'});
 const remove=document.createElement('button');
 remove.type='button';remove.className='danger';remove.textContent='Remove item';
 remove.onclick=()=>{
  if(el('lines').children.length===1){status('Keep at least one item.');return;}
  box.remove();markDirty();totals();
 };
 box.append(remove);
 box.oninput=()=>{markDirty();totals();};
 return box;
}
function addLine(data={}){
 if(el('lines').children.length>=100)return;
 el('lines').append(createLine(data));
 totals();controls();
}
function setContacts(contacts,selected='',snapshot=null){contactRows=contacts;el('contact').replaceChildren();const none=document.createElement('option');none.value='';none.textContent='No named contact';el('contact').append(none);for(const c of contacts){if(!c.active&&c.id!==selected)continue;const op=document.createElement('option');op.value=c.id;op.textContent=c.data.name+(c.active?'':' (inactive)');el('contact').append(op);}if(selected&&![...el('contact').options].some(x=>x.value===selected)){const op=document.createElement('option');op.value=selected;op.textContent=snapshot?.name||'Saved contact';el('contact').append(op);}el('contact').value=selected;}
async function chooseCustomer(id){const r=await api('/api/customers/'+id);if(!r.data.active)throw Error('Choose an active customer.');customerId=id;el('selected-customer').textContent=r.data.data.name;setContacts(r.contacts);el('customer-results').replaceChildren();markDirty();}
async function list(){const r=window.CustomUShopVox?.onlyArchive()?{data:[],total:0,page}:await api('/api/quotes?q='+encodeURIComponent(el('search').value)+'&page='+page);let responses={};if(r.data.length){try{responses=(await api('/api/quote-responses?op=statuses&ids='+r.data.map(q=>encodeURIComponent(q.id)).join(','))).data;}catch{}}if(!signed)return;el('rows').replaceChildren();for(const q of r.data){const tr=document.createElement('tr');for(const value of [q.number,q.customer+' — '+q.title,(q.status==='issued'?'Finalised':'Draft')+({approved:' · Customer approved',changes_requested:' · Changes requested',declined:' · Customer declined',awaiting:' · Awaiting response'}[responses[q.id]]||''),money(q.total_cents)]){const td=document.createElement('td');td.textContent=value;tr.append(td);}const td=document.createElement('td'),b=document.createElement('button');b.textContent='Open';b.dataset.openPage='/quotes?id='+encodeURIComponent(q.id);b.onclick=()=>run(async()=>{if(!safeToLeave())return;await open(q.id);});td.append(b);const pdf=document.createElement('button');pdf.type='button';pdf.textContent='Download PDF';pdf.onclick=()=>run(()=>downloadQuote(q));td.append(pdf);tr.append(td);el('rows').append(tr);}el('count').textContent=r.total+' quotes · Page '+r.page;el('next').dataset.more=page*50<r.total?'1':'';await window.CustomUShopVox?.append({q:el('search').value,page,total:r.total});controls();}
function fillQuote(q){salesScanner?.clear();loadCustomerResponse(q);editingFinalised=false;flyerPicker?.clear();brochurePicker?.clear();areaPicker?.clear();pricingPicker?.clear();el('product-results').replaceChildren();el('product-count').textContent='';productPage=1;productTotal=0;record=q;customerId=q.customer_id;el('quote-form').hidden=false;el('quote-heading').textContent=q.number||'New draft';el('quote-state').textContent=q.status==='issued'?'Finalised · revision '+q.version:q.version?'Saved draft · revision '+q.version:'Unsaved draft';for(const k of ['title','quote_date','valid_until','deposit_percent','notes','terms'])el('q-'+k).value=q.data[k];el('selected-customer').textContent=q.customer_snapshot?.name||'Choose a customer';el('lines').replaceChildren(...q.data.lines.map(createLine));setContacts([],q.contact_id||'',q.contact_snapshot);el('print').hidden=!q.version;if(q.version)el('print').href='/quotes/'+q.id+'/print';else el('print').removeAttribute('href');el('create-job').hidden=record?.status!=='issued'||!can102('jobs.create')||!can102('jobs.view');el('create-job').href=record?.id?'/jobs/new?quote='+encodeURIComponent(record.id):'/jobs';el('create-invoice').hidden=q.status!=='issued';if(q.status==='issued')el('create-invoice').href='/invoices/new?quote='+encodeURIComponent(q.id);else el('create-invoice').removeAttribute('href');el('duplicate').hidden=!q.version;el('issue-section').hidden=!q.version||q.status==='issued';el('issue-confirm').checked=false;el('snapshot-note').textContent=q.version?'This quote keeps its saved business and customer details. Use Change customer to correct the customer or refresh their details.':'';dirty=false;totals();controls();}
async function open(id){fillProfile();const r=await api('/api/quotes/'+id);fillQuote(r.data);if(r.data.status==='draft'&&can102('customers.view')){const c=await api('/api/customers/'+customerId);setContacts(c.contacts,r.data.contact_id||'',r.data.contact_snapshot);}status('Saved quote opened.');el('quote-form').scrollIntoView?.({behavior:'smooth'});}
function dateString(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
async function startDraft(){
 const key=new URLSearchParams(location.search).get('studio');
 if(!profile||!key)return newQuote();
 if(!/^[0-9a-f]{32}$/.test(key))throw Error('This Studio link is incomplete.');
 const doc=await api('/studio/draft/'+key);
 newQuote({data:{title:doc.title,lines:doc.lines,currency:'BSD',deposit_percent:profile.data.default_deposit_percent,
   notes:'Catalogue revision '+doc.revision.slice(0,8),terms:profile.data.quote_terms}});
 history.replaceState(null,'','/quotes/new');
 el('customer-search').value=doc.client;
 status('Studio selection · '+money(doc.total_cents)+' incl. VAT. Find and select the correct customer, check prices and save the draft.');
}
function newQuote(source=null){if(!profile){el('profile-form').hidden=false;status('Save your business details and defaults first.');return;}const today=new Date(),expiry=new Date(today);expiry.setDate(today.getDate()+profile.data.validity_days);const data=source?structuredClone(source.data):{title:'',lines:[{}],deposit_percent:profile.data.default_deposit_percent,notes:'',terms:profile.data.quote_terms,currency:'BSD'};data.quote_date=dateString(today);data.valid_until=dateString(expiry);if(source)data.terms=profile.data.quote_terms;fillQuote({id:crypto.randomUUID(),version:0,status:'draft',customer_id:source?.customer_id??null,contact_id:source?.contact_id??null,customer_snapshot:source?.customer_snapshot??null,contact_snapshot:source?.contact_snapshot??null,data});dirty=true;status(source?'New draft copied. Current business/customer details will be captured when saved.':'Choose a customer and enter the quote items.');}
async function findProducts(){
 const r=await api('/api/products?grouped=1&q='+encodeURIComponent(el('product-search').value)+'&state=active&page='+productPage);productTotal=r.total;el('product-results').replaceChildren();el('product-count').textContent=r.total+' active products · Page '+productPage;
 for(const p of r.data){const b=document.createElement('button');b.type='button';b.style.cssText='display:block;margin:8px 0;text-align:left;width:100%';b.textContent=p.data.name+(p.group?' · Choose options':p.data.pricing?' · Configure price':' · BSD '+p.data.unit_price+' / '+p.data.unit+' before VAT');b.onclick=()=>run(async()=>{
  if((record?.status==='issued'&&!editingFinalised)||!can102(editingFinalised?'quotes.amend':record?.version?'quotes.edit':'quotes.create'))return;
  
  if(p.group){const picker=p.group==='flyers'?flyerPicker:brochurePicker;if(!picker)throw Error('Refresh the page to load product options.');await picker.open();return;}const current=(await api('/api/products/'+p.id)).data;if(!current.active)throw Error('This product has been archived. Find another product.');
  if(current.data.pricing){if(!pricingPicker)throw Error('Reload the page to load the pricing controls.');pricingPicker.open(current);return;}if(areaPicker?.accepts(p.id)){areaPicker.open(p.id);status('Enter width, height and piece count, then calculate the vinyl price.');return;}
  const empty=readLines();if(blankStarter(empty))el('lines').replaceChildren();
  if(el('lines').children.length>=100)throw Error('A quote can contain up to 100 items.');
  const d=current.data;addLine({description:d.name+(d.description?'\n'+d.description:''),unit:d.unit,unit_price:d.unit_price,vat_rate:d.vat_rate,finish:d.finish,placement:d.placement});markDirty();
  status(d.name+' added at BSD '+d.unit_price+' before VAT.'+(current.version!==p.version?' The catalogue changed; the current saved price and details were used.':'')+' Save the draft to keep it.');
 });el('product-results').append(b);}controls();
}
function blankStarter(rows){
 if(rows.length!==1)return false;
 const x=rows[0];
 return !x.description&&!x.unit_price&&!x.finish&&!x.placement&&x.unit==='Each'&&x.quantity==='1'&&x.discount_percent==='0'
  &&Number(x.vat_rate)===Number(profile?.data.default_vat_rate??'');
}
salesScanner=window.CustomUSalesScanner?.mount({
 kind:'quote',api,can:can102,status,draft:()=>record,mode:()=>'live',busy:()=>busy,
 lines:el('lines'),pricing:()=>pricingPicker,area:()=>areaPicker,
 append:(line,scope)=>{
  if(blankStarter(readLines()))el('lines').replaceChildren();
  addLine(line);markDirty();
 },
 search:name=>{
  el('product-search').value=name;
  el('find-product').click();
  status('Select the correct saved product and check its options.');
 }
});
areaPicker=window.CustomUAreaPicker?.mount({root:el('area-picker'),api,run,
 editable:(ignoreBusy=false)=>!!record&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'quotes.amend':record.version?'quotes.edit':'quotes.create')&&(ignoreBusy||!busy),
 onAdd:line=>{
  const empty=readLines();
  if(blankStarter(empty))el('lines').replaceChildren();
  if(el('lines').children.length>=100)throw Error('A quote can contain up to 100 items.');
  addLine(line);markDirty();
  status('Vinyl item added as 1 Job. Dimensions, piece count and finish are retained. Save the draft to keep it.');
 }});
flyerPicker=window.CustomUFlyerPicker?.mount({root:el('flyer-picker'),api,run,
 editable:(ignoreBusy=false)=>!!record&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'quotes.amend':record.version?'quotes.edit':'quotes.create')&&(ignoreBusy||!busy),
 onAdd:line=>{
  const empty=readLines();
  if(blankStarter(empty))el('lines').replaceChildren();
  if(el('lines').children.length>=100)throw Error('A quote can contain up to 100 items.');
  addLine(line);markDirty();status('Flyer run added as quantity 1 Run. The copy count is in the description. Save the draft to keep it.');
 }});
brochurePicker=window.CustomUBrochurePicker?.mount({root:el('brochure-picker'),api,run,
 editable:(ignoreBusy=false)=>!!record&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'quotes.amend':record.version?'quotes.edit':'quotes.create')&&(ignoreBusy||!busy),
 onAdd:line=>{
  const empty=readLines();
  if(blankStarter(empty))el('lines').replaceChildren();
  if(el('lines').children.length>=100)throw Error('A quote can contain up to 100 items.');
  addLine(line);markDirty();status('Brochure run added as quantity 1 Run. The copy count is in the description. Save the draft to keep it.');
 }});
el('find-product').onclick=()=>run(async()=>{productPage=1;await findProducts();});
el('product-prev').onclick=()=>run(async()=>{if(productPage>1){productPage--;await findProducts();}});
el('product-next').onclick=()=>run(async()=>{if(productPage*50<productTotal){productPage++;await findProducts();}});
el('find-customer').onclick=()=>run(async()=>{const r=await api('/api/customers?q='+encodeURIComponent(el('customer-search').value)+'&page=1');el('customer-results').replaceChildren();for(const c of r.data.filter(c=>c.active)){const b=document.createElement('button');b.type='button';b.textContent=c.data.name;b.onclick=()=>run(()=>chooseCustomer(c.id));el('customer-results').append(b);}status(r.total>50?'Showing the first 50 matches. Refine the customer search.':'Choose a customer from the results.');});
el('new').onclick=()=>{if(safeToLeave()){if(!creationPage){location.assign('/quotes/new');return;}fillProfile();newQuote();}};
el('duplicate').onclick=()=>{if(safeToLeave()){fillProfile();newQuote(record);}};
el('add-line').onclick=()=>{addLine();markDirty();};
el('quote-fields').oninput=e=>{markDirty();if(e.target.id==='q-deposit_percent')totals();};
el('contact').onchange=markDirty;
el('quote-form').onsubmit=e=>{e.preventDefault();run(async()=>{if(!customerId)throw Error('Choose a customer first.');const d={currency:'BSD',lines:readLines()};for(const k of ['title','quote_date','valid_until','deposit_percent','notes','terms'])d[k]=el('q-'+k).value;const r=await api('/api/quotes/save',{op:editingFinalised?'amend':'save',id:record.id,version:record.version,customer_id:customerId,contact_id:el('contact').value||null,data:d});fillQuote(r.data);if(can102('customers.view')){const c=await api('/api/customers/'+customerId);setContacts(c.contacts,r.data.contact_id||'',r.data.contact_snapshot);}await list();status(record.status==='issued'?'Revision saved. Previous versions and existing invoices/jobs have been kept. Email the revised quote if the customer needs a new copy.':'Draft saved. Download the PDF to keep a copy.');});};
el('issue-confirm').onchange=controls;
el('issue').onclick=()=>run(async()=>{if(dirty||!record?.version||!el('issue-confirm').checked)return;const r=await api('/api/quotes/save',{op:'issue',id:record.id,version:record.version});fillQuote(r.data);await list();status('Quote finalised and locked. Open the print preview to print or save as PDF.');});
function fillProfile(){const p=profile?.data??{name:'Custom U',address:'',email:'',phone:'',tax_id:'',website:'',quote_terms:defaultTerms,default_vat_rate:'',default_deposit_percent:'',validity_days:30};for(const [k,v] of Object.entries(p)){if(el('p-'+k))el('p-'+k).value=v;}profileDirty=false;}
el('show-profile').onclick=()=>{el('profile-form').hidden=!el('profile-form').hidden;};
el('profile-form').oninput=()=>profileDirty=true;
el('profile-form').onsubmit=e=>{e.preventDefault();run(async()=>{const data={currency:'BSD'};for(const k of ['name','address','email','phone','tax_id','website','quote_terms','default_vat_rate','default_deposit_percent'])data[k]=el('p-'+k).value;data.validity_days=Number(el('p-validity_days').value);const r=await api('/api/quotes/save',{op:'save_profile',version:profile?.version??0,data});profile=r.data;fillProfile();el('profile-form').hidden=true;status('Business details saved. New quotes will use these defaults.');if(creationPage)await startDraft();});};
el('show-backup').onclick=()=>{el('backup-form').hidden=!el('backup-form').hidden;};
el('backup-form').onsubmit=e=>{e.preventDefault();run(async()=>{let pass=el('backup-password').value;try{if(pass!==el('backup-confirm').value)throw Error('The backup passphrases do not match.');const response=await api('/api/quotes/backup',{passphrase:pass},true);const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');const header=response.headers.get('Content-Disposition')||'',match=header.match(/filename="(CustomU_Workspace_[A-Za-z0-9_.-]+\.cuwork)"/);a.href=url;a.download=match?match[1]:'CustomU_Workspace.cuwork';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);status('Backup downloaded. Run the 118 workspace recovery check on the .cuwork file.');}finally{pass=null;el('backup-password').value='';el('backup-confirm').value='';}});};
el('search-button').onclick=()=>run(async()=>{page=1;await list();});el('prev').onclick=()=>run(async()=>{page--;await list();});el('next').onclick=()=>run(async()=>{page++;await list();});
el('logout').onclick=()=>run(async()=>{if(!safeToLeave())return;clearPrivate();await api('/api/logout',{});status('Signed out.');});
run(async()=>{const s=await api('/api/session');access102=s.me;if(!can102('quotes.view')){clearPrivate();throw Error('You do not have access to quotes. Return to Workspace.');}window.CustomUShopVox?.start(s);nav102();if(!s.crm_enabled)throw Error('Customers have not been enabled.');signed=true;el('identity').textContent=s.me.email;el('workspace').hidden=false;const p=await api('/api/quotes/profile');profile=p.data;defaultTerms=p.default_terms;fillProfile();if(!creationPage)await list();if(creationPage&&can102('quotes.create'))await startDraft();else if(creationPage)throw Error('Your account cannot create quotes. Use Back to quotes.');if(!profile){el('profile-form').hidden=false;status('Enter the business details, choose VAT and deposit defaults, and save them.');}else if(!creationPage)status('Choose a saved quote or create a new one.');openDashboardSection();const requested=new URLSearchParams(location.search).get('id');if(requested&&/^[a-f0-9-]{36}$/i.test(requested))await open(requested);});

pricingPicker=window.CustomUPricingPicker?.mount({root:el('pricing-picker'),api,run,
 editable:(ignoreBusy=false)=>!!record&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'quotes.amend':record.version?'quotes.edit':'quotes.create')&&(ignoreBusy||!busy),
 onAdd:(...lines)=>{
  const current=readLines(),blank=blankStarter(current);
  if((blank?0:current.length)+lines.length>100)throw Error('A quote can contain up to 100 items including setup fees.');
  if(blank)el('lines').replaceChildren();
  for(const line of lines)addLine(line);
  markDirty();status(lines.length===2?'Printing and setup fee added. Save the draft to keep them.':'Priced item added. Save the draft to keep it.');
 }});

function openDashboardSection(){if(!signed||access102?.role!=='admin')return;const id={'#business-settings':'profile-form','#backup':'backup-form'}[location.hash];if(id){el(id).hidden=false;el(id).scrollIntoView?.({block:'start'});}}
window.addEventListener('hashchange',openDashboardSection);

window.CustomUShopVox?.mount({kind:'quote',onChange:()=>run(async()=>{page=1;await list();}),onDenied:clearPrivate});

discountControls=window.CustomUDiscounts?.mount({root:el('discount-controls'),lines:el('lines'),customer:()=>customerId,admin:()=>access102?.role==='admin',editable:()=>!!record&&(record.status==='draft'||editingFinalised)&&can102(editingFinalised?'quotes.amend':record.version?'quotes.edit':'quotes.create'),api,run,changed:()=>{markDirty();totals();}});

async function downloadQuote(q){await window.CustomUDocuments.download('/api/quotes/'+q.id+'/pdf');status('Saved quote PDF download started. Unsaved changes are not included.');}
el('download-pdf').onclick=()=>run(()=>downloadQuote(record));
el('edit-finalised').onclick=()=>{if(!record||record.status!=='issued'||!can102('quotes.amend')||busy)return;editingFinalised=true;el('quote-state').textContent='Editing revision '+record.version+' · issued copy remains saved';status('Save revision to apply changes. The document number and previous version are kept. Use Change customer after saving or cancelling this revision.');controls();};
el('cancel-revision').onclick=()=>{if(safeToLeave())fillQuote(record);};
el('create-invoice').onclick=()=>run(async()=>{if(!record?.version||dirty||editingFinalised)return;const r=await api('/api/invoices/save',{op:'convert',quote_id:record.id,quote_version:record.version,invoice_date:dateString(new Date())});dirty=false;location.assign('/invoices?id='+encodeURIComponent(r.data.id));});

async function loadCustomerResponse(q){
 const ticket=++responseEpoch;el('customer-response-history').replaceChildren();el('customer-response-status').textContent='';el('customer-response').hidden=!q.version;if(!q.version)return;
 el('customer-response-status').textContent='Checking customer response…';
 try{const result=await api('/api/quote-responses?op=status&id='+encodeURIComponent(q.id));if(ticket!==responseEpoch)return;
  const labels={approved:'Customer approved',changes_requested:'Changes requested',declined:'Customer declined'},current=result.data.find(x=>x.quote_version===q.version&&!x.is_test);
  el('customer-response-status').textContent=result.quote_version!==q.version?'The quote has changed. Reopen it to see its current customer status.':current?labels[current.decision]:result.awaiting?'Awaiting customer response':'No customer response requested for this revision.';
  for(const row of result.data){const p=document.createElement('p');p.style.whiteSpace='pre-wrap';p.textContent=(row.is_test?'TEST · ':'')+'Revision '+row.quote_version+' · '+labels[row.decision]+'\n'+row.respondent_name+' · '+new Date(row.responded_at).toLocaleString()+(row.comments?'\n'+row.comments:'');el('customer-response-history').append(p);}
 }catch(err){if(ticket===responseEpoch)el('customer-response-status').textContent='Customer response could not be loaded. Reopen the quote to try again.';}
}

 documentActions=window.CustomUDocumentActions?.mount({root:el('document-actions'),deletedLink:el('deleted-documents-link'),kind:'quote',record:()=>record,access:()=>access102,busy:()=>busy,dirty:()=>dirty||editingFinalised,status,clearPrivate,saved:r=>fillQuote(r)});
