'use strict';
const el=id=>document.getElementById(id);let state=null,dirty=false,page=1,pdfURL=null,busy=false,previewEpoch=0;
const money=n=>'BSD '+(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const stageLabel=s=>s<0?(-s)+' days before due':s===0?'Due date':s+' days past due';
const messageKeys=['before_due','due_today','overdue'];
const status=s=>{el('status').textContent=s;};
function resetPreview(){previewEpoch++;el('preview-panel').hidden=true;el('preview-panel').removeAttribute('aria-busy');el('preview-content').hidden=true;el('preview-status').textContent='';for(const id of ['preview-to','preview-subject','preview-message'])el(id).textContent='';el('preview-pdf').removeAttribute('href');if(pdfURL)URL.revokeObjectURL(pdfURL);pdfURL=null;}
function clear(){state=null;el('workspace').hidden=true;el('rows').replaceChildren();el('history').replaceChildren();resetPreview();}
function reveal(node){node.focus({preventScroll:true});if(typeof node.scrollIntoView==='function')node.scrollIntoView({block:'start',behavior:'auto'});}

async function api(path,data){const r=await fetch(path,{method:data?'POST':'GET',credentials:'same-origin',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});if(r.status===401||r.status===403)clear();let out;try{out=await r.json();}catch{throw Error('The server returned an unreadable response (HTTP '+r.status+'). Refresh and try again.');}if(!r.ok)throw Error(out.error==='INVALID_REMINDER_MESSAGES'?'Check the email wording: keep {invoice}, {due_date} and {balance}, and use only the listed placeholders.':out.error||'Request failed (HTTP '+r.status+').');return out;}

function btn(text,fn){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>act(fn);return b;}
function text(tag,value){const n=document.createElement(tag);n.textContent=value;return n;}
function changed(){dirty=true;resetPreview();status('Unsaved schedule, wording or exclusion changes. Save to apply them.');updateRun();}
function updateRun(){el('mode').disabled=busy;for(const b of el('rows').querySelectorAll('button'))b.disabled=busy||dirty;el('run').disabled=busy||dirty||!state||state.mode!=='test'||!state.settings.enabled||!el('confirm').checked;}
function scheduleSummary(){const days=el('days').value.split(',').map(x=>Number(x.trim())).filter(Number.isFinite);const repeat=Number(el('repeat').value);el('schedule-summary').textContent=(el('credit-enabled').checked?'Credit accounts with matching invoice terms: 15 days before and on the due date. ':'')+'Overdue stages: '+days.join(', ')+' days overdue. '+(repeat>0&&days.length?'Then '+(Math.max(...days)+repeat)+', '+(Math.max(...days)+2*repeat)+', '+(Math.max(...days)+3*repeat)+' days, continuing every '+repeat+' days until paid.':'No repeating stages.');}
function collectionControls169(invoice){
 const section=document.createElement('details');section.append(text('summary','Internal collection labels (TEST)'));
 for(const [source,target,title] of [[invoice.source,invoice.id,'This invoice'],['customer',invoice.customer_id,'All invoices for this customer']]){
  if(!target)continue;
  const current=state.collection_labels.find(x=>x.source===source&&x.target===target);
  const f=document.createElement('form'), select=document.createElement('select'), reason=document.createElement('input'), submit=text('button','Save label');
  const a=document.createElement('label'), b=document.createElement('label');
  a.append(document.createTextNode(title+' '),select);b.append(document.createTextNode('Internal reason '),reason);
  for(const [v,l] of [['standard','Standard'],['barter','Barter / trade agreement'],['unreachable','Unable to contact']]){const o=text('option',l);o.value=v;select.append(o);}
  select.value=current?.category||'standard';reason.required=true;reason.minLength=3;reason.maxLength=250;
  f.append(a,b,submit);section.append(f);f.onsubmit=e=>{e.preventDefault();act(async()=>{
   if(dirty)throw Error('Save or discard your schedule edits before changing a collection label.');
   const r=await api('/api/reminders/collections-test',{source,target,category:select.value,expected_version:current?.version||0,reason:reason.value.trim()});
   await load();status(r.saved?'Collection label saved. No balance or schedule changed.':'Collection label was already set.');
  });};
 }
 return section;
}

function rows(){if(!state)return;const q=el('search').value.toLowerCase();const all=state.candidates.filter(c=>(c.invoice.number+' '+c.invoice.customer_name+' '+c.invoice.recipient).toLowerCase().includes(q));page=Math.min(page,Math.max(1,Math.ceil(all.length/40)));el('rows').replaceChildren();for(const c of all.slice((page-1)*40,page*40)){const r=c.invoice,tr=document.createElement('tr');tr.append(text('td',r.number+' · '+r.customer_name),text('td',money(r.balance_cents)+' · invoice '+(r.invoice_date||'—')+' · due '+r.due_date),text('td',r.recipient||'Email missing'),text('td',(c.stage===null?'No stage':stageLabel(c.stage))+' · '+c.reason.replaceAll('_',' ').toLowerCase()));const cell=document.createElement('td');for(const [key,value,label] of [['excluded_invoices',r.source+':'+r.id,'Exclude invoice'],['excluded_customers',r.customer_id,'Exclude customer']]){const l=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=state.settings[key].includes(value);input.onchange=()=>{state.settings[key]=input.checked?[...new Set([...state.settings[key],value])]:state.settings[key].filter(x=>x!==value);changed();rows();};l.append(input,document.createTextNode(' '+label));cell.append(l);}const terms=text('p',r.customer_terms_days==null?'Payment terms: not set':r.customer_terms_days===0?'Payment terms: due on receipt':'Payment terms: '+r.customer_terms_days+' days');const link=text('a','Edit customer');link.href='/customers?id='+encodeURIComponent(r.customer_id);link.target='_blank';link.rel='noopener';cell.append(terms,link);if(state.mode==='test'&&Array.isArray(state.collection_labels))cell.append(collectionControls169(r));tr.append(cell);const actions=document.createElement('td');if(c.stage!==null&&r.balance_cents>0&&r.recipient&&c.reason!=='COLLECTIONS_HOLD')actions.append(btn('Preview email',()=>preview(r)));tr.append(actions);el('rows').append(tr);}el('page').textContent='Page '+page+' · '+all.length+' invoices';el('prev').disabled=page===1;el('next').disabled=page*40>=all.length;updateRun();}
function history(){el('history').replaceChildren();for(const r of state.history){const p=document.createElement('p');p.append(document.createTextNode(r.sent_date+' · '+r.invoice.number+' · '+stageLabel(r.stage)+' · '+r.recipient+' · '+r.state+' '));const a=text('a','Open retained PDF');a.href='/api/reminders/'+encodeURIComponent(r.id)+'/pdf?mode='+state.mode;a.target='_blank';a.rel='noopener';p.append(a);el('history').append(p);}}
async function load(){resetPreview();const query=new URLSearchParams({mode:el('mode').value});if(el('asof').value)query.set('as_of',el('asof').value);state=await api('/api/reminders?'+query);dirty=false;el('workspace').hidden=false;el('asof').value=state.as_of;el('days').value=state.settings.days.join(', ');el('credit-enabled').checked=state.settings.credit_reminders;for(const k of messageKeys)el('message-'+k).value=state.settings.messages[k];el('repeat').value=state.settings.repeat_days;el('hour').value=state.settings.send_hour;el('enabled').checked=state.settings.enabled;el('enabled').disabled=state.mode==='live'&&!state.live_enabled&&!state.settings.enabled;el('live-gate').hidden=state.mode!=='live'||state.live_enabled;el('test-panel').hidden=state.mode!=='test';el('confirm').checked=false;el('notice').textContent=(state.mode==='test'?'TEST delivery goes only to '+state.test_recipient+'. ':'LIVE customer reminders. ')+(state.settings.enabled?'Schedule enabled. A configured scheduled job is required for automatic sending.':'Schedule paused.');el('summary').textContent=state.candidates.filter(c=>c.reason==='DUE').length+' reminders eligible on '+state.as_of+'. Current date: '+state.today+'.';scheduleSummary();rows();history();updateRun();status(state.needs_review?'Review the new wording and customer payment terms, then save this paused schedule.':'Schedule and preview loaded.');}
async function preview(r){
 const previewState=state;resetPreview();const epoch=previewEpoch,panel=el('preview-panel');
 panel.hidden=false;panel.setAttribute('aria-busy','true');el('preview-status').textContent='Preparing preview for '+r.number+'… Nothing has been sent.';status('Preparing email preview…');reveal(panel);
 try{
  const q=new URLSearchParams({mode:previewState.mode,as_of:previewState.as_of,id:r.id,source:r.source});const out=await api('/api/reminders/preview?'+q);
  if(epoch!==previewEpoch||state!==previewState||el('workspace').hidden)return;
  const p=out.data;pdfURL=URL.createObjectURL(new Blob([Uint8Array.from(atob(p.pdf_base64),x=>x.charCodeAt(0))],{type:'application/pdf'}));
  el('preview-pdf').href=pdfURL;el('preview-to').textContent='To: '+p.recipient+' · Reply to: '+p.reply_to;el('preview-subject').textContent=p.subject;el('preview-message').textContent=p.message;el('preview-content').hidden=false;el('preview-status').textContent='Preview ready. Nothing sent.';status('Preview ready. Nothing sent.');
 }catch(e){
  if(epoch!==previewEpoch||state!==previewState||el('workspace').hidden)throw e;
  el('preview-status').textContent='Preview could not be opened: '+e.message+' Nothing has been sent. You can select Preview email again to retry.';status(el('preview-status').textContent);reveal(panel);
 }finally{if(epoch===previewEpoch)panel.removeAttribute('aria-busy');}
}

async function act(fn){if(busy)return;busy=true;updateRun();try{await fn();}catch(e){status(e.message);reveal(el('status'));}finally{busy=false;updateRun();}}
for(let h=0;h<24;h++){const o=text('option',String(h).padStart(2,'0')+':00');o.value=h;el('hour').append(o);}
el('settings-form').onsubmit=e=>{e.preventDefault();act(async()=>{const cfg={enabled:el('enabled').checked,days:el('days').value.split(',').map(x=>Number(x.trim())),repeat_days:Number(el('repeat').value),send_hour:Number(el('hour').value),excluded_customers:state.settings.excluded_customers,excluded_invoices:state.settings.excluded_invoices,credit_reminders:el('credit-enabled').checked,messages:Object.fromEntries(messageKeys.map(k=>[k,el('message-'+k).value.trim()]))};await api('/api/reminders/settings',{mode:state.mode,expected_version:state.settings.version,settings:cfg});await load();status('Schedule and exclusions saved.');});};
for(const id of ['days','repeat','hour','enabled','credit-enabled'])el(id).onchange=()=>{changed();scheduleSummary();};
for(const k of messageKeys)el('message-'+k).oninput=changed;
el('confirm').onchange=updateRun;el('refresh').onclick=()=>act(load);el('mode').onchange=()=>{clear();page=1;el('asof').value='';act(load);};el('search').oninput=()=>{page=1;rows();};el('prev').onclick=()=>{page--;rows();};el('next').onclick=()=>{page++;rows();};
el('run').onclick=()=>act(async()=>{const out=await api('/api/reminders/run-test',{confirm:true});await load();status('TEST run: '+out.report.accepted+' accepted, '+out.report.rejected+' rejected, '+out.report.uncertain+' uncertain, '+out.report.skipped+' skipped. Status: '+out.report.state);});
act(load);
