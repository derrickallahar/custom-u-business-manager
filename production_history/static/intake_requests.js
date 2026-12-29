(()=>{'use strict';
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const isLive=params.get('mode')==='live';
const mode=isLive?'live':'test';
const modeURL=path=>path+(path.includes('?')?'&':'?')+'mode='+mode;
const n=(tag,txt,cls)=>{const el=document.createElement(tag);if(txt!==undefined)el.textContent=txt;if(cls)el.className=cls;return el;};
const names={work_order:'Production work order',graphic_request:'Graphic request',event_order:'Event work order'};
const states={draft:'Draft',submitted:'Submitted',needs_info:'Needs information',accepted:'Accepted',completed:'Completed',cancelled:'Cancelled'};
const types={work_order:{printing:'Printing',weeding:'Weeding',lamination:'Lamination',application:'Application',installation:'Installation',dtf:'DTF or heat transfer',specialty:'Wrap or specialty project'},graphic_request:{writing:'Writing or editing',design:'Graphic or web design',photography:'Photography',illustration:'Illustration'},event_order:{event_setup:'Setup / installation',event_branding:'Event graphics / branding',event_staffing:'Event staffing',event_breakdown:'Breakdown',event_delivery:'Delivery / transport'}};
const provided={copy:'Text/copy',artwork:'Graphic elements',photography:'Photography',samples:'Materials or references'};
const errors={LIVE_INTAKE_DISABLED:'Live Work Orders are not enabled. Use the TEST queue with fictional information.',PRIVATE_STORAGE_REQUIRED:'The request file store is not available. Ask your administrator before uploading.',INVALID_ATTACHMENT_CONTENT:'This file does not match a supported format. Re-export it or use a permissioned link.',FILE_INTEGRITY_FAILED:'The saved file could not be verified. Retry the same attachment.',LIVE_JOB_REQUIRED:'Choose an existing LIVE job, not a TEST job.',CLIENT_MATCH_UNVERIFIED:'The live job’s customer could not be matched to a unique customer record. Ask the office to verify the client before linking.',EVENT_DETAILS_REQUIRED:'Enter the event location, date and start time before submitting.',EVENT_TEAMS_REQUIRED:'Record dispatch and breakdown leads and a packing list before accepting the event.',INVALID_ATTACHMENT:'Use a supported document or image, or a valid HTTPS link.',ATTACHMENT_TOO_LARGE:'Choose a non-empty supported file up to 5 MiB.',ATTACHMENT_LIMIT:'The request already has 12 attachments or links.',ATTACHMENT_EXISTS:'This attachment may have saved already. Reopen the request to check.',INTAKE_INCOMPLETE:'Enter the client or internal project, description, requested due date and at least one service before submitting.',ACCESS_DENIED:'Your account does not have access to this action.',NOT_FOUND:'This request is unavailable to your account.',VERSION_CONFLICT:'This request changed. Reopen it to review the latest version; copy your current entries first.',INVALID_REQUEST:'Check the form values and try again.',REQUEST_CLOSED:'This request is closed.',STAFF_NOT_AVAILABLE:'Check the lead and teammates. Select active accounts with job access.',TEAM_LEAD_REQUIRED:'Choose a lead before assigning teammates.',INVALID_TEAM:'Each person can have only one role. Check your team selection.',TEST_JOB_REQUIRED:'Enter an existing TEST job number, not a LIVE job.',CLIENT_MISMATCH:'This job belongs to a different client. Check the job and the client field.',JOB_LINK_LOCKED:'This request already has a job link. Ask an administrator to review it.',INVALID_TRANSITION:'This action is not available in the current status.',REASON_REQUIRED:'Enter a short note of at least three characters.'};
let me,queue,current,busy=false,dirty=false,filter='',pendingAttachments=[];
function say(s,error=false){
 for(const el of [$('status'),$('request-feedback')])if(el){el.textContent=s;el.classList.toggle('error',error);}
}
async function api(url,body){
 let response;
 try {response=await fetch(url.startsWith('/api/jobs/requests')?modeURL(url):url,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'});}
 catch {throw Error('Could not confirm the request. Reopen the queue before retrying.');}
 if(response.status===401){$('workspace').hidden=true;$('detail').replaceChildren();throw Error('Sign in to Business Manager to continue.');}
 let r;try{r=await response.json();}catch{throw Error('Unexpected response. The last operation was not confirmed.');}
 if(!response.ok||r.error)throw Error(errors[r.error]||'The request could not be confirmed. Check the queue before retrying.');
 return r;
}
async function run(f){if(busy)return;busy=true;try{await f();}catch(e){say(e.message,true);}finally{busy=false;}}
function button(label,fn,primary=false){const b=n('button',label,primary?'primary':undefined);b.type='button';b.onclick=()=>run(fn);return b;}
function time(iso){return new Intl.DateTimeFormat('en-US',{timeZone:'America/Nassau',dateStyle:'medium',timeStyle:'short'}).format(new Date(iso));}
function staff(id){return (queue.staff||[]).find(s=>s.id===id)?.label||(id===me.user_id?(me.full_name||me.email||'You'):id?'Assigned staff':'Unassigned');}
function teamNames(r){
 const names=[];let others=0;
 for(const id of (r.teammates||[])){
  if(id===me.user_id)names.push(staff(id)+(staff(id)==='You'?'':' (you)'));
  else if((queue.staff||[]).some(s=>s.id===id))names.push(staff(id));
  else others++;
 }
 if(others)names.push(others+(others===1?' teammate':' teammates'));
 return names.join(', ');
}
function teamPicker(r,selection,submitting){
 const box=n('div',undefined,'team-picker'),lead=n('select');
 lead.id=submitting?'submit-owner':'route-owner';
 const label=n('label',submitting?'Assign to · Lead (optional)':'Assign to · Lead');
 if(!submitting)lead.setAttribute('aria-label','Assign request owner');
 const people=queue.staff||[];
 const choice=selection||r;
 const blank=n('option',r.assignee||!submitting?'Choose a lead':'Leave unassigned');
 blank.value='';lead.append(blank);
 for(const person of people){const o=n('option',person.label);o.value=person.id;lead.append(o);}
 lead.value=choice.assignee||'';
 label.append(lead);box.append(label);
 const group=n('fieldset'),options=n('div',undefined,'row compact');
 group.append(n('legend','Teammates (optional)'),options);
 const roster=[...people];
 for(const id of choice.teammates||[])if(!people.some(p=>p.id===id))roster.push({id,label:'Unavailable teammate · untick to remove',inactive:true});
 for(const person of roster){
  const item=n('label',undefined,'choice'),input=n('input');
  input.type='checkbox';input.name='teammates';input.value=person.id;
  input.checked=(choice.teammates||[]).includes(person.id);
  if(person.inactive)input.dataset.inactive='true';
  item.append(input,document.createTextNode(person.label));options.append(item);
 }
 const markLead=()=>{
  for(const input of options.querySelectorAll('input')){
   const isLead=input.value===lead.value;
   if(isLead)input.checked=false;
   input.disabled=isLead;input.parentElement.hidden=isLead;
  }
  group.hidden=!options.querySelector('input:enabled');
 };
 lead.onchange=markLead;markLead();
 box.append(group,n('p','Everyone selected sees the submitted request in My Work. The lead or an authorised editor can accept and complete it.','muted'));
 return box;
}
function readTeam(validate,required=false){
 const lead=$('submit-owner')||$('route-owner');
 if(!lead)return {};
 const checks=[...lead.closest('.team-picker').querySelectorAll('input:checked')];
 const teammates=checks.map(x=>x.value);
 if(validate){
  if(!lead.value&&(required||teammates.length||current.data.assignee)){
   say(teammates.length?errors.TEAM_LEAD_REQUIRED:'Choose an active lead for this request.',true);lead.focus();return null;
  }
  if(checks.some(x=>x.dataset.inactive)){say(errors.STAFF_NOT_AVAILABLE,true);return null;}
  if(teammates.includes(lead.value)||new Set(teammates).size!==teammates.length){say(errors.INVALID_TEAM,true);return null;}
 }
 return validate&&!lead.value?{}:{assignee:lead.value,teammates};
}
function leave(){return !(dirty||pendingAttachments.length)||window.confirm('Discard unsaved request changes and any pending attachments?');}
function detailLink(job){const a=n('a','Open '+job.number);a.href='/jobs?id='+encodeURIComponent(job.id)+'&mode='+mode;return a;}
function drawQueue(){
 const root=$('queue'),entry=$('create');root.replaceChildren();entry.replaceChildren();if(queue.own_create)entry.append(button('New production work order',()=>start('work_order'),true),button('New event work order',()=>start('event_order'),true));if(queue.graphic_create)entry.append(button('New graphic request',()=>start('graphic_request'),true));
 const filters=n('label','Filter by type or status');const select=n('select');
 for(const [id,t] of [['','All visible requests'],...Object.entries(names),...Object.entries(states)]){const o=n('option',t);o.value=id;select.append(o);}
 select.value=filter;select.onchange=()=>{filter=select.value;drawQueue();$('queue').querySelector('select').focus();};filters.append(select);root.append(filters);
 const list=queue.data.filter(x=>!filter||x.kind===filter||x.status===filter);
 if(!list.length)root.append(n('p','No requests match this view.','muted'));
 for(const x of list){const tile=n('div',undefined,'row spread tile');const text=n('div');
  text.append(n('strong',names[x.kind]+' '+x.serial+' · '+x.title),n('div',x.client+' · '+states[x.status]+(x.assignee?' · Owner: '+staff(x.assignee):'')+(x.teammates?.length?' · Team: '+teamNames(x):'')+' · '+x.priority+(x.due_date?' · requested '+x.due_date:''),'muted'));
  tile.append(text,button('Open '+names[x.kind].toLowerCase()+' '+x.serial,async()=>{if(!leave())return;await open(x.id);}));root.append(tile);}
}
function newDetails(){return {title:'',client:'',contact:'',phone:'',email:'',department:'',priority:'normal',due_date:'',description:'',purpose:'',audience:'',materials:'',existing_input:'unknown',provided:[],services:[],reviewers:'',final_approver:'',notes:'',file_reference:'',finish_specs:'',budget:'',checklist:'',event_location:'',event_date:'',event_start:'',event_end:'',dispatch_lead:'',breakdown_lead:''};}
function start(kind,source=null){if(!leave())return;dirty=false;pendingAttachments=[];const details=newDetails();
 if(source)for(const k of ['client','contact','phone','email','department','priority','due_date','purpose','audience','reviewers','final_approver'])details[k]=source.details[k];
 current={data:{id:crypto.randomUUID(),version:0,kind,status:'draft',requester:me.user_id,source_request_id:source?.id,details},history:[]};render(true);
}
async function refresh(){queue=await api('/api/jobs/requests');drawQueue();}
async function open(id){current=await api('/api/jobs/requests/'+encodeURIComponent(id));dirty=false;pendingAttachments=[];render(true);}
async function saveAction(op,more={}){
 const r=current.data;current=await api('/api/jobs/requests',{op,id:r.id,version:r.version,...more});dirty=false;
 render(false);
 say('Saved. '+states[current.data.status]+'.');
 await refreshAfterSave();
}
async function refreshAfterSave(){
 try{await refresh();}catch{say('The request saved. Reload the page to refresh the queue.',true);}
}
function formData(f){
 const values=new FormData(f),data=newDetails();
 for(const k of Object.keys(data))data[k]=Array.isArray(data[k])?values.getAll(k):String(values.get(k)||'').trim();
 return data;
}
function missingFields(kind,d){
 const fields=[['title','Request title'],['client','Client or internal project name'],['due_date','Date needed']];
 if(kind==='event_order')fields.push(['event_location','Event venue and address'],['event_date','Event date'],['event_start','Start time']);
 fields.push(['description','Request description'],['services','At least one service']);
 return fields.filter(([key])=>!d[key].length);
}
function updateHint(){
 const hint=$('submit-hint');
 if(!hint)return;
 const missing=missingFields(current.data.kind,formData($('intake-form')));
 hint.classList.toggle('error',!!missing.length);
 hint.textContent=missing.length?'Needed to submit: '+missing.map(x=>x[1]).join(', ')+'.':'Submit request saves your changes and sends the request to the queue.';
}
function clearWarning(f){
 const field=f.querySelector('[aria-describedby="field-warning"]');
 if(field){field.removeAttribute('aria-invalid');field.removeAttribute('aria-describedby');}
 $('field-warning')?.remove();
}
function warnField(f,key,message){
 clearWarning(f);
 const el=f.querySelector('[name="'+key+'"]');
 say(message,true);
 const note=n('small',key==='services'?'Choose at least one service to submit.':key==='budget'?message:key==='title'?'Enter a request title.':'Complete this field to submit.','error');
 note.id='field-warning';(el.closest('fieldset')||el.closest('label')).append(note);
 el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',note.id);
 el.focus();el.scrollIntoView?.({block:'center'});
}
function looseAttachment(){
 return [...document.querySelectorAll('#request-attachments input')].find(el=>el.type==='file'?el.files.length:el.value.trim());
}
async function storeForm(submit){
 const r=current.data,f=$('intake-form'),data=formData(f);
 const missing=missingFields(r.kind,data);
 if(missing.length&&(submit||!data.title)){
  warnField(f,missing[0][0],'Please complete: '+missing.map(x=>x[1]).join(', ')+'.');return;
 }
 if(data.budget&&!/^[0-9]{1,8}(\.[0-9]{1,2})?$/.test(data.budget)){
  warnField(f,'budget','Enter a budget in numbers, for example 125.00, or leave it blank.');return;
 }
 if(!f.reportValidity()){say('Check the highlighted field before continuing.',true);return;}
 if(!r.version&&r.queueTypedLink&&!r.queueTypedLink())return;
 const loose=r.version&&looseAttachment();
 if(loose){say('Attach or clear the selected files and links before continuing.',true);loose.focus();return;}
 const team=readTeam(submit);if(!team)return;
 const changed=!r.version||dirty||Object.keys(data).some(k=>JSON.stringify(data[k])!==JSON.stringify(r.details[k]));
 const controls=[...$('detail').querySelectorAll('button:enabled,input:enabled,textarea:enabled,select:enabled')];
 for(const el of controls)el.disabled=true;
 let saved=false;
 try{
  if(!submit||changed){
   say('Saving draft…');
   current=await api('/api/jobs/requests',{op:'save',id:r.id,version:r.version,kind:r.kind,details:data,
    ...(!r.version&&r.source_request_id?{source_request_id:r.source_request_id}:{})});
   dirty=false;saved=true;
  }
  if(pendingAttachments.length){
   say('Saving attachments…');await flushPending(r.id);
  }
  if(submit&&!pendingAttachments.length){
   say('Submitting request…');
   current=await api('/api/jobs/requests',{op:'submit',id:r.id,version:current.data.version,...team});
   dirty=false;render(true);
   say('Submitted. '+(current.data.assignee?'Assigned to '+staff(current.data.assignee)+'.':'Unassigned.'));
  }else{
   render(false,team);
   if(pendingAttachments.length)say('Draft saved. Retry or remove pending attachments before submitting.',true);
   else say('Draft saved.'+(team.assignee||team.teammates?.length?' Selections stay on this page. Submit to assign the team.':''));
  }
  await refreshAfterSave();
 }catch(e){
  if(!saved)throw e;
  render(false,team);
  say('Draft saved. Submission was not confirmed. '+e.message,true);
  await refreshAfterSave();
 }finally{
  for(const el of controls)el.disabled=false;
 }
}
function showHandoff(container,r,editor,selection){
 const panel=n('section');panel.id='handoff';
 if(editor){
  panel.append(teamPicker(r,selection,true),n('p','Reviewers and the final approver are for reference only.','muted'));
 }else panel.append(n('p','An authorised editor can assign a lead and teammates after submission. Reviewers and the final approver are for reference only.','muted'));
 const hint=n('p',undefined,'muted');hint.id='submit-hint';
 const send=button('Submit request',()=>storeForm(true),true);send.setAttribute('aria-describedby','submit-hint request-feedback');
 panel.append(hint,send);container.append(panel);updateHint();
}
function field(form,config,key,label,opts={}){
 const wrap=n('label',label,opts.wide?'wide':undefined);let f;
 if(opts.select){f=n('select');for(const [v,t] of Object.entries(opts.select)){const o=n('option',t);o.value=v;f.append(o);}}
 else {f=n(opts.multi?'textarea':'input');if(!opts.multi)f.type=opts.type||'text';f.maxLength=opts.max||(opts.multi?3000:300);if(opts.rows)f.rows=opts.rows;}
 f.name=key;f.value=config[key];f.required=!!opts.required;wrap.append(f);form.append(wrap);
}
function checks(form,key,title,choices,list){
 const fs=n('fieldset');fs.className='wide';fs.append(n('legend',title));const row=n('div',undefined,'row compact');
 for(const [id,t] of Object.entries(choices)){const label=n('label',undefined,'choice'),box=n('input');box.name=key;box.value=id;box.type='checkbox';box.checked=list.includes(id);label.append(box,document.createTextNode(t));row.append(label);}fs.append(row);form.append(fs);
}
function safeLink(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u.href:null;}catch{return null;}}
function attachmentsPath(id){return '/api/jobs/requests/'+encodeURIComponent(id)+'/attachments';}
const fileExtensions=/\.(pdf|docx|xlsx|csv|txt|png|jpe?g|webp|gif|tiff?|mp4|mov|mp3|wav)$/i;
const acceptedFiles='.pdf,.docx,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp,.gif,.tif,.tiff,.mp4,.mov,.mp3,.wav';
function queueFileBatch(files,savedCount=0){
 let added=0,skipped=0;
 for(const f of files){
  if(savedCount+pendingAttachments.length>=12||!f.size||f.size>5242880||f.name.length>160||!fileExtensions.test(f.name)||/[\u0000-\u001f/\\]/.test(f.name)){skipped++;continue;}
  if(pendingAttachments.some(x=>x.kind==='file'&&x.name===f.name&&x.file.size===f.size&&x.file.lastModified===f.lastModified)){skipped++;continue;}
  pendingAttachments.push({id:crypto.randomUUID(),kind:'file',name:f.name,file:f});added++;
 }
 return {added,skipped};
}
function batchNote(skipped){return skipped?' '+skipped+' skipped (duplicate, unsupported, too large, or above the 12-item limit).':'';}

function readFileBase64(file){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>{const value=String(reader.result||''),split=value.indexOf(',');if(split<0){reject(Error('Could not read the selected file.'));return;}resolve(value.slice(split+1));};
  reader.onerror=()=>reject(Error('Could not read the selected file.'));
  reader.onabort=()=>reject(Error('File reading was interrupted.'));
  reader.readAsDataURL(file);
 });
}
async function flushPending(id){
 const path=attachmentsPath(id);
 for(const a of pendingAttachments.slice()){
  try{
   if(a.kind==='file')await api(path,{attachment_id:a.id,name:a.name,content:await readFileBase64(a.file)});
   else await api(path,{attachment_id:a.id,name:a.name,url:a.url});
   pendingAttachments=pendingAttachments.filter(x=>x.id!==a.id);
  }catch(error){
   a.error=error.message;
   try{const saved=await api(path);if(saved.items.some(x=>x.id===a.id))pendingAttachments=pendingAttachments.filter(x=>x.id!==a.id);}catch{}
  }
 }
}
function pendingList(box){
 box.replaceChildren();
 if(!pendingAttachments.length)return;
 const ol=n('ul',undefined,'attachments');
 for(const a of pendingAttachments){
  const li=n('li',a.name+' (pending)'+(a.error?' · '+a.error:''));
  const b=n('button','Remove');b.type='button';b.onclick=()=>{if(busy)return;pendingAttachments=pendingAttachments.filter(x=>x.id!==a.id);pendingList(box);};
  li.append(' ',b);ol.append(li);
 }
 box.append(ol);
}
function renderNewAttachments(r,box){
 box.append(n('h3','Documents and links'),n('p','Add files and links now. Nothing uploads until you save the draft or submit the request.','muted'));
 const queued=n('div');pendingList(queued);box.append(queued);
 const file=n('input');file.type='file';file.multiple=true;file.accept=acceptedFiles;file.setAttribute('aria-label','Files to attach');
 file.onchange=()=>{
  const {added,skipped}=queueFileBatch(file.files);if(added)dirty=true;
  file.value='';pendingList(queued);
  if(added||skipped)say(added+' selected for draft.'+batchNote(skipped),!added&&!!skipped);
 };
 const label=n('input');label.placeholder='Link label';label.maxLength=160;label.setAttribute('aria-label','Link label');
 const url=n('input');url.type='url';url.placeholder='https://…';url.maxLength=1000;url.setAttribute('aria-label','HTTPS link');
 const addLink=()=>{
  if(!label.value.trim()&&!url.value.trim())return true;
  if(pendingAttachments.length>=12){say(errors.ATTACHMENT_LIMIT,true);return false;}
  const target=safeLink(url.value.trim());
  if(!label.value.trim()||!target||target.length>1000){say('Enter a link label and a valid HTTPS address, or clear both fields.',true);return false;}
  pendingAttachments.push({id:crypto.randomUUID(),kind:'link',name:label.value.trim(),url:target});dirty=true;
  label.value='';url.value='';pendingList(queued);return true;
 };
 label.oninput=url.oninput=()=>{dirty=true;};
 box.append(file,label,url,button('Attach link',async()=>{addLink();}),n('p','Select several images, documents or short clips. Up to 5 MiB per file and 12 files or links. Use permissioned links for bigger media.','muted'));
 r.queueTypedLink=addLink;
}
async function renderAssets(r,box){
 const path='/api/jobs/requests/'+encodeURIComponent(r.id)+'/attachments';
 const assets=await api(path);
 if(current?.data?.id!==r.id||!box.isConnected)return;
 current.assets=assets.items;
 box.replaceChildren(n('h3','Documents and links'));
 const ul=n('ul',undefined,'attachments');
 for(const item of assets.items){const li=n('li'),href=item.kind==='link'?safeLink(item.url):modeURL(path+'/'+encodeURIComponent(item.id));
  if(href){const a=n('a',item.name);a.href=href;if(item.kind==='link'){a.target='_blank';a.rel='noopener noreferrer';}li.append(a);}else li.textContent=item.name;
  ul.append(li);
 }
 if(assets.items.length)box.append(ul);else box.append(n('p','No documents or links yet.','muted'));
 if(!assets.can_add)return;
 if(pendingAttachments.length){const queued=n('div');pendingList(queued);box.append(queued,button('Retry pending attachments',async()=>{
  await flushPending(r.id);await renderAssets(r,box);
  if(pendingAttachments.length)say('Some attachments are still pending. Review the note beside each one.',true);
  else say('All pending attachments saved.');
 }));}
 const form=n('div',undefined,'row compact');
 const file=n('input');file.type='file';file.multiple=true;file.accept=acceptedFiles;file.setAttribute('aria-label','Files to attach');
 const upload=button('Attach selected files',async()=>{
  if(!file.files.length){say('Select one or more files first.',true);return;}
  const {added,skipped}=queueFileBatch(file.files,assets.items.length);
  if(!added){say('No files added.'+batchNote(skipped),true);return;}
  file.value='';await flushPending(r.id);await renderAssets(r,box);
  if(pendingAttachments.length)say('Some files are still pending. Retry those files only.'+batchNote(skipped),true);
  else say(added+' file'+(added===1?'':'s')+' attached.'+batchNote(skipped));
 });
 const label=n('input');label.placeholder='Link label';label.maxLength=160;label.setAttribute('aria-label','Link label');
 const url=n('input');url.type='url';url.placeholder='https://…';url.maxLength=1000;url.setAttribute('aria-label','HTTPS link');
 const add=button('Attach link',async()=>{const u=safeLink(url.value.trim());if(!label.value.trim()||!u){say(errors.INVALID_ATTACHMENT,true);return;}
  await api(path,{attachment_id:crypto.randomUUID(),name:label.value.trim(),url:u});await renderAssets(r,box);say('Link attached.');
 });
 form.append(file,upload,label,url,add);box.append(form,n('p',(isLive?'':'Use fictional files only in TEST. ')+'Select multiple images, documents or short audio/video files. Up to 5 MiB per file and 12 files or links per request. Links keep their original sharing permissions.','muted'));
}
function printRecord(){
 if(dirty||pendingAttachments.length){say('Save the request and any pending attachments before printing so the checklist matches the saved record.',true);return;}
 const r=current.data;if(!r.serial)return;
 const d=r.details,dest=$('print-sheet');dest.replaceChildren(n('h1','CUSTOM U | '+names[r.kind]),n('p',''+mode.toUpperCase()+' • Request '+r.serial+' • '+states[r.status]),n('h2',d.title));
 function line(label,value){if(!value)return;const p=n('p');p.append(n('strong',label+': '),document.createTextNode(value));dest.append(p);}
 line('Client / project',d.client);line('Date needed',d.due_date);line('Owner',staff(r.assignee));line('Teammates',teamNames(r));if(current.job)line('Job',current.job.number);
 if(r.kind==='event_order'){
  dest.append(n('h2','Event and crew'));
  line('Venue',d.event_location);line('Event schedule (Nassau time)',[d.event_date,d.event_start,d.event_end?'to '+d.event_end:''].filter(Boolean).join(' '));line('Dispatch lead',d.dispatch_lead);line('Breakdown lead',d.breakdown_lead);
 }
 dest.append(n('h2','Scope and handoff'));
 line('Services',d.services.map(x=>types[r.kind][x]).filter(Boolean).join(', '));
 line('Description',d.description);line('Purpose',d.purpose);line('Audience',d.audience);
 line('Provided',d.provided.map(x=>provided[x]).filter(Boolean).join(', '));
 line('Materials',d.materials);line('Specifications',d.finish_specs);line('File or sample reference',d.file_reference);
 line('Reviewers',d.reviewers);line('Final approver',d.final_approver);line('Notes',d.notes);
 if(r.kind!=='graphic_request'){
  dest.append(n('h2','Packing checklist'));
  const table=n('table',undefined,'packing'),heading=n('thead'),top=n('tr'),body=n('tbody');
  for(const label of ['Tools or materials','Packed','Returned'])top.append(n('th',label));heading.append(top);table.append(heading);
  const items=(d.checklist||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  for(const item of items.length?items:['','', '']){const tr=n('tr');tr.append(n('td',item||'____________________________'));for(let i=0;i<2;i++){const td=n('td');td.append(n('span',undefined,'tick'));tr.append(td);}body.append(tr);}
  table.append(body);dest.append(table);
  line('Checked by','___________________   Date: _______________');
 }
 if(current.assets?.length){dest.append(n('h2','References'));for(const a of current.assets)line(a.kind==='file'?'Document':'Link label',a.name);}
 window.print();
}
function render(scroll,selection=null){
 const container=$('detail'),r=current.data,d=r.details,owner=r.requester===me.user_id,assigned=r.assignee===me.user_id,editor=queue.editor===true,admin=me.role==='admin',editable=(owner||admin)&&['draft','needs_info'].includes(r.status);
 container.hidden=false;container.replaceChildren();
 const head=n('header',undefined,'row spread');head.append(n('h2',names[r.kind]+(r.serial?' '+r.serial:' · New')),n('span',states[r.status],'pill'));container.append(head);
 if(r.serial)container.append(n('p','Owner: '+staff(r.assignee)+(r.created_at?' · Entered '+time(r.created_at)+' Nassau time':'')+(r.completed_at?' · Request completed '+time(r.completed_at)+' Nassau time':''),'muted'));
 if(r.teammates?.length)container.append(n('p','Teammates: '+teamNames(r),'team-list'));
 if(!editor&&r.teammates?.includes(me.user_id))container.append(n('p','You are a teammate. The lead or an authorised editor can accept and complete this request.','muted'));
 if(current.job){const p=n('p','Linked '+mode.toUpperCase()+' job: ');p.append(detailLink(current.job));container.append(p);}
 if(editable){
  const f=n('form',undefined,'grid');f.id='intake-form';
  field(f,d,'title','Request title',{required:true});field(f,d,'client','Client or internal project name');
  field(f,d,'contact','Client/request contact');field(f,d,'department','Department or receiving team');
  field(f,d,'phone','Phone',{type:'tel'});field(f,d,'email','Email',{type:'email'});
  field(f,d,'priority','Priority',{select:{normal:'Normal',high:'High',urgent:'Urgent'}});field(f,d,'due_date','Date needed (Nassau)');
  f.elements.due_date.type='date';
  if(r.kind==='event_order'){
   field(f,d,'event_location','Event venue and address',{wide:true});
   field(f,d,'event_date','Event date (Nassau)',{type:'date'});
   field(f,d,'event_start','Start time (Nassau)',{type:'time'});
   field(f,d,'event_end','End time (Nassau, if known)',{type:'time'});
   field(f,d,'dispatch_lead','Dispatch lead');field(f,d,'breakdown_lead','Breakdown lead');
  }
  field(f,d,'description','Request description',{multi:true,wide:true});field(f,d,'purpose','Purpose of piece');field(f,d,'audience','Target audience');
  checks(f,'services','Service required',types[r.kind],d.services);checks(f,'provided','Supplied by requesting party',provided,d.provided);
  field(f,d,'existing_input',r.kind==='work_order'?'Existing artwork available?':'Existing photography available?',{select:{unknown:'Not yet known',yes:'Yes',no:'No'}});
  field(f,d,'file_reference','Artwork/sample reference (optional)');
  field(f,d,'materials',r.kind==='work_order'?'Client-supplied materials or artwork details':'References or supplied materials',{multi:true,wide:true});
  field(f,d,'finish_specs',r.kind==='work_order'?'Quantity, size, stock, finish and handoff':r.kind==='event_order'?'Setup, access and breakdown instructions':'Expected outputs, sizes and formats',{multi:true,wide:true});
  if(r.kind!=='graphic_request')field(f,d,'checklist',r.kind==='event_order'?'Tools and materials to pack (one item per line, include quantity)':'Tools and materials for install or handoff (one item per line)',{multi:true,wide:true,max:6000,rows:10});
  if(r.kind==='graphic_request')field(f,d,'budget','Budget in BSD (optional)');
  field(f,d,'reviewers','Reviewers (names)');field(f,d,'final_approver','Final approver (name)');
  field(f,d,'notes','Additional notes',{multi:true,wide:true});
  const b=n('button','Save draft','primary');b.type='submit';f.append(b);
  f.oninput=()=>{dirty=true;clearWarning(f);updateHint();if($('request-feedback')?.classList.contains('error'))say('');};
  f.onsubmit=e=>{e.preventDefault();run(()=>storeForm(false));};
  container.append(f,n('p','Save a draft at any time with a request title. You can complete the remaining fields later.','muted'));
 }else{
  const body=n('div',undefined,'grid');
  const ds={title:'Title',client:'Client/project',contact:'Contact',department:'Routing department',phone:'Phone',email:'Email',priority:'Priority',due_date:'Date needed',description:'Description',purpose:'Purpose',audience:'Audience',existing_input:'Existing art/photography',file_reference:'File/sample reference',event_location:'Event venue',event_date:'Event date (Nassau)',event_start:'Start (Nassau)',event_end:'End (Nassau)',dispatch_lead:'Dispatch lead',breakdown_lead:'Breakdown lead',checklist:'Tools and materials',materials:'Materials supplied',finish_specs:'Requested specs',budget:'Budget (BSD)',reviewers:'Reviewers',final_approver:'Final approver',notes:'Notes',services:'Services',provided:'Items supplied'};
  for(const [k,t] of Object.entries(ds)){let v=d[k];if(Array.isArray(v))v=v.map(i=>(k==='provided'?provided:types[r.kind])[i]||i).join(', ');if(v){const x=n('section');x.append(n('strong',t),n('div',v,'pre'));body.append(x);}}container.append(body);
 }
 if(!r.version&&editable){const box=n('section');box.id='request-attachments';container.append(box);renderNewAttachments(r,box);}
 if(r.version){
  const row=n('div',undefined,'row compact');
  if(r.source_request_id)row.append(button('Open source request',async()=>{if(leave())await open(r.source_request_id);}));
  for(const other of Object.keys(names))if(other!==r.kind&&r.status!=='cancelled'&&(other==='graphic_request'?queue.graphic_create:queue.own_create))row.append(button('Start linked '+names[other].toLowerCase(),()=>start(other,r)));
  row.append(button('Print '+(r.kind==='graphic_request'?'request':'checklist'),async()=>printRecord()));
  container.append(row);
  const attachments=n('section');attachments.id='request-attachments';attachments.append(n('p','Loading attachments…','muted'));container.append(attachments);
  renderAssets(r,attachments).catch(()=>{attachments.replaceChildren(n('p','Attachments couldn’t be loaded. Reopen the request to try again.','muted'));});
  if(admin&&r.status==='completed'){
   const group=n('div',undefined,'row compact');const note=n('input');note.placeholder='Reason to reopen';note.setAttribute('aria-label','Reason to reopen');note.maxLength=500;
   group.append(note,button('Reopen completed request',async()=>{
    if(note.value.trim().length<3){say('Enter a brief reason before reopening.',true);return;}
    await saveAction('reopen',{reason:note.value.trim()});
   }));container.append(group);
  }
 }
 if(editable)showHandoff(container,r,editor,selection);
 const feedback=n('div');feedback.id='request-feedback';feedback.setAttribute('role','status');container.append(feedback);
 if(r.version&& !['completed','cancelled'].includes(r.status)){
  const controls=n('div',undefined,'row compact');controls.id='request-actions';
  const safe=(op,data)=>async()=>{if(dirty||pendingAttachments.length){say('Save your changes and clear any pending attachments before using a request action.',true);return;}await saveAction(op,data);};
  if(editor&&['submitted','needs_info','accepted'].includes(r.status)){
   if(!editable)controls.append(teamPicker(r,null,false));
   controls.append(button('Assign owner',async()=>{
    const team=readTeam(true,true);
    if(team)await safe('route',team)();
   },true),n('span','Saves the lead and all selected teammates.','muted'));
   if(!current.job){const input=n('input');input.placeholder='Existing '+mode.toUpperCase()+' job number';input.setAttribute('aria-label',input.placeholder);controls.append(input,button('Link '+mode.toUpperCase()+' job',async()=>await safe('link_job',{job_number:input.value.trim()})()));}
  }
  const actions=[];
  if((editor||assigned)&&r.status==='submitted'&&r.assignee)controls.append(button('Accept request',safe('accept',{reason:''})));
  if((editor||assigned)&&['submitted','accepted'].includes(r.status))actions.push(['needs_info','Request more information']);
  if((editor||assigned)&&r.status==='accepted')actions.push(['complete','Mark request complete']);
  if(admin||owner&&['draft','submitted','needs_info'].includes(r.status)||editor&&['submitted','needs_info','accepted'].includes(r.status))actions.push(['cancel','Cancel request']);
  container.append(controls);
  if(actions.length){const form=n('div',undefined,'row compact');const note=n('input');note.placeholder='Action note or handoff';note.setAttribute('aria-label','Action note or handoff');note.maxLength=500;form.append(note);
   for(const [op,label] of actions)form.append(button(label,async()=>{if(note.value.trim().length<3){say('Add a short reason or handoff note first.',true);return;}await safe(op,{reason:note.value.trim()})();}));container.append(form);}
 }
 if(current.history.length){const hist=n('details');hist.append(n('summary','Request history'));const ol=n('ol',undefined,'history');for(const h of current.history){ol.append(n('li',time(h.at)+' Nassau · '+h.action.replaceAll('_',' ')+' · '+states[h.status]+(h.note?' · '+(h.action==='route'?h.note.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi,staff):h.note):'')));}hist.append(ol);container.append(hist);}
 if(scroll)container.scrollIntoView?.({block:'start',behavior:'smooth'});
}
window.addEventListener('beforeunload',e=>{if(dirty||pendingAttachments.length){e.preventDefault();e.returnValue='';}});
function modeNav(){
 $('back-to-production').href=modeURL('/jobs');
 const nav=$('intake-mode'),notice=$('intake-notice');nav.replaceChildren();
 for(const [m,label] of [['test','Practice requests (TEST)'],['live','Work requests (LIVE)']]){
  if(m==='live'&&!queue?.live_available&&!isLive)continue;
  const a=n('a',label);a.href='/jobs/requests?mode='+m;if(m===mode)a.setAttribute('aria-current','page');nav.append(a);
 }
 if(isLive){notice.replaceChildren(n('strong','LIVE work requests. '),document.createTextNode('This queue is for real work. Linking a request does not change an existing job, proof, billing or notifications.'));}
}
run(async()=>{modeNav();const s=await api('/api/session');me=s.me;if(!me)throw Error('Sign in to Business Manager to continue.');$('identity').textContent=me.full_name||me.email||'';await refresh();
 if(!params.has('mode')&&queue.live_available&&location.hostname==='manager.custom-u.com'){location.replace('/jobs/requests?mode=live');return;}
 modeNav();$('workspace').hidden=false;say(mode.toUpperCase()+' intake is ready.');
 const id=params.get('id');
 if(id&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))await open(id);
});
})();
