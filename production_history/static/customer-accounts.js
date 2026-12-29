(() => {
'use strict';
const $=id=>document.getElementById(id);
const money=n=>'B$'+(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const mode=()=>$('mode').value;
const endpoint='/api/customer-accounts';
const errors={
 ACCESS_DENIED:'Check your account permissions before continuing.',
 BALANCE_CHANGED:'An invoice changed. Refresh the account and review balances before trying again.',
 TOTAL_MISMATCH:'The allocations must equal the transfer total.',
 LEGACY_DATE_OUTSIDE_PERIOD:'For ShopVox balances use the actual payment date on or after the opening date.',
 DUPLICATE_REFERENCE:'That reference was already used. Check the payment history before recording another transfer.',
 ID_CONFLICT:'This request already exists. Refresh and review the original receipt.',
 INVALID_TRANSFER:'Check the date, reference, allocation amounts and total.',
 TRANSFER_SIGNING_UNAVAILABLE:'Transfer recording is unavailable. Ask an administrator to check the signing setting.',
 PAYMENT_REJECTED:'One allocation was rejected. No part of this transfer was recorded.'
};
const uncertain='The result is unconfirmed. Refresh the account and check the receipt history before entering another transfer.';
let page=1,query='',active=null,busy=false,dirty=false,requestId=null,eligible=[];
function node(tag,txt,cls){
 const e=document.createElement(tag);
 if(txt!=null)e.textContent=txt;
 if(cls)e.className=cls;
 return e;
}
function link(text,url,open=false){
 const a=node('a',text);a.href=url;
 if(open){a.dataset.previewTab='true';a.target='_blank';a.rel='noopener';}return a;
}
function receipt(id){return link('Combined receipt','/customer-accounts/'+encodeURIComponent(id)+'/receipt',true);}
function number(n){return node('span',money(n),'num');}
function metrics(id,stats){
 $(id).replaceChildren(...stats.map(([title,n])=>{
  const box=node('div');box.append(node('span',title),node('strong',money(n)));return box;
 }));
}
function grid(headers,rows){
 if(!rows.length)return node('p','No matching entries.','muted');
 const outer=node('div',null,'table'),table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
 for(const label of headers){const th=node('th',label);th.scope='col';head.append(th);}
 for(const cells of rows){
  const tr=body.insertRow();
  for(const item of cells){
   const td=tr.insertCell();
   if(item instanceof Node){td.append(item);if(item.classList.contains('num'))td.className='num';}
   else td.textContent=item||'—';
  }
 }
 outer.append(table);return outer;
}
function clear(){
 active=null;eligible=[];dirty=false;requestId=null;
 $('workspace').hidden=true;$('transfer').reset();$('query').value='';
 for(const id of ['rows','stats','alerts','customer','contact','summary','sections','allocations','notice','scope','count','remainder'])$(id).replaceChildren();
}
async function api(url,data){
 const r=await fetch(url,{cache:'no-store',credentials:'same-origin',...(data?{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
 if(r.status===401||r.status===403){clear();throw Error('Account access ended. Return to Workspace to sign in.');}
 const d=await r.json();
 if(!r.ok)throw Error(errors[d.error]||(data?uncertain:'Could not load the account. Refresh and try again.'));
 return d;
}
async function run(task){
 if(busy)return;
 busy=true;$('message').textContent='';$('notice').replaceChildren();
 $('fields').disabled=true;$('mode').disabled=true;$('workspace').setAttribute('aria-busy','true');
 try{await task();}
 catch(e){
  $('message').textContent=e instanceof TypeError||e instanceof SyntaxError?(active?uncertain:'Connection failed. Please refresh.'):e.message;
  $('message').scrollIntoView({block:'nearest'});
 }finally{
  busy=false;$('mode').disabled=false;$('fields').disabled=false;
  $('workspace').removeAttribute('aria-busy');
 }
}
function leave(){return !dirty||window.confirm('Discard the unsaved transfer? If the result was unconfirmed, review receipts before entering another transfer.');}
function cancelTransfer(){
 dirty=false;requestId=null;eligible=[];$('transfer').reset();$('allocations').replaceChildren();
 $('split').open=false;$('split').hidden=true;
}
function accountButton(row){
 const b=node('button',row.name+(row.active?'':' · inactive'));
 b.onclick=()=>run(()=>detail(row.id));return b;
}
function jobLink(j){return link(j.number,'/jobs?mode='+mode()+'&id='+encodeURIComponent(j.id));}
function scope(admin){
 $('test').hidden=mode()!=='test';
 $('scope').textContent=(admin?'Includes imported ShopVox balances.':'Business Manager invoices only. Imported balances require an administrator.')+' Balances include issued invoices. Refunds due are shown separately.';
}
function reviewBox(){
 const box=node('details',null,'card'),label=node('summary','ShopVox payment review'),body=node('div');
 box.id='shopvox-review';box.append(label,body);
 let loaded=false;
 box.ontoggle=async()=>{
  if(!box.open||loaded)return;
  loaded=true;body.textContent='Loading the latest export…';
  try{
   const d=await api(endpoint+'/shopvox-review');
   if(!box.isConnected||mode()!=='live')return;
   const rows=d.items;
   if(!rows.length){body.textContent='No export loaded.';return;}
   const review=rows.filter(i=>i.balance<0),open=rows.filter(i=>i.balance>0);
   label.textContent='ShopVox payment review · '+d.date+' · '+review.length+' negative balances';
   const note=node('p','Read-only figures at the export date. Use Imported balances for current amounts. Confirm negative balances with receipts and credit notes before making any adjustment.','muted');
   const search=node('input');search.type='search';search.placeholder='Customer or invoice number';search.setAttribute('aria-label','Find a ShopVox invoice');
   const filter=node('select');filter.setAttribute('aria-label','Export balance');
   for(const [text,value] of [['Negative balances','negative'],['Open invoices','open'],['Zero balances','zero'],['All invoices','all']])filter.add(new Option(text,value));
   if(!review.length)filter.value='all';
   const controls=node('div',null,'actions'),result=node('div'),nav=node('div',null,'actions');
   const prev=node('button','Previous'),next=node('button','Next'),counts=node('span','','muted');
   let start=0;
   const draw=()=>{
    const term=search.value.toLowerCase().trim().replace(/^#/,'');
    const subset=rows.filter(x=>{
     const hit=(x.number+' '+x.customer).toLowerCase().includes(term);
     return hit&&(filter.value==='all'||(x.balance<0?'negative':x.balance>0?'open':'zero')===filter.value);
    });
    if(start>=subset.length)start=0;
    counts.textContent=subset.length+' matched · '+money(subset.reduce((v,x)=>v+x.balance,0))+' net · Page '+(start/30+1);
    prev.disabled=!start;next.disabled=start+30>=subset.length;
    result.replaceChildren(grid(['ShopVox','Customer','Invoice date','Total','Paid','Credit','Export balance','Closed'],
     subset.slice(start,start+30).map(x=>[x.number,x.customer,x.invoice_date,number(x.total),number(x.paid),number(x.credit),number(x.balance),x.closed||'—'])));
   };
   controls.append(filter,search);nav.append(prev,counts,next);
   body.replaceChildren(note,node('p',rows.length+' invoices · '+open.length+' open · '+(rows.length-open.length-review.length)+' at zero · '+review.length+' for review'),controls,result,nav);
   search.oninput=filter.onchange=()=>{start=0;draw();};
   prev.onclick=()=>{start=Math.max(0,start-30);draw();};next.onclick=()=>{start+=30;draw();};draw();
  }catch{loaded=false;body.textContent='Could not load this export. Close and reopen the review to try again.';}
 };
 return box;
}
async function list(){
 const data=await api(endpoint+'?'+new URLSearchParams({mode:mode(),page,q:query}));
 if(data.mode!==mode())throw Error('Ledger mismatch. Refresh the page.');
 cancelTransfer();active=null;$('detail').hidden=true;$('index').hidden=false;
 $('workspace').hidden=false;scope(!!data.dashboard);
 $('stats').replaceChildren();$('alerts').replaceChildren();
 const s=data.dashboard;
 if(s){
  metrics('stats',[['Billed here, after credits',s.billed],['Total outstanding',s.balance],['Of which ShopVox',s.imported],['Past invoice due date',s.overdue],['Refunds due',s.refund_due]]);
  const note=node('p','All accounts, all dates · Billed includes VAT and excludes imported sales.','muted');
  $('alerts').append(note);
  if(mode()==='live')$('alerts').append(reviewBox());
  if(data.attention?.length){
   const box=node('details',null,'card');box.append(node('summary','Overdue or on hold · up to 12 jobs'));
   box.append(grid(['Job','Due','Assigned to','Stage'],data.attention.map(j=>[jobLink(j),j.due,j.owner,j.status.replaceAll('_',' ')])));
   $('alerts').append(box);
  }
 }
 $('rows').replaceChildren(grid(['Customer','Unpaid invoices','Past due','Outstanding'],data.rows.map(row=>[
  accountButton(row),String(row.open_count),number(row.overdue),number(row.balance)])));
 $('count').textContent=data.count+' accounts · Page '+page;
 $('prev').disabled=page===1;$('next').disabled=page*40>=data.count;
}
function section(title,headers,rows){
 const box=node('section',null,'card');
 box.append(node('h2',title),grid(headers,rows));$('sections').append(box);
}
function legacy(id){return '/legacy-balances/print?mode='+mode()+'&entry='+encodeURIComponent(id);}
function docTitle(d){return (d.source==='legacy'?'ShopVox ':'Invoice ')+d.number;}
function invoiceLink(d){
 return d.source==='legacy'?link(docTitle(d),legacy(d.id),true):link(docTitle(d),'/invoices?id='+encodeURIComponent(d.id));
}
async function detail(id){
 const d=await api(endpoint+'/'+encodeURIComponent(id)+'?mode='+mode());
 if(d.mode!==mode()||d.customer.id!==id)throw Error('Account mismatch. Refresh the page.');
 active=id;cancelTransfer();scope(d.admin);$('index').hidden=true;$('detail').hidden=false;
 $('customer').textContent=d.customer.name+(d.customer.active?'':' · inactive');
 $('contact').textContent=[d.customer.phone,d.customer.email].filter(Boolean).join(' · ');
 const sum=fn=>d.invoices.reduce((n,i)=>n+fn(i),0);
 metrics('summary',[['Outstanding',sum(i=>i.balance)],['Past due',sum(i=>i.due&&i.due<d.today?i.balance:0)],['Refunds due',sum(i=>i.refund_due)]]);
 $('sections').replaceChildren();
 section('Issued invoices',['Invoice','Description','Due date','Outstanding','Activity'],d.invoices.map(i=>[
  invoiceLink(i),i.title,node('span',i.due,i.balance&&i.due<d.today?'attention':''),number(i.balance),
  i.source==='native'?link('Payments','/payments?invoice='+encodeURIComponent(i.id)):link('Ledger',legacy(i.id),true)
 ]));
 if(d.transfers.length)section('Bank transfers',['Date','Reference','Original total','Receipt'],d.transfers.map(t=>[
  t.day,t.reference,number(t.amount),receipt(t.id)]));
 if(d.payments.length)section('Payment activity',['Date','Invoice','Entry','Reference','Amount','Details'],d.payments.map(p=>[
  p.day,docTitle(p),p.status,p.reference,number(p.amount),p.source==='native'?link('Receipt','/payments/'+encodeURIComponent(p.id)+'/print',true):link('Ledger',legacy(p.id),true)]));
 if(d.quotes)section('Quotes',['Quote','Title','Status','Total'],d.quotes.map(q=>[link(q.number,'/quotes?id='+encodeURIComponent(q.id)),q.title,q.status,number(q.total)]));
 if(d.jobs)section('Jobs and artwork',['Job','Due','Stage','Artwork'],d.jobs.map(j=>[
  jobLink(j),j.due,j.status.replaceAll('_',' '),j.approved==null?'—':link(j.approved?'Approved file':'Review files','/artwork/'+encodeURIComponent(j.id))]));
 eligible=d.invoices.filter(i=>i.balance>0);
 if(d.record&&eligible.length>=2)prepare(d);
 $('workspace').scrollIntoView({block:'start'});
}
function cents(s){
 if(!/^[0-9]{1,10}(\.[0-9]{1,2})?$/.test(s))return NaN;
 const [a,b='']=s.split('.');return Number(a)*100+Number(b.padEnd(2,'0'));
}
function prepare(d){
 $('split').hidden=false;
 $('date').max=d.today;$('date').value=d.today;
 const test=d.mode==='test';
 $('post').textContent=test?'Record TEST transfer':'Record LIVE transfer';
 $('confirmation').textContent=test?'I confirm these are practice allocations only.':
  'I confirm this transfer has already been received, has not been recorded before, and these allocations are correct.';
 $('allocations').replaceChildren(grid(['Invoice','Outstanding','Apply (B$)','Remainder'],eligible.map((i,index)=>{
  const input=node('input');input.id='apply-'+index;input.inputMode='decimal';input.maxLength=12;
  input.placeholder='0.00';input.setAttribute('aria-label','Apply to '+docTitle(i));
  const after=number(i.balance);after.id='after-'+index;
  return [docTitle(i),number(i.balance),input,after];
 })));
 check();
}
function check(){
 const total=cents($('amount').value.trim());
 const lines=[];let allocated=0,invalid=false;
 eligible.forEach(({id,source,balance,revision,document_version},i)=>{
  const value=$('apply-'+i).value.trim(),amount=value?cents(value):0;
  const ok=amount>=0&&amount<=balance&&amount<=99999999999;
  $('after-'+i).textContent=ok?money(balance-amount):'Check amount';
  if(!ok){invalid=true;return;}
  if(amount){lines.push({id,source,balance,revision,document_version,amount});allocated+=amount;}
 });
 const matching=!invalid&&total>0&&total===allocated&&lines.length>=2&&lines.length<=30;
 $('remainder').textContent=invalid?'Check the amounts. No allocation may exceed the outstanding balance.':
  !(total>0)?'Enter the bank transfer total to begin.':
  'Allocated '+money(allocated)+' · '+(total<allocated?'Over by ':'Unallocated ')+money(Math.abs(total-allocated))+' · '+lines.length+' of 2–30 invoices';
 $('post').disabled=!matching||!$('confirm').checked||!$('reference').value.trim()||!$('date').value;
 return {total,lines};
}
$('transfer').oninput=e=>{
 dirty=true;requestId=null;
 if(e.target!==$('confirm'))$('confirm').checked=false;
 check();
};
$('transfer').onsubmit=e=>{
 e.preventDefault();if(busy||!active)return;
 const {total,lines}=check();
 if($('post').disabled)return;
 requestId=requestId||crypto.randomUUID();
 const body={id:requestId,mode:mode(),customer_id:active,date:$('date').value,reference:$('reference').value.trim(),total,lines,confirmed:true};
 run(async()=>{
  const r=await api(endpoint+'/transfer',body);
  if(r.receipt?.id!==body.id)throw Error(uncertain);
  cancelTransfer();
  $('notice').append(r.receipt.corrected?'This transfer was corrected. Review the history.':r.existing?'Already recorded. No duplicate was added.':'Transfer recorded. ',receipt(body.id));
  await detail(active);
 });
};
$('search').onsubmit=e=>{e.preventDefault();run(async()=>{page=1;query=$('query').value.trim();await list();});};
$('mode').onchange=()=>{
 if(!leave()){$('mode').value=mode()==='live'?'test':'live';return;}
 $('index').hidden=true;$('detail').hidden=true;cancelTransfer();active=null;page=1;
 run(list);
};
$('reload').onclick=()=>{if(leave())run(()=>active?detail(active):list());};
$('back').onclick=()=>{if(leave())run(list);};
$('prev').onclick=()=>run(async()=>{page--;await list();});
$('next').onclick=()=>run(async()=>{page++;await list();});
$('logout').onclick=()=>{if(leave())run(async()=>{clear();await api('/api/logout',{});location.assign('/');});};
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
run(async()=>{
 const {me}=await api('/api/session');const admin=me.role==='admin';
 $('work').hidden=!admin&&!me.permissions?.['jobs.view'];$('report').hidden=!admin;$('statements').hidden=!admin;
 await list();
});
})();
