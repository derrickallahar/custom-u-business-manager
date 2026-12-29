'use strict';
const creationPage=location.pathname==='/jobs/new';
const el=id=>document.getElementById(id),stages={planning:'Planning / approvals',in_production:'In production',ready:'Ready for collection / installation',completed:'Completed',on_hold:'On hold',cancelled:'Cancelled'};
const messages={QUEUE_HANDOFF_REQUIRED:'Record the production handoff in the priority queue.',QUEUE_CHECKS_REQUIRED:'Complete the three checks in the priority queue before releasing this job.',QUEUE_ON_HOLD:'Resolve the hold in the priority queue before progressing.',ARTWORK_STORAGE_PRIVATE_REQUIRED:'Artwork storage must be private. Ask your administrator to check the bucket.',ARTWORK_VERSION_APPROVAL_REQUIRED:'Open Artwork files and approve a saved version before progressing.',ACCESS_DENIED:'Access to this action is not enabled.',VERSION_CONFLICT:'This job changed in another session. Your unsaved entries are still here. Copy them before using Reload saved job.',JOB_LOCKED:'This job is closed. An administrator can reopen it with a reason.',INVALID_TRANSITION:'That stage change is not available. Reload the saved job.',INVALID_JOB_DETAILS:'Check the due date and approval references. Each checked approval needs a reference of at least 3 characters.',FINALISED_QUOTE_REQUIRED:'Choose a finalised quote.',CUSTOMER_APPROVAL_REQUIRED:'Record customer approval and its reference, then save the job.',ARTWORK_APPROVAL_REQUIRED:'Record final artwork/specification approval and its reference, then save the job.',FINALISED_INVOICE_REQUIRED:'The required deposit needs a finalised invoice for this quote in the same TEST or LIVE mode.',DEPOSIT_REQUIRED:'The required deposit has not been received on the matching invoice. Ask the office to check payments.',CREDIT_REVIEW_REQUIRED:'The matching invoice has a credit note. Keep the job on hold while the office reviews the changed scope; use a revised quote for replacement work.',READY:'Approval and deposit checks currently pass.',REASON_REQUIRED:'Enter a handover note or reason of at least 3 characters.',INVALID_REQUEST:'Check the entered information and try again.'};
let liveWorkflow=false, workflowManager=false;
let me=null,busy=false,record=null,dirty=false,page=1,sourcePage=1,total=0,sourceTotal=0;
const can=k=>me?.role==='admin'||me?.permissions?.[k]===true,canCreate=()=>can('jobs.view')&&can('jobs.create')&&(mode()==='test'||liveWorkflow||can('quotes.view')),mode=()=>el('mode').value;
function status(s,error=false){el('status').textContent=s;el('status').dataset.error=String(error);if(!el('editor').hidden){el('edit-status').textContent=s;el('edit-status').dataset.error=String(error);}}
function clear(){resetBoardRequests();resetExtras();el('artwork-link').hidden=true;el('artwork-link').removeAttribute('href');me=null;record=null;dirty=false;el('workspace').hidden=true;el('editor').hidden=true;el('sources-card').hidden=true;for(const id of ['identity','board','source-rows','job-lines','history','job-title','job-number','source-info-detail','gate','release-info','counts','page-info','edit-status'])el(id).replaceChildren();document.querySelectorAll('#job-fields input,#job-fields textarea').forEach(x=>{x.value='';x.checked=false;});el('quotes-nav').hidden=true;el('staff-nav').hidden=true;}
async function api(path,body){let r;try{r=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});}catch{throw Error('Connection failed. Save is not confirmed. Reload the saved job before retrying.');}if(r.status===401||r.status===403){clear();throw Error('Access denied. Return to Workspace to sign in or ask your administrator to check access.');}let d;try{d=await r.json();}catch{throw Error('The server returned an unreadable response. Save is not confirmed; reload before retrying.');}if(!r.ok)throw Error(messages[d.error]||('Request failed: '+(d.error||r.status)));return d;}
let pickup=null,pickupAvailable=false,pickupPreviewOnly=true;
const pickupMessages={PICKUP_TEST_ONLY:'Pickup reminders are in preview. Use a TEST job.',PICKUP_REVIEW_REQUIRED:'Confirm customer pickup and verify the email before saving.',PICKUP_LOCKED:'Pickup settings are locked after the job is ready or cancelled.',PICKUP_NOT_READY:'A saved ready pickup is required.'};
Object.assign(messages,pickupMessages);
let linkedInvoice=null, stockRows=[], costVersion=0;
Object.assign(messages,{
 ATTACH_BEFORE_APPROVAL:'Return to proof review before attaching a document.',
 INVOICE_CHANGED:'The linked invoice changed. Review its current details and ask an administrator to refresh the job.',
 REPEAT_OPEN:'An open repeat already exists. Search the board by the original job number.',
 REPEAT_DOCUMENT_REQUIRED:'Check current pricing and attach a new finalised document before approving this repeat.',
 COMPLETED_JOB_REQUIRED:'Choose a completed job in this mode.',
 WHOLE_UNITS_REQUIRED:'Use a whole number for this unit.',INVALID_COST:'Check all cost totals. Use at most two decimal places.',
 INSUFFICIENT_STOCK:'There is not enough stock. Check the quantity and refresh the stock list.',
 WRONG_STOCK_MODE:'Select stock in the same mode as this job.'
});
const moneyJob=v=>v==null?'—':'B$'+(v/100).toLocaleString('en',{minimumFractionDigits:2,maximumFractionDigits:2});
function finance(r){
 const total=r.costs?r.costs.materials+r.costs.labour+r.costs.other_cost:null;
 const profit=r.revenue!=null&&total!=null?r.revenue-total:null;
 return [moneyJob(r.revenue),moneyJob(total),moneyJob(profit),profit!=null&&r.revenue>0?(profit/r.revenue*100).toFixed(1)+'%':'—'];
}
function jobAnchor(j){
 const a=node('a',j.number);a.href='/jobs?mode='+(j.is_test?'test':'live')+'&id='+encodeURIComponent(j.id);return a;
}
function drawReport(rows){
 const board=el('board'), table=node('table'),head=node('tr');
 board.append(node('p','Issued sales less credit notes, excluding VAT. A dash means the invoice or costs are missing, or margin does not apply.','muted'));
 for(const key of ['Job and customer','Invoice','Sales','Costs','Profit','Margin'])head.append(node('th',key));
 table.append(head);
 for(const j of rows){
  const tr=node('tr'),title=node('td');title.append(jobAnchor(j),node('br'),document.createTextNode(j.source.customer_name+' · '+j.source.title));tr.append(title);
  for(const value of [j.invoice||'—',...finance(j)])tr.append(node('td',value));
  table.append(tr);
 }
 board.append(rows.length?table:node('p','No matching jobs.'));
}
const requestKinds={graphic_request:'Graphic request',work_order:'Production work order',event_order:'Event work order'};
const requestStates={submitted:'Submitted',accepted:'Accepted',needs_info:'Needs information'};
let requestPage=1;
for(const [button,target] of [['jump-requests','board-requests'],['jump-jobs','counts']]){
 el(button).onclick=()=>{
  el(target).focus({preventScroll:true});
  el(target).scrollIntoView({block:'start'});
 };
}
function resetBoardRequests(){
 el('board-shortcuts').hidden=true;
 el('jump-requests').textContent='Open requests';
 el('board-requests').hidden=true;
 el('requests-pager').hidden=true;
 el('request-list').replaceChildren();
 for(const id of ['requests-message','requests-count','requests-page'])el(id).textContent='';
}
function requestCard(r){
 const card=node('article',undefined,'job'+(r.priority==='urgent'?' urgent':''));
 const top=node('div',undefined,'row');
 const link=node('a',requestKinds[r.kind]+' #'+r.serial);
 link.href='/jobs/requests?'+new URLSearchParams({mode:mode(),id:r.id});
 top.append(link,node('span',requestStates[r.status],'request-state '+r.status));
 card.append(top,node('h4',[r.client,r.title].filter(Boolean).join(' · ')));
 const team=r.teammates||[],youLead=r.assignee&&r.assignee===me.user_id;
 const owner=r.assignee?(youLead?'You lead':r.owner_label?'Lead · '+r.owner_label:'Lead assigned'):'Unassigned';
 const helpers=team.length?' + '+team.length+' teammate'+(team.length===1?'':'s'):'';
 card.append(node('p',owner+helpers+(team.includes(me.user_id)?' (including you)':''),'muted'));
 const priority={urgent:'Urgent',high:'High priority',normal:'Normal'}[r.priority]||'Normal';
 const due=r.due_date,overdue=late(due);
 card.append(node('p',priority+' · '+(due?'Due '+due+(overdue?' · Overdue':''):'No due date'),overdue?'overdue':'muted'));
 if(r.job_id&&r.job_number){
  const job=node('p','Linked job · ');
  job.append(jobAnchor({id:r.job_id,number:r.job_number,is_test:mode()==='test'}));
  card.append(job);
 }
 return card;
}
async function drawBoardRequests(target=1){
 resetBoardRequests();
 if(creationPage||document.body.classList.contains('cu-record-page')||el('job-lane').value!=='all')return;
 el('board-requests').hidden=false;
 const message=el('requests-message'),panel=el('request-list');
 message.textContent='Loading open requests…';
 const q=el('search').value.trim(),kind=el('request-kind').value;
 try{
  const query=new URLSearchParams({mode:mode(),q,kind,page:target});
  const result=await api('/api/jobs/requests/board?'+query);
  if(!me)return;
  const {data,total,page,page_size}=result;
  const last=Math.max(1,Math.ceil(total/page_size));
  if(page>last)return drawBoardRequests(last);
  const cards=data.map(requestCard);
  requestPage=page;
  el('requests-count').textContent='('+total+')';
  el('jump-requests').textContent='Open requests ('+total+')';
  el('board-shortcuts').hidden=false;
  message.textContent=total?'':(q||kind?'No open requests match these filters.':'No open requests in '+mode().toUpperCase()+' mode.');
  panel.replaceChildren(...cards);
  panel.scrollTop=0;
  el('requests-pager').hidden=last<=1;
  el('requests-page').textContent='Page '+page+' of '+last;
  el('requests-prev').hidden=page<=1;
  el('requests-next').hidden=page>=last;
 }catch(error){
  if(!me)throw error;
  message.textContent='Could not load open requests. Use Search / refresh to retry.';
 }
}
el('request-kind').onchange=()=>run(()=>drawBoardRequests());
for(const [id,delta] of [['requests-prev',-1],['requests-next',1]]){
 el(id).onclick=()=>run(async()=>{
  await drawBoardRequests(requestPage+delta);
  el('board-requests').scrollIntoView({block:'nearest'});
 });
}
async function drawMine(rows){
 const board=el('board'),requests=node('section',undefined,'column'),wrap=node('section',undefined,'column');
 requests.id='mine-requests';wrap.id='mine-board';
 requests.append(node('h3','Requests assigned to you'),node('p','Loading requests…','muted'));
 wrap.append(node('h3','Production jobs assigned to you'));
 board.append(requests,wrap);
 if(!rows.length)wrap.append(node('p','No open jobs assigned to you in this view. Assign jobs using your full name or work email.'));
 for(const j of rows){
  const card=node('article',undefined,'job'+(j.details.priority==='urgent'?' urgent':''));
  const phase=j.source.workflow_162?.phase;
  const next={planning:'Choose artwork source',check_artwork:'Check supplied files',design:'Prepare design',proof:'Confirm proof approval',release:'Check deposit and start print',print:'Finish printing',finishing:'Finish work',qc:'Check quality',ready:'Record handover',on_hold:'Review hold reason'};
  const due=j.details.due_date;
  card.append(jobAnchor(j),node('h3',j.source.customer_name+' · '+j.source.title),
   node('p',(j.details.priority==='urgent'?'Urgent · ':'')+(due?'Due '+due+(late(due)?' · Overdue':''):'No due date'),late(due)?'overdue':'muted'),
   node('strong',next[phase]||(j.gate.ready?stages[j.status]:messages[j.gate.code]||stages[j.status])));
  wrap.append(card);
 }
 const kinds=requestKinds;
 const q=el('search').value.trim().toLowerCase();
 let assigned;
 try{
  const result=await api('/api/jobs/requests/mine?mode='+mode());
  assigned=result.data.filter(r=>[kinds[r.kind],'#'+r.serial,r.title,r.client,r.status,r.priority].join(' ').toLowerCase().includes(q));
 }catch(error){
  if(!me)throw error;
  requests.lastChild.textContent='Could not load assigned requests. Use Search / refresh to retry.';
  return;
 }
 requests.replaceChildren(node('h3','Requests assigned to you ('+assigned.length+')'));
 if(!assigned.length)requests.append(node('p',q?'No assigned requests match this search.':'No open requests assigned to you.','muted'));
 for(const r of assigned){
  const card=node('article',undefined,'job'+(r.priority==='urgent'?' urgent':''));
  const link=node('a',(kinds[r.kind]||'Request')+' #'+r.serial);
  link.href='/jobs/requests?'+new URLSearchParams({mode:mode(),id:r.id});
  const due=r.due_date,priority={urgent:'Urgent · ',high:'High priority · '}[r.priority]||'';
  card.append(link,node('h3',r.client+' · '+r.title),
   node('p',priority+(due?'Due '+due+(late(due)?' · Overdue':''):'No due date'),late(due)?'overdue':'muted'),
   node('strong',r.status==='accepted'?'Accepted':'Submitted · Review request'));
  if(r.teammates?.length)card.append(node('p',(r.assignee===me.user_id?'You lead':'You are a teammate')+' · '+(1+r.teammates.length)+' people assigned','muted'));
  requests.append(card);
 }
}
el('refresh-invoice').onclick=()=>run(async()=>{
 if(!record||dirty){status('Save job details before refreshing the invoice.',true);return;}
 const reason=prompt('Reload the saved invoice lines and clear previous job approvals? Enter a reason to continue.');
 if(!reason)return;
 const r=await workflowApi({op:'refresh_invoice',kind:'invoice',source_id:record.source.invoice_id,id:record.id,version:record.version,confirm:true,reason});
 await open(r.data.id);await list();status('Invoice refreshed. Review all work items and record fresh approvals.');
});
el('cost-export').onclick=()=>run(async()=>{
 if(!confirm('Save a private copy of all '+mode().toUpperCase()+' job cost entries to this device?')) return;
 const records=[];let p=1;
 for(;;){
  const r=await workflowApi({op:'cost_archive',page:p++,is_test:mode()==='test'});
  records.push(...r.data);if(r.data.length<250)break;
 }
 const link=node('a');link.href=URL.createObjectURL(new Blob([JSON.stringify({mode:mode(),entries:records})],{type:'application/json'}));
 link.download='Private-job-costs-'+mode()+'-'+new Date().toISOString().slice(0,10)+'.json';
 link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
 status('Exported '+records.length+' cost entries. Keep this file private.');
});
el('job-lane').onchange=()=>run(async()=>{page=1;el('stage').value='';await list();});
el('assign-me').onclick=()=>{el('assigned-to').value=me.email;el('job-form').dispatchEvent(new Event('input'));};
function resetExtras(){
 stockRows=[];costVersion=0;
 for(const id of ['material-panel','job-cost-panel']){el(id).hidden=true;el(id).open=false;}
 el('material-list').replaceChildren();el('job-result').textContent='';el('stock-item').replaceChildren();
 el('cost-form').reset();el('material-form').reset();
 el('repeat-note').replaceChildren();el('repeat-note').hidden=true;el('repeat-job').hidden=true;
}
function renderCosts(data){
 costVersion=data.costs?.version||0;
 for(const key of ['materials','labour','other_cost'])el(key).value=data.costs?(data.costs[key]/100).toFixed(2):'';
 el('cost-note').value='';
 el('job-result').textContent=finance(data).map((x,i)=>['Sales net of VAT and credits','Cost','Profit','Margin'][i]+' '+x).join(' · ')+(data.costs?' · Last note: '+data.costs.note:' · No costs recorded');
 el('job-cost-panel').hidden=false;
}
async function materialList(){
 const r=await workflowApi({op:'materials',id:record.id});
 el('material-list').replaceChildren(...r.data.map(m=>node('li',m.quantity+' '+m.unit+' · '+m.name+' · '+m.barcode+' · '+new Date(m.happened_at).toLocaleDateString())));
 if(!r.data.length)el('material-list').append(node('li','No recorded issues.'));
 el('material-form').hidden=!can('jobs.progress')||!can('inventory.issue')||['completed','cancelled','on_hold'].includes(record.status);
 el('material-panel').hidden=false;
}
async function jobExtras(){
 resetExtras();
 const s=record.source;
 el('repeat-job').hidden=record.status!=='completed'||!canCreate()||!(record.is_test||liveWorkflow);
 if(s.repeat_id){
  el('repeat-note').hidden=false;
  el('repeat-note').append('Repeat of ',jobAnchor({id:s.repeat_id,number:s.repeat_number,is_test:record.is_test}),'. Confirm quantities, current pricing, delivery date and file approval. ');
  if(can('artwork.view')){const a=node('a','Open previous artwork');a.href='/artwork/'+encodeURIComponent(s.repeat_id);el('repeat-note').append(a);}
 }
 if(can('inventory.view'))await materialList();
 if(me.role==='admin')renderCosts(await workflowApi({op:'costs',id:record.id}));
}
el('repeat-job').onclick=()=>run(async()=>{
 if(!record||!leave()||!confirm('Start a new '+(record.is_test?'TEST':'LIVE')+' planning job from '+record.number+'? Prices, dates, invoice links and approvals must be checked again.'))return;
 const r=await workflowApi({op:'create',id:crypto.randomUUID(),kind:'none',is_test:record.is_test,repeat_id:record.id,confirm:true});
 location.assign(jobAnchor(r.data).href);
});
el('cost-form').onsubmit=e=>{
 e.preventDefault();if(busy||!record||!e.target.reportValidity())return;
 run(async()=>{
  const data=await workflowApi({op:'save_costs',id:record.id,cost_version:costVersion,reason:el('cost-note').value,materials:el('materials').value,labour:el('labour').value,other_cost:el('other_cost').value,confirm:true});
  renderCosts(data);status('Job costs saved.');if(el('job-lane').value==='profit')await list();
 });
};
el('find-stock').onclick=()=>run(async()=>{
 const r=await api('/api/inventory?'+new URLSearchParams({mode:record.is_test?'test':'live',q:el('stock-filter').value,state:'active',page:'1'}));
 stockRows=r.data;
 fillSelect(el('stock-item'),[['',stockRows.length?'Choose an item':'No matching stock'],...stockRows.map(x=>[x.id,[x.barcode,x.data.name,x.data.variant,x.data.location,x.quantity+' '+x.data.unit].filter(Boolean).join(' · ')])]);
});
el('stock-filter').oninput=()=>{el('stock-item').replaceChildren();stockRows=[];};
el('stock-filter').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();el('find-stock').click();}};
el('material-form').onsubmit=e=>{
 e.preventDefault();if(busy||!record||!e.target.reportValidity())return;
 const item=stockRows.find(r=>r.id===el('stock-item').value);
 if(!item||!confirm('Issue '+el('stock-qty').value+' '+item.data.unit+' of '+item.data.name+' to '+record.number+'? This reduces '+(record.is_test?'TEST':'LIVE')+' stock.'))return;
 run(async()=>{
  await workflowApi({op:'material',id:record.id,version:record.version,item_id:item.id,item_version:item.version,request_id:crypto.randomUUID(),quantity:el('stock-qty').value,reason:el('stock-reason').value,confirm:true});
  el('material-form').reset();el('stock-item').replaceChildren();stockRows=[];await materialList();status('Stock issued and recorded against '+record.number+'.');
 });
};

