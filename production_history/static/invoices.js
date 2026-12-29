'use strict';
let documentActions=null;
let editingFinalised=false;
let paymentRequest=0,paymentBusy=false;
const creationPage=location.pathname==='/invoices/new';
let pricingPicker=null,salesScanner=null;
let discountControls=null;

let access102=null;
let flyerPicker=null;
let brochurePicker=null;
let areaPicker=null;
const can102=k=>access102?.role==='admin'||access102?.permissions?.[k]===true;
function nav102(){document.querySelectorAll('a[href]').forEach(a=>{const h=a.getAttribute('href'),area=h.split(/[/?]/)[1];if(['customers','quotes','invoices','payments'].includes(area))a.hidden=!can102(area+'.view');if(['staff','credits','statements'].includes(area)||h.startsWith('/customers/import')||h.startsWith('/customers/reviewed-import')||a.textContent.toLowerCase().includes('back up'))a.hidden=access102?.role!=='admin';});}

const el=id=>document.getElementById(id),money=n=>'BSD '+(Number(n)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const keys=['invoice_date','due_date','supply_date','document_type','billing_address','billing_tax_id','notes','terms'];
let profile=null,selectedCustomer=null,selectedContact=null;
const itemsEditable=()=>isDirect()||editingFinalised;
const isDirect=()=>record?.quote_id===null&&record?.quote_snapshot?.source==='direct';
let record=null,defaults='',page=1,busy=false,dirty=false,customerDays=null,autoDue=null;
const messages={INVOICE_FINANCIAL_HISTORY:'This invoice has payment or credit history. You can revise its text and billing details; use the credit/refund workflow to correct amounts, invoice date or VAT classifications.',SAVED_PARTIES_LOCKED:'The customer identity on a finalised document cannot be replaced.',FINALISED_DOCUMENT_REQUIRED:'Reopen the latest saved document before editing.',ADMIN_DISCOUNT_REQUIRED:'An administrator must approve this discount. Ask an administrator to save this draft, or use the approved customer discount button and save again.',NUMBERING_EXHAUSTED:'The document numbering limit has been reached. Contact the administrator.',INVALID_LINES:'Check each item description, quantity, unit, price, discount and VAT.',INVALID_AMOUNTS:'Check the item quantities, prices, discounts and VAT rates.',CUSTOMER_INACTIVE:'Choose an active customer.',CONTACT_INVALID:'Choose an active contact belonging to this customer.',INVALID_INVOICE_ITEMS:'Enter an invoice title and valid items.',INVALID_QUOTE:'Check the title, item descriptions, dates and amounts.',BUSINESS_PROFILE_REQUIRED:'Save your business details before creating an invoice.',ID_CONFLICT:'This draft was already saved with different details. Open it from Saved invoices before continuing.',VERSION_CONFLICT:'This invoice changed in another session. Your unsaved changes are still here. Copy them before reopening the saved invoice.',INVOICE_LOCKED:'This invoice is finalised and locked.',FINALISED_QUOTE_REQUIRED:'Finalise the quote before creating an invoice.',INVALID_DATES:'Check the invoice and due dates. An earlier supply/payment date cannot be after the invoice date.',DOCUMENT_TYPE_REQUIRED:'Choose the document type.',INVALID_INVOICE:'Check the billing details and text lengths.',INVALID_TAX_CODES:'Check each item’s VAT classification.',RECIPIENT_TAX_DETAILS_REQUIRED:'Enter the customer’s billing address and VAT ID before finalising a VAT Invoice.',SUPPLIER_TAX_ID_REQUIRED:'The document has no saved supplier VAT ID. Update business details before creating a new document.',TAX_CLASSIFICATION_REQUIRED:'Classify each zero-VAT item as zero-rated or exempt before finalising.',CONFIRM_REQUIRED:'Review the saved invoice and tick the confirmation.',INVOICE_LIMIT_REACHED:'The invoice storage limit has been reached.'};
function status(s){el('status').textContent=s;el('issue-message').textContent=s;}
function clearPrivate(){salesScanner?.clear();documentActions?.clear();clearPayments();editingFinalised=false;window.CustomUShopVox?.clear();flyerPicker?.clear();brochurePicker?.clear();areaPicker?.clear();pricingPicker?.clear();profile=null;selectedCustomer=null;selectedContact=null;for(const id of ['direct-lines','customer-results','product-results','selected-customer','customer-count','product-count'])el(id).replaceChildren();access102=null;record=null;dirty=false;el('workspace').hidden=true;el('form').hidden=true;el('issue-section').hidden=true;el('confirmed').checked=false;el('rows').replaceChildren();el('items').replaceChildren();for(const id of ['identity','heading','state','parties','totals','count','source-link'])el(id).textContent='';el('payment-link').hidden=true;el('payment-link').removeAttribute('href');el('print').removeAttribute('href');el('source-link').removeAttribute('href');el('workspace').querySelectorAll('input,textarea,select').forEach(x=>x.value='');}
async function api(path,body){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);try{const r=await fetch(path,{method:body?'POST':'GET',signal:controller.signal,credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});if(!r.ok){let d={};try{d=await r.json();}catch{}if(r.status===401||r.status===403){clearPrivate();throw Error('Access ended. Open the sign-in link to continue.');}throw Error((path.startsWith('/api/inventory/sales-scan?')?window.CustomUSalesScanner?.messages[d.error]:null)||(path==='/api/products/configured-price'?window.CustomUPricingPicker?.messages[d.error]:null)||(path==='/api/products/area-price'?window.CustomUAreaPicker?.messages[d.error]:null)||messages[d.error]||'The result is not confirmed. Check saved invoices before retrying and keep unsaved changes.');}return await r.json();}catch(error){if(error.name==='AbortError')throw Error('The connection timed out and loading has stopped. Any open draft is still here. If you were saving, reopen the saved document to check whether it completed before retrying.');throw error;}finally{clearTimeout(timer);}}
function jobLink(i){
 const a=document.createElement('a');a.textContent='Create / open job';
 a.href='/jobs/new?'+new URLSearchParams({mode:i.is_test?'test':'live',invoice:i.id});
 return a;
}
function controls(){salesScanner?.update();
 el('invoice-job-link')?.remove();
 if(record?.status==='issued'&&can102('jobs.create')&&can102('jobs.view')&&!editingFinalised){
  const link=jobLink(record);link.id='invoice-job-link';el('payment-link').after(link);
 }
 documentActions?.update();el('refresh-payments').disabled=busy||paymentBusy;el('save').textContent=editingFinalised?'Save revision':record?.version?'Save draft':'Create invoice draft';el('download-pdf').hidden=!record?.version;el('download-pdf').disabled=busy;el('edit-finalised').hidden=record?.status!=='issued'||!can102('invoices.amend')||editingFinalised;el('edit-finalised').disabled=busy;el('cancel-revision').hidden=!editingFinalised;el('cancel-revision').disabled=busy;for(const id of ['customer-search','customer-search-button','contact'])el(id).disabled=busy||editingFinalised;discountControls?.update();window.CustomUDiscounts?.lock(el('direct-lines'),access102?.role==='admin');el('new-invoice').hidden=!can102('invoices.create');el('new-invoice').disabled=busy;el('direct-fields').disabled=busy||!itemsEditable()||(record?.status==='issued'&&!editingFinalised)||!can102(editingFinalised?'invoices.amend':record?.version?'invoices.edit':'invoices.create');el('product-picker').hidden=!can102('products.view');el('load-contacts').disabled=busy||editingFinalised||!selectedCustomer;el('email-link').hidden=record?.status!=='issued';el('email-link').href=record?.id?'/email?kind=invoice&id='+encodeURIComponent(record.id):'/email';el('fields').disabled=busy||(record?.status==='issued'&&!editingFinalised)||!can102(editingFinalised?'invoices.amend':record?.version?'invoices.edit':'invoices.create');el('mode').disabled=busy||!!record?.version;el('save').disabled=busy||(record?.status==='issued'&&!editingFinalised)||!can102(editingFinalised?'invoices.amend':record?.version?'invoices.edit':'invoices.create');el('issue').disabled=!can102('invoices.issue')||busy||dirty||!record?.version||record.status!=='draft'||!el('confirmed').checked;el('document-source').disabled=busy||outstandingOnly();el('prev').disabled=busy||page===1;el('next').disabled=busy||!el('next').dataset.more;el('issue-section').hidden=!record?.version||record?.status==='issued'||!can102('invoices.issue');el('payment-link').hidden=record?.status!=='issued'||!can102('payments.view');el('source-link').hidden=isDirect()||!can102('quotes.view');updateProductControls();}
