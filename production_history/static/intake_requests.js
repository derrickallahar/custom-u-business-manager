(()=>{'use strict';
const $=id=>document.getElementById(id);
const n=(tag,txt,cls)=>{const el=document.createElement(tag);if(txt!==undefined)el.textContent=txt;if(cls)el.className=cls;return el;};
const names={work_order:'Work order',graphic_request:'Graphic request'};
const states={draft:'Draft',submitted:'Submitted',needs_info:'Needs information',accepted:'Accepted',completed:'Completed',cancelled:'Cancelled'};
const types={work_order:{printing:'Printing',weeding:'Weeding',lamination:'Lamination',application:'Application',installation:'Installation',dtf:'DTF or heat transfer',specialty:'Wrap or specialty project'},graphic_request:{writing:'Writing or editing',design:'Graphic or web design',photography:'Photography',illustration:'Illustration'}};
const provided={copy:'Text/copy',artwork:'Graphic elements',photography:'Photography',samples:'Materials or references'};
const errors={INTAKE_INCOMPLETE:'Enter the client or internal project, description, requested due date and at least one service before submitting.',ACCESS_DENIED:'Your account does not have access to this action.',NOT_FOUND:'This request is unavailable to your account.',VERSION_CONFLICT:'This request changed. Reopen it to review the latest version; copy your current entries first.',INVALID_REQUEST:'Check the form values and try again.',REQUEST_CLOSED:'This request is closed.',STAFF_NOT_AVAILABLE:'Select an active account.',TEST_JOB_REQUIRED:'Enter an existing TEST job number, not a LIVE job.',CLIENT_MISMATCH:'This job belongs to a different client. Check the job and the client field.',JOB_LINK_LOCKED:'This request already has a job link. Ask an administrator to review it.',INVALID_TRANSITION:'This action is not available in the current status.',REASON_REQUIRED:'Enter a short note of at least three characters.'};
let me,queue,current,busy=false,dirty=false,filter='';
function say(s,error=false){$('status').textContent=s;$('status').classList.toggle('error',error);}
async function api(url,body){
 let response;
 try {response=await fetch(url,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'});}
 catch {throw Error('Could not confirm the request. Reopen the queue before retrying.');}
 if(response.status===401){$('workspace').hidden=true;$('detail').replaceChildren();throw Error('Sign in to Business Manager to continue.');}
 let r;try{r=await response.json();}catch{throw Error('Unexpected response. The last operation was not confirmed.');}
 if(!response.ok||r.error)throw Error(errors[r.error]||'The test intake is not available. Check deployment with your administrator.');
 return r;
}
async function run(f){if(busy)return;busy=true;try{await f();}catch(e){say(e.message,true);}finally{busy=false;}}
function button(label,fn,primary=false){const b=n('button',label,primary?'primary':undefined);b.type='button';b.onclick=()=>run(fn);return b;}
function time(iso){return new Intl.DateTimeFormat('en-US',{timeZone:'America/Nassau',dateStyle:'medium',timeStyle:'short'}).format(new Date(iso));}
function staff(id){return queue.staff.find(s=>s.id===id)?.label||(id===me.user_id?(me.full_name||me.email):id?'Assigned staff':'Unassigned');}
function leave(){return !dirty||window.confirm('Discard unsaved request changes?');}
function detailLink(job){const a=n('a','Open '+job.number);a.href='/jobs?id='+encodeURIComponent(job.id)+'&mode=test';return a;}
function drawQueue(){
 const root=$('queue'),entry=$('create');root.replaceChildren();entry.replaceChildren();if(queue.own_create)entry.append(button('New work order',()=>start('work_order'),true));if(queue.graphic_create)entry.append(button('New graphic request',()=>start('graphic_request'),true));
 const filters=n('label','Filter by type or status');const select=n('select');
 for(const [id,t] of [['','All visible requests'],...Object.entries(names),...Object.entries(states)]){const o=n('option',t);o.value=id;select.append(o);}
 select.value=filter;select.onchange=()=>{filter=select.value;drawQueue();$('queue').querySelector('select').focus();};filters.append(select);root.append(filters);
 const list=queue.data.filter(x=>!filter||x.kind===filter||x.status===filter);
 if(!list.length)root.append(n('p','No requests match this view.','muted'));
 for(const x of list){const tile=n('div',undefined,'row spread tile');const text=n('div');
  text.append(n('strong',names[x.kind]+' '+x.serial+' · '+x.title),n('div',x.client+' · '+states[x.status]+' · '+x.priority+(x.due_date?' · requested '+x.due_date:''),'muted'));
  tile.append(text,button('Open '+names[x.kind].toLowerCase()+' '+x.serial,async()=>{if(!leave())return;await open(x.id);}));root.append(tile);}
}
function newDetails(){return {title:'',client:'',contact:'',phone:'',email:'',department:'',priority:'normal',due_date:'',description:'',purpose:'',audience:'',materials:'',existing_input:'unknown',provided:[],services:[],reviewers:'',final_approver:'',notes:'',file_reference:'',finish_specs:'',budget:''};}
function start(kind,source=null){if(!leave())return;dirty=false;const details=newDetails();
 if(source)for(const k of ['client','contact','phone','email','department','priority','due_date','purpose','audience','reviewers','final_approver'])details[k]=source.details[k];
 current={data:{id:crypto.randomUUID(),version:0,kind,status:'draft',requester:me.user_id,source_request_id:source?.id,details},history:[]};render(true);
}
async function refresh(){queue=await api('/api/jobs/requests');drawQueue();}
async function open(id){current=await api('/api/jobs/requests/'+encodeURIComponent(id));dirty=false;render(true);}
async function saveAction(op,more={}){
 const r=current.data;current=await api('/api/jobs/requests',{op,id:r.id,version:r.version,...more});dirty=false;
 render(false);say('Saved. '+states[current.data.status]+'.');
 try{await refresh();}catch{say('The request saved. Reload the page to refresh the queue.',true);}
}
function field(form,config,key,label,opts={}){
 const wrap=n('label',label,opts.wide?'wide':undefined);let f;
 if(opts.select){f=n('select');for(const [v,t] of Object.entries(opts.select)){const o=n('option',t);o.value=v;f.append(o);}}
 else {f=n(opts.multi?'textarea':'input');if(!opts.multi)f.type=opts.type||'text';f.maxLength=opts.multi?3000:300;}
 f.name=key;f.value=config[key];f.required=!!opts.required;wrap.append(f);form.append(wrap);
}
function checks(form,key,title,choices,list){
 const fs=n('fieldset');fs.className='wide';fs.append(n('legend',title));const row=n('div',undefined,'row compact');
 for(const [id,t] of Object.entries(choices)){const label=n('label',undefined,'choice'),box=n('input');box.name=key;box.value=id;box.type='checkbox';box.checked=list.includes(id);label.append(box,document.createTextNode(t));row.append(label);}fs.append(row);form.append(fs);
}
function render(scroll){
 const container=$('detail'),r=current.data,d=r.details,owner=r.requester===me.user_id,assigned=r.assignee===me.user_id,editor=queue.editor===true,admin=me.role==='admin',editable=(owner||admin)&&['draft','needs_info'].includes(r.status);
 container.hidden=false;container.replaceChildren();
 const head=n('header',undefined,'row spread');head.append(n('h2',names[r.kind]+(r.serial?' '+r.serial:' · New')),n('span',states[r.status],'pill'));container.append(head);
 if(r.serial)container.append(n('p','Owner: '+staff(r.assignee)+(r.created_at?' · Entered '+time(r.created_at)+' Nassau time':'')+(r.completed_at?' · Request completed '+time(r.completed_at)+' Nassau time':''),'muted'));
 if(current.job){const p=n('p','Linked TEST job: ');p.append(detailLink(current.job));container.append(p);}
 if(editable){
  const f=n('form',undefined,'grid');f.id='intake-form';
  field(f,d,'title','Request title',{required:true});field(f,d,'client','Client or internal project name');
  field(f,d,'contact','Client/request contact');field(f,d,'department','Department or receiving team');
  field(f,d,'phone','Phone',{type:'tel'});field(f,d,'email','Email',{type:'email'});
  field(f,d,'priority','Priority',{select:{normal:'Normal',high:'High',urgent:'Urgent'}});field(f,d,'due_date','Date needed (Nassau)');
  f.elements.due_date.type='date';
  field(f,d,'description','Request description',{multi:true,wide:true});field(f,d,'purpose','Purpose of piece');field(f,d,'audience','Target audience');
  checks(f,'services','Service required',types[r.kind],d.services);checks(f,'provided','Supplied by requesting party',provided,d.provided);
  field(f,d,'existing_input',r.kind==='work_order'?'Existing artwork available?':'Existing photography available?',{select:{unknown:'Not yet known',yes:'Yes',no:'No'}});
  field(f,d,'file_reference','Artwork/sample reference (no upload in this preview)');
  field(f,d,'materials',r.kind==='work_order'?'Client-supplied materials or artwork details':'References or supplied materials',{multi:true,wide:true});
  field(f,d,'finish_specs',r.kind==='work_order'?'Quantity, size, stock, finish and handoff':'Expected outputs, sizes and formats',{multi:true,wide:true});
  if(r.kind==='graphic_request')field(f,d,'budget','Budget in BSD (optional)');
  field(f,d,'reviewers','Reviewers (names)');field(f,d,'final_approver','Final approver (name)');
  field(f,d,'notes','Additional notes',{multi:true,wide:true});
  const b=n('button','Save draft','primary');b.type='submit';f.append(b);
  f.oninput=()=>{dirty=true;};f.onsubmit=e=>{e.preventDefault();if(!f.reportValidity())return;run(async()=>{const values=new FormData(f),data=newDetails();for(const k of Object.keys(data)) data[k]=Array.isArray(data[k])?values.getAll(k):String(values.get(k)||'').trim();await saveAction('save',{kind:r.kind,details:data,...(!r.version&&r.source_request_id?{source_request_id:r.source_request_id}:{})});});};
  container.append(f,n('p','The request may be saved before every detail is known. Add the client/project, date needed, description and a service before submitting.','muted'));
 }else{
  const body=n('div',undefined,'grid');
  const ds={title:'Title',client:'Client/project',contact:'Contact',department:'Routing department',phone:'Phone',email:'Email',priority:'Priority',due_date:'Date needed',description:'Description',purpose:'Purpose',audience:'Audience',existing_input:'Existing art/photography',file_reference:'File/sample reference',materials:'Materials supplied',finish_specs:'Requested specs',budget:'Budget (BSD)',reviewers:'Reviewers',final_approver:'Final approver',notes:'Notes',services:'Services',provided:'Items supplied'};
  for(const [k,t] of Object.entries(ds)){let v=d[k];if(Array.isArray(v))v=v.map(i=>(k==='provided'?provided:types[r.kind])[i]||i).join(', ');if(v){const x=n('section');x.append(n('strong',t),n('div',v,'pre'));body.append(x);}}container.append(body);
 }
 if(r.version){
  const other=r.kind==='work_order'?'graphic_request':'work_order';
  const row=n('div',undefined,'row compact');
  if(r.source_request_id)row.append(button('Open source request',async()=>{if(leave())await open(r.source_request_id);}));
  if(r.status!=='cancelled'&&(other==='work_order'?queue.own_create:queue.graphic_create))row.append(button('Start linked '+names[other].toLowerCase(),()=>start(other,r)));
  container.append(row);
 }
 if(r.version&& !['completed','cancelled'].includes(r.status)){
  const controls=n('div',undefined,'row compact');controls.id='request-actions';
  const safe=(op,data)=>async()=>{if(dirty){say('Save your changes before using a request action.',true);return;}await saveAction(op,data);};
  if((owner||admin)&&['draft','needs_info'].includes(r.status))controls.append(button('Submit request',safe('submit'),true));
  if(editor&&['submitted','needs_info','accepted'].includes(r.status)){
   const select=n('select');select.setAttribute('aria-label','Assign request owner');const blank=n('option','Choose owner');blank.value='';select.append(blank);
   for(const person of queue.staff){const o=n('option',person.label);o.value=person.id;select.append(o);}select.value=r.assignee||'';
   controls.append(select,button('Assign owner',async()=>{if(!select.value){say('Choose an active request owner.',true);return;}await safe('route',{assignee:select.value})();}));
   if(!current.job){const input=n('input');input.placeholder='Existing TEST job number';input.setAttribute('aria-label','Existing TEST job number');controls.append(input,button('Link TEST job',async()=>await safe('link_job',{job_number:input.value.trim()})()));}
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
 if(current.history.length){const hist=n('details');hist.append(n('summary','Request history'));const ol=n('ol',undefined,'history');for(const h of current.history){ol.append(n('li',time(h.at)+' Nassau · '+h.action.replaceAll('_',' ')+' · '+states[h.status]+(h.note?' · '+h.note:'')));}hist.append(ol);container.append(hist);}
 if(scroll)container.scrollIntoView?.({block:'start',behavior:'smooth'});
}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
run(async()=>{const s=await api('/api/session');me=s.me;if(!me)throw Error('Sign in to Business Manager to continue.');$('identity').textContent=me.full_name||me.email||'';await refresh();$('workspace').hidden=false;say('TEST intake is ready.');});
})();