const workflowApi=body=>api('/api/jobs/workflow',body);
const phases={planning:'Planning',check_artwork:'Check customer artwork',design:'Custom U design',proof:'Customer proof approval',release:'Ready to start production',print:'Print production',finishing:'Finishing',qc:'Final quality check',ready:'Ready for handover',completed:'Completed',on_hold:'On hold',cancelled:'Cancelled'};
Object.assign(messages,{
 WORKFLOW_NOT_AVAILABLE:'This job uses the original workflow.',LIVE_WORKFLOW_DISABLED:'Extended live creation is still disabled. Reload the board.',CURRENT_PROOF_NOT_APPROVED:'Record customer approval, then approve the exact saved artwork file and reload this job.',
 MANAGER_START_APPROVAL_REQUIRED:'A designated production manager or administrator must approve starting this job without paperwork.', DOCUMENT_ALREADY_LINKED:'That document already belongs to a job in this mode.',
 CUSTOMER_MISMATCH:'The customer on the document must match this job.', CUSTOMER_REQUIRED:'Choose a customer or mark this as internal work.',
 TITLE_REQUIRED:'Enter a job title of at least 3 characters.', MARK_PICKUP_COLLECTED:'Mark the pickup collected before completing this job.',
 REMOVE_PICKUP_BEFORE_READY:'Remove the pickup reminder before choosing delivery, installation, or internal handover.',
 ALREADY_LINKED:'This job already has a linked document.', NO_DEPOSIT_EXCEPTION_APPLICABLE:'An early-start exception only applies when the deposit check is the current blocker.'
});
function fillSelect(target, items){
 target.replaceChildren(...items.map(([value,label])=>{const o=node('option',label);o.value=value;return o;}));
}
function drawWorkflow(){
 const w=record?.source?.workflow_162;
 el('workflow-panel').hidden=!w;
 const internal=w?.internal===true;
 el('customer-approval-fields').hidden=internal;
 el('artwork-help').textContent=internal?'An authorised Custom U approver must approve the exact stored artwork. No customer approval is needed for internal work.':'Approval references are notes. Use Artwork files to approve one exact version. A new upload clears file approval. Assignment does not grant access.';
 if(!w)return;
 el('refresh-invoice').hidden=me.role!=='admin'||!record.source.invoice_id||!['planning','check_artwork','design','proof'].includes(w.phase);
 el('workflow-heading').textContent='Production workflow · '+(record.is_test?'TEST':'LIVE');
 el('workflow-stage').textContent='Current step: '+(internal&&w.phase==='proof'?'Internal proof approval':phases[w.phase]||w.phase)+(w.start_approval?' · Start approved':'')+(w.early_start?' · Early start approved for printing only (deposit not changed)':'');
 const choices=[];
 if(can('jobs.progress')){
  const map={planning:[['intake','Choose artwork source']],check_artwork:[['proof',internal?'File checked: send for internal proof review':'File checked: request customer proof approval']],design:[['proof',internal?'Design prepared: send for internal proof review':'Design prepared: request customer proof approval']],
  proof:[['approved',internal?'Sign off the exact artwork internally':'Record approval of the saved proof'],['revise','Return for an artwork revision']],
  release:[['start','Start print production'],['revise','Return for an artwork revision']],
  print:[['print_done','Complete printing']],finishing:[['finish_done','Complete finishing']],
  qc:[['pass','Pass final quality check'],['reprint','QC failed: reprint'],['refinish','QC failed: return to finishing']],
  ready:[['handover_completed','Record actual handover and complete']],on_hold:[['resume','Resume work'],...(w.artwork?[['revise','Return for an artwork revision']]:[])]};
  choices.push(...(map[w.phase]||[]));
  if(['print','finishing','qc','ready'].includes(w.phase)) choices.push(['revise','Return for an artwork revision']);
  if(['completed','cancelled'].includes(w.phase)&&me?.role==='admin') choices.push(['reopen','Reopen to planning']);

  if(w.phase==='release'&&(workflowManager||me?.role==='admin')){
   if(w.origin==='none'&&!w.start_approval)choices.push(['approve_start','Approve starting a job created without paperwork']);
   if(record.quote_id&&me?.role==='admin')choices.push(['approve_early','Authorise early start before deposit']);
  }
  if(!['on_hold','completed','cancelled'].includes(w.phase))choices.push(['hold','Put job on hold']);
  if(can('jobs.edit')&&!['completed','cancelled'].includes(w.phase))choices.push(['cancel','Cancel job']);
 }
 fillSelect(el('workflow-action'),choices);el('workflow-step').hidden=!choices.length;
 el('workflow-reason').value='';el('workflow-confirm').checked=false;
 el('workflow-attach').hidden=!['planning','check_artwork','design','proof'].includes(w.phase)||!!(record.quote_id||record.source.invoice_id)||!can('jobs.edit')||!(can('quotes.view')||can('invoices.view'));
 const kinds=[];if(can('quotes.view'))kinds.push(['quote','Quote']);if(can('invoices.view'))kinds.push(['invoice','Invoice']);
 fillSelect(el('attach-kind'),kinds); fillSelect(el('attach-document'),[]); el('workflow-attach').open=false;el('attach-query').value='';el('attach-reason').value='';
 workflowValue();
}
function workflowValue(){
 const w=record?.source?.workflow_162;
 const opts={intake:[['customer','Customer supplied the artwork'],['custom_u','Custom U will create the artwork']],
 print_done:[['required','Finishing required'],['not_required','Finishing not required']],
 pass:w?.internal?[['internal','Internal handover']]:[['pickup','Customer pickup'],['delivery','Delivery'],['installation','Installation']]};
 const items=opts[el('workflow-action').value]||[];
 fillSelect(el('workflow-value'),items.length?[['','Select one'],...items]:[]);el('workflow-value-label').hidden=!items.length;el('workflow-value').required=!!items.length;
}
el('workflow-action').onchange=workflowValue;
el('workflow-step').onsubmit=e=>{
 e.preventDefault();if(!record?.source?.workflow_162||busy||dirty||!e.target.reportValidity())return;
 const act=el('workflow-action').value;
 if(['cancel','approve_early'].includes(act)&&!window.confirm(act==='cancel'?'Cancel this '+(record.is_test?'TEST':'LIVE')+' job?':'Approve early start without changing the deposit?'))return;
 run(async()=>{const r=await workflowApi({op:(act.startsWith('approve_')||act==='reopen')?act:'advance',action:act,id:record.id,version:record.version,
   value:el('workflow-value').value,reason:el('workflow-reason').value,confirm:el('workflow-confirm').checked});
  await open(r.data.id);await list();status('Workflow saved: '+phases[record.source.workflow_162.phase]+'.');});
};
el('attach-kind').onchange=()=>fillSelect(el('attach-document'),[]);
el('attach-find').onclick=()=>run(async()=>{
 const r=await workflowApi({op:'sources',kind:el('attach-kind').value,q:el('attach-query').value,is_test:record.is_test});
 fillSelect(el('attach-document'),[['','Choose a document'],...r.data.filter(x=>!x.job_id).map(x=>[x.id,[x.number,x.customer,x.title].filter(Boolean).join(' · ')])]);
 status(r.total>r.data.length?'Showing the first matches. Narrow your search if needed.':'Matching documents loaded.');
});
el('workflow-attach-form').onsubmit=e=>{
 e.preventDefault();if(!record||dirty||busy||!e.target.reportValidity()||!window.confirm('Attach this document to the existing '+(record.is_test?'TEST':'LIVE')+' job?'))return;
 run(async()=>{const r=await workflowApi({op:'attach',id:record.id,version:record.version,kind:el('attach-kind').value,source_id:el('attach-document').value,reason:el('attach-reason').value,confirm:true});
 await open(r.data.id);await list();status('Document attached. Job number and history retained.');});
};
el('source-kind').onchange=()=>run(async()=>{linkedInvoice=null;sourcePage=1;await sources();});
el('standalone-find').onclick=()=>run(async()=>{
 const r=await workflowApi({op:'sources',kind:'customer',q:el('standalone-query').value,is_test:mode()==='test'});
 fillSelect(el('standalone-customer'),[['','Choose customer'],...r.data.map(x=>[x.id,x.title])]);
 status(r.total>r.data.length?'Showing first matches; narrow the customer search if needed.':'Customer matches loaded.');
});
el('standalone').onsubmit=e=>{
 e.preventDefault();if(busy||(mode()!=='test'&&!liveWorkflow)||!e.target.reportValidity())return;
 const internal=el('standalone-internal').checked;
 run(async()=>{const r=await workflowApi({op:'create',id:crypto.randomUUID(),kind:'none',is_test:mode()==='test',confirm:true,title:el('standalone-title').value,internal,
 customer_id:internal?null:el('standalone-customer').value});
 el('standalone').reset();await open(r.data.id);await list();status('Standalone '+mode().toUpperCase()+' job created.');});
};