function updateProductControls(){const reason=!record?'Start a new draft to enter product options.':record.status!=='draft'&&!editingFinalised?'Select Edit finalised to change product options.':!can102('products.view')?'Product access is not enabled for this account.':!can102(editingFinalised?'invoices.amend':record.version?'invoices.edit':'invoices.create')?'Your account cannot edit this draft.':!itemsEditable()?'These items come from the source quote. Change the quote or start a direct invoice.':busy?'Loading… Product fields will be available when this request finishes.':'';for(const id of ['area-picker','pricing-picker','flyer-picker','brochure-picker']){const root=el(id);if(!root)continue;let notice=root.querySelector('[data-calculator-status]');if(!notice){notice=document.createElement('p');notice.dataset.calculatorStatus='';notice.className='muted';notice.setAttribute('role','status');root.append(notice);}notice.hidden=!reason;notice.textContent=reason;}pricingPicker?.update();flyerPicker?.update();brochurePicker?.update();areaPicker?.update();}
window.addEventListener('pageshow',event=>{controls();if(record?.status==='issued')refreshPayments();if(event.persisted&&access102&&!creationPage&&outstandingOnly())run(list);});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&record?.status==='issued')refreshPayments();});
async function run(fn){if(busy)return;busy=true;el('workspace').querySelectorAll('button,input,textarea,select').forEach(x=>x.disabled=true);try{controls();await fn();}catch(e){status(e.message);}finally{busy=false;el('workspace').querySelectorAll('button,input,textarea,select').forEach(x=>x.disabled=false);controls();}}
function dirtyNow(){dirty=true;el('confirmed').checked=false;controls();}
function leave(){return !dirty||window.confirm('Discard your unsaved invoice changes?');}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
function termsDate(raw,days){const d=new Date(raw+'T12:00:00');if(Number.isNaN(d.valueOf()))return '';d.setDate(d.getDate()+days);return dateString(d);}
function dateString(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function fill(r){salesScanner?.clear();clearPayments();editingFinalised=false;record=r;customerDays=null;autoDue=null;el('customer-terms-hint').textContent='Saved invoices keep their agreed due date.';el('payment-link').hidden=r.status!=='issued';if(r.status==='issued')el('payment-link').href='/payments?invoice='+encodeURIComponent(r.id);else el('payment-link').removeAttribute('href');el('form').hidden=false;el('heading').textContent=r.number||'New invoice draft';el('state').textContent=(r.is_test?'Test · ':'')+(r.status==='issued'?'Finalised · revision '+r.version:r.version?'Saved draft · revision '+r.version:'Unsaved draft');el('mode').value=r.version?(r.is_test?'test':'live'):'';
 for(const k of keys)el('i-'+k).value=r.details[k];const q=r.quote_snapshot,d=q.data;
 if(!isDirect()){el('source-link').href='/invoices/'+encodeURIComponent(r.id)+'/source-quote/print';el('source-link').textContent='Source quote '+q.number+' · saved revision '+q.version;}else{el('source-link').removeAttribute('href');el('source-link').textContent='';}
 el('parties').textContent=q.customer_snapshot.name+(q.contact_snapshot?' · Contact: '+q.contact_snapshot.name:'')+'\nBusiness: '+q.seller_snapshot.name+' · VAT ID: '+(q.seller_snapshot.tax_id||'Missing')+'\n'+d.title;
 el('items').replaceChildren();d.lines.forEach((l,index)=>{const tr=document.createElement('tr');for(const v of [l.description+(l.finish?' · '+l.finish:'')+(l.placement?' · '+l.placement:''),l.quantity+' '+l.unit,l.unit_price,l.discount_percent+'% / '+money(l.discount_cents),money(l.net_cents),l.vat_rate+'% / '+money(l.tax_cents)]){const td=document.createElement('td');td.textContent=v;tr.append(td);}const td=document.createElement('td'),select=document.createElement('select');select.setAttribute('aria-label','VAT classification for item '+(index+1));const options=Number(l.vat_rate)>0?[['T','Taxable']]:[['','Choose…'],['Z','Zero-rated'],['E','Exempt']];for(const [value,text] of options){const o=document.createElement('option');o.value=value;o.textContent=text;select.append(o);}select.value=r.details.tax_codes[index];select.onchange=dirtyNow;td.append(select);tr.append(td);el('items').append(tr);});
 el('totals').textContent='Net before VAT '+money(d.subtotal_cents-d.discount_cents)+' + VAT '+money(d.tax_cents)+' = '+money(d.total_cents)+(isDirect()?'':'\nQuoted deposit requirement: '+money((q.original_quote_data||d).deposit_cents)+' (does not record a payment).');
 el('print').hidden=!r.version;if(r.version)el('print').href='/invoices/'+encodeURIComponent(r.id)+'/print';else el('print').removeAttribute('href');el('issue-section').hidden=!r.version||r.status==='issued';el('confirmed').checked=false;el('confirmation-text').textContent=r.is_test?'I have checked this test document and want to lock it.':'I have checked the saved billing details, dates, VAT and terms and want to issue this LIVE bill. This locks it.';el('save').textContent=r.version?'Save draft changes':'Create / open saved draft';directFill();dirty=false;controls();if(r.status==='issued')refreshPayments();}
async function source(id){if(!/^[0-9a-f-]{36}$/.test(id))throw Error('Invalid quote link.');const q=(await api('/api/quotes/'+id)).data;if(q.status!=='issued')throw Error(messages.FINALISED_QUOTE_REQUIRED);const terms=await api('/api/invoices/customer-terms/'+id);fill({id:crypto.randomUUID(),version:0,status:'draft',is_test:false,quote_id:q.id,quote_version:q.version,quote_snapshot:q,details:{invoice_date:dateString(new Date()),due_date:'',supply_date:'',document_type:'',billing_address:q.customer_snapshot.address||'',billing_tax_id:q.customer_snapshot.tax_id||'',notes:q.data.notes,terms:defaults,tax_codes:q.data.lines.map(l=>Number(l.vat_rate)>0?'T':'')}});customerDays=terms.payment_terms_days;if(customerDays!==null){autoDue=termsDate(el('i-invoice_date').value,customerDays);el('i-due_date').value=autoDue;}el('customer-terms-hint').textContent=customerDays===null?'Customer payment terms: not set. Enter the agreed due date.':customerDays===0?'Customer payment terms: due on receipt.':'Customer payment terms: '+customerDays+' days. Due date suggested from the invoice date; you can change it.';dirty=true;status('Choose test or live, the document type and review the due date. Review billing details before saving.');}
const outstandingOnly=()=>el('balance-filter').value==='outstanding';
const paymentStateLabels={unpaid:'Unpaid',part_paid:'Part paid',paid:'Paid',credited:'Credited',refund_due:'Refund due',nothing_due:'Nothing due'};
function balanceText(invoice){if(invoice.status!=='issued'||!Number.isSafeInteger(invoice.balance_cents))return '—';const label=paymentStateLabels[invoice.payment_state];return money(invoice.balance_cents)+(label?' · '+label:'');}
const resetList=()=>run(async()=>{page=1;await list();});
el('invoice-sort').onchange=el('balance-filter').onchange=resetList;
el('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();resetList();}};
async function list(){
 const only=outstandingOnly(),q=el('search').value;
 el('rows').replaceChildren();el('count').textContent='';el('shopvox-status').textContent='';el('next').dataset.more='';
 el('outstanding-scope').hidden=!only;
 el('outstanding-imported').hidden=access102?.role!=='admin';
 const query=new URLSearchParams({q,page:String(page),sort:el('invoice-sort').value||'date'});
 if(only)query.set('balance','outstanding');
 const r=!only&&window.CustomUShopVox?.onlyArchive()?{data:[],total:0,page}:await api('/api/invoices?'+query);
 for(const i of r.data){
  const tr=document.createElement('tr');
  for(const v of [i.number,i.customer+' — '+i.title,(i.is_test?'TEST · ':'')+(i.status==='issued'?'Finalised':'Draft'),i.invoice_date||'—',i.due_date||'—',money(i.total_cents),balanceText(i)]){
   const td=document.createElement('td');td.textContent=v;tr.append(td);
  }
  const td=document.createElement('td'),b=document.createElement('button');b.textContent='Open';b.dataset.openPage='/invoices?id='+encodeURIComponent(i.id);
  b.onclick=()=>run(async()=>{if(!leave())return;fill((await api('/api/invoices/'+i.id)).data);status('Saved invoice opened.');});
  td.append(b);
  const pdf=document.createElement('button');pdf.type='button';pdf.textContent='Download PDF';pdf.onclick=()=>run(()=>downloadInvoice(i));
  td.append(pdf);
  if(i.status==='issued'&&can102('jobs.create')&&can102('jobs.view'))td.append(jobLink(i));
  tr.append(td);el('rows').append(tr);
 }
 if(only&&!r.data.length){
  const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=8;
  td.textContent=r.total?'No outstanding invoices on this page.':q.trim()?'No outstanding invoices match your search.':'No outstanding invoices.';
  tr.append(td);el('rows').append(tr);
 }
 el('count').textContent=r.total+(only?' outstanding invoice'+(r.total===1?'':'s'):' documents')+' · Page '+r.page;
 el('next').dataset.more=page*50<r.total?'1':'';
 if(!only)await window.CustomUShopVox?.append({q,page,total:r.total});
 controls();
}

const lineFields=['description','finish','placement','quantity','unit','unit_price','discount_percent','vat_rate'];
function directFill(){flyerPicker?.clear();brochurePicker?.clear();areaPicker?.clear();pricingPicker?.clear();
 const q=record.quote_snapshot,d=q.data,direct=isDirect(),editable=itemsEditable()&&(record.status==='draft'||editingFinalised);
 el('direct-fields').hidden=!editable;el('saved-items').hidden=editable;
 el('source-note').textContent=editingFinalised?'Saving creates a new issued revision under the same number. Use Change customer after saving or cancelling this revision. After payments or credits, amounts must be corrected using credits/refunds. Existing emailed copies are preserved.':direct?'Customer, business details and item prices are saved with this invoice. Finalising locks the document.':'Billing address and VAT ID changes apply to this invoice only. Use Change customer to correct customer and contact details; the source quote is preserved.';
 el('direct-lines').replaceChildren();el('customer-results').replaceChildren();el('product-results').replaceChildren();el('customer-count').textContent='';el('product-count').textContent='';
 selectedCustomer=itemsEditable()?q.customer_id:null;selectedContact=itemsEditable()?q.contact_id:null;
 el('selected-customer').textContent=itemsEditable()?(q.customer_snapshot?.name||'Choose a customer above.'):'';
 setContacts([],direct&&q.contact_id?{id:q.contact_id,data:q.contact_snapshot}:null);
 el('direct-title').value=d.title;
 if(editable){for(let i=0;i<d.lines.length;i++)addDirectLine(d.lines[i],record.details.tax_codes[i]);if(!d.lines.length)addDirectLine();directTotals();}
 if(direct&&!record.version)el('save').textContent='Create invoice draft';
}
function setContacts(contacts,retained=null){const select=el('contact');select.replaceChildren(new Option('No specific contact',''));if(retained&&!contacts.some(c=>c.id===retained.id))contacts=[retained,...contacts];for(const c of contacts)select.add(new Option(c.data.name,c.id));select.value=selectedContact||'';}
function itemField(box,label,key,type,value,attrs={}){const l=document.createElement('label');l.textContent=label;const f=document.createElement(type==='textarea'?'textarea':'input');if(type!=='textarea')f.type=type;f.dataset.field=key;f.value=value??'';Object.assign(f,attrs);l.append(f);box.append(l);return f;}
function taxChoices(box,chosen){const select=box.querySelector('[data-tax]'),rate=box.querySelector('[data-field="vat_rate"]').value,positive=Number(rate)>0,options=positive?[['T','Taxable']]:[['','Choose…'],['Z','Zero-rated'],['E','Exempt']];const value=chosen??select.value;if(select.dataset.positive!==String(positive)){select.replaceChildren();for(const [v,t] of options)select.add(new Option(t,v));select.dataset.positive=String(positive);}select.value=positive?'T':(['Z','E'].includes(value)?value:'');}
function addDirectLine(data={},code){
 if(el('direct-lines').children.length>=100){status('An invoice can contain up to 100 items.');return;}
 const box=document.createElement('div');box.className='line';
 itemField(box,'Description *','description','textarea',data.description,{required:true,maxLength:1000});
 const specs=document.createElement('div');specs.className='grid';box.append(specs);
 itemField(specs,'Finish / branding method','finish','text',data.finish,{maxLength:160});itemField(specs,'Placement','placement','text',data.placement,{maxLength:160});
 const nums=document.createElement('div');nums.className='numbers';box.append(nums);
 itemField(nums,'Quantity *','quantity','number',data.quantity??'1',{required:true,min:'0.001',max:'1000000',step:'0.001'});
 itemField(nums,'Unit *','unit','text',data.unit??'Each',{required:true,maxLength:20});
 itemField(nums,'Unit price BSD *','unit_price','number',data.unit_price??'',{required:true,min:'0',max:'1000000',step:'0.01'});
 itemField(nums,'Discount % *','discount_percent','number',data.discount_percent??'0',{required:true,min:'0',max:'100',step:'0.01'});
 itemField(nums,'VAT % *','vat_rate','number',data.vat_rate??profile?.data.default_vat_rate??record.quote_snapshot.seller_snapshot.default_vat_rate??'10',{required:true,min:'0',max:'100',step:'0.01'});
 const label=document.createElement('label');label.textContent='VAT classification';const select=document.createElement('select');select.dataset.tax='';label.append(select);box.append(label);taxChoices(box,code);
 const remove=document.createElement('button');remove.type='button';remove.textContent='Remove item';remove.onclick=()=>{if(el('direct-lines').children.length===1){
  if(box.dataset.scanMode){box.remove();addDirectLine();dirtyNow();return;}
  status('Keep at least one item.');return;
 }box.remove();dirtyNow();directTotals();};box.append(remove);
 box.oninput=()=>{taxChoices(box);dirtyNow();directTotals();};box.onchange=dirtyNow;if(data._scanMode)box.dataset.scanMode=data._scanMode;el('direct-lines').append(box);directTotals();
}
function readDirectLines(){return [...el('direct-lines').children].map(b=>Object.fromEntries(lineFields.map(k=>[k,b.querySelector('[data-field="'+k+'"]').value])));}
function scaled(raw,places,max){if(!new RegExp('^[0-9]{1,7}(\\.[0-9]{1,'+places+'})?$').test(raw))throw Error('Enter valid item amounts.');const [a,b='']=raw.split('.'),n=BigInt(a)*10n**BigInt(places)+BigInt(b.padEnd(places,'0'));if(n>BigInt(max)*10n**BigInt(places))throw Error('Item amount is too large.');return n;}
function directTotals(){if(!itemsEditable()||(record.status!=='draft'&&!editingFinalised))return;try{let net=0n,tax=0n,grossTotal=0n;const half=(n,d)=>(n+d/2n)/d;for(const l of readDirectLines()){const qty=scaled(l.quantity,3,1000000),price=scaled(l.unit_price,2,1000000),discount=scaled(l.discount_percent,2,100),vat=scaled(l.vat_rate,2,100);if(qty===0n)throw Error('Quantity must be greater than zero.');const gross=half(qty*price,1000n),n=gross-half(gross*discount,10000n);grossTotal+=gross;net+=n;tax+=half(n*vat,10000n);}if(grossTotal+tax>100000000000n)throw Error('Invoice total exceeds the allowed limit.');el('totals').textContent='Net before VAT '+money(net)+' + VAT '+money(tax)+' = '+money(net+tax)+'\nDraft calculation — amounts are checked when saved.';}catch(e){el('totals').textContent=e.message;}}
async function newDirect(){if(!leave())return;const s=await api('/api/invoices/sources?op=setup');if(!s.profile)throw Error(messages.BUSINESS_PROFILE_REQUIRED);profile=s.profile;
 fill({id:crypto.randomUUID(),version:0,status:'draft',is_test:false,quote_id:null,quote_version:null,quote_snapshot:{source:'direct',customer_id:null,contact_id:null,customer_snapshot:{name:''},contact_snapshot:null,seller_snapshot:profile.data,data:{title:'',lines:[],subtotal_cents:0,discount_cents:0,tax_cents:0,total_cents:0}},details:{invoice_date:dateString(new Date()),due_date:'',supply_date:'',document_type:'',billing_address:'',billing_tax_id:'',notes:'',terms:defaults,tax_codes:[]}});
 el('customer-search').value='';el('product-search').value='';dirty=true;status('Choose a customer, add items and select TEST or LIVE. Save the draft before finalising.');el('form').scrollIntoView?.({behavior:'smooth',block:'start'});await findCustomers();
}
async function chooseCustomer(id){const r=await api('/api/invoices/sources?op=customer&id='+encodeURIComponent(id)),c=r.data;const changed=selectedCustomer!==c.id;selectedCustomer=c.id;if(changed)selectedContact=null;setContacts(r.contacts,changed?null:record.quote_snapshot.contact_id?{id:record.quote_snapshot.contact_id,data:record.quote_snapshot.contact_snapshot}:null);
 el('selected-customer').textContent=(!changed&&record.version)?record.quote_snapshot.customer_snapshot.name:c.data.name;
 if(changed){el('i-billing_address').value=c.data.address||'';el('i-billing_tax_id').value=c.data.tax_id||'';}
 customerDays=c.data.payment_terms_days??null;
 if(!record.version&&customerDays!==null&&(!el('i-due_date').value||el('i-due_date').value===autoDue)){autoDue=termsDate(el('i-invoice_date').value,customerDays);el('i-due_date').value=autoDue;}
 el('customer-terms-hint').textContent=customerDays===null?'Customer payment terms: not set. Enter the agreed due date.':'Customer payment terms: '+customerDays+' days. '+(record.version?'Review the saved due date; it has not been changed.':'Review the suggested due date; you can change it.');
 el('customer-results').replaceChildren();el('customer-count').textContent='';dirtyNow();
}
async function findCustomers(){const r=await api('/api/invoices/sources?op=customers&q='+encodeURIComponent(el('customer-search').value)+'&page=1');el('customer-results').replaceChildren();for(const c of r.data){const b=document.createElement('button');b.type='button';b.textContent=c.name;b.onclick=()=>run(()=>chooseCustomer(c.id));el('customer-results').append(b);}el('customer-count').textContent=r.total>50?'Showing the first 50 matches. Enter more of the customer name.':r.total+' matching customers.';}
async function findProducts(){const r=await api('/api/products?grouped=1&q='+encodeURIComponent(el('product-search').value)+'&state=active&page=1');el('product-results').replaceChildren();for(const product of r.data){const b=document.createElement('button');b.type='button';b.textContent=product.data.name+(product.group?' · Choose options':product.data.pricing?' · Configure price':' · BSD '+product.data.unit_price);b.onclick=()=>run(async()=>{if(el('direct-lines').children.length>=100)throw Error('An invoice can contain up to 100 items.');if(product.group){const picker=product.group==='flyers'?flyerPicker:brochurePicker;if(!picker)throw Error('Refresh the page to load product options.');await picker.open();return;}const current=(await api('/api/products/'+product.id)).data;if(!current.active)throw Error('This product is no longer active.');if(current.data.pricing){if(!pricingPicker)throw Error('Reload the page to load the pricing controls.');pricingPicker.open(current);return;}if(areaPicker?.accepts(product.id)){areaPicker.open(product.id);status('Enter width, height and piece count, then calculate the vinyl price.');return;}const d=current.data,description=[d.name,d.description].filter(Boolean).join('\n');if(description.length>1000)throw Error('This product description is too long. Add a custom item with a shorter description.');const first=el('direct-lines').firstElementChild;if(el('direct-lines').children.length===1&&readDirectLines()[0].description===''&&readDirectLines()[0].unit_price==='')first.remove();addDirectLine({description,finish:d.finish,placement:d.placement,unit:d.unit,unit_price:d.unit_price,vat_rate:d.vat_rate});dirtyNow();status('Product added. Review its description, quantity and price.');});el('product-results').append(b);}el('product-count').textContent=r.total>50?'Showing the first 50 matches. Refine the product search.':r.total+' matching products.';}
function blankStarter(rows){
 if(rows.length!==1)return false;
 const x=rows[0];
 return !x.description&&!x.unit_price&&!x.finish&&!x.placement&&x.unit==='Each'&&x.quantity==='1'&&x.discount_percent==='0'
  &&Number(x.vat_rate)===Number(profile?.data.default_vat_rate??record?.quote_snapshot?.seller_snapshot?.default_vat_rate??'10')&&!['Z','E'].includes(el('direct-lines').querySelector('[data-tax]')?.value);
}
salesScanner=window.CustomUSalesScanner?.mount({
 kind:'invoice',api,can:can102,status,draft:()=>isDirect()?record:null,mode:()=>el('mode').value,busy:()=>busy,
 lines:el('direct-lines'),pricing:()=>pricingPicker,area:()=>areaPicker,
 append:(line,scope)=>{
  if(blankStarter(readDirectLines()))el('direct-lines').replaceChildren();
  addDirectLine({...line,_scanMode:scope});dirtyNow();
 },
 search:name=>{
  el('product-search').value=name;
  el('product-search-button').click();
  status('Select the correct saved product and check its options.');
 }
});
areaPicker=window.CustomUAreaPicker?.mount({root:el('area-picker'),api,run,
 editable:(ignoreBusy=false)=>itemsEditable()&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'invoices.amend':record.version?'invoices.edit':'invoices.create')&&(ignoreBusy||!busy),
 onAdd:line=>{
  const empty=readDirectLines();
  if(blankStarter(empty))el('direct-lines').replaceChildren();
  if(el('direct-lines').children.length>=100)throw Error('An invoice can contain up to 100 items.');
  addDirectLine(line);dirtyNow();
  status('Vinyl item added as 1 Job. Dimensions, piece count and finish are retained. Save the draft to keep it.');
 }});
flyerPicker=window.CustomUFlyerPicker?.mount({root:el('flyer-picker'),api,run,
 editable:(ignoreBusy=false)=>itemsEditable()&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'invoices.amend':record.version?'invoices.edit':'invoices.create')&&(ignoreBusy||!busy),
 onAdd:line=>{
  const empty=readDirectLines();
  if(blankStarter(empty))el('direct-lines').replaceChildren();
  if(el('direct-lines').children.length>=100)throw Error('An invoice can contain up to 100 items.');
  addDirectLine(line);dirtyNow();status('Flyer run added as quantity 1 Run. The copy count is in the description. Save the draft to keep it.');
 }});
