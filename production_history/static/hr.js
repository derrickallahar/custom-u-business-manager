(() => {
'use strict';
const $=id=>document.getElementById(id), el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
let state=null,session=null,busy=false,pending=null,epoch=0,lastSaved=null;
const mobile=()=>navigator.userAgentData?.mobile===true||/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const day=val=>{const p=new Intl.DateTimeFormat('en-US',{timeZone:'America/Nassau',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(val));const get=k=>p.find(x=>x.type===k).value;return `${get('year')}-${get('month')}-${get('day')}`;};
const dt=val=>val?new Intl.DateTimeFormat('en-US',{timeZone:'America/Nassau',dateStyle:'medium',timeStyle:'short'}).format(new Date(val)):'—';
const local=val=>{const p=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Nassau',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(val));return day(val)+'T'+p;};
const duration=n=>`${n<0?'−':''}${Math.floor(Math.abs(n)/60)}h ${Math.abs(n)%60}m`;
const person=id=>state?.people.find(p=>p.id===id)?.email||'Staff member';
const records=kind=>state.records.filter(r=>r.kind===kind), mine=r=>r.employee_id===state.user_id;
const visible=r=>!$('person-filter').value||r.employee_id===$('person-filter').value;
const msg=(text,error=false)=>{$('status').textContent=text;$('status').dataset.error=String(error);if(error)$('status').scrollIntoView?.({block:'nearest'});};
const errors={SHIFT_ALREADY_EXISTS:'A time record already exists for this employee and day. Use Correct a missed or incorrect clock time on that record.',SHIFT_OVERLAP:'The entered times overlap another time record. Review that record first.',EARLY_REPORT_NOT_READY:'Report early activity after 9:00 a.m. or after clock-out. Weekend work uses the ordinary clock records.',EARLY_REPORT_REQUIRED:'An employee early-time report is required before this review.',PERSONAL_NOTICE_REQUIRED:'This planned personal request was submitted less than 24 hours before its start and cannot be approved through standard review.',VACATION_NOTICE_REQUIRED:'This vacation request was submitted less than 14 calendar days before its first day and cannot be approved through standard review.',INSUFFICIENT_LIEU_BALANCE:'There is not enough approved time in lieu for this request. Review the employee balance.',LIEU_DURATION_EXCEEDS_DATES:'Requested lieu time exceeds eight hours per weekday in the selected dates.',CLOSE_SHIFT_FIRST:'Clock out before reviewing reported work or time-off credits.',SHIFT_REVIEW_REQUIRED:'Resolve the early-time report or correct the long/incomplete shift before approving separate time-off credits.',NO_ELIGIBLE_OVERTIME:'This shift has no eligible minutes for a separate time-off credit.',APPROVED_COMPUTER_REQUIRED:'This browser is not approved. Ask an administrator to approve it on this work computer.',ADMIN_MOBILE_ONLY:'Mobile access is available only to administrators.',VERSION_CONFLICT:'This record changed. Refresh records and review it before trying again.',ACCESS_DENIED:'Your account does not have permission for this action.',LOGIN_REQUIRED:'Please sign in again.',ALREADY_CLOCKED_IN:'You are already clocked in. Refresh to view your time record.',NOT_CLOCKED_IN:'You are not currently clocked in.',NO_SCHEDULED_SHIFT:'Weekend clock-ins need the 115.3 database update. Ask your administrator to complete it.',EARLY_APPROVAL_TOO_LATE:'Early starts must be approved before the requested start time.',REQUEST_ALREADY_EXISTS:'An early-start request already exists for this date.',REQUEST_NOT_PENDING:'This request has already been reviewed. Refresh records.',LEAVE_OVERLAP:'These dates overlap another pending or approved request.',POLICY_LOCKED:'Published policies are locked. Create a new edition.',MISSED_CLOCK_OUT:'This clock-in is over 24 hours old. Ask a manager to correct the missed clock-out.',SHIFT_CORRECTED:'This shift was corrected and is closed. Ask your manager to review it.',INVALID_HR_DATA:'Check the entered dates, times and values. Early-work intervals must not overlap and must end by 9:00 a.m. Scheduling requests must be for a future weekday start.',SELF_APPROVAL_NOT_ALLOWED:'Another manager or an administrator must review your own request.',DESKTOP_REQUIRED:'Approve a work computer using its regular desktop browser.',APPROVE_ON_COMPUTER:'Sign in as administrator on that computer to approve it.',DEVICE_COOKIE_REQUIRED:'Refresh this page to prepare the browser, then approve it.',HR_VIEW_LIMIT:'Too many records. Choose a shorter date range.',BACKUP_BUSY:'An HR backup is already being prepared. Try again shortly.',PASSPHRASE_LENGTH:'Use a passphrase of at least 12 characters.',HR_BACKUP_VALIDATION_FAILED:'The HR backup did not pass its checks. No backup was downloaded.'};
function clearAccess(){$('override-saved').textContent='';$('override-saved').hidden=true;clearLieu();for(const f of document.querySelectorAll('form'))f.reset();$('identity').textContent='';lastSaved=null;epoch++;state=session=null;pending=null;$('tab-onboarding').hidden=true;$('tab-payroll').hidden=true;switchTab('time');$('workspace').hidden=true;$('retry').hidden=true;for(const id of ['clock','weekly-attendance','shifts','early-list','leave-list','lieu-balances','kpi-list','policy-list','device-list','manager-list','history'])$(id).replaceChildren();window.CustomUShell?.clear();}
async function request(url,p){let response;try{response=await fetch(url,{method:p?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:p?{'Content-Type':'application/json'}:undefined,body:p?JSON.stringify(p):undefined});}catch{throw Object.assign(new Error('Connection interrupted. The action is not confirmed.'),{uncertain:!!p});}let data;try{data=await response.json();}catch{throw Object.assign(new Error('The response could not be read. The action is not confirmed.'),{uncertain:!!p});}if(!response.ok||data.error){if(response.status===401||response.status===403)clearAccess();const code=data.error||'REQUEST_FAILED';throw Object.assign(new Error(errors[code]||`Could not complete the action (${code}).`),{uncertain:!!p&&response.status>=500});}return data;}
function button(text,fn,cls){const b=el('button',text,cls);b.type='button';b.dataset.write='true';b.addEventListener('click',fn);return b;}
function lock(){for(const group of document.querySelectorAll('.leave-override fieldset'))group.disabled=busy||!!pending;$('lieu-fields').disabled=busy||!!pending;for(const b of document.querySelectorAll('#workspace button'))b.disabled=busy||!!pending||b.dataset.blocked==='true';for(const b of document.querySelectorAll('[data-tab],#logout,#range button,#close-history'))b.disabled=busy;$('retry-action').disabled=busy;$('retry').hidden=!pending||busy;}
async function load(){const ticket=epoch;const form=$('range');const from=form.elements.from.value,to=form.elements.to.value;const data=await request('/api/hr?'+new URLSearchParams({from,to}));if(ticket!==epoch)return;state=data;$('workspace').hidden=false;render();}
async function mutate(payload,url='/api/hr/action',lieuEntry=false){
 if(busy||(pending&&!payload._retry))return;$('override-saved').hidden=true;lastSaved=null;const replay=payload._retry;
 const work=replay?pending:{url,lieuEntry,payload:{...payload,request_id:crypto.randomUUID()}};delete work.payload._retry;
 const ticket=epoch;busy=true;pending=work;lock();let saved=false;
 try{const savedResult=await request(work.url,work.payload);lastSaved=savedResult.data;if(ticket!==epoch)return;pending=null;saved=true;if(work.lieuEntry){resetLieuAmount();$('lieu-saved').textContent=lieuMessage;$('lieu-saved').hidden=false;ledger=null;showLieuPreview();}window.dispatchEvent(new CustomEvent('cu-attendance-changed',{detail:{source:'hr'}}));await load();if(ticket!==epoch)return;
 if(work.payload.op==='leave_override'&&state.admin){
  const saved=$('override-saved'),card=$('hr-request-'+lastSaved.id);
  saved.className='notice';
  saved.textContent='Saved for '+person(lastSaved.employee_id)+' · '+describeLeave(lastSaved.data)+
   (card?'':' · Outside the current filters. ');
  if(!card){
   const show=el('a','View saved request');
   show.href='/hr?'+new URLSearchParams({view:'requests',date:lastSaved.data.start_date,request:lastSaved.id});
   saved.append(show);
  }
  saved.hidden=false;
  saved.scrollIntoView?.({block:'nearest'});
 }
 msg(work.payload.op==='clock_out'?'Clocked out. Your time record is saved.':work.payload.op==='clock_in'?'Clocked in. Your time record is saved.':'Saved. Records are up to date.');}
 catch(e){if(ticket!==epoch){msg(e.message,true);return;}if(saved)msg('Saved, but the refreshed records could not be loaded. Click Refresh records.',true);else{
   if(!e.uncertain)pending=null;
   const inline=work.payload.op==='leave_override'&&!pending&&$('hr-request-'+work.payload.id)?.querySelector('.override-error');
   if(inline){inline.textContent=e.message;inline.hidden=false;inline.scrollIntoView?.({block:'nearest'});}
   else msg(e.message,true);
  }}
 finally{busy=false;lock();}
}
const update=(op,r,extra={})=>mutate({op,id:r.id,version:r.version,...extra});
function fields(form){return Object.fromEntries(new FormData(form));}
function addHistory(parent,r){const b=button('View history',async()=>{try{const ticket=epoch;const result=await request('/api/hr/audit/'+r.id);if(ticket!==epoch)return;$('history').textContent=r.kind==='leave'?result.data.map(a=>{
   const row=a.after_record,d=row.data,adjustment=d.admin_override?.version===row.version?d.admin_override:null;
   const actor=state.manager?' · '+person(a.actor_id):'';
   const label=adjustment?'Admin override'+(adjustment.short_notice?' · notice exception':''):row.version===1?'Submitted':'Reviewed';
   return [dt(a.happened_at)+' · '+label+actor,describeLeave(d),
    adjustment?.note||(row.version===1?d.reason:d.decision_note)].filter(Boolean).join('\n');
  }).join('\n\n'):JSON.stringify(result.data,null,2);$('history-card').hidden=false;$('history-card').scrollIntoView?.({behavior:'smooth'});}catch(e){msg(e.message,true);}});delete b.dataset.write;parent.append(b);}
function empty(box,text){box.append(el('p',text,'muted'));}
function openedAlert(){const q=new URLSearchParams(location.search);if(q.get('view')==='lieu'&&state?.admin){switchTab('leave');$('lieu-card').scrollIntoView?.({block:'start'});return;}if(q.get('view')!=='requests')return;switchTab('leave');const wanted=q.get('request');if(wanted&&/^[a-f0-9-]{36}$/.test(wanted))document.getElementById('hr-request-'+wanted)?.scrollIntoView?.({block:'center'});
 else $('request-heading').scrollIntoView?.({block:'start'});}
function openBackup(){if(state?.admin&&['#backup-form','#settings'].includes(location.hash)){switchTab('settings');$('backup-form').scrollIntoView?.({behavior:'smooth'});}}
window.addEventListener('hashchange',openBackup);
window.addEventListener('cu-attendance-changed',e=>{if(e.detail?.source==='sidebar'&&state&&!busy)load().catch(e=>msg(e.message,true));});
function switchTab(name){if((name==='settings'&&!state?.admin)||(name==='onboarding'&&!session?.onboarding_enabled)||(name==='payroll'&&!session?.payroll_enabled))return;for(const b of document.querySelectorAll('[data-tab]')){const active=b.dataset.tab===name;b.setAttribute('aria-selected',String(active));b.tabIndex=active?0:-1;$('panel-'+b.dataset.tab).hidden=!active;}}
for(const b of document.querySelectorAll('[data-tab]')){b.addEventListener('click',()=>switchTab(b.dataset.tab));b.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const tabs=[...document.querySelectorAll('[data-tab]')].filter(t=>!t.hidden),i=tabs.indexOf(b),next=tabs[(i+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length];switchTab(next.dataset.tab);next.focus();});}
function renderClock(){const box=$('clock');box.replaceChildren();const today=day(state.now),r=records('shift').find(r=>mine(r)&&r.data.state==='in')||records('shift').find(r=>mine(r)&&r.data.day===today);const last=r?.data.intervals.at(-1);if(r?.data.state==='in'&&last&&!last.out&&new Date(state.now)-new Date(last.in)>86400000){
 const notice=el('div',undefined,'notice');notice.id='missed-clock-out';notice.append(el('strong','Missed clock-out needs a correction'),el('p',`This shift has been open since ${dt(last.in)}. Normal clock-out cannot close a shift more than 24 hours old.`));
 if(state.manager&&(state.admin||!mine(r))){notice.append(el('p','Enter the actual end time below. If this was only a test or an accidental clock-in, close it with zero worked time.'));correction(notice,r);}else notice.append(el('p','Ask an HR manager or administrator to correct the end time. They can also close a test clock-in with zero worked time.'));
 box.append(notice);return;
 }const totals=r?.totals||{worked_minutes:0,regular_minutes:0,overtime_minutes:0};const stats=el('div',undefined,'stats');for(const [label,value] of [['Counted work',duration(totals.worked_minutes)],['Included early work',duration(totals.included_early_minutes||0)],['Early minutes unresolved',duration(totals.unresolved_early_minutes||0)]]){const c=el('div',label);c.append(el('strong',value));stats.append(c);}box.append(stats);box.append(el('p',r?.data.state==='in'?`Clocked in · Last refreshed ${dt(state.now)}`:'You are clocked out.'));
 if(r){box.append(el('p',totals.payroll_review||'Review attendance before payroll.'));if(totals.needs_review)box.append(el('p','This record needs review. Check the early-time report or correction in Time records below.','notice'));}
 box.append(button(r?.data.state==='in'?'Clock out':'Clock in',()=>{const op=r?.data.state==='in'?'clock_out':'clock_in';if(window.CustomUClock)window.CustomUClock.action(op);else mutate({op});},'primary'));
}
function correction(parent,r){const details=el('details');details.append(el('summary','Correct a missed or incorrect clock time'));details.append(el('p','Enter the complete actual work interval, including any actual work before 9:00 a.m. Include only worked time. Original clock events remain in history. A correction closes the shift and requires any lieu credit to be reviewed again. Previously used lieu time may create a balance shortfall.'));const f=el('form'),start=el('input'),end=el('input'),reason=el('textarea');start.type=end.type='datetime-local';start.required=end.required=reason.required=true;reason.maxLength=1000;const pair=r.data.correction||r.data.intervals[0];start.value=local(pair.in);const last=r.data.correction||r.data.intervals.at(-1);end.value=last.out?local(last.out):'';for(const [label,input] of [['Start (Nassau)',start],['End (Nassau)',end],['Reason',reason]]){const l=el('label',label);l.append(input);f.append(l);}const save=el('button','Save correction','primary');f.append(save);f.addEventListener('submit',e=>{e.preventDefault();update('shift_correct',r,{start:start.value,end:end.value,reason:reason.value});});details.append(f);if(r.data.state==='in'&&!r.data.correction){const clear=button('Close test clock-in with zero time',()=>{if(!window.confirm('Close this test or accidental clock-in with zero worked time? The original entry will remain in history.'))return;const at=local(r.data.intervals[0].in);update('shift_correct',r,{start:at,end:at,reason:'Test or accidental clock-in closed with zero worked time; original entry retained.'});});details.append(clear);}parent.append(details);if(parent.id==='missed-clock-out')details.open=true;}
function renderWeekly(){
 const box=$('weekly-attendance');box.replaceChildren();
 const rows=(state.weekly_attendance||[]).filter(r=>state.admin?visible(r):r.employee_id===state.user_id);
 if(state.admin){
  const link=el('a','Add a missed workday');link.href='#manual-shift';
  link.addEventListener('click',()=>{$('manual-shift').open=true;});
  const correct=el('a','Review or correct existing clock records');correct.href='#time-records';
  const links=el('p',undefined,'actions');links.append(link,correct);box.append(links);
 }
 if(!rows.length){empty(box,'No recorded shifts in the selected dates.');return;}
 const range=$('range').elements,t=el('table'),h=el('thead'),head=el('tr'),b=el('tbody');
 for(const label of [...(state.admin?['Employee']:[]),'Week (Nassau)','Counted work','Late minutes','Status']){
  const th=el('th',label);th.scope='col';head.append(th);
 }
 h.append(head);t.append(h,b);
 for(const r of rows){
  const tr=el('tr');
  if(state.admin)tr.append(el('td',person(r.employee_id)));
  const partial=r.week_start<range.from.value||r.week_end>range.to.value;
  tr.append(el('td',r.week_start+' to '+r.week_end+(partial?' (partial week)':'')),el('td',duration(r.worked_minutes)),el('td',String(r.late_minutes)),el('td',r.review?'Open shift or review pending':'Recorded'));
  b.append(tr);
 }
 box.append(t);
}
function renderShifts(){const box=$('shifts');box.replaceChildren();const rows=records('shift').filter(visible).sort((a,b)=>b.data.day.localeCompare(a.data.day));if(!rows.length){empty(box,'No time records in this range.');return;}const t=el('table'),head=el('tr');for(const name of ['Employee / date','Original clock events (Nassau)','Counted work','Early time unresolved','Review'])head.append(el('th',name));const thead=el('thead');thead.append(head);t.append(thead);const body=el('tbody');for(const r of rows){const tr=el('tr'),a=el('td',person(r.employee_id));a.append(el('p',r.data.day+(r.data.time_policy==='weekends_1153'&&[0,6].includes(new Date(r.data.day+'T12:00:00Z').getUTCDay())?' · Weekend':'')));tr.append(a);const events=el('td');if(r.data.manual_entry)events.append(el('strong','Administrator-entered missed day — no original clock punches'));for(const pair of r.data.intervals)events.append(el('p',`${dt(pair.in)} → ${pair.out?dt(pair.out):r.data.correction?'No original clock-out (see correction)':'Clocked in'}`));if(r.data.correction&&r.data.correction.in===r.data.correction.out)events.append(el('strong','Zero worked time — test / accidental clock-in correction'));if(r.data.correction)events.append(el('p',`Corrected: ${dt(r.data.correction.in)} → ${dt(r.data.correction.out)}. ${r.data.correction.reason}`));tr.append(events,el('td',duration(r.totals.worked_minutes)),el('td',duration(r.totals.unresolved_early_minutes||0)));const actions=el('td');if(r.totals.needs_review)actions.append(el('p','Unresolved attendance — manager/payroll review needed','notice'));earlyWork(actions,r);addHistory(actions,r);if(state.manager&&(state.admin||!mine(r)))correction(actions,r);lieuReview(actions,r);tr.append(actions);body.append(tr);}t.append(body);box.append(t);}
function renderManualShift(){const box=$('manual-shift');box.hidden=!state.admin;if(!state.admin)return;const select=$('manual-shift-form').elements.employee_id,value=select.value;select.replaceChildren(new Option('Choose an employee',''));for(const p of state.people)select.append(new Option(p.email+(p.active?'':' · inactive'),p.id));select.value=value;}
$('manual-shift-form').onsubmit=async event=>{event.preventDefault();if(!state?.admin)return;const form=event.currentTarget;await mutate({op:'shift_add',...fields(form)});};
Object.assign(errors,{
 LEAVE_PERIOD_LOCKED:'These dates affect approved or paid payroll. Review that pay run before changing leave.',
 LEAVE_DATE_RANGE:'Check the dates. Choose a new start within the last 90 days or the next two years.',
 LEAVE_NOTICE_CONFIRM:'Confirm the notice exception before approving this request.',
 LIEU_SPLIT_MONTH:'For payroll, split time in lieu into separate requests for each month.',
 NO_LEAVE_CHANGE:'Change a date, type, time or status before saving.',
 LEAVE_BUSY:'Another payroll or HR edit is in progress. Please try again.',
 USE_LIEU_LEDGER:'Use Record lieu time to cancel and re-enter a manual entry.'
});
function describeLeave(d){
 const range=d.start_date+(d.end_date===d.start_date?'':' to '+d.end_date);
 const time=d.leave_type==='Personal'?' at '+(d.start_time||'09:00')+' (Nassau)':d.leave_type==='Time in lieu'?' · '+duration(d.lieu_minutes):'';
 return [d.leave_type,range+time,d.status].join(' · ');
}
// Predict the warning for the editor. The database independently checks the saved submission timestamp.
function shortNotice(r,p){
 if(p.status!=='approved'||!p.start_date)return false;
 if(p.leave_type==='Vacation')return Date.parse(p.start_date)-Date.parse(day(r.created_at))<14*86400000;
 if(p.leave_type!=='Personal'||!p.start_time)return false;
 const cutoff=Date.parse(r.created_at)+86400000;
 const localCutoff=local(new Date(cutoff));
 const chosen=p.start_date+'T'+p.start_time;
 return chosen<localCutoff||(chosen===localCutoff&&cutoff%60000!==0);
}
function addOverride(card,r){
 const d=r.data;
 const open=button('Admin override',()=>{
  if(!state?.admin||busy||pending)return;
  const form=$('override-template').content.firstElementChild.cloneNode(true),f=form.elements;
  const effect=form.querySelector('.override-effect'),err=form.querySelector('.override-error');
  const close=()=>{form.remove();open.hidden=false;open.focus();};
  form.querySelector('.discard-override').onclick=close;
  form.querySelector('.override-original').textContent=person(r.employee_id)+' · '+describeLeave(d);
  for(const opt of $('leave-form').elements.leave_type.options)f.leave_type.append(opt.cloneNode(true));
  for(const name of ['start_date','end_date','leave_type','status'])f[name].value=d[name];
  f.start_time.value=d.start_time||'09:00';
  f.hours.value=Math.floor((d.lieu_minutes||0)/60);
  f.minutes.value=(d.lieu_minutes||0)%60;
  const toggle=(field,on)=>{field.disabled=!on;field.required=on;field.parentElement.hidden=!on;};
  function proposed(){
   const p={start_date:f.start_date.value,end_date:f.end_date.value,leave_type:f.leave_type.value,
    status:f.status.value,note:f.note.value.trim(),allow_short_notice:f.allow_short_notice.checked};
   if(p.leave_type==='Time in lieu')p.lieu_minutes=Number(f.hours.value)*60+Number(f.minutes.value);
   if(p.leave_type==='Personal')p.start_time=f.start_time.value;
   return p;
  }
  function preview(event){
   err.hidden=true;
   const p=proposed(),lieu=p.leave_type==='Time in lieu',late=shortNotice(r,p);
   toggle(f.start_time,p.leave_type==='Personal');
   toggle(f.hours,lieu);toggle(f.minutes,lieu);toggle(f.allow_short_notice,late);
   if(!late||!['allow_short_notice','note'].includes(event?.target?.name))f.allow_short_notice.checked=false;
   f.end_date.min=p.start_date;
   const prior=d.status==='approved'&&d.leave_type==='Time in lieu'?d.lieu_minutes:0;
   const next=lieu&&p.status==='approved'?p.lieu_minutes:0;
   const bank=state.lieu_balances?.find(b=>b.employee_id===r.employee_id);
   const balance=bank?bank.available_minutes+prior-next:null;
   effect.classList.toggle('danger',balance!==null&&balance<0);
   effect.textContent=(lieu||prior)&&bank?'Available lieu time after this change · '+duration(balance):'';
  }
  form.addEventListener('input',preview);
  form.addEventListener('change',event=>{if(event.target.tagName==='SELECT')preview(event);});
  form.addEventListener('submit',async event=>{
   event.preventDefault();
   if(!state?.admin||busy||pending||!form.isConnected)return;
   const p=proposed();
   const fail=text=>{err.textContent=text;err.hidden=false;};
   if(!p.note)return fail('Enter a reason for the change.');
   if(p.lieu_minutes===0)return fail('Enter a positive number of hours or minutes.');
   if(describeLeave(p)===describeLeave(d))return fail(errors.NO_LEAVE_CHANGE);
   if(!window.confirm(['Save this change for '+person(r.employee_id)+'?',describeLeave(d),'→ '+describeLeave(p),
      p.allow_short_notice?'This approval includes a short-notice exception.':''].filter(Boolean).join('\n')))return;
   await update('leave_override',r,p);

  });
  open.hidden=true;open.after(form);preview();f.start_date.focus();
 },'open-override');
 open.setAttribute('aria-label','Admin override for '+person(r.employee_id)+' on '+d.start_date);
 card.append(open);
}
function requestList(kind){const box=$(kind==='early'?'early-list':'leave-list');
 if(kind==='leave'){
  const status=$('override-saved');
  status.hidden=true;status.textContent='';
 }
 box.replaceChildren();const rows=records(kind).filter(visible);if(!rows.length){empty(box,kind==='early'?'No early-start requests.':'No time-off requests in this range.');return;}for(const r of rows){const c=el('article',undefined,'line'),d=r.data;c.id='hr-request-'+r.id;c.append(el('h3',person(r.employee_id)),el('span',d.status,'badge'),el('p',kind==='early'?`${d.day} · Start ${d.start}`:`${d.start_date}${d.leave_type==='Personal'?' at '+(d.start_time||'09:00')+' (Nassau)':''} to ${d.end_date} · ${d.leave_type}${d.leave_type==='Time in lieu'?' · '+duration(d.lieu_minutes):''}`));if(kind==='leave'){c.append(el('small','Submitted '+dt(r.created_at)));if(r.notice?.eligible===false&&d.status==='pending')c.append(el('p',errors[r.notice.error]||'The required notice was not met. This planned request cannot be approved.','notice'));else if(r.notice?.required&&d.status==='pending')c.append(el('p','Required notice met. Manager approval is still required.','muted'));}if(d.reason)c.append(el('p',d.reason));if(kind==='leave'&&d.admin_override?.version===r.version){
  c.append(el('p','Admin override'+(d.admin_override.short_notice?' · notice exception':'')+' · '+dt(d.admin_override.at)),
   el('p',d.admin_override.note));
 }else{
  if(d.decision_note)c.append(el('p','Manager note: '+d.decision_note));
  if(d.decided_at)c.append(el('small','Reviewed '+dt(d.decided_at)));
 }
 addHistory(c,r);
 if(kind==='leave'&&state.admin&&!d.source)addOverride(c,r);
 if((state.manager&&(state.admin||!mine(r))&&d.status==='pending')||(kind==='leave'&&((mine(r)&&d.status==='pending')||(state.manager&&d.status==='approved'&&(d.source!=='admin_lieu_173'||state.admin))))){const l=el('label','Review / cancellation note'),note=el('textarea');note.maxLength=1000;l.append(note);c.append(l);const actions=el('div',undefined,'actions');if(state.manager&&(state.admin||!mine(r))&&d.status==='pending')for(const [label,decision] of [['Approve','approved'],['Decline','declined']]){const b=button(label,()=>update(kind+'_decide',r,{decision,note:note.value}));if(kind==='leave'&&decision==='approved'&&r.notice?.eligible===false){b.dataset.blocked='true';b.disabled=true;b.title=errors[r.notice.error]||'Required notice was not met';}actions.append(b);}if(kind==='leave'&&(mine(r)||state.manager))actions.append(button('Cancel request',()=>{if(!note.value.trim()){msg('Enter a reason for cancelling.',true);return;}update('leave_cancel',r,{note:note.value});}));c.append(actions);}box.append(c);}}
function earlyWork(parent,r){
 if([0,6].includes(new Date(r.data.day+'T12:00:00Z').getUTCDay()))return;
 const report=r.data.early_report,t=r.totals;const card=el('div',undefined,'notice');
 const labels={unreported:'Early punch not classified — employee report and manager/payroll review required',pending:'Early time reported — manager/payroll review required',clarification:'Manager requested clarification — payroll review still required',confirmed_work:'Early work confirmed — included in work time for payroll review',confirmed_arrival:'Arrival only confirmed — no early worked minutes',corrected:'Manager correction applied — payroll review required'};
 if(labels[t.early_review_status])card.append(el('strong',labels[t.early_review_status]));
 if(t.unresolved_early_minutes)card.append(el('p',`${t.unresolved_early_minutes} early minutes remain unresolved. These are visible for review and are not yet confirmed worked time.`));
 if(report){card.append(el('p',report.kind==='arrival'?'Reported: early arrival only, no work before 9:00 a.m.':'Reported early work: '+report.intervals.map(p=>`${dt(p.in)} to ${dt(p.out)}`).join('; ')),el('p',report.note));if(report.review)card.append(el('p',`Manager: ${report.review.note}`));if(r.data.correction)card.append(el('p','The separate correction now determines counted work; the earlier report remains in history.'));}
 if(mine(r)&&!r.data.correction){
  const ready=r.data.state==='out'||local(state.now)>=r.data.day+'T09:00';
  if(!ready)card.append(el('p','Report your early work or arrival after the early period ends at 9:00 a.m., or after clocking out.'));
  else{
   const detail=el('details');detail.append(el('summary',report?'Amend early time report':'Report early work / arrival'));
   detail.append(el('p','Prior early-start approval is a scheduling rule. Report all actual early work, including time missing from a punch. Only report time actually worked; arrival alone does not count. An amendment reopens manager review.'));
   const form=el('form'),kind=el('select');kind.append(new Option('I worked before 9:00 a.m.','work'),new Option('Early arrival only — no work before 9:00 a.m.','arrival'));kind.value=report?.kind||'work';const label=el('label','Early activity');label.append(kind);form.append(label);
   const spans=el('div'),rows=[];
   const add=(pair)=>{if(rows.length>=20)return;const row=el('div',undefined,'grid'),start=el('input'),end=el('input');start.type=end.type='time';start.required=end.required=true;start.max='08:59';end.max='09:00';start.value=pair?local(pair.in).slice(11):'08:30';end.value=pair?local(pair.out).slice(11):'09:00';const a=el('label','Work started (Nassau)'),b=el('label','Work ended (up to 9:00 a.m.)');a.append(start);b.append(end);const remove=el('button','Remove interval');remove.type='button';const item={row,start,end};remove.onclick=()=>{row.remove();rows.splice(rows.indexOf(item),1);};row.append(a,b,remove);rows.push(item);spans.append(row);};
   if(report?.intervals.length)report.intervals.forEach(add);else add();
   const more=el('button','Add another early work interval');more.type='button';more.onclick=()=>add();form.append(spans,more);
   const note=el('textarea');note.required=true;note.maxLength=1000;note.value=report?.note||'';const reason=el('label','Describe the work or explain the early arrival');reason.append(note);form.append(reason);
   const toggle=()=>{spans.hidden=more.hidden=kind.value==='arrival';for(const p of rows)p.start.disabled=p.end.disabled=kind.value==='arrival';};kind.onchange=toggle;toggle();
   form.append(el('button','Submit early time report','primary'));form.onsubmit=e=>{e.preventDefault();update('early_work_report',r,{kind:kind.value,intervals:kind.value==='arrival'?[]:rows.map(p=>({in:r.data.day+'T'+p.start.value,out:r.data.day+'T'+p.end.value})),note:note.value});};detail.append(form);card.append(detail);
  }
 }
 if(report&&!r.data.correction&&state.manager&&(state.admin||!mine(r))){
  if(r.data.state!=='out')card.append(el('p','Manager review is available after clock-out.'));
  else{const note=el('textarea');note.maxLength=1000;const label=el('label','Manager review note — verify actual work separately from scheduling approval');label.append(note);card.append(label);
   for(const [text,decision] of [['Confirm reported activity','confirmed'],['Request clarification','clarification']])card.append(button(text,()=>{if(!note.value.trim()){msg('Enter the evidence or explanation for this review.',true);return;}update('early_work_review',r,{decision,note:note.value});}));
   card.append(el('p','Confirmed work is included in the payroll handoff. Scheduling permission and time-off credits do not decide wages or legally required overtime pay.'));
  }
 }
 if(card.childNodes.length)parent.append(card);
}

function lieuReview(parent,r){
 const credit=r.data.lieu;
 parent.append(el('p',credit?`Lieu: ${credit.status.replaceAll('_',' ')}${credit.status==='approved'?' · '+duration(credit.minutes):''}`:'Lieu: not yet reviewed'));
 if(credit?.note)parent.append(el('small',credit.note));
 if(!state.manager||(!state.admin&&mine(r))||r.data.state!=='out'||r.totals.needs_review||(!r.totals.overtime_minutes&&!credit))return;
 const detail=el('details');detail.append(el('summary','Review separate time-off credit'));
 detail.append(el('p','This separate credit does not reduce worked time or replace legally required overtime pay. Payroll must review pay obligations independently.'));
 const label=el('label','Approval / decline note'),note=el('textarea');note.maxLength=1000;label.append(note);detail.append(label);
 for(const [text,decision] of [[`Approve ${duration(r.totals.overtime_minutes)} lieu`,'approved'],['Decline / remove credit','declined']]){
  if(decision==='approved'&&!r.totals.overtime_minutes)continue;
  detail.append(button(text,()=>{if(!note.value.trim()){msg('Enter a note for this lieu-time decision.',true);return;}update('lieu_decide',r,{decision,note:note.value});}));
 }
 parent.append(detail);
}
// Admin log. Keep the selected employee and month distinct from the weekly report filters.
const lieuForm=$('lieu-form'), lf=lieuForm.elements;
let ledger=null, ledgerRead=0, ledgerError='', lieuMessage='';
Object.assign(errors,{
 LIEU_PERIOD_LOCKED:'Payroll is approved or paid for that date. Review the pay run before changing these hours.',
 LIEU_MANUAL_DRAFT:'A draft already has a manual lieu entry. Review it and switch back to automatic HR hours first.',
 LIEU_CREDIT_EXISTS:'A shift or credit already exists for this date. Refresh records to review it.',
 LIEU_EARN_LIMIT:'Check the earned time. Enter up to 16 hours per day.',
 LIEU_DATE_RANGE:'Choose today or a date within the last 90 days.',
 LIEU_ALREADY_USED:'Some of this credit has already been used. Review the time taken before cancelling it.'
});
function clearLieu(){
 ledgerRead++;ledger=null;ledgerError='';lieuMessage='';
 lieuForm.reset();lf.employee_id.replaceChildren();$('lieu-card').hidden=true;
 $('lieu-history').replaceChildren();$('lieu-saved').replaceChildren();$('lieu-saved').hidden=true;
 for(const id of ['lieu-before','lieu-amount','lieu-after'])$(id).textContent='—';
 $('lieu-feedback').replaceChildren();
}
function resetLieuAmount(){
 lf.hours.value=lf.minutes.value='';lf.reason.value='';
 $('lieu-saved').hidden=true;
}
function renderLieuEntry(){
 if(!state?.admin){clearLieu();return;}
 $('lieu-card').hidden=false;$('lieu-payroll').hidden=!session?.payroll_enabled;
 const selected=lf.employee_id.value;
 lf.employee_id.replaceChildren(new Option('Choose an employee',''));
 for(const p of state.people.filter(p=>p.active))lf.employee_id.append(new Option(p.email,p.id));
 lf.employee_id.value=selected;
 if(!lf.employee_id.value){lf.employee_id.value='';resetLieuAmount();}
 const today=day(state.now);
 lf.day.max=today;lf.day.min=new Date(Date.parse(today)-90*86400000).toISOString().slice(0,10);
 if(!lf.day.value)lf.day.value=today;
 readLieuMonth();
}
async function readLieuMonth(){
 const key=++ledgerRead,employee=lf.employee_id.value,date=lf.day.value;
 ledger=null;ledgerError='';$('lieu-history').hidden=true;$('lieu-history').replaceChildren();
 showLieuPreview();
 if(!state?.admin||!employee||!date||!lf.day.validity.valid)return;
 try{
  const value=await request('/api/hr/lieu?'+new URLSearchParams({employee,day:date}));
  if(key!==ledgerRead||!state?.admin)return;
  if(value.balance?.employee_id!==employee||!Array.isArray(value.entries))throw new Error('Could not confirm this employee’s balance. Refresh records.');
  ledger=value;renderLieuHistory();
 }catch(e){if(key!==ledgerRead)return;ledger=null;ledgerError=e.message;}
 showLieuPreview();
}
function showLieuPreview(){
 const employee=lf.employee_id.value,date=lf.day.value,earned=lf.mode.value==='earn_lieu';
 const shift=earned&&ledger?.entries.find(r=>r.kind==='shift'&&r.day===date);
 const prior=earned&&ledger?.entries.find(r=>r.kind==='lieu_credit'&&r.day===date&&r.status==='approved');
 const available=ledger?.balance.available_minutes;
 const h=Number(lf.hours.value),m=Number(lf.minutes.value);
 const amount=shift?(shift.eligible||0):h*60+m;
 lf.hours.readOnly=lf.minutes.readOnly=!!shift;lf.hours.max=earned?'16':'8';
 if(shift){
  lf.hours.value=String(Math.floor(amount/60));lf.minutes.value=String(amount%60);
 }
 const weekday=new Date(date+'T12:00:00Z').getUTCDay();
 let issue='';
 if(!employee)issue='Choose an employee to see their balance.';
 else if(!date||!lf.day.validity.valid)issue=errors.LIEU_DATE_RANGE;
 else if(!ledger)issue=ledgerError||'Loading balance…';
 else if(prior||shift?.status==='approved')issue='Earned time is already recorded for this date.';
 else if(shift&&!shift.eligible)issue=shift.eligible===null?'Close or review this shift in Time clock first.':'This shift has no eligible overtime.';
 else if(!earned&&(weekday===0||weekday===6))issue='Select a weekday for time taken.';
 else if(!earned&&ledger.entries.some(r=>r.kind==='leave'&&['pending','approved'].includes(r.status)&&r.day<=date&&date<=r.end_date))issue=errors.LEAVE_OVERLAP;
 else if(!lf.hours.validity.valid||!lf.minutes.validity.valid||amount>(earned?960:480))issue=earned?errors.LIEU_EARN_LIMIT:errors.LIEU_DURATION_EXCEEDS_DATES;
 else if(amount<=0)issue='Enter hours or minutes.';
 else if(!earned&&amount>available)issue=errors.INSUFFICIENT_LIEU_BALANCE;
 const canPreview=!issue;
 if(canPreview&&!lf.reason.value.trim())issue='Enter a reason to save.';
 $('lieu-help').textContent=earned?(shift?'This shift’s eligible minutes come from Time clock. Approval credits the same shift once.':
  'Choose the date the time was earned. If there’s no clock record, enter the approved hours and the source in the reason field.'):
  'Use the date the employee took time off. This reduces their balance now. Payroll picks up approved time taken for that period, up to the gap in regular hours.';
 $('lieu-direction').textContent=earned?'Earning':'Using';
 $('lieu-before').textContent=ledger?duration(available):'—';
 $('lieu-amount').textContent=amount>0?(earned?'+ ':'− ')+duration(amount):'—';
 $('lieu-after').textContent=canPreview?duration(available+(earned?amount:-amount)):'—';
 const save=$('lieu-save');save.textContent=earned?(shift?'Approve shift credit':'Save earned time'):'Save used time';
 $('lieu-feedback').textContent=issue;
 save.dataset.blocked=String(!!issue);save.disabled=!!issue||busy||!!pending;
 if(issue)return null;
 return shift?{op:'lieu_decide',id:shift.id,version:shift.version,decision:'approved',note:lf.reason.value.trim()}:
  {op:lf.mode.value,employee_id:employee,day:date,lieu_minutes:amount,reason:lf.reason.value.trim()};
}
function renderLieuHistory(){
 const box=$('lieu-history'),month=lf.day.value.slice(0,7);
 const entries=ledger.entries.filter(r=>r.kind!=='shift'||r.status);
 const inMonth=r=>r.day.startsWith(month)&&(!r.end_date||r.end_date.startsWith(month));
 const sum=used=>entries.filter(r=>inMonth(r)&&r.status==='approved'&&(r.kind==='leave')===used).reduce((n,r)=>n+r.minutes,0);
 const label=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
 box.replaceChildren(el('h3',label+' · Lieu activity'));
 box.append(el('p','Earned '+duration(sum(false))+'  ·  Used '+duration(sum(true))+'  ·  Available across all months '+duration(ledger.balance.available_minutes)));
 box.hidden=false;
 if(!entries.length){empty(box,'No lieu entries for this month.');return;}
 if(entries.some(r=>!inMonth(r)))empty(box,'Time off spanning months is listed below and excluded from these monthly totals. Review it in payroll.');
 const scroll=el('div',undefined,'scroll'),table=el('table'),header=table.createTHead().insertRow();
 for(const title of ['Date','Entry','Time','Status','Reason','Review'])header.append(el('th',title));
 const body=table.createTBody();
 for(const r of entries){
  const tr=body.insertRow();
  for(const text of [r.end_date&&r.end_date!==r.day?r.day+' to '+r.end_date:r.day,
   r.kind==='leave'?'Used':r.kind==='shift'?'Earned · time clock':'Earned',duration(r.minutes),
   r.status.replaceAll('_',' '),[r.reason,r.status==='cancelled'&&r.cancel_note].filter(Boolean).join(' · ')||'—'])tr.insertCell().textContent=text;
  const actions=tr.insertCell();addHistory(actions,r);
  for(const cell of tr.cells)cell.dataset.label=header.cells[cell.cellIndex].textContent;
  if(r.source!=='admin_lieu_173'||r.status!=='approved')continue;
  const details=el('details'),note=el('input'),label=el('label','Cancellation reason');
  note.maxLength=1000;label.append(note);
  details.append(el('summary','Cancel entry'),label,button('Confirm cancellation',()=>{
   if(!note.value.trim()){note.focus();msg('Enter a cancellation reason.',true);return;}
   saveLieu({op:'cancel_lieu',employee_id:lf.employee_id.value,day:r.day,id:r.id,version:r.version,reason:note.value.trim()},'Entry cancelled.');
  },'danger'));
  actions.append(details);
 }
 scroll.append(table);box.append(scroll);lock();
}
function saveLieu(payload,confirmation){
 if(!state?.admin||busy||pending)return;
 lieuMessage=confirmation+' '+person(lf.employee_id.value)+' · '+(payload.day||lf.day.value);
 $('lieu-saved').hidden=true;
 mutate(payload,'/api/hr/action',true);
}
lf.employee_id.addEventListener('change',()=>{resetLieuAmount();readLieuMonth();});
lf.day.addEventListener('input',()=>{resetLieuAmount();readLieuMonth();});
for(const input of lieuForm.querySelectorAll('[name=mode]'))input.addEventListener('change',()=>{resetLieuAmount();showLieuPreview();});
for(const input of [lf.hours,lf.minutes,lf.reason])input.addEventListener('input',showLieuPreview);
lieuForm.addEventListener('submit',e=>{
 e.preventDefault();if(!state?.admin||busy||pending)return;
 const p=showLieuPreview();if(!p)return;
 saveLieu(p,(p.op==='use_lieu'?'Used ':'Earned ')+duration(Number(lf.hours.value)*60+Number(lf.minutes.value))+'.');
});

function renderLieu(){
 const box=$('lieu-balances');box.replaceChildren();
 if(!Array.isArray(state.lieu_balances)){box.append(el('p','Time-in-lieu balances are not available yet. Complete the 115.2 database update.','notice'));return;}
 const rows=state.lieu_balances.filter(visible);
 for(const b of rows){const card=el('article',undefined,'line');card.append(el('h3',person(b.employee_id)));const stats=el('div',undefined,'stats');
  for(const [label,value] of [['Available',b.available_minutes],['Approved earned',b.approved_minutes],['Approved leave',b.used_minutes],['Pending requests',b.pending_minutes]]){const stat=el('div',label);stat.append(el('strong',duration(value)));stats.append(stat);}card.append(stats);
  if(b.available_minutes<0)card.append(el('p','Balance needs manager review after a time correction or credit removal. New lieu leave cannot be approved until enough time is available.','notice'));
  box.append(card);
 }
 box.append(el('p','Balances include the full history, regardless of the date filter above.','muted'));
}
function leaveType(){const f=$('leave-form'),type=f.elements.leave_type.value,yes=type==='Time in lieu',personal=type==='Personal';$('lieu-duration').hidden=!yes;for(const name of ['lieu_hours','lieu_extra_minutes'])f.elements[name].required=yes;$('personal-start-label').hidden=!personal;f.elements.start_time.required=personal;f.elements.start_time.disabled=!personal;$('leave-type-help').textContent=personal?'At least 24 hours must separate submission and the personal time-off start, measured in Nassau time.':type==='Vacation'?'Submit at least 14 calendar days before the first vacation day.':type==='Sick'||type==='Emergency'?'Notify your manager as soon as you can. The planned-leave notice periods do not block sick or emergency requests; manager review is still required.':'For a statutory leave entitlement, explain the type of leave in your note for HR review. Planned personal time off and vacation must use their matching types.';}
$('leave-form').elements.leave_type.addEventListener('change',leaveType);
leaveType();
function editForm(id,r){const f=$(id);f.reset();for(const [k,v] of Object.entries({...r.data,id:r.id,version:r.version,employee_id:r.employee_id}))if(f.elements[k])f.elements[k].value=k==='period'?String(v).slice(0,7):v??'';f.scrollIntoView?.({behavior:'smooth'});}
function renderKpis(){const box=$('kpi-list');box.replaceChildren();for(const r of records('kpi').filter(visible)){const d=r.data,c=el('article',undefined,'line');c.append(el('h3',d.title),el('p',`${person(r.employee_id)} · ${d.period.slice(0,7)}`),el('p',`Target: ${d.direction==='at_least'?'at least':'at most'} ${d.target} ${d.unit} · Actual: ${d.actual}`));if(d.manager_note)c.append(el('p','Manager note: '+d.manager_note));const f=el('form'),input=el('input'),notes=el('textarea');input.type='number';input.min='0';input.max='999999999';input.step='0.01';input.value=d.actual;input.required=true;notes.maxLength=1000;notes.value=d.notes;for(const [label,control] of [['Actual result',input],['Progress note',notes]]){const l=el('label',label);l.append(control);f.append(l);}f.append(el('button','Save progress'));f.addEventListener('submit',e=>{e.preventDefault();update('kpi_progress',r,{actual:input.value,notes:notes.value});});c.append(f);if(state.manager)c.append(button('Edit target',()=>editForm('kpi-form',r)));addHistory(c,r);box.append(c);}if(!box.childElementCount)empty(box,'No KPI targets in this range.');}
function renderPolicies(){const box=$('policy-list');box.replaceChildren();for(const r of records('policy')){const d=r.data,c=el('article',undefined,'line');c.append(el('h3',d.title),el('span',`${d.status} · Edition ${d.edition}`,'badge'));const detail=el('details');detail.append(el('summary','Read policy / procedure'),el('p',d.body,'policy-body'));c.append(detail);if(d.status==='draft'&&state.manager){c.append(button('Edit draft',()=>editForm('policy-form',r)));const confirm=el('input');confirm.type='checkbox';const label=el('label',' I have reviewed this edition and want staff to see it.');label.prepend(confirm);c.append(label,button('Publish this edition',()=>{if(!confirm.checked){msg('Review the draft and check the publication confirmation.',true);return;}update('policy_publish',r);}));}else{const ack=records('ack').find(a=>mine(a)&&a.data.policy_id===r.id);if(ack)c.append(el('p','Acknowledged '+dt(ack.data.acknowledged_at)));else{const check=el('input');check.type='checkbox';const l=el('label',' I have read this edition.');l.prepend(check);c.append(l,button('Record my acknowledgement',()=>{if(!check.checked){msg('Read this edition and check the acknowledgement box.',true);return;}mutate({op:'policy_ack',policy_id:r.id});}));}if(state.manager){const acks=records('ack').filter(a=>a.data.policy_id===r.id),list=el('details');list.append(el('summary',`${acks.length} acknowledgement(s)`));for(const a of acks)list.append(el('p',`${person(a.employee_id)} · ${dt(a.data.acknowledged_at)}`));c.append(list);}}if(state.manager)addHistory(c,r);box.append(c);}if(!box.childElementCount)empty(box,'No policies or procedures have been published yet.');}
function renderSettings(){if(!state.admin)return;const box=$('device-list');box.replaceChildren();const current=records('device').find(r=>r.id===state.current_device_id);$('device-form').hidden=mobile()||state.mobile;const prepare=$('prepare-browser');if(prepare)prepare.hidden=mobile()||state.mobile||state.approval_browser_prepared!==false;
 if(state.approval_browser_prepared===false)$('device-form').hidden=true;
 if(current)$('device-form').elements.name.value=current.data.name;if(mobile()||state.mobile)box.append(el('p','Use a staff computer to approve its browser. You can revoke approvals here.','notice'));for(const r of records('device')){const p=el('div',undefined,'line');p.append(el('strong',r.data.name),el('p',`${r.data.active?'Approved':'Revoked'}${r.id===state.current_device_id?' · This browser':''}`));if(r.data.active)p.append(button('Revoke approval',()=>mutate({id:r.id,version:r.version,name:r.data.name,active:false,mobile:mobile()},'/api/hr/device'),'danger'));addHistory(p,r);box.append(p);}const mgr=$('manager-list');mgr.replaceChildren();for(const person of state.people){const p=el('div',undefined,'line');p.append(el('strong',person.email));if(person.role==='admin')p.append(el('p','Administrator — HR manager access included'));else{const r=records('manager').find(r=>r.employee_id===person.id),active=r?.data.active===true;p.append(el('p',(active?'HR manager':'Staff')+(person.active?'':' · Account access disabled')),button(active?'Remove HR manager access':'Make HR manager',()=>mutate({op:'manager_save',employee_id:person.id,version:r?.version||0,active:!active})));}mgr.append(p);}}
function render(){renderManualShift();$('timesheet').href='/api/hr/timesheet.csv?'+new URLSearchParams({from:$('range').elements.from.value,to:$('range').elements.to.value,employee:$('person-filter').value});$('time-off-credits').href='/api/hr/time-off-credits.csv?'+new URLSearchParams({from:$('range').elements.from.value,to:$('range').elements.to.value,employee:$('person-filter').value});const selected=$('person-filter').value;$('person-filter').replaceChildren(new Option('All employees',''));for(const p of state.people)$('person-filter').append(new Option(p.email,p.id));$('person-filter').value=selected;$('person-filter-label').hidden=!state.manager;$('tab-settings').hidden=!state.admin;$('kpi-manager').hidden=$('policy-manager').hidden=!state.manager;if(!state.admin&&$('tab-settings').getAttribute('aria-selected')==='true')switchTab('time');const select=$('kpi-form').elements.employee_id,value=select.value;select.replaceChildren();for(const p of state.people)select.append(new Option(p.email,p.id));if(value)select.value=value;renderClock();renderWeekly();renderShifts();requestList('early');requestList('leave');renderLieu();renderLieuEntry();renderKpis();renderPolicies();renderSettings();lock();}
$('person-filter').addEventListener('change',()=>{if(state)render();});
$('range').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;try{busy=true;lock();await load();msg(pending?'Records refreshed. Retry the unconfirmed action to resolve its saved result.':'Records refreshed.');}catch(e){msg(e.message,true);}finally{busy=false;lock();}});
for(const [id,op] of [['early-form','early_request'],['leave-form','leave_request'],['kpi-form','kpi_save'],['policy-form','policy_save']])$(id).addEventListener('submit',async e=>{e.preventDefault();const p=fields(e.currentTarget);if(op==='leave_request'){
 if(p.leave_type!=='Personal')delete p.start_time;else if(!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(p.start_time||'')){msg('Enter the personal time-off start time in Nassau time.',true);return;}
 const hours=Number(p.lieu_hours),minutes=Number(p.lieu_extra_minutes);delete p.lieu_hours;delete p.lieu_extra_minutes;
 if(p.leave_type==='Time in lieu'){if(!Number.isInteger(hours)||!Number.isInteger(minutes)||hours<0||minutes<0||minutes>59||hours*60+minutes<=0){msg('Enter the number of lieu hours and minutes requested.',true);return;}p.lieu_minutes=hours*60+minutes;}
}if(p.id){p.version=Number(p.version);}else{delete p.id;delete p.version;}if(op==='kpi_save')p.period+='-01';await mutate({op,...p});if(lastSaved&&['kpi_save','policy_save'].includes(op)&&state)editForm(id,lastSaved);});
for(const type of ['kpi','policy'])$(type+'-new').addEventListener('click',()=>{const f=$(type+'-form');f.reset();f.elements.id.value='';f.elements.version.value='';if(type==='kpi')f.elements.period.value=day(state.now).slice(0,7);});
$('prepare-browser')?.addEventListener('click',async()=>{
 if(busy||!state?.admin)return;busy=true;lock();
 try{await request('/api/hr/device/prepare',{});await load();msg('Browser prepared. Name and approve this browser, then let the staff member sign in here.');}
 catch(e){msg(e.message,true);}finally{busy=false;lock();}
});
$('device-form').addEventListener('submit',e=>{e.preventDefault();const r=records('device').find(r=>r.id===state.current_device_id);mutate({id:r?.id||null,version:r?.version||0,name:fields(e.currentTarget).name,active:true,mobile:mobile()},'/api/hr/device');});
$('retry-action').addEventListener('click',()=>mutate({_retry:true}));$('close-history').addEventListener('click',()=>{$('history-card').hidden=true;$('history').textContent='';});
$('logout').addEventListener('click',async()=>{clearAccess();try{await request('/api/logout',{});}catch{}location.assign('/');});
$('backup-form').addEventListener('submit',async e=>{e.preventDefault();if(busy||pending)return;const f=e.currentTarget,p=fields(f);if(p.passphrase!==p.confirm){msg('The passphrases do not match.',true);return;}const ticket=epoch;busy=true;lock();try{const r=await fetch('/api/hr/backup',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({passphrase:p.passphrase})});if(!r.ok){let data={};try{data=await r.json();}catch{}if(r.status===401||r.status===403)clearAccess();throw new Error(errors[data.error]||'The HR backup could not be downloaded.');}const blob=await r.blob();if(ticket!==epoch)return;const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='CustomU_HR_115_'+day(new Date())+'.cuhr';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);f.reset();msg('HR backup downloaded. Keep the passphrase separately and run the included recovery check.');}catch(e){msg(e.message,true);}finally{busy=false;lock();}});
async function boot(){try{const ticket=epoch;session=await request('/api/session');if(ticket!==epoch)return;$('identity').textContent=session.me.email;$('tab-onboarding').hidden=!session.onboarding_enabled;$('tab-payroll').hidden=!session.payroll_enabled;window.CustomUShell?.setSession(session);const today=day(new Date());$('range').elements.from.value=today.slice(0,7)+'-01';$('range').elements.to.value=today;const q=new URLSearchParams(location.search),hint=q.get('date');if(q.get('view')==='requests'&&/^\d{4}-\d\d-\d\d$/.test(hint||'')){const f=$('range');f.elements.from.value=hint;f.elements.to.value=hint;}$('kpi-form').elements.period.value=today.slice(0,7);await load();if(ticket!==epoch)return;openBackup();openedAlert();msg('HR records loaded. All times are shown in Nassau time.');}catch(e){clearAccess();msg(e.message+' Sign in from the dashboard if needed.',true);}}
boot();
})();
