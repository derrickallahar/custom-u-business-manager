/* Authenticated quote response notifications, independent of employee/HR records. */
(()=>{'use strict';let epoch=0,busy=false,denied=false;const area=()=>document.getElementById('workspace')||document.getElementById('viewer');
function clear(){epoch++;document.getElementById('cu-quote-notice')?.remove();}
async function refresh(){const root=area();if(!root||root.hidden){clear();denied=false;return;}if(document.hidden||busy||denied)return;busy=true;const ticket=epoch,controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{const r=await fetch('/api/quote-responses?op=notifications',{credentials:'same-origin',cache:'no-store',signal:controller.signal});if(ticket!==epoch||root.hidden)return;if(!r.ok){if(r.status===401||r.status===403){clear();denied=true;}return;}const d=await r.json();if(ticket!==epoch||root.hidden)return;let box=document.getElementById('cu-quote-notice');if(!box){box=document.createElement('aside');box.id='cu-quote-notice';box.className='cu-team-notice';box.setAttribute('aria-label','Quote response notifications');root.prepend(box);}box.replaceChildren();const a=document.createElement('a');a.href='/quote-responses';a.textContent=d.unread?'Quote responses · '+d.unread+' unread':'Quote responses';box.append(a);
 }catch{}finally{clearTimeout(timer);busy=false;}}
function boot(){const root=area();if(root)new MutationObserver(()=>{if(root.hidden){clear();denied=false;}else refresh();}).observe(root,{attributes:true,attributeFilter:['hidden']});refresh();setInterval(refresh,15000);document.addEventListener('visibilitychange',refresh);window.addEventListener('cu-quote-read',refresh);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