brochurePicker=window.CustomUBrochurePicker?.mount({root:el('brochure-picker'),api,run,
 editable:(ignoreBusy=false)=>itemsEditable()&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'invoices.amend':record.version?'invoices.edit':'invoices.create')&&(ignoreBusy||!busy),
 onAdd:line=>{
  const empty=readDirectLines();
  if(blankStarter(empty))el('direct-lines').replaceChildren();
  if(el('direct-lines').children.length>=100)throw Error('An invoice can contain up to 100 items.');
  addDirectLine(line);dirtyNow();status('Brochure run added as quantity 1 Run. The copy count is in the description. Save the draft to keep it.');
 }});
el('new-invoice').onclick=()=>{if(!creationPage){if(leave())location.assign('/invoices/new');return;}run(newDirect);};
el('customer-search-button').onclick=()=>run(findCustomers);
el('load-contacts').onclick=()=>run(async()=>{if(!selectedCustomer)return;const r=await api('/api/invoices/sources?op=customer&id='+encodeURIComponent(selectedCustomer));setContacts(r.contacts,selectedContact&&record.quote_snapshot.contact_id===selectedContact?{id:selectedContact,data:record.quote_snapshot.contact_snapshot}:null);});
el('contact').onchange=()=>{selectedContact=el('contact').value||null;dirtyNow();};
el('product-search-button').onclick=()=>run(findProducts);
el('add-line').onclick=()=>{addDirectLine();dirtyNow();};
for(const [id,fn] of [['customer-search',findCustomers],['product-search',findProducts]])el(id).onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();run(fn);}};

