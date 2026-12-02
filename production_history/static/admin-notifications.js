/* Admin-only dashboard feed. Email preferences belong to the signed-in admin. */
(()=>{
'use strict';
if(location.pathname!=='/')return;
const area=()=>document.querySelector('#viewer:not([hidden]),#workspace:not([hidden])');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const isoDate=/^\d{4}-\d\d-\d\d$/;
let root=null,notice=null,last='',epoch=0,loading=false,writing=false,forbidden=false;
const alertName={time_off:'Time-off request',early_start:'Early-start request',training:'Training result'};
const emailStates={pending:'Email queued',attempted:'Email outcome not recorded',accepted:'Email accepted by provider',rejected:'Email rejected by provider',uncertain:'Email delivery uncertain'};
function element(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function button(text,action){const b=element('button',text);b.type='button';b.onclick=action;return b;}
function clear(){epoch++;root?.remove();root=null;notice=null;last='';forbidden=false;}
function msg(text){if(notice)notice.textContent=text;}
async function api(path,body){
 const response=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
   headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});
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
 finally{writing=false;if(ticket===epoch&&root){for(const b of root.querySelectorAll('button,input'))b.disabled=false;const pref=root.querySelector('#cu-admin-alert-email');if(pref)pref.disabled=pref.dataset.available!=='true';}}
}
function render(d){
 const target=area();if(!target)return;
 if(!root){root=element('section',undefined,'cu-admin-alerts');root.id='cu-admin-alerts';root.setAttribute('aria-label','Admin notifications');target.prepend(root);}
 const oldText=notice?.textContent||'';
 const head=element('h2','Admin notifications'+(d.unread?' · '+d.unread+' unread':''));
 notice=element('p',oldText,'cu-admin-alert-status');notice.setAttribute('role','status');
 const pref=element('input');pref.type='checkbox';pref.id='cu-admin-alert-email';pref.checked=d.email_enabled===true;
 pref.dataset.available=String(d.email_available===true||d.email_enabled===true);pref.disabled=pref.dataset.available!=='true';
 pref.onchange=()=>{const on=pref.checked;pref.checked=!on;change({op:'preference',enabled:on},on?'Email alerts are on.':'Email alerts are off.');};
 const mat=element('label');mat.append(pref,document.createTextNode(' Email me about new requests and training results'));
 const help=element('p',d.email_available?'Alerts go to '+d.confirmed_email+'. Leave reasons and test scores stay in Business Manager.':'Email alerts are not available for this inbox right now. Dashboard alerts still appear here.');
 const list=element('ul');
 for(const row of d.data||[]){
  if(!Object.hasOwn(alertName,row.kind))continue;
  const item=element('li');item.dataset.unread=String(!row.seen);
  const title=element('strong',alertName[row.kind]+' · '+row.employee);
  const details=row.detail||{};
  const text=row.kind==='training'?
   [details.course_title,details.course_edition?'Edition '+details.course_edition:'',details.passed?'Passed':'Not passed',Number.isInteger(details.score)?details.score+'%':''].filter(Boolean).join(' · '):
   [details.start_date,details.end_date&&details.end_date!==details.start_date?'to '+details.end_date:'',details.start_time||'',row.request_status||''].filter(Boolean).join(' · ');
  const actions=element('div',undefined,'cu-admin-alert-actions');
  const open=element('a',row.kind==='training'?'View training results':'Review request');open.href=linkFor(row);actions.append(open);
  if(!row.seen)actions.append(button('Mark read',()=>change({op:'seen',id:row.id},'Alert marked read.')));
  const delivery=Object.hasOwn(emailStates,row.email_state)?emailStates[row.email_state]:'';
  if(delivery)actions.append(element('small',delivery));
  item.append(title,element('p',text),actions);list.append(item);
 }
 root.replaceChildren(head,mat,help,notice);
 if(d.has_queued&&d.email_enabled&&d.email_available)root.append(button('Send queued alert emails',()=>change({op:'dispatch'},'Queued alert delivery started.')));
 if(list.children.length)root.append(list);else root.append(element('p','No requests or training results to review yet.'));
}
async function refresh(force=false){
 if(!area()){clear();return;}
 if(forbidden||(!force&&(loading||writing)))return;
 const ticket=epoch;loading=true;
 try{const d=await api('/api/admin-notifications');if(!d||ticket!==epoch||!area())return;const key=JSON.stringify(d);if(key!==last){last=key;render(d);}}
 catch{if(ticket===epoch&&notice)msg('Could not refresh admin alerts.');}
 finally{loading=false;}
}
function boot(){
 for(const el of document.querySelectorAll('#viewer,#workspace'))new MutationObserver(()=>{if(!area())clear();else refresh();}).observe(el,{attributes:true,attributeFilter:['hidden']});
 window.addEventListener('cu-team-clear',clear);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 refresh();setInterval(()=>{if(!document.hidden)refresh();},15000);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
