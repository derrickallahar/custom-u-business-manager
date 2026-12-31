(() => {
'use strict';
const $=id=>document.getElementById(id), root=$('surface'), endpoint='/api/hr/reports';
let state, current, busy=false, dirty=false, tab='Reports', person='', filter='', schedule='', quarter='';
const reasons={
 INVALID_REQUEST:'Check the lengths and values of all entries.',
 VERSION_CONFLICT:'This report changed. Copy your unsaved work, then refresh and review the current report.',
 REPORT_INCOMPLETE:'Complete each required section and confirm the KPI counts before submitting.',
 PERIOD_OPEN:'Submission has not opened yet. Check the submission date on this report.',
 ACCESS_DENIED:'Your account cannot access this report or action.',
 NOT_FOUND:'This report is unavailable. Check the link or open your reports.',
 INVALID_TRANSITION:'This report has changed. Check its status before continuing.',
 REASON_REQUIRED:'Enter a short note explaining this change.',
 INVALID_DATE:'Check the effective date and select an eligible workday.',
 INVALID_EVIDENCE:'Use whole numbers. Successes cannot exceed eligible cases.',
 INVALID_CLOSE_COUNTS:'Check eligible days and weekly closes. Count all required terminals together once per assigned day.'
};
const phases={draft:'Pending',submitted:'Awaiting review',returned:'Correction requested',acknowledged:'Acknowledged'};
const categories=['Mistake','Reprint','Equipment','Client change','Feedback','Delay','Other'];
const personName=id=>state.people.find(x=>x.employee_id===id)?.label||'Staff member';
// The original lane selects the role's questions. The schedule sets the dates.
const cadence=r=>r.cadence||r.lane;
const reportName=r=>cadence(r)==='weekly'?'Weekly report':'Monthly report';
function submitFrom(r){
 if(r.submit_from)return r.submit_from;
 const day=new Date(r.ends+'T00:00:00Z');
 day.setUTCDate(day.getUTCDate()+1);
 return day.toISOString().slice(0,10);
}
const date=d=>d?new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}):'—';
const instant=t=>t?new Date(t).toLocaleString('en-US',{timeZone:'America/Nassau',dateStyle:'medium',timeStyle:'short'}):'—';
const period=r=>date(r.starts)+' – '+date(r.ends);
const cost=c=>'B$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const percent=n=>n==null?'Pending':Number(n).toLocaleString('en-US',{maximumFractionDigits:2})+'%';
const active=r=>!r.waived&&r.state!=='acknowledged';
const points=(value,max)=>value==null?'Pending':Number(value).toFixed(2)+' / '+max;
const financialKeys=new Set(['cash_balance','terminal_settlement','weekly_reconciliation']);
function countLimit(r,key){
 if(key==='weekly_reconciliation')return cadence(r)==='weekly'?1:5;
 if(financialKeys.has(key))return Math.floor((Date.parse(r.ends)-Date.parse(r.starts))/86400000)+1;
 return 1000000;
}
function el(tag,text,cls){
 const item=document.createElement(tag);
 if(text!=null)item.textContent=text;
 if(cls)item.className=cls;
 return item;
}
const box=(cls,...args)=>{const row=el('div',null,cls);row.append(...args);return row;};
const muted=text=>el('small',text,'muted');
const highlight=text=>el('strong',text);
function panel(title,cls=''){
 const section=el('section',null,'panel '+cls);
 if(title)section.append(el('h2',title));
 return section;
}
function link(label,href,download=false){
 const a=el('a',label);
 if(!href?.startsWith('/')||new URL(href,location.origin).origin!==location.origin)return el('span',label);
 a.href=href;
 if(download)a.setAttribute('download','');
 else {a.target='_blank';a.dataset.previewTab='true';a.rel='noopener noreferrer';}
 return a;
}
function btn(label,fn,primary=false){
 const b=el('button',label,primary?'primary':'');b.type='button';
 b.onclick=()=>run(fn);return b;
}
function select(values,value){
 const input=el('select');
 for(const v of values){
  const [key,label]=Array.isArray(v)?v:[v,v];
  input.add(new Option(label,key));
 }
 input.value=value;return input;
}
function label(text,input,hint){
 const l=el('label',text);
 if(hint)l.append(muted(hint));
 l.append(input);return l;
}
function field(type,value='',maxLength=1000){
 const f=el(type==='textarea'?'textarea':'input');
 if(f.tagName==='INPUT')f.type=type;
 f.value=value??'';f.maxLength=maxLength;return f;
}
function stats(items){
 const area=box('stats');
 for(const {label,value,hint} of items){
  const cell=box('',muted(label),highlight(value??'—'));
  if(hint)cell.append(muted(hint));
  area.append(cell);
 }
 return area;
}
function note(message,error=false){
 const n=$($('workspace').hidden?'status':'feedback');
 n.className='note '+(error?'bad':'good');n.textContent=message;
 if(message)n.scrollIntoView({block:'nearest'});
}
function clear(){
 state=current=null;dirty=false;root.replaceChildren();$('workspace').hidden=true;
 $('feedback').textContent='';window.CustomUShell?.clear();
}
async function api(path,body){
 let res,data;
 try{
  res=await fetch(endpoint+path,{credentials:'same-origin',cache:'no-store',method:body?'POST':'GET',
    ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  data=await res.json();
 }catch{
  if(res?.status===401||res?.status===403)clear();
  throw Error(body?'Save unconfirmed. Check report history before retrying.':'Could not load reports. Refresh the page to retry.');
 }
 if(res.status===401||res.status===403)clear();
 if(!res.ok||data.error)throw Error(res.status===401?'Sign in again from the dashboard.':reasons[data.error]||'Cannot confirm the action. Refresh and check report history.');
 return data;
}
async function run(fn){
 if(busy)return;
 busy=true;const controls=[...$('workspace').querySelectorAll('input:enabled,textarea:enabled,select:enabled,button:enabled')];
 $('workspace').setAttribute('aria-busy','true');
 $('feedback').textContent='';
 try{
  clearWarning();
  const action=fn();
  if(!action?.then)return;
  for(const c of controls)c.disabled=true;
  await action;
 }catch(e){note(e.message,true);}
 finally{for(const c of controls)c.disabled=false;busy=false;$('workspace').removeAttribute('aria-busy');}
}
function leave(){return !dirty||window.confirm('Leave and discard unsaved changes to this report?');}
function heading(value,focus){
 document.title='Custom U · '+value;
 $('title').textContent=value;
 if(focus){$('title').focus({preventScroll:true});$('title').scrollIntoView({block:'start'});}
}
async function load(){
 state=await api('');$('status').textContent='';$('workspace').hidden=false;
}
async function write(payload,message){
 await api('',payload);
 dirty=false;window.dispatchEvent(new CustomEvent('cu-reports-changed'));
 root.replaceChildren();
 try{await load();if(payload.id)await openReport(payload.id);else home();}
 catch(e){if(state)home();note(message+' Refresh to view the latest records. '+e.message,true);return;}
 $('status').textContent=message;$('status').className='note good';
}
function badge(r){
 const tone=r.status==='On time'?'good':['Overdue','Missed'].includes(r.status)?'bad':['Late','Due today'].includes(r.status)?'warn':'';
 return el('span',r.status,'pill '+tone);
}
function setPage(id){
 const u=new URL(location.href);
 if(id)u.searchParams.set('id',id);else u.searchParams.delete('id');
 if(!id&&tab==='Quarterly scores')u.searchParams.set('view','quarterly');else u.searchParams.delete('view');
 history.replaceState(null,'',u);
}
function home(focus=false){
 current=null;dirty=false;setPage(null);
 $('status').textContent='';root.replaceChildren();
 heading(state.manager?'Staff Reports':'My Reports',focus);
 const nav=box('tabs');
 const tabs=['Reports','Quarterly scores'];
 if(state.manager)tabs.push('Working days');
 for(const key of tabs){
  const b=btn(key,()=>{if(leave()){tab=key;home();}});
  b.setAttribute('aria-pressed',String(tab===key));nav.append(b);
 }
 root.append(box('bar top',nav,btn('Refresh',async()=>{if(leave()){await load();home();}})));
 if(tab==='Working days'){calendar();return;}
 const available=state.reports.filter(r=>!person||r.employee_id===person);
 const choices=box('actions');
 if(state.manager){
  const who=select([['','All employees'],...state.people.map(p=>[p.employee_id,p.label])],person);
  who.onchange=()=>{person=who.value;home();};choices.append(label('Employee',who));
 }
 if(tab==='Quarterly scores'){scores(choices);return;}
 if(new Set(available.map(cadence)).size>1){
  const selector=select([['','All schedules'],['weekly','Weekly'],['monthly','Monthly']],schedule);
  selector.onchange=()=>{schedule=selector.value;home();};
  choices.append(label('Schedule',selector));
 }else schedule='';
 const reports=available.filter(r=>!schedule||cadence(r)===schedule);
 const urgent=available.filter(r=>active(r)&&r.urgent);
 const decisions=available.filter(r=>active(r)&&!r.urgent&&r.decision&&!/^(none|no|n\/a|nothing)[.!]?$/i.test(r.decision.trim())&&r.state==='submitted');
 const attention=state.manager?[...urgent,...decisions]:available.filter(r=>active(r)&&r.state==='returned');
 if(attention.length){
  const alert=panel(state.manager?'Decisions requested':'Corrections requested','highlight');
  for(const r of attention){
   const message=state.manager?(r.decision||'Open the report to review this flag.'):'Read the review note and resubmit this report.';
   alert.append(box('bar item',box('fill',highlight((r.urgent?'Urgent · ':'')+personName(r.employee_id)+' · '+reportName(r)+' · '+period(r)),el('p',message,'pre')),btn('Open report',()=>openReport(r.id))));
  }
  root.append(alert);
 }
 const statuses={
  'All reports':()=>true,'Pending':r=>active(r)&&r.state==='draft'&&r.starts<=state.today,
  'Upcoming':r=>active(r)&&r.starts>state.today,
  'Overdue':r=>active(r)&&!r.first_submitted_at&&['Overdue','Missed'].includes(r.status),
  'Awaiting review':r=>active(r)&&r.state==='submitted',
  'Returned':r=>active(r)&&r.state==='returned','Acknowledged':r=>active(r)&&r.state==='acknowledged',
  'Submitted':r=>!!r.first_submitted_at,'Waived':r=>r.waived
 };
 root.append(stats(['Pending','Overdue','Awaiting review','Returned'].map(label=>({label,value:reports.filter(statuses[label]).length}))));
 const reminder=box('reminder',box('bar',highlight('From 1 January 2027 · Role KPIs 85 points · Training 10 · Reports 5'),link('Open training','/hr/training')));
 reminder.append(muted('Pass assigned modules by the end of the due date in Nassau. See Quarterly scores for deadlines and credit.'));
 if(state.people.some(p=>(!person||p.employee_id===person)&&p.lane==='weekly')){
  reminder.append(muted('Administration · Balance cash and settle all required card terminals each assigned day. Reconcile invoices and expenses at each weekly close. Each check carries 5% of role KPIs.'));
 }
 root.append(reminder);
 const filters=select(Object.keys(statuses),filter||'All reports');
 filters.onchange=()=>{filter=filters.value;home();};choices.append(label('Status',filters));
 const list=panel('');
 list.append(box('bar',el('h2','Reporting periods'),choices));
 const rows=reports.filter(statuses[filter||'All reports']).sort((a,b)=>Number(active(b))-Number(active(a))||(active(a)?1:-1)*a.due_at.localeCompare(b.due_at));
 if(!rows.length)list.append(muted(state.reports.length?'No reports match these filters.':'No periods are available yet. Your reports will appear here when scheduled.'));
 for(const r of rows){
  const who=(state.manager?personName(r.employee_id)+' · ':'')+reportName(r);
  const submission=r.first_submitted_at?'First submitted '+instant(r.first_submitted_at):
    r.waived?'Waived':'Submit from '+date(submitFrom(r));
  list.append(box('record item',box('',highlight(who),muted(period(r))),
    box('',badge(r),muted(r.waived?'Excluded from scoring':state.today<r.starts?'Opens '+date(r.starts):phases[r.state])),
    box('',muted('Due '+instant(r.due_at)),muted(submission)),
    btn(state.manager&&r.state==='submitted'&&!r.waived?'Review':'Open',()=>openReport(r.id),active(r)&&state.today>=r.starts&&(state.manager?r.state==='submitted':['draft','returned'].includes(r.state)))));
 }
 root.append(list);
 if(state.manager){
  const losses=reports.filter(r=>!r.waived&&r.first_submitted_at&&(r.errors||r.loss_cents||r.causes?.length));
  if(losses.length){
   const p=panel('Reported mistakes and losses');
   p.append(muted('Weekly and monthly amounts are shown separately. A job may appear in both. Check causes before attributing a loss.'));
   for(const employee of state.people)for(const frequency of ['monthly','weekly']){
    const records=losses.filter(r=>r.employee_id===employee.employee_id&&cadence(r)===frequency).sort((a,b)=>b.starts.localeCompare(a.starts));
    if(!records.length)continue;
    const summary=el('details',null,'item');
    const periods=records.filter(r=>r.errors>0).length;
    const amount=records.reduce((n,r)=>n+Number(r.loss_cents||0),0);
    const reprints=records.reduce((n,r)=>n+Number(r.reprints||0),0);
    const logged=new Map();
    for(const r of records)for(const item of r.causes||[]){
     const key=item.cause.trim().toLowerCase().replace(/\s+/g,' ');
     if(!key)continue;
     if(!logged.has(key))logged.set(key,{cause:item.cause,reports:new Set()});
     logged.get(key).reports.add(r.id);
    }
    const repeating=[...logged.values()].filter(x=>x.reports.size>1).sort((a,b)=>b.reports.size-a.reports.size);
    summary.append(el('summary',employee.label+' · '+reportName(records[0])+'s · '+periods+' period'+(periods===1?'':'s')+' with mistakes or reprints · '+cost(amount)+' reported'));
    if(repeating.length)summary.open=true;
    summary.append(muted(reprints+' reprints across these reports. Similar wording alone does not establish responsibility.'));
    for(const item of repeating)summary.append(el('p',item.reports.size+' reports cite “'+item.cause+'”','note warn'));
    for(const r of records){
     const info=box('fill',highlight(period(r)),muted((r.errors||0)+' mistakes or reprints · '+cost(r.loss_cents||0)));
     for(const item of r.causes||[])info.append(el('p',item.category+' · '+item.cause));
     summary.append(box('bar item',info,btn('Check causes',()=>openReport(r.id))));
    }
    p.append(summary);
   }
   root.append(p);
  }
 }
}
function trainingEvidence(section,training,periodView=false){
 const detail=el('details',null,'breakdown');
 detail.append(el('summary',training.items.length?
  'Training · '+training.on_time+' on time · '+training.late+' late · '+training.missed+' missed · '+training.pending+' awaiting deadline':
  periodView?'No training deadlines in this period':'No training deadlines this quarter'));
 detail.append(muted(periodView?'Training comes from module records. Quarterly scores count each deadline once across reports.':
  'Credit is automatic after the due date. Pass by the end of that day in Nassau for full credit. A late pass or unfinished module earns zero.'));
 if(periodView&&training.items.length)detail.open=true;
 for(const item of training.items){
  const when='Due '+date(item.due_date)+(item.completed_at?' · Completed '+instant(item.completed_at):'');
  const tone=['Completed early','On time'].includes(item.status)?'good':item.status==='Missed'?'bad':item.status==='Late'?'warn':'';
  detail.append(box('bar item',box('fill',highlight(item.title),muted(when)),el('span',item.status,'pill '+tone)));
 }
 section.append(detail);
}
function deadlineEvidence(section,score){
 const detail=el('details',null,'breakdown');
 detail.append(el('summary','Reports · '+score.on_time+' on time · '+score.late+' late · '+score.missed+' missed'));
 const reports=state.reports.filter(r=>r.employee_id===score.employee_id&&r.deadline_quarter===score.quarter)
  .sort((a,b)=>a.due_at.localeCompare(b.due_at));
 for(const r of reports){
  const when='Due '+instant(r.due_at)+(r.first_submitted_at?' · First submitted '+instant(r.first_submitted_at):'');
  detail.append(box('bar item',box('fill',highlight(reportName(r)+' · '+period(r)),muted(when)),
   badge(r),muted(r.waived?'Excluded':r.credit==null?'Pending':r.credit+' / 1 credit')));
 }
 if(!reports.length)detail.append(muted('No report deadlines this quarter.'));
 section.append(detail);
}
function scores(choices){
 const people=state.people.filter(p=>!person||p.employee_id===person);
 const periods=[...new Set(state.scores.filter(s=>!person||s.employee_id===person).map(s=>s.quarter))].sort().reverse();
 const now=state.today.slice(0,4)+' Q'+Math.ceil(Number(state.today.slice(5,7))/3);
 if(!periods.includes(quarter))quarter=periods.includes(now)?now:periods[0]||'';
 const q=select(periods,quarter);
 q.onchange=()=>{quarter=q.value;home();};choices.append(label('Quarter',q));root.append(choices);
 const guide=panel('How scoring works');
 guide.append(el('p',(quarter||now)>='2027 Q1'?'Role KPIs carry 85 points, training 10 and reporting 5. Role KPIs absorb the points of any category with no scored deadlines.':'Role KPIs carry 95 points and reporting carries 5. If no reports are due, the role score stands.'),
 muted('Reports earn full credit on time, half up to one working day late and zero after that. Corrections preserve the first submission time. Waivers do not count.'),
 muted('When weekly and monthly reports overlap, role KPIs use the monthly figures to avoid counting work twice. Both deadlines count toward reporting credit.'),
 muted('Role KPIs use the quarter when the period ends. Training and reporting use the quarter of the deadline. Scores do not determine pay.'));
 root.append(guide);
 const undated=(state.undated||[]).filter(t=>people.some(p=>p.employee_id===t.employee_id));
 if(undated.length){
  const list=el('details',null,'panel');
  list.append(el('summary','Training without a deadline · '+undated.length+' excluded from scoring'));
  for(const item of undated)list.append(el('p',(state.manager?personName(item.employee_id)+' · ':'')+item.title));
  root.append(list);
 }
 if(!periods.length){root.append(muted('Scores will appear when reporting periods are available.'));return;}
 for(const p of people){
  const rows=state.scores.filter(s=>s.employee_id===p.employee_id).sort((a,b)=>b.quarter.localeCompare(a.quarter));
  const section=panel(p.label+' · '+quarter),s=rows.find(x=>x.quarter===quarter);
  if(s){
   const items=[{label:'Quarterly score',value:percent(s.total)}];
   if(s.training){
    items.push({label:'Role points',value:points(s.role_points,s.role_max),hint:s.role_score==null?'Awaiting reviewed cases':percent(s.role_score)+' role rate'},
     {label:'Training points',value:s.training.points==null?'Not yet scored':points(s.training.points,10),
      hint:s.training.due? s.training.on_time+' of '+s.training.due+' passed on time':'No deadlines passed'});
   }else items.push({label:'Role performance',value:percent(s.role_score)});
   items.push({label:'Reporting credit',value:s.report_points==null?'No reports due':points(s.report_points,5),
    hint:s.due+' counted · '+s.pending_review+' awaiting review'});
   section.append(stats(items));
   if(s.reviewed!=null) section.append(el('p',(s.provisional?'Provisional':s.rating||'Awaiting evidence')+
     ' · '+s.reviewed+' of '+s.expected+' reports reviewed · '+percent(s.weight_covered)+' of role weights with cases'));
   if(s.training)trainingEvidence(section,s.training);
   deadlineEvidence(section,s);
   section.append(el('h3','Role performance','role-heading'),muted('Only reviewed cases count towards role performance. Targets guide the review. Measures with no eligible cases are excluded.'));
   for(const m of s.measures){
    const result=box('',highlight(m.label),muted(percent(m.weight)+' weight · '+m.target+'% target'));
    if(m.rate!=null){
     const meter=el('progress',null,'distribution');meter.max=100;meter.value=m.rate;meter.setAttribute('aria-label',m.label);result.append(meter);
    }
    section.append(box('bar item',result,m.eligible?el('span',m.passed+' of '+m.eligible+' · '+percent(m.rate),'pill '+(m.rate>=m.target?'good':'warn')):muted('No eligible cases')));
   }
  }else section.append(muted('No records this quarter.'));
  if(rows.length>1){
   section.append(el('h3','Score history'));
   for(const past of rows){
    const role=past.training?'Role points '+points(past.role_points,past.role_max)+' · Training '+(past.training.points==null?'N/A':points(past.training.points,10)):'Role rate '+percent(past.role_score);
    section.append(box('bar item',highlight(past.quarter),muted(role+' · Reporting '+(past.report_points==null?'N/A':points(past.report_points,5))),highlight(percent(past.total))));
   }
  }
  root.append(section);
 }
}
function calendar(){
 const p=panel('Office closures'),day=field('date'),note=field('text');
 day.min=state.today;
 const form=box('grid',label('Closed on',day),label('Reason',note));
 p.append(muted('Monthly reports are due on the last working day of the month. Reporting deadlines and reminders use Nassau time. Record office closures here. Reopening a date does not shorten an existing extension.'),form);
 function change(op,value,reason){
  if(!value||reason.value.trim().length<3)return invalid(value?reason:day,'Select a date and enter a reason of at least three characters.');
  return write({op,day:value,note:reason.value.trim()},'Working days updated.');
 }
 p.append(btn('Add closure',()=>change('close_day',day.value,note),true));
 for(const d of state.closures){
  const reason=field('text');
  p.append(box('bar item',box('fill',highlight(date(d.day)),muted(d.note)),label('Reason for reopening',reason),btn('Reopen day',()=>change('open_day',d.day,reason))));
 }
 root.append(p);
}
function showMetrics(r){
 const p=panel(r.first_submitted_at?'Activity at submission':'Activity from Business Manager');
 p.append(muted('Check the supporting records. Include missing activity and explain differences below. Only individual, verified work counts for KPIs.'));
 const groups=r.metrics?.groups||[];
 if(!groups.length)p.append(muted('No automatic figures are available for this period.'));
 for(const g of groups){
  const list=box('actions');
  for(const l of g.links||[])list.append(link(l.label,l.href));
  p.append(box('item',el('h3',g.title),stats(g.items||[]),list));
 }
 root.append(p);
}
function makeFields(r,def,edit){
 const p=panel('Report and next steps'),form=box('stack'),data={};
 p.id='report-content';
 const urgent=field('checkbox');urgent.checked=!!r.urgent;
 if(edit){
  form.append(muted('Save a draft at any time. Complete the required sections before submitting.'));
  const flag=el('label',null,'choice');
  flag.append(urgent,'Flag an urgent decision for your manager. Save now and contact them directly.');
  form.append(flag);
 }else if(r.urgent&&!state.manager)form.append(el('p','Urgent decision requested','note bad'));
 for(const f of def.fields){
  if(edit){
   const input=field('textarea',r.fields?.[f.key],1500);input.name=f.key;
   input.setAttribute('aria-required',String(!!f.required));
   form.append(label(f.label+(f.required?' *':' (optional)'),input,f.hint));data[f.key]=input;
  }else form.append(box('',highlight(f.label),el('p',r.fields?.[f.key]||'—','pre')));
 }
 p.append(form);root.append(p);
 return submit=>{
  const fields={};
  for(const f of def.fields){
   fields[f.key]=data[f.key].value.trim();
   if(submit&&f.required&&!fields[f.key])return invalid(data[f.key],'Complete '+f.label+' before submitting.');
  }
  return {fields,urgent:urgent.checked};
 };
}
function invalid(control,message){
 const warning=el('small',message,'bad field-warning');
 warning.id='field-warning';
 control.after(warning);
 control.setAttribute('aria-invalid','true');control.setAttribute('aria-describedby',warning.id);
 control.focus();control.scrollIntoView({block:'center'});return null;
}
function clearWarning(){
 const field=root.querySelector('[aria-describedby="field-warning"]');
 if(field){field.removeAttribute('aria-invalid');field.removeAttribute('aria-describedby');}
 $('field-warning')?.remove();
}
function makeEntries(r,edit){
 const p=panel('Mistakes, reprints and feedback'),list=box('');
 if(edit)p.append(muted('Log each issue once. Distinguish client changes, equipment faults and preventable losses. Use a job reference and describe the next action.'));
 if(!edit&&!r.entries?.length)p.append(muted('No issues recorded.'));
 const rows=[];
 function add(e={}){
  if(rows.length>=40)throw Error('Up to 40 issues per report.');
  const category=select(categories,e.category||categories[0]),reference=field('text',e.reference,100),amount=field('text',e.cost,11);
  amount.inputMode='decimal';
  const cause=field('textarea',e.cause,400),action=field('textarea',e.action,400);
  const row=box('entry',box('grid',label('Job or reference',reference),label('Category',category),label('Estimated loss in B$ (optional)',amount)),
    box('grid',label('Cause or feedback',cause),label('Corrective action or next step',action)));
  const obj={reference,category,cause,action,cost:amount};
  rows.push(obj);
  row.append(btn('Remove entry',()=>{
   if([reference,cause,action,amount].some(f=>f.value)&&!confirm('Remove this entry from the draft?'))return;
   rows.splice(rows.indexOf(obj),1);row.remove();dirty=true;
  }));list.append(row);
  return reference;
 }
 for(const e of r.entries||[]){
  if(edit)add(e);
  else list.append(box('item',highlight(e.reference+' · '+e.category+(e.cost?' · '+cost(Math.round(Number(e.cost)*100)):'')),el('p',e.cause,'pre'),el('p','Next step — '+e.action,'pre')));
 }
 p.append(list);
 if(edit)p.append(btn('Add entry',()=>{add().focus();dirty=true;}));
 root.append(p);
 return submit=>{
  const entries=[];
  for(const row of rows){
   const e=Object.fromEntries(Object.entries(row).map(([key,f])=>[key,f.value.trim()]));
   for(const key of ['reference','cause','action'])if(submit&&!e[key])return invalid(row[key],'Fill in the reference, cause and action or remove this entry.');
   if(e.cost&&!/^[0-9]{1,8}(\.[0-9]{1,2})?$/.test(e.cost))return invalid(row.cost,'Enter an amount like 25.50 or leave it blank.');
   entries.push(e);
  }
  return entries;
 };
}
function makeMeasures(r,def,edit,review){
 const p=panel('KPI evidence'),rows={};
 p.id='report-evidence';
 p.append(muted(edit||review?'Enter counts for this period. Successes are eligible cases that met the standard. Enter zero in both boxes if no cases applied. Exclude approved exceptions and describe them in the report.':'Results show how many eligible cases met the standard. Approved exceptions and measures with no eligible cases are excluded.'));
 if(def.measures.some(m=>financialKeys.has(m.key))){
  p.append(el('p','Count assigned days for cash and terminal checks. All required terminals must be settled for the day to count as a success. Count each weekly reconciliation once, in the period when it was due. Overlapping monthly totals take precedence. Leave out payment details and customer financial information.','note'));
 }
 if(r.queue_unavailable)p.append(el('p','Queue evidence is unavailable. Verify job history before confirming counts.','note bad'));
 if(Object.keys(r.queue_counts||{}).length){
  p.append(el('p','Live queue activity fills empty counts. Check saved entries against current figures and include any work outside the queue. Proofs and handoffs count when due. Pending checks are excluded.','note'));
  p.append(link('Open production priority queue','/priority?mode=live'));
 }
 if(review)p.append(el('p','Check the evidence before acknowledging. Include a note if you change any counts.','note'));
 for(const m of def.measures){
  const source=r.queue_counts?.[m.key];
  const saved=r.evidence?.[m.key];
  const old=saved??(edit&&source?.eligible?source:null);
  const desc=box('',highlight(m.label),muted(percent(m.weight)+' weight · '+m.target+'% target'),muted(m.hint||''));
  if(source){
   desc.append(highlight('Queue · '+source.passed+' of '+source.eligible+(source.pending?' · '+source.pending+' pending':'')));
   if(source.exceptions.length){
    const list=el('details');list.append(el('summary','Misses and pending checks (up to 20)'));
    for(const item of source.exceptions)list.append(muted(item.ref+' · '+(item.pending?'Pending':'Missed')+' · '+instant(item.at)));
    desc.append(list);
   }
  }
  if(edit||review){
   const passed=field('number',old?.passed),eligible=field('number',old?.eligible);
   const result=el('span',null,'pill');
   const show=()=>{
    const n=passed.valueAsNumber,d=eligible.valueAsNumber;
    const invalid=n>d||!passed.validity.valid||!eligible.validity.valid;
    result.textContent=invalid?'Check':Number.isNaN(n+d)?'Pending':d===0?'N/A':percent(100*n/d);
    result.className='pill '+(invalid?'bad':n+d>=0&&d?(100*n/d>=m.target?'good':'warn'):'');
   };
   for(const f of [passed,eligible]){f.min='0';f.max=String(countLimit(r,m.key));f.step='1';f.inputMode='numeric';f.oninput=show;}
   show();
   passed.setAttribute('aria-label',m.label+' successes');eligible.setAttribute('aria-label',m.label+' eligible');
   if(source&&saved&&(source.passed!==saved.passed||source.eligible!==saved.eligible)){
    desc.append(muted('Saved counts differ from the current queue.'));
    desc.append(btn('Use queue counts',()=>{
     passed.value=source.passed;eligible.value=source.eligible;dirty=true;show();
    }));
   }
   rows[m.key]={passed,eligible};
   p.append(box('measure item',desc,label('Successes',passed),label('Eligible',eligible),result));
  }else p.append(box('bar item',box('fill',desc),highlight(old?.eligible?old.passed+' of '+old.eligible+' · '+percent(100*old.passed/old.eligible):old?'N/A':'Pending')));
 }
 root.append(p);
 return required=>{
  const evidence={};
  for(const [k,{passed,eligible}] of Object.entries(rows)){
   if(!required&&[passed,eligible].every(f=>!f.value&&!f.validity.badInput))continue;
   for(const f of [passed,eligible])if(f.value===''||!f.checkValidity())return invalid(f,'Enter a whole number from 0 to '+Number(f.max).toLocaleString('en-US')+'. Use zero if no cases apply.');
   if(+passed.value>+eligible.value)return invalid(passed,'Successes cannot exceed eligible cases.');
   evidence[k]={passed:+passed.value,eligible:+eligible.value};
  }
  return evidence;
 };
}
function reviewTools(r,readEvidence,review){
 const p=panel('Manager actions'),note=field('textarea'),why=label('Review or exception note',note,'Visible to the employee. Give a reason for changes, requests and exceptions. Only acknowledgement saves changes to KPI counts.');
 p.id='report-review';p.append(why);
 const send=(op,success,extra={},required=true)=>{
  if(required&&note.value.trim().length<3)return invalid(note,'Include a reason of at least three characters.');
  return write({op,id:r.id,version:r.version,note:note.value.trim(),...extra},success);
 };
 if(review){
  const acknowledge=btn('Acknowledge report',()=>{
   const evidence=readEvidence(true);if(!evidence)return;
   const changed=Object.keys(evidence).some(k=>['passed','eligible'].some(v=>evidence[k][v]!==r.evidence?.[k]?.[v]));
   return send('acknowledge','Report acknowledged.',{evidence},changed);
  },true);
  p.append(box('actions item',acknowledge,btn('Request correction',()=>send('return','Report returned for correction.'))));
 }
 if(r.waived)p.append(btn('Restore report',()=>send('restore','Report restored.')));
 else{
  const date=field('date'),section=el('details',null,'item');section.append(el('summary','Deadline and waiver'));
  section.append(muted('Use for approved leave or verified disruptions. Record the reason above. Waived reports are excluded from scoring.'),label('New due date in Nassau',date));
  section.append(box('actions item',btn('Extend deadline',()=>date.value?send('extend','Deadline updated.',{date:date.value}):invalid(date,'Choose a new due date.')),
   btn('Waive report',()=>{if(confirm('Exclude this report from quarterly scoring?'))return send('waive','Report waived.');})));
  p.append(section);
 }
 root.append(p);
}
function drawReport({report:r,history:events,today,definitions}){
 if(today)state.today=today;
 const def=definitions?.[r.lane]||state.definitions[r.lane],edit=!state.manager&&!r.waived&&state.today>=r.starts&&['draft','returned'].includes(r.state);
 const review=state.manager&&!r.waived&&r.state==='submitted';
 const firstDay=submitFrom(r);
 root.replaceChildren();current=r;dirty=false;
 heading(reportName(r),true);
 const bar=box('bar',btn('All reports',()=>{if(leave())home(true);}));
 bar.append(link('Download PDF',endpoint+'/'+encodeURIComponent(r.id)+'/pdf',true));
 $('status').textContent='';
 const head=panel('');
 head.append(box('bar',el('h2',personName(r.employee_id)+' · '+period(r)),badge(r)));
 head.append(el('p',(r.waived?'Waived':phases[r.state])+' · Due '+instant(r.due_at)+' Nassau time'));
 head.append(muted((r.first_submitted_at?'First submitted '+instant(r.first_submitted_at):'No complete submission yet')+(r.credit==null?'':' · '+r.credit+' / 1 reporting credit')));
 if(r.note)head.append(el('p','Manager note — '+r.note,'note pre'));
 if(!state.manager&&state.today<r.starts)head.append(el('p','You can start this draft on '+date(r.starts)+'.','note'));
 if(!r.waived&&!r.first_submitted_at){
  const prompt=edit&&state.today<firstDay?'Save your draft now. ':'';
  head.append(el('p',prompt+'Submit from '+date(firstDay)+'.'+
    (cadence(r)==='monthly'&&firstDay<r.ends?' The report covers the full calendar month even when the last working day falls earlier.':''),'note'));
 }
 if(state.manager&&r.urgent)head.append(el('p','Urgent · '+(r.fields?.decision||'Review this report promptly.'),'note bad'));
 if(r.training)trainingEvidence(head,r.training,true);
 root.append(bar,head);
 if(state.today<r.starts){
  if(state.manager)reviewTools(r,null,false);
  return;
 }
 const links=box('actions');
 function jump(text,id){
  const a=el('a',text);
  a.href='#'+id;links.append(a);
 }
 jump('Report','report-content');jump('KPI evidence','report-evidence');
 if(!state.manager&&edit)jump('Save or submit','report-save');
 if(state.manager)jump('Manager actions','report-review');
 head.append(links);
 showMetrics(r);
 const form=makeFields(r,def,edit),entries=makeEntries(r,edit),evidence=makeMeasures(r,def,edit,review);
 if(edit){
  function save(submit){
   const values=form(submit);if(!values)return;
   const items=entries(submit);if(!items)return;
   const counts=evidence(submit);if(!counts)return;
   return write({op:submit?'submit':'save',id:r.id,version:r.version,...values,entries:items,evidence:counts},submit?'Report submitted for review.':'Draft saved.');
  }
  const controls=panel('');controls.id='report-save';
  const send=btn(r.state==='returned'?'Resubmit report':'Submit report',()=>save(true),true);
  send.disabled=state.today<firstDay&&!r.first_submitted_at;
  controls.append(box('actions',btn('Save draft',()=>save(false)),send),muted(send.disabled?'Submission opens on '+date(firstDay)+'.':'Submitting confirms that you checked the figures and included all relevant exceptions.'));
  root.append(controls);
 }
 if(state.manager)reviewTools(r,evidence,review);
 const log=el('details',null,'panel');log.append(el('summary','Report history'));
 for(const h of events||[]){
  log.append(box('item',highlight('Version '+h.version+' · '+h.action.replaceAll('_',' ')),muted(instant(h.at)+' · '+h.actor),el('p',h.note||'','pre')));
 }
 root.append(log);
}
async function openReport(id){
 const result=await api('/'+encodeURIComponent(id));
 drawReport(result);setPage(result.report.id);
}
root.addEventListener('input',()=>{
 clearWarning();
 if(current||tab==='Working days'){
  dirty=true;$('status').textContent='';
 }
});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
$('logout').onclick=()=>run(async()=>{
 if(!leave())return;clear();
 try{await fetch('/api/logout',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});}finally{location.assign('/');}
});
run(async()=>{
 await load();
 const params=new URL(location.href).searchParams;
 const id=params.get('id');
 if(!id&&params.get('view')==='quarterly'){
  tab='Quarterly scores';
  if(state.today<'2027-01-01')quarter='2027 Q1';
 }
 home();
 if(id&&/^[0-9a-f-]{36}$/i.test(id))await openReport(id);
});
})();