el('i-invoice_date').onchange=()=>{if(record?.version===0&&customerDays!==null&&el('i-due_date').value===autoDue){autoDue=termsDate(el('i-invoice_date').value,customerDays);el('i-due_date').value=autoDue;}dirtyNow();};
el('form').oninput=dirtyNow;el('mode').onchange=()=>{
 const tagged=el('direct-lines').querySelector('[data-scan-mode]');
 if(tagged&&tagged.dataset.scanMode!==el('mode').value){
  el('mode').value=tagged.dataset.scanMode;
  const msg='Remove scanned lines before changing the document mode.';
  status(msg);el('mode').setCustomValidity(msg);el('mode').reportValidity();el('mode').setCustomValidity('');return;
 }
 pricingPicker?.clearStock?.();areaPicker?.clearStock?.();dirtyNow();
};
el('thirty').onclick=()=>{const raw=el('i-invoice_date').value;if(!raw){status('Enter the invoice date first.');return;}const date=new Date(raw+'T12:00:00');date.setDate(date.getDate()+30);el('i-due_date').value=dateString(date);dirtyNow();};
el('form').onsubmit=e=>{e.preventDefault();run(async()=>{if(!record)return;
 if([...el('direct-lines').querySelectorAll('[data-scan-mode]')].some(row=>row.dataset.scanMode!==el('mode').value))
  throw Error('Remove scanned lines before changing the document mode.');
 const d=Object.fromEntries(keys.map(k=>[k,el('i-'+k).value]));d.tax_codes=itemsEditable()?[...el('direct-lines').querySelectorAll('[data-tax]')].map(s=>s.value):[...el('items').querySelectorAll('select')].map(s=>s.value);let body;if(editingFinalised){body={op:'amend',id:record.id,version:record.version,data:{title:el('direct-title').value,lines:readDirectLines()},details:d};}else if(isDirect()){if(!selectedCustomer)throw Error('Choose a customer before saving.');const data={title:el('direct-title').value,lines:readDirectLines()};const common={id:record.id,customer_id:selectedCustomer,contact_id:el('contact').value||null,data,details:d};if(record.version)body={...common,op:'save_direct',version:record.version};else{const mode=el('mode').value;if(!['test','live'].includes(mode))throw Error('Choose test or live explicitly.');body={...common,op:'create_direct',is_test:mode==='test'};}}else if(!record.version){const mode=el('mode').value;if(!['test','live'].includes(mode))throw Error('Choose test or live explicitly.');body={op:'create',id:record.id,quote_id:record.quote_id,quote_version:record.quote_version,is_test:mode==='test',details:d};}else body={op:'save',id:record.id,version:record.version,details:d};const r=await api('/api/invoices/save',body);fill(r.data);await list();status(record.status==='issued'?'Revision saved. The number, previous versions and payment history are kept. Email a revised copy if needed.':r.existing&&isDirect()?'The saved invoice matches this request. No duplicate was created.':r.existing?'An invoice for this quote and mode already exists. Opened that saved document; your new form was not applied.':'Draft saved. Open the saved print preview to review it.');});};