function pickupControls(){
 if(!record||!pickupAvailable){el('pickup-panel').hidden=true;return;}
 el('pickup-panel').hidden=false;
 const testLimited=pickupPreviewOnly&&!record.is_test;
 const canEdit=!testLimited&&can('jobs.edit')&&['planning','in_production'].includes(record.status)&&!pickup?.ready_at&&!pickup?.cancelled_at;
 el('pickup-form').hidden=!canEdit;el('pickup-remove').hidden=!pickup;
 el('pickup-collect').hidden=testLimited||!pickup?.ready_at||!!pickup?.collected_at||!!pickup?.cancelled_at||!can('jobs.progress')||record.status!=='ready';
}
function drawPickup(){
 if(!pickupAvailable)return;
 el('pickup-recipient').value=pickup?.recipient||'';el('pickup-note').value=pickup?.note||'';el('pickup-confirm').checked=false;
 const p=pickup;
 el('pickup-copy').hidden=!p||typeof p.note!=='string';
 if(p&&typeof p.note==='string'){
  const note=p.note||'Please reply to arrange a pickup time.';
  el('pickup-first').textContent='Ready for pickup: '+record.number+'. Your Custom U order '+record.number+' is ready for pickup. '+note;
  el('pickup-follow').textContent='Pickup reminder: '+record.number+'. A quick reminder that your Custom U order '+record.number+' is still ready for pickup. '+note;
 }
 el('pickup-state').textContent=pickupPreviewOnly&&!record.is_test?'Preview only. Open a TEST job to try it. No customer emails are enabled.':!p?'Not configured. Delivery and installation will not send pickup reminders.':p.collected_at?'Collected. No further pickup reminders.':p.cancelled_at?'Stopped because the job left Ready or was cancelled.':record.is_test?'Test pickup. No emails will be sent.'+(p.preview_follow_due?' Example follow-up: '+p.preview_follow_due+'.':''):!p.ready_at?'Pickup configured. The queue starts when the job is marked Ready.':p.follow_state?'Follow-up: '+p.follow_state+'.':p.follow_due?'Ready email accepted. Follow-up due '+p.follow_due+' if still here.':p.first_state?'Ready email: '+p.first_state+'.':'Ready. Waiting for the pickup reminder worker.';
 pickupControls();
}
async function loadPickup(){
 pickup=null;pickupAvailable=false;el('pickup-panel').hidden=true;
 const id=record?.id;if(!id)return;
 try{
  const r=await fetch('/api/jobs/'+encodeURIComponent(id)+'/pickup',{credentials:'same-origin',cache:'no-store'});
  if(r.ok){let data=await r.json();if(record?.id!==id)return;pickup=data.pickup;pickupPreviewOnly=data.preview_only!==false;pickupAvailable=true;drawPickup();}
 }catch{ /* Production continues to work when the optional pickup panel is unavailable. */ }
}
async function changePickup(body){
 if(!record)return;
 const r=await api('/api/jobs/'+encodeURIComponent(record.id)+'/pickup',body);pickup=r.pickup;pickupPreviewOnly=r.preview_only!==false;drawPickup();
}
el('pickup-form').onsubmit=e=>{e.preventDefault();if(!busy&&e.target.reportValidity())run(()=>changePickup({op:'configure',recipient:el('pickup-recipient').value,note:el('pickup-note').value,confirm:el('pickup-confirm').checked}));};
el('pickup-remove').onclick=()=>run(()=>changePickup({op:'remove'}));
el('pickup-collect').onclick=()=>{if(window.confirm('Mark this order collected and stop pending pickup reminders?'))run(()=>changePickup({op:'collect'}));};
function controls(){el('workspace').querySelectorAll('button,input,select,textarea').forEach(x=>x.disabled=busy);el('prev').disabled=busy||page===1;el('next').disabled=busy||page*50>=total;el('source-prev').disabled=busy||sourcePage===1;el('source-next').disabled=busy||sourcePage*25>=sourceTotal;el('new-job').hidden=!canCreate();const locked=['completed','cancelled'].includes(record?.status);el('job-fields').disabled=busy||!can('jobs.edit')||locked;el('save-job').hidden=!can('jobs.edit')||locked;el('move-job').disabled=busy||dirty||!el('next-stage').options.length;el('move-form').hidden=!el('next-stage').options.length;pickupControls();if(!el('workflow-panel').hidden){el('workflow-submit').disabled=busy||dirty;el('workflow-attach-form').querySelector('button[type=submit]').disabled=busy||dirty;}}
async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){status(e.message,true);}finally{busy=false;controls();}}
function leave(){return !dirty||window.confirm('Discard unsaved job details?');}
function node(tag,text,className){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(className)x.className=className;return x;}
function late(d){const x=new Date(),today=[x.getFullYear(),String(x.getMonth()+1).padStart(2,'0'),String(x.getDate()).padStart(2,'0')].join('-');return d&&d<today;}
async function list(keepRequestPage=false){
 const lane=el('job-lane').value;el('cost-export').hidden=lane!=='profit'||me.role!=='admin';
 if(el('priority-link'))el('priority-link').href='/priority?mode='+mode();
 el('requests-link').href='/jobs/requests?mode='+mode();
 el('board').dataset.lane=lane;
 el('board').replaceChildren();
 el('search').placeholder=lane==='mine'?'Search jobs and assigned requests':lane==='all'?'Search jobs and requests':'Search jobs';
 el('board-title').textContent={mine:'My Work',profit:'Job profitability',all:'Production board'}[lane];
 // Fetch the independent lists together. Wait for both before enabling any controls.
 const results=await Promise.allSettled([loadJobs(lane),drawBoardRequests(keepRequestPage?requestPage:1)]);
 const failed=results.find(item=>item.status==='rejected');
 if(failed)throw failed.reason;
}
async function loadJobs(lane){
 const r=lane!=='all'?await workflowApi({op:lane,q:el('search').value,status:el('stage').value,is_test:mode()==='test',page}):await api('/api/jobs?'+new URLSearchParams({mode:mode(),q:el('search').value,status:el('stage').value,page}));if(!me)return;total=r.total;el('board').replaceChildren();el('counts').textContent=Object.entries(stages).map(([k,v])=>v+': '+(r.counts[k]||0)).join(' · ');el('page-info').textContent=`${total} ${mode().toUpperCase()} jobs · Page ${page} of ${Math.max(1,Math.ceil(total/50))}`;
 if(lane==='profit'){drawReport(r.data);return;}
 if(lane==='mine')return drawMine(r.data);
 for(const [key,label] of Object.entries(stages)){if(el('stage').value&&el('stage').value!==key)continue;const col=node('section',undefined,'column');col.append(node('h3',label));const jobs=r.data.filter(j=>j.status===key);if(!jobs.length)col.append(node('p','No jobs on this page.','muted'));for(const j of jobs){const card=node('article',undefined,'job'+(j.details.priority==='urgent'?' urgent':''));card.append(node('span',(j.is_test?'TEST · ':'LIVE · ')+j.number,'tag'),node('p',j.source.customer_name),node('strong',j.source.title),node('p',(j.details.assigned_to||'Unassigned')+' · '+j.details.priority));const due=j.details.due_date;card.append(node('p',due?'Due '+due+(late(due)&&!['completed','cancelled'].includes(j.status)?' · Overdue':''):'No due date',late(due)&&!['completed','cancelled'].includes(j.status)?'overdue':'muted'));if(j.source.workflow_162)card.append(node('p',phases[j.source.workflow_162.phase]||j.status,'muted'));if(!j.source.workflow_162&&!j.gate.ready&&!['completed','cancelled'].includes(j.status))card.append(node('p',messages[j.gate.code]||j.gate.code,'muted'));const b=node('button','Open job');b.type='button';b.dataset.openPage='/jobs?id='+encodeURIComponent(j.id)+'&mode='+(j.is_test?'test':'live');b.onclick=()=>run(async()=>{if(leave())await open(j.id);});card.append(b);col.append(card);}el('board').append(col);}}
