/* Admin-only dashboard feed. Email preferences belong to the signed-in admin. */
(()=>{
'use strict';
if(location.pathname!=='/')return;
const area=()=>document.querySelector('#viewer:not([hidden]),#workspace:not([hidden])');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const isoDate=/^\d{4}-\d\d-\d\d$/;
let root=null,notice=null,last='',epoch=0,loading=false,writing=false,forbidden=false;
let feed=null,revision=0;
const reading=new Set();
// null selects Unread. Each page in Read remembers only its cursor, never
// an employee name or result. All folder state is cleared on sign-out.
let readPages=null;
const readTime=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Nassau'});
const alertName={time_off:'Time-off request',early_start:'Early-start request',training:'Training result'};
const emailStates={pending:'Email queued',attempted:'Email outcome not recorded',accepted:'Email accepted by provider',rejected:'Email rejected by provider',uncertain:'Email delivery uncertain'};
function element(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function button(text,action){const b=element('button',text);b.type='button';b.onclick=action;return b;}
function clear(){
 epoch++;revision++;reading.clear();feed=null;readPages=null;loading=false;writing=false;
 root?.remove();root=null;notice=null;last='';forbidden=false;
}
function msg(text){if(notice)notice.textContent=text;}
async function api(path,body){
 const ticket=epoch;
 const response=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
   keepalive:body?.op==='seen',
   headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});
 if(ticket!==epoch)return null;
 if(response.status===403||response.status===401){clear();forbidden=response.status===403;return null;}
 if(!response.ok){let error;try{error=(await response.json()).error;}catch{}throw Error(error==='ADMIN_EMAIL_BUSY'?'Email dispatch is busy. Try again in a moment.':'Could not update admin alerts. Try again.');}
 return response.json();
}
function linkFor(row){
 const d=row.detail||{};
 if(row.kind==='training'&&uuid.test(d.course_id||''))return '/hr/training/'+d.course_id+'?results=1';
 if((row.kind==='time_off'||row.kind==='early_start')&&uuid.test(row.source_id||'')&&isoDate.test(d.start_date||'')){
  return '/hr?view=requests&date='+encodeURIComponent(d.start_date)+'&request='+encodeURIComponent(row.source_id);
 }
 return row.kind==='training'?'/hr/training':'/hr?view=requests';
}
async function change(p,success){
 if(writing)return;
 const ticket=epoch;writing=true;
 for(const b of root?.querySelectorAll('button,input')||[])b.disabled=true;
 try{const result=await api('/api/admin-notifications/action',p);if(result&&ticket===epoch){last='';await refresh(true);msg(success);}}
 catch(err){if(ticket===epoch)msg(err.message);}
 finally{if(ticket===epoch){writing=false;lock();}}
}
function lock(){
 if(!root)return;
 for(const control of root.querySelectorAll('button,input')){
  control.disabled=writing||control.dataset.available==='false'||reading.has(control.dataset.alertId)||
   (reading.size>0&&control.dataset.folder!==undefined);
 }
}
function display(d){
 // Also filter mixed lists served during a rolling deployment.
 const history=readPages!==null;
 const next={...d,data:(d.data||[]).filter(row=>Boolean(row.seen)===history&&Object.hasOwn(alertName,row.kind))};
 const key=JSON.stringify([readPages,next]);
 if(key===last)return;
 feed=next;last=key;render(next);lock();
}
async function markRead(id){
 if(readPages!==null||reading.has(id)||!feed?.data.some(row=>row.id===id))return;
 const ticket=epoch;
 reading.add(id);lock();msg('');
 try{
  const result=await api('/api/admin-notifications/action',{op:'seen',id});
  if(ticket!==epoch||!area())return;
  if(!result?.saved)throw Error('Read receipt was not saved.');
  // Remove the row only after acknowledgement, even if the next poll fails.
  // A poll started before this write must never restore a dismissed alert.
  if(readPages===null&&feed?.data.some(row=>row.id===id)){
   display({...feed,data:feed.data.filter(row=>row.id!==id),unread:Math.max(0,feed.unread-1)});
   msg('Notification marked read.');
  }
  void refresh(true);
 }catch{
  if(ticket===epoch)msg('Could not mark this notification as read. Please try again.');
 }finally{
  if(ticket===epoch){reading.delete(id);lock();}
 }
}
function render(d){
 const target=area();if(!target)return;
 if(!root){root=element('section',undefined,'cu-admin-alerts');root.id='cu-admin-alerts';root.setAttribute('aria-label','Admin notifications');target.prepend(root);}
 const oldText=notice?.textContent||'';
 const head=element('h2','Admin notifications'+(d.unread?' · '+d.unread+' unread':''));
 const history=readPages!==null;
 const folders=element('div',undefined,'cu-admin-folders');
 folders.setAttribute('role','group');folders.setAttribute('aria-label','Notification folders');
 for(const [name,selected] of [['Unread',!history],['Read',history]]){
  const b=button(name,()=>refresh(true,name==='Read'?[]:null));
  b.dataset.folder=name;b.setAttribute('aria-pressed',String(selected));folders.append(b);
 }
 const heading=element('div',undefined,'cu-admin-heading');heading.append(head,folders);
 notice=element('p',oldText,'cu-admin-alert-status');notice.setAttribute('role','status');
 const pref=element('input');pref.type='checkbox';pref.id='cu-admin-alert-email';pref.checked=d.email_enabled===true;
 pref.dataset.available=String(d.email_available===true||d.email_enabled===true);pref.disabled=pref.dataset.available!=='true';
 pref.onchange=()=>{const on=pref.checked;pref.checked=!on;change({op:'preference',enabled:on},on?'Email alerts are on.':'Email alerts are off.');};
 const mat=element('label');mat.append(pref,document.createTextNode(' Email me about new requests and training results'));
 const help=element('p',d.email_available?'Alerts go to '+d.confirmed_email+'. Leave reasons and test scores stay in Business Manager.':'Email alerts are not available for this inbox right now. Dashboard alerts still appear here.');
 const list=element('ul');
 for(const row of d.data||[]){
  const item=element('li');item.dataset.unread=String(!row.seen);
  const title=element('strong',alertName[row.kind]+' · '+row.employee);
  const details=row.detail||{};
  const text=row.kind==='training'?
   [details.course_title,details.course_edition?'Edition '+details.course_edition:'',details.passed?'Passed':'Not passed',Number.isInteger(details.score)?details.score+'%':''].filter(Boolean).join(' · '):
   [details.start_date,details.end_date&&details.end_date!==details.start_date?'to '+details.end_date:'',details.start_time||'',row.request_status||''].filter(Boolean).join(' · ');
  const actions=element('div',undefined,'cu-admin-alert-actions');
  const open=element('a',row.kind==='training'?'View training results':'Review request');open.href=linkFor(row);actions.append(open);
  if(!row.seen){
   // Native links still support keyboard, same-tab and new-tab navigation.
   open.addEventListener('click',()=>markRead(row.id));
   open.addEventListener('auxclick',event=>{if(event.button===1)markRead(row.id);});
   const read=button('Mark read',()=>markRead(row.id));read.dataset.alertId=row.id;
   actions.append(read);
  }else if(row.read_at&&Number.isFinite(Date.parse(row.read_at))){
   actions.append(element('small','Read '+readTime.format(new Date(row.read_at))));
  }
  const delivery=Object.hasOwn(emailStates,row.email_state)?emailStates[row.email_state]:'';
  if(delivery)actions.append(element('small',delivery));
  item.append(title,element('p',text),actions);list.append(item);
 }
 root.replaceChildren(heading,mat,help,notice);
 if(d.has_queued&&d.email_enabled&&d.email_available)root.append(button('Send queued alert emails',()=>change({op:'dispatch'},'Queued alert delivery started.')));
 if(list.children.length)root.append(list);
 else root.append(element('p',history?'No read notifications yet.':d.unread?'Loading unread notifications…':'No unread notifications.'));
 if(history&&(readPages.length||d.has_more)){
  const pager=element('div',undefined,'cu-admin-alert-actions');
  if(readPages.length)pager.append(button('Newer',()=>refresh(true,readPages.slice(0,-1))));
  if(d.has_more&&d.data.length)pager.append(button('Older',()=>refresh(true,[...readPages,d.data.at(-1).id])));
  root.append(pager);
 }
}
async function refresh(force=false,pages=readPages){
 if(!area()){clear();return;}
 if(forbidden||(!force&&(loading||writing)))return;
 const ticket=++revision;loading=true;
 const params=new URLSearchParams();
 if(pages!==null)params.set('folder','read');
 if(pages?.length)params.set('before',pages.at(-1));
 try{
  const d=await api('/api/admin-notifications'+(pages===null?'':'?'+params));
  if(!d||ticket!==revision||!area())return;
  if(pages!==readPages||notice?.textContent==='Could not refresh admin alerts.')msg('');
  readPages=pages;display(d);
 }
 catch{if(ticket===revision&&notice)msg('Could not refresh admin alerts.');}
 finally{if(ticket===revision)loading=false;}
}
function boot(){
 for(const el of document.querySelectorAll('#viewer,#workspace'))new MutationObserver(()=>{if(!area())clear();else refresh();}).observe(el,{attributes:true,attributeFilter:['hidden']});
 window.addEventListener('cu-team-clear',clear);
 window.addEventListener('pageshow',event=>{if(event.persisted)refresh(true);});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 refresh();setInterval(()=>{if(!document.hidden)refresh();},15000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