el('confirmed').onchange=controls;el('issue').onclick=()=>run(async()=>{if(dirty||!record?.version||!el('confirmed').checked)return;const r=await api('/api/invoices/save',{op:'issue',id:record.id,version:record.version,confirm:true});fill(r.data);await list();status(record.is_test?'Test document finalised and locked.':'Invoice finalised and locked. Open the print preview to print or save as PDF.');});
el('search-button').onclick=resetList;el('prev').onclick=()=>run(async()=>{page--;await list();});el('next').onclick=()=>run(async()=>{page++;await list();});
el('logout').onclick=()=>run(async()=>{if(!leave())return;clearPrivate();await api('/api/logout',{});status('Signed out.');});
run(async()=>{const s=await api('/api/session');access102=s.me;if(!can102('invoices.view')){clearPrivate();throw Error('You do not have access to invoices. Return to Workspace.');}window.CustomUShopVox?.start(s);nav102();if(!s.crm_enabled)throw Error('Customers have not been enabled.');el('workspace').hidden=false;el('identity').textContent=s.me.email;defaults=(await api('/api/invoices/defaults')).terms;if(!creationPage)await list();const requested=new URLSearchParams(location.search).get('id');if(requested){if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requested))throw Error('Invalid invoice link.');fill((await api('/api/invoices/'+requested)).data);status('Saved invoice opened.');return;}const q=new URLSearchParams(location.search).get('quote');if(q&&can102('invoices.create')&&can102('quotes.view'))await source(q);else if(creationPage){if(!can102('invoices.create'))throw Error('Your account cannot create invoices. Use Back to invoices.');await newDirect();}else status('Choose New invoice, open a saved invoice, or create one from a finalised quote.');});