async function sources(){
 const test=mode()==='test', extended=test||liveWorkflow, sel=el('source-kind');
 el('sources-card').hidden=false;el('source-options').hidden=!extended;
 const kinds=[...(can('quotes.view')?[['quote','Finalised quote']]:[]),...(can('invoices.view')?[['invoice','Finalised invoice']]:[]),['none','No document yet']];
 const prefer=linkedInvoice?'invoice':sel.value;fillSelect(sel,kinds);if(kinds.some(([v])=>v===prefer))sel.value=prefer;
 const kind=extended?sel.value:'quote';
 el('source-search').hidden=kind==='none';el('document-choices').hidden=kind==='none';el('standalone').hidden=kind!=='none';
 el('source-heading').textContent=kind==='none'?'Create a job without paperwork':'Choose a finalised '+kind;
 el('standalone-submit').textContent='Create standalone '+mode().toUpperCase()+' job';el('create-mode').textContent='Creating in '+mode().toUpperCase()+' mode';el('source-rows').replaceChildren();
 if(kind==='none'){sourceTotal=0;return;}
 const qfilter=el('source-query').value;
 const r=extended?await workflowApi({op:'sources',kind,q:qfilter,page:sourcePage,is_test:test,invoice:linkedInvoice}):
  await api('/api/jobs/sources?'+new URLSearchParams({mode:mode(),q:qfilter,page:sourcePage}));
 sourceTotal=r.total;
 for(const q of r.data){
  const tr=node('tr');tr.append(node('td',q.number),node('td',q.customer+' · '+q.title));
  const td=node('td'),b=node('button',q.job_id?'Open existing job':'Create '+mode().toUpperCase()+' job');b.type='button';
  b.onclick=()=>run(async()=>{if(!leave())return;if(q.job_id){await open(q.job_id);return;}
   if(!window.confirm('Create a '+mode().toUpperCase()+' planning job from '+q.number+' for '+q.customer+'?'))return;
   const d=extended?await workflowApi({op:'create',id:crypto.randomUUID(),kind,source_id:q.id,is_test:test,confirm:true}):
    await api('/api/jobs/save',{op:'create',id:crypto.randomUUID(),quote_id:q.id,is_test:false,confirm:true});
   await open(d.data.id);await list();status('Planning job created.');});
  td.append(b);tr.append(td);el('source-rows').append(tr);
 }
 el('source-info').textContent=`${r.total} finalised ${kind}s · Page ${sourcePage} of ${Math.max(1,Math.ceil(r.total/25))}`;
}
function options(){if(record.source?.workflow_162){el('next-stage').replaceChildren();return;}const s=record.status,targets=[];if(['completed','cancelled'].includes(s)){if(me.role==='admin')targets.push(['planning','Reopen to planning']);}else{if(can('jobs.progress')){if(s==='planning')targets.push(['in_production','Start production']);if(s==='in_production')targets.push(['ready','Mark ready for collection / installation']);if(s==='ready')targets.push(['completed','Mark completed']);if(s==='on_hold')targets.push(['planning','Return to planning']);else targets.push(['on_hold','Put on hold']);}if(can('jobs.edit'))targets.push(['cancelled','Cancel job']);}el('next-stage').replaceChildren();for(const [v,t] of targets){const o=node('option',t);o.value=v;el('next-stage').append(o);}}
async function open(id){const r=await api('/api/jobs/'+encodeURIComponent(id));record=r.data;pickupAvailable=false;el('pickup-panel').hidden=true;el('artwork-link').href='/artwork/'+record.id;el('artwork-link').hidden=!can('artwork.view');dirty=false;el('editor').hidden=false;el('sources-card').hidden=true;el('job-number').textContent=record.number+' · '+stages[record.status];el('job-mode').textContent=record.is_test?'TEST — practice job':'LIVE — real job';el('job-title').textContent=record.source.customer_name+' — '+record.source.title;el('source-info-detail').textContent=[record.source.invoice_number?'Invoice '+record.source.invoice_number:'',record.source.quote_number?'Quote '+record.source.quote_number+' · Revision '+record.source.quote_version:'',record.source.contact_name?'Contact '+record.source.contact_name:''].filter(Boolean).join(' · ')||'No quote or invoice attached';el('job-lines').replaceChildren();for(const l of (record.source.lines||[])){const tr=node('tr');tr.append(node('td',l.description+(l.finish?' · Finish: '+l.finish:'')+(l.placement?' · Placement: '+l.placement:'')),node('td',l.quantity),node('td',l.unit));el('job-lines').append(tr);}for(const [id,key] of [['due-date','due_date'],['assigned-to','assigned_to'],['priority','priority'],['instructions','instructions'],['customer-reference','customer_reference'],['artwork-reference','artwork_reference']])el(id).value=record.details[key];el('customer-approved').checked=record.details.customer_approved;el('artwork-approved').checked=record.details.artwork_approved;el('gate').textContent=messages[r.gate.code]||r.gate.code;el('gate').dataset.ready=String(r.gate.ready);el('gate').hidden=!!record.source.workflow_162;el('release-info').textContent=record.release_check?'Last successful production check: '+new Date(record.release_check.checked_at).toLocaleString()+'. The current check above is recalculated.':'Production has not been released yet.';el('move-reason').value='';el('move-confirm').checked=false;options();drawWorkflow();el('history').replaceChildren();for(const a of r.history){const li=node('li',new Date(a.at).toLocaleString()+' · '+a.operation+' · '+(stages[a.to]||a.to)+' · version '+a.version+(a.reason?' · '+a.reason:''));li.title='Recorded by account '+a.actor_id;el('history').append(li);}await loadPickup();status('Saved job loaded.');await jobExtras();el('editor').scrollIntoView?.({block:'start',behavior:'smooth'});}
function details(){return {due_date:el('due-date').value,assigned_to:el('assigned-to').value,priority:el('priority').value,instructions:el('instructions').value,customer_approved:el('customer-approved').checked,customer_reference:el('customer-reference').value,artwork_approved:el('artwork-approved').checked,artwork_reference:el('artwork-reference').value};}
el('job-form').oninput=()=>{dirty=true;status('Unsaved job details. Save before changing the production stage.');controls();};
el('job-form').onsubmit=e=>{e.preventDefault();if(!record||busy)return;const body={op:'save',id:record.id,version:record.version,details:details()};run(async()=>{const r=await api('/api/jobs/save',body);await open(r.data.id);await list();status('Saved and reloaded: job details.');});};
el('move-form').onsubmit=e=>{e.preventDefault();if(!record||busy)return;if(dirty){status('Save job details before changing the stage.',true);return;}const body={op:['completed','cancelled'].includes(record.status)?'reopen':'transition',id:record.id,version:record.version,status:el('next-stage').value,reason:el('move-reason').value,confirm:el('move-confirm').checked};run(async()=>{const r=await api('/api/jobs/save',body);await open(r.data.id);await list();status('Saved and reloaded: '+stages[record.status]+'.');});};
el('reload-job').onclick=()=>run(async()=>{if(record&&leave())await open(record.id);});el('close-job').onclick=()=>{if(leave()){dirty=false;record=null;el('editor').hidden=true;}};
el('filters').onsubmit=e=>{e.preventDefault();run(async()=>{page=1;await list();status('Production board refreshed.');});};
el('mode').onchange=()=>run(async()=>{linkedInvoice=null;if(!leave()){el('mode').value=el('mode').value==='test'?'live':'test';return;}record=null;dirty=false;el('editor').hidden=true;el('sources-card').hidden=true;page=1;
 if(creationPage){sourcePage=1;await sources();}
 else{
  const url=new URL(location.href);
  url.searchParams.set('mode',mode());
  history.replaceState(history.state,'',url);
  await list();
 }
 status('Showing '+mode().toUpperCase()+' jobs.');});
