(() => {
'use strict';
const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const seenThrough=new Map(),seenBulletins=new Set();
const FIELDS=['full_name','birth_date','nib_number','drivers_license_number','passport_number','phone','personal_email','address','emergency_name','emergency_relationship','emergency_phone','job_title','department','start_date','end_date','notes'];
const INTAKE_IDS=['nib_number','drivers_license_number','passport_number'];
const INTAKE_PERSONAL=['birth_date','emergency_name','emergency_relationship','emergency_phone'];
const nassauDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Nassau',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let access=null,people=[],peer='',employee='',profile=null,thread=[],boardPage=1,boardTotal=0,tab='messages',busy=false,preparing=false,pending=null,epoch=0,threadEpoch=0,profileEpoch=0,profileDirty=false,polling=false;
const errors={FIRST_SIGN_IN_ALREADY_SUBMITTED:'Your first-sign-in details are already complete. Contact HR for corrections.',IDENTIFICATION_REQUIRED:'Enter at least one identification number.',INVALID_BIRTH_DATE:'Enter a valid date of birth that is not in the future.',INVALID_EMERGENCY_PHONE:'Enter a valid emergency contact phone number.',STAFF_TITLE_ADMIN_ONLY:'Only an administrator can change employee names and job titles.',MESSAGE_RATE_LIMIT:'Please wait a minute before sending more messages.',ACCESS_DENIED:'Your access has changed. Sign in again from an approved computer.',VERSION_CONFLICT:'This record changed. Refresh it before saving again.',IDENTIFIERS_ALREADY_SUBMITTED:'Your identification details were already submitted. HR can make any later corrections.',REQUEST_CONFLICT:'This retry does not match the original request.',INVALID_TEAM_DATA:'Check the entered dates, fields and values.',INVALID_EMPLOYEE_FILE:'Choose a valid PDF, JPG or PNG no larger than 5 MB.',EMPLOYEE_FILE_INTEGRITY_FAILED:'The stored document did not pass its integrity check.',TEAM_STORAGE_LIMIT:'The retained HR files/history have reached the storage allowance. Contact your administrator before adding more.',RECIPIENT_UNAVAILABLE:'This team member no longer has active access.',NOT_FOUND:'This record is unavailable.',APPROVED_COMPUTER_REQUIRED:'Use an approved work computer.',ADMIN_MOBILE_ONLY:'Only administrators can use mobile devices.'};
let formerEnabled=false,formerSaving=false,formerRetry=null;
const formerVisible=()=>access?.admin===true&&formerEnabled;
function formerStatus(text){$('former-status').textContent=text;}
function clearFormer(){formerRetry=null;$('former-employees').hidden=true;$('former-form').reset();$('former-add').open=false;$('former-list').replaceChildren();formerStatus('');}
async function formerRequest(payload){
 const r=await fetch('/api/payroll/action',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const d=await r.json().catch(()=>({}));
 if(!r.ok||d.error)throw Error(({INVALID_FORMER_EMPLOYEE:'Enter a name and, if known, a last day worked that is not in the future.',ACCESS_DENIED:'Only administrators can manage former employee records.',INVALID_OPERATION:'The former employee update is not available yet.'})[d.error]||'The former employee request was not confirmed. Check your connection and try again.');
 return d;
}
function formerRow(p){
 const row=el('article',undefined,'line'),bar=el('div',undefined,'bar');
 row.append(el('h3',p.name),el('p',p.employee_status==='former'?'Former employee · Payroll only'+(p.ended_on?' · Last day '+p.ended_on:''):'Existing staff account · Sign-in inactive'));
 const profile=el('a','Open pay profile');profile.href='/hr/payroll?employee='+encodeURIComponent(p.id);
 const run=el('a','New pay run');run.href='/hr/payroll?new_for='+encodeURIComponent(p.id);
 bar.append(profile,run);row.append(bar);return row;
}
async function loadFormer(){
 if(!formerVisible())return;
 const ticket=epoch;
 try{const d=await formerRequest({op:'former_list'});if(ticket!==epoch||!formerVisible())return;
  $('former-list').replaceChildren(...d.people.map(formerRow));
  if(!d.people.length)$('former-list').append(el('p','No former employee profiles or inactive staff accounts yet.','muted'));
 }catch(e){if(ticket===epoch&&formerVisible())formerStatus(e.message);}
}
$('former-form').onsubmit=async e=>{
 e.preventDefault();if(formerSaving||!formerVisible())return;
 const form=e.currentTarget, payload={op:'former_save',employee_name:form.elements.employee_name.value.trim(),ended_on:form.elements.ended_on.value||null};
 if(!payload.employee_name){formerStatus('Enter the former employee’s full name.');return;}
 const key=JSON.stringify(payload);if(formerRetry?.key!==key)formerRetry={key,id:crypto.randomUUID()};
 const ticket=epoch;formerSaving=true;lock();formerStatus('Adding former employee…');
 try{const d=await formerRequest({...payload,request_id:formerRetry.id});if(ticket!==epoch||!formerVisible())return;
  formerRetry=null;form.reset();$('former-add').open=false;formerStatus('Former employee added. No invitation was sent.');
  $('former-list').prepend(formerRow(d.data));await loadFormer();
 }catch(err){if(ticket===epoch&&formerVisible())formerStatus(err.message);}
 finally{formerSaving=false;lock();}
};
const msg=(text,error=false)=>{$('status').textContent=text;$('status').dataset.error=String(error);};
const name=id=>people.find(p=>p.id===id)?.email||'Team member';
const time=value=>new Intl.DateTimeFormat('en-US',{timeZone:'America/Nassau',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
function clear(){clearFormer();formerEnabled=false;epoch++;threadEpoch++;profileEpoch++;access=null;people=[];peer=employee='';profile=null;thread=[];seenThrough.clear();seenBulletins.clear();pending=null;profileDirty=false;for(const f of document.querySelectorAll('form'))f.reset();for(const id of ['people','thread','board','documents','intake','history'])$(id).replaceChildren();$('workspace').hidden=true;$('history-card').hidden=true;$('retry').hidden=true;window.CustomUShell?.clear();}
async function request(p,write=false){let r;try{r=await fetch(write?'/api/team/action':'/api/team?'+new URLSearchParams(p),{method:write?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:write?{'Content-Type':'application/json'}:undefined,body:write?JSON.stringify(p):undefined});}catch{throw Object.assign(Error('Connection interrupted. This action is not confirmed.'),{uncertain:write});}
 let d;try{d=await r.json();}catch{throw Object.assign(Error('The response could not be read. This action is not confirmed.'),{uncertain:write});}
 if(!r.ok||d.error){if(r.status===401||r.status===403)clear();throw Object.assign(Error(errors[d.error]||'The team service is unavailable. Check that the 116 database update has finished.'),{uncertain:write&&r.status>=500});}return d;}
function lock(){for(const field of ['full_name','job_title'])document.querySelector('#profile-form [name='+field+']').readOnly=!access?.admin;const blocked=busy||preparing||!!pending;for(const c of document.querySelectorAll('#workspace button,#workspace input,#workspace select,#workspace textarea'))c.disabled=blocked;$('retry').hidden=!pending||busy;$('retry-action').disabled=busy;$('logout').disabled=busy||preparing;document.querySelector('#message-form button').disabled=blocked||!people.find(p=>p.id===peer)?.active;$('older-messages').disabled=blocked;$('previous-board').disabled=blocked||boardPage===1;$('next-board').disabled=blocked||boardPage*25>=boardTotal;$('profile-history').disabled=blocked||!profile;for(const c of $('former-form').elements)c.disabled=blocked||formerSaving;}
function button(label,fn){const b=el('button',label);b.type='button';b.onclick=fn;return b;}
async function safe(fn){try{await fn();}catch(e){msg(e.message,true);}}
async function refreshAccess(){const ticket=epoch;const d=await request({op:'status'});if(ticket!==epoch)return;const lost=access?.manager&&!d.manager;access=d;if(formerVisible()){$('former-employees').hidden=false;$('former-form').elements.ended_on.max=nassauDate();}else clearFormer();$('tab-employees').hidden=!d.manager;$('tab-setup').hidden=!d.onboarding_required;$('new-bulletin').hidden=$('board-filter-label').hidden=!d.manager;
 if(lost){$('profile-form').reset();$('document-form').reset();$('profile-content').hidden=true;$('bulletin-form').reset();$('bulletin-editor').hidden=true;$('history-card').hidden=true;for(const id of ['documents','intake','history'])$(id).replaceChildren();profile=null;employee='';profileDirty=false;profileEpoch++;if(tab==='employees')switchTab('messages');}
 $('intake-identifiers').hidden=!d.identifiers_required;
 $('intake-intro').textContent=d.previous_intake?'Please complete the updated form once, even if you submitted details before. Enter your date of birth, an emergency contact and at least one identification number.':'Enter your date of birth, an emergency contact and at least one identification number. This information is sent privately to HR.';
 $('intake-form').elements.birth_date.max=nassauDate();
 if(!d.onboarding_required){$('intake-form').reset();if(tab==='setup')switchTab('messages');}return d;}
async function directory(){const ticket=epoch;const d=await request({op:'directory'});if(ticket!==epoch)return;people=d.people;const box=$('people');box.replaceChildren();for(const p of people.filter(p=>p.id!==access.user_id)){const b=button(p.email+(p.active?'':' · inactive')+(p.unread?' · '+p.unread+' unread':''),()=>safe(()=>choosePeer(p.id)));b.className='person';b.setAttribute('aria-pressed',String(peer===p.id));box.append(b);}if(!box.childElementCount)box.append(el('p','No other team members yet. Add staff through Staff & access.','muted'));
 const select=$('employee');select.replaceChildren(new Option('Choose an employee',''));if(access.manager)for(const p of people)select.append(new Option(p.email+(p.active?'':' · inactive'),p.id));select.value=employee;lock();}
async function choosePeer(id){if(busy||pending||preparing)return;peer=id;threadEpoch++;thread=[];$('thread').replaceChildren();$('message-form').reset();$('message-form').hidden=false;$('thread-title').textContent=name(id);for(const b of $('people').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.textContent.startsWith(name(id))));await messages();lock();}
function renderThread(){const box=$('thread'),nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<100;box.replaceChildren();for(const m of thread){const c=el('article',undefined,'message'+(m.sender_id===access.user_id?' mine':''));c.append(el('p',m.body),el('small',(m.sender_id===access.user_id?'You':name(m.sender_id))+' · '+time(m.sent_at)));box.append(c);}if(!thread.length)box.append(el('p','No messages yet.','muted'));if(nearBottom)box.scrollTop=box.scrollHeight;}
async function messages(older=false){if(!peer||!access)return;const ticket=epoch,t=threadEpoch,id=peer;const p={op:'messages',peer_id:id};if(older&&thread.length)p.before=thread[0].id;const d=await request(p);if(ticket!==epoch||t!==threadEpoch||id!==peer)return;
 const rows=new Map((older?d.data.concat(thread):thread.concat(d.data)).map(m=>[m.id,m]));const next=[...rows.values()].sort((a,b)=>a.id-b.id);const changed=thread.length!==next.length||thread.some((m,i)=>m.id!==next[i].id);thread=next;if(changed||!$('thread').childElementCount)renderThread();if(older||thread.length<=50)$('older-messages').hidden=!d.has_more;
 // Read receipts reflect incoming messages actually displayed in this selected conversation.
 if(!document.hidden&&tab==='messages') {const last=thread.filter(m=>m.recipient_id===access.user_id).at(-1);if(last&&last.id>(seenThrough.get(id)||0)){await request({op:'read',peer_id:id,last_message_id:last.id,request_id:crypto.randomUUID()},true);if(ticket===epoch){seenThrough.set(id,last.id);window.dispatchEvent(new Event('cu-chat-read'));}}}lock();}
async function history(id){const ticket=epoch,d=await request({op:'audit',id});if(ticket!==epoch||!access?.manager)return;$('history').textContent=JSON.stringify(d.data,null,2);$('history-card').hidden=false;$('history-card').scrollIntoView?.({behavior:'smooth'});}
function editBulletin(r=null){if(!access?.manager)return;const f=$('bulletin-form');f.reset();f.elements.id.value=r?.id||'';f.elements.version.value=r?.version||0;if(r)for(const k of ['title','body','state','pinned','require_ack']){if(typeof r.data[k]==='boolean')f.elements[k].checked=r.data[k];else f.elements[k].value=r.data[k];}$('bulletin-editor').hidden=false;$('bulletin-editor').scrollIntoView?.({behavior:'smooth'});}
async function board(){const ticket=epoch,page=boardPage;const d=await request({op:'board',page,state:$('board-filter').value});if(ticket!==epoch||page!==boardPage)return;boardTotal=d.total;const box=$('board');box.replaceChildren();for(const r of d.data){const c=el('article',undefined,'line');c.append(el('h3',(r.data.pinned?'Pinned · ':'')+r.data.title),el('span',r.data.state+' · Version '+r.version,'badge'),el('p',r.data.body,'body-text'),el('small','Updated '+time(r.updated_at)+' by '+name(r.data.updated_by)));const actions=el('div',undefined,'actions');if(r.data.state==='published'&&r.data.require_ack){if(r.acknowledged)c.append(el('p','You acknowledged this version.'));else actions.append(button('I have read this',()=>write({op:'ack_board',id:r.id,version:r.version},'board')));}if(access.manager){actions.append(button('Edit announcement',()=>editBulletin(r)),button('View history',()=>safe(()=>history(r.id))));const a=el('details');a.append(el('summary',r.acknowledgements.length+' acknowledgement(s)'));for(const ack of r.acknowledgements)a.append(el('p',name(ack.user_id)+' · '+time(ack.acknowledged_at)));c.append(a);}c.append(actions);box.append(c);}if(!d.data.length)box.append(el('p','No announcements in this view.','muted'));$('board-count').textContent=`${d.total} announcement(s) · Page ${page}`;lock();
 if(!document.hidden&&tab==='board'){const viewed=d.data.filter(r=>r.data.state==='published'&&!seenBulletins.has(r.id+':'+r.version)).map(r=>({id:r.id,version:r.version}));if(viewed.length){await request({op:'board_seen',items:viewed},true);if(ticket===epoch){for(const r of viewed)seenBulletins.add(r.id+':'+r.version);window.dispatchEvent(new Event('cu-board-read'));}}}
}
async function loadProfile(){if(!employee||!access?.manager){$('profile-content').hidden=true;return;}const ticket=epoch,t=++profileEpoch,id=employee;const d=await request({op:'profile',employee_id:id});if(ticket!==epoch||t!==profileEpoch||id!==employee||!access?.manager)return;profile=d.profile;const f=$('profile-form');f.reset();for(const k of FIELDS)f.elements[k].value=profile?.data[k]||'';profileDirty=false;$('profile-content').hidden=false;$('intake-detail').hidden=!d.intake;$('intake').replaceChildren();if(d.intake){for(const [k,label] of [['nib_number','NIB'],['drivers_license_number','Driver licence'],['passport_number','Passport'],['birth_date','Date of birth'],['emergency_name','Emergency contact'],['emergency_relationship','Relationship'],['emergency_phone','Emergency phone']])$('intake').append(el('p',label+': '+(d.intake.data[k]||'Not supplied')));
 if(d.intake.data.emergency_contact_needs_review)$('intake').append(el('p','The submitted emergency contact differs from the existing profile. Compare the two before making any changes.','notice'));
 $('intake').append(el('small','Identification submitted '+time(d.intake.created_at)));if(d.intake.data.personal_details_submitted_at)$('intake').append(el('p','Personal details submitted '+time(d.intake.data.personal_details_submitted_at),'muted'));}
 $('document-space').textContent=`Retained document storage: ${(d.document_bytes/1024/1024).toFixed(1)} of 30 MB across the team. Archived files remain in history and backups.`;
 const box=$('documents');box.replaceChildren();for(const r of d.documents){const c=el('article',undefined,'line document'),info=el('div'),a=el('a',r.data.filename);a.href='/api/team/documents/'+r.id;info.append(a,el('p',r.data.category+' · '+(r.data.size_bytes/1024).toFixed(0)+' KB · '+(r.data.active?'Active':'Archived')+(r.data.expiry_date?' · Expires '+r.data.expiry_date:'')),el('small','Uploaded '+time(r.created_at)));const actions=el('div',undefined,'actions');actions.append(button(r.data.active?'Archive':'Reactivate',()=>write({op:'document_active',id:r.id,version:r.version,active:!r.data.active},'profile')),button('History',()=>safe(()=>history(r.id))));c.append(info,actions);box.append(c);}if(!d.documents.length)box.append(el('p','No documents uploaded for this employee.','muted'));lock();}
async function write(payload,refresh,retry=false){if(busy||preparing||pending&&!retry)return;const work=retry?pending:{payload:{...payload,request_id:crypto.randomUUID()},refresh};const ticket=epoch;busy=true;pending=work;lock();let saved=false;
 try{const r=await request(work.payload,true);if(ticket!==epoch)return;saved=true;pending=null;
  if(work.refresh==='messages'){$('message-form').reset();await messages();await directory();}
  if(work.refresh==='board'){if(work.payload.op==='board_save'){$('bulletin-editor').hidden=true;$('bulletin-form').reset();}await board();}
  if(work.refresh==='profile'){$('document-form').reset();await loadProfile();}
  if(work.refresh==='setup'){$('intake-form').reset();await refreshAccess();switchTab('messages');}
  if(ticket===epoch)msg(work.refresh==='setup'?'Your details were submitted to HR. Contact HR for any corrections.':'Saved. Records are up to date.');
 }catch(e){if(ticket!==epoch){msg(e.message,true);return;}if(saved)msg('Saved, but the refreshed records could not be loaded. Refresh this page.',true);else{if(!e.uncertain)pending=null;msg(e.message,true);}}finally{busy=false;lock();}}
function switchTab(next){if(!['messages','board','employees','setup'].includes(next)||next==='employees'&&!access?.manager||next==='setup'&&!access?.onboarding_required)next='messages';tab=next;for(const b of document.querySelectorAll('[data-tab]')){const active=b.dataset.tab===next;b.setAttribute('aria-selected',String(active));b.tabIndex=active?0:-1;$('panel-'+b.dataset.tab).hidden=!active;}if(location.hash!=='#'+next)historyReplace(next);if(next==='board')safe(board);if(next==='employees'&&formerVisible())loadFormer();}
function historyReplace(next){window.history.replaceState(null,'','#'+next);}
for(const b of document.querySelectorAll('[data-tab]')){b.onclick=()=>{if(!busy&&!pending&&!preparing)switchTab(b.dataset.tab);};b.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const tabs=[...document.querySelectorAll('[data-tab]')].filter(x=>!x.hidden);const i=tabs.indexOf(b),n=tabs[(i+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length];n.click();n.focus();};}
window.addEventListener('hashchange',()=>{if(access&&!busy&&!pending)switchTab(location.hash.slice(1));});
$('message-form').onsubmit=e=>{e.preventDefault();write({op:'send',peer_id:peer,body:e.currentTarget.elements.body.value},'messages');};
$('refresh-people').onclick=()=>safe(async()=>{await directory();await messages();});$('older-messages').onclick=()=>safe(()=>messages(true));
$('refresh-board').onclick=()=>safe(board);$('previous-board').onclick=()=>{boardPage--;safe(board);};$('next-board').onclick=()=>{boardPage++;safe(board);};$('board-filter').onchange=()=>{boardPage=1;safe(board);};$('new-bulletin').onclick=()=>editBulletin();$('cancel-bulletin').onclick=()=>{$('bulletin-editor').hidden=true;};
$('bulletin-form').onsubmit=e=>{e.preventDefault();const f=e.currentTarget,p={op:'board_save',version:Number(f.elements.version.value)};if(f.elements.id.value)p.id=f.elements.id.value;for(const k of ['title','body','state'])p[k]=f.elements[k].value;for(const k of ['pinned','require_ack'])p[k]=f.elements[k].checked;write(p,'board');};
$('employee').onchange=()=>{if(profileDirty&&!confirm('Discard unsaved employee details?')){$('employee').value=employee;return;}employee=$('employee').value;$('document-form').reset();safe(loadProfile);};
$('profile-form').oninput=()=>profileDirty=true;$('profile-form').onsubmit=e=>{e.preventDefault();const data=Object.fromEntries(FIELDS.map(k=>[k,e.currentTarget.elements[k].value]));write({op:'profile_save',employee_id:employee,version:profile?.version||0,data},'profile');};$('profile-history').onclick=()=>profile&&safe(()=>history(profile.id));
const base64=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('The file could not be read.'));r.readAsDataURL(file);});
$('document-form').onsubmit=async e=>{e.preventDefault();if(busy||preparing||pending)return;const f=e.currentTarget,file=f.elements.file.files[0];if(!file||file.size>5*1024*1024||!file.size){msg(errors.INVALID_EMPLOYEE_FILE,true);return;}const p={op:'document_add',employee_id:employee,filename:file.name,category:f.elements.category.value,expiry_date:f.elements.expiry_date.value},ticket=epoch;preparing=true;lock();try{p.content_base64=await base64(file);if(ticket!==epoch)return;preparing=false;await write(p,'profile');}catch(err){msg(err.message,true);}finally{preparing=false;lock();}};
$('intake-form').onsubmit=e=>{
 e.preventDefault();if(!access?.onboarding_required)return;
 const f=e.currentTarget,p={op:'submit_first_sign_in'};
 for(const k of INTAKE_PERSONAL)p[k]=f.elements[k].value.trim();
 if(!p.birth_date||p.birth_date>nassauDate()){msg(errors.INVALID_BIRTH_DATE,true);return;}
 if(!p.emergency_name||!p.emergency_relationship){msg('Enter the emergency contact name and relationship.',true);return;}
 if(p.emergency_phone.replace(/[^0-9]/g,'').length<7){msg(errors.INVALID_EMERGENCY_PHONE,true);return;}
 if(access.identifiers_required){
  for(const k of INTAKE_IDS)p[k]=f.elements[k].value.trim();
  if(!INTAKE_IDS.some(k=>p[k])){msg(errors.IDENTIFICATION_REQUIRED,true);return;}
 }
 write(p,'setup');
};
$('retry-action').onclick=()=>write(null,null,true);$('close-history').onclick=()=>{$('history-card').hidden=true;$('history').replaceChildren();};
$('logout').onclick=async()=>{clear();try{await fetch('/api/logout',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});}finally{location.assign('/');}};
window.addEventListener('beforeunload',e=>{if(pending||preparing||profileDirty||$('message-form').elements.body.value.trim()){e.preventDefault();e.returnValue='';}});
async function poll(){if(document.hidden||!access||polling||busy||pending||preparing)return;polling=true;try{await refreshAccess();if(!access)return;if(tab==='messages'){await messages();await directory();}else if(tab==='board'&&$('bulletin-editor').hidden)await board();}catch(e){msg(e.message,true);}finally{polling=false;}}
setInterval(poll,20000);
let messagePolling=false;
setInterval(async()=>{if(messagePolling||polling||document.hidden||!access||tab!=='messages'||!peer||busy||pending||preparing)return;messagePolling=true;try{await messages();}catch(e){msg(e.message,true);}finally{messagePolling=false;}},2000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});
async function boot(){try{const r=await fetch('/api/session',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Sign in from your approved work computer.');const s=await r.json();formerEnabled=s.payroll_enabled===true;await refreshAccess();if(!access)return;$('identity').textContent=s.me.email;$('workspace').hidden=false;window.CustomUShell?.setSession(s);await directory();switchTab(location.hash.slice(1)||'messages');msg('Team hub ready. Times are shown in Nassau time.');}catch(e){clear();msg(e.message,true);}}
boot();
})();