pricingPicker=window.CustomUPricingPicker?.mount({root:el('pricing-picker'),api,run,
 editable:(ignoreBusy=false)=>!!record&&itemsEditable()&&(record.status==='draft'||editingFinalised)&&can102('products.view')&&can102(editingFinalised?'invoices.amend':record.version?'invoices.edit':'invoices.create')&&(ignoreBusy||!busy),
 onAdd:(...lines)=>{
  const current=readDirectLines(),blank=blankStarter(current);
  if((blank?0:current.length)+lines.length>100)throw Error('An invoice can contain up to 100 items including setup fees.');
  if(blank)el('direct-lines').replaceChildren();
  for(const line of lines)addDirectLine(line);
  dirtyNow();status(lines.length===2?'Printing and setup fee added. Save the draft to keep them.':'Priced item added. Save the draft to keep it.');
 }});

window.CustomUShopVox?.mount({kind:'invoice',onChange:()=>run(async()=>{page=1;await list();}),onDenied:clearPrivate});

discountControls=window.CustomUDiscounts?.mount({root:el('discount-controls'),lines:el('direct-lines'),customer:()=>selectedCustomer,admin:()=>access102?.role==='admin',editable:()=>itemsEditable()&&(record.status==='draft'||editingFinalised)&&can102(editingFinalised?'invoices.amend':record.version?'invoices.edit':'invoices.create'),api,run,changed:()=>{dirtyNow();directTotals();}});