el('new-job').onclick=()=>run(async()=>{if(leave()){dirty=false;record=null;el('editor').hidden=true;sourcePage=1;await sources();}});el('close-sources').onclick=()=>el('sources-card').hidden=true;
el('source-search').onsubmit=e=>{e.preventDefault();run(async()=>{linkedInvoice=null;sourcePage=1;await sources();});};
for(const [id,change] of [['prev',-1],['next',1]])el(id).onclick=()=>run(async()=>{page+=change;await list(true);});for(const [id,change] of [['source-prev',-1],['source-next',1]])el(id).onclick=()=>run(async()=>{sourcePage+=change;await sources();});
window.addEventListener('pageshow',event=>{
 if(event.persisted&&me&&!creationPage&&!dirty)run(()=>list(true));
});
el('logout').onclick=()=>run(async()=>{if(!leave())return;clear();await api('/api/logout',{});status('Signed out.');});window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
run(async()=>{const r=await api('/api/session');me=r.me;if(!can('jobs.view')){clear();throw Error('Job access is not enabled. Ask your administrator to assign it.');}el('workspace').hidden=false;el('identity').textContent=me.email;el('quotes-nav').hidden=!can('quotes.view');el('staff-nav').hidden=me.role!=='admin';const access=await workflowApi({op:'capabilities'}).catch(()=>({})); liveWorkflow=access.live_enabled===true; workflowManager=access.can_approve_start===true; if(new URLSearchParams(location.search).get('mode')==='live')el('mode').value='live';const params=new URLSearchParams(location.search);
 // Production shortcuts use the bare path. Never override an explicit mode,
 // a create/record link or the practice default on a test installation.
 if(!creationPage&&!location.search&&location.hostname==='manager.custom-u.com'&&liveWorkflow)el('mode').value='live';
 if(me.role==='admin')el('job-lane').add(new Option('Job profitability','profit'));
 if(params.get('mine')==='1')el('job-lane').value='mine';
 else if(params.get('report')==='1'&&me.role==='admin')el('job-lane').value='profit';
 if(creationPage&&params.get('invoice')){
  if(!(mode()==='test'||liveWorkflow))throw Error('Invoice jobs are not enabled yet.');
  linkedInvoice=params.get('invoice');
 }
 if(!creationPage)await list();else if(!canCreate())throw Error('Your account cannot create jobs. Use Back to jobs.');status(creationPage?'Choose a source for the new job.':'');const requested=new URLSearchParams(location.search).get('id');if(requested){if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requested))throw Error('Invalid job link.');await open(requested);return;}const q=new URLSearchParams(location.search).get('quote');if(q&&canCreate()&&can('quotes.view')){const r=await api('/api/quotes/'+encodeURIComponent(q));el('source-query').value=r.data.number;await sources();}else if(creationPage)await sources();});