async function downloadInvoice(i){await window.CustomUDocuments.download('/api/invoices/'+i.id+'/pdf');status('Saved invoice PDF download started. Unsaved changes are not included.');}
el('download-pdf').onclick=()=>run(()=>downloadInvoice(record));
el('edit-finalised').onclick=()=>{if(!record||record.status!=='issued'||!can102('invoices.amend')||busy)return;editingFinalised=true;directFill();el('state').textContent='Editing revision '+record.version+' · issued copy remains saved';status('Save revision to apply your changes. The number and previous version are kept.');controls();};
el('cancel-revision').onclick=()=>{if(leave())fill(record);};

function clearPayments(){
 paymentRequest++;paymentBusy=false;el('payment-status').hidden=true;
 for(const id of ['payment-state','payment-date','payment-history','payment-totals','payment-note'])el(id).replaceChildren();
}
async function refreshPayments(){
 if(!record?.version||record.status!=='issued'||!can102('invoices.view'))return;
 const id=record.id,version=record.version,request=++paymentRequest;
 paymentBusy=true;el('payment-status').hidden=false;el('payment-state').textContent='Checking recorded payments…';
 for(const key of ['payment-date','payment-history','payment-totals','payment-note'])el(key).replaceChildren();
 controls();
 try{
  const result=await api('/api/invoices/'+encodeURIComponent(id));
  if(request!==paymentRequest||record?.id!==id||record?.version!==version)return;
  const view=result.payment_view;
  if(result.data?.version!==version)throw Error('This invoice has changed. Reopen it to view the current payment status.');
  if(!view||view.invoice_id!==id||view.invoice_version!==version)throw Error('Payment status is unavailable. Refresh to try again.');
  el('payment-state').textContent=view.status;
  el('payment-date').textContent=view.date_paid?'Date paid: '+view.date_paid:view.last_payment_date?'Last payment: '+view.last_payment_date:'';
  if(view.payments.length){
   const table=document.createElement('table'),head=document.createElement('thead'),tr=document.createElement('tr'),body=document.createElement('tbody');
   for(const text of ['Payment date','Receipt','Amount received']){const th=document.createElement('th');th.textContent=text;tr.append(th);}head.append(tr);table.append(head,body);
   for(const payment of view.payments){const row=document.createElement('tr');for(const text of [payment.date_label,payment.number,money(payment.amount_cents)]){const cell=document.createElement('td');cell.textContent=text;row.append(cell);}body.append(row);}
   el('payment-history').append(table);
  }
  for(const total of view.totals){const p=document.createElement('p');p.textContent=total.label+': '+money(total.amount_cents);el('payment-totals').append(p);}
  el('payment-note').textContent=view.note;
 }catch(error){if(request===paymentRequest&&record?.id===id)el('payment-state').textContent='Payment status could not be confirmed. '+error.message;}
 finally{if(request===paymentRequest){paymentBusy=false;controls();}}
}
el('refresh-payments').onclick=()=>refreshPayments();

 documentActions=window.CustomUDocumentActions?.mount({root:el('document-actions'),deletedLink:el('deleted-documents-link'),kind:'invoice',record:()=>record,access:()=>access102,busy:()=>busy,dirty:()=>dirty||editingFinalised,status,clearPrivate,saved:r=>fill(r)});
