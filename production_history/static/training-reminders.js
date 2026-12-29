/* This notice belongs to the signed-in employee only. Recalculate on completion. */
(() => {
  'use strict';
  const area = document.getElementById('workspace') || document.getElementById('viewer');
  if (!area) return;
  let account = '', last = 0, request, serial = 0;
  const clear = () => {
    ++serial;
    request?.abort();
    document.getElementById('cu-training-reminder')?.remove();
    last = 0;
  };
  function display({pending, today}) {
    const old = document.getElementById('cu-training-reminder');
    if (!pending?.length) { old?.remove(); return; }
    const first = pending[0], overdue = pending.filter(x => x.due && x.due < today).length;
    let deadline = '';
    if (overdue) deadline = ' · ' + overdue + ' overdue';
    else if (first.due === today) deadline = ' · Due today';
    else if (first.due) deadline = ' · Due ' + new Date(first.due + 'T12:00:00Z')
      .toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});
    const summary = 'My training · ' + pending.length + ' outstanding' + deadline;
    if (old?.dataset.summary === summary && old.dataset.course === first.id) return;
    const box = document.createElement('aside');
    box.id='cu-training-reminder';
    box.className='cu-team-notice';
    box.setAttribute('aria-label','Training reminder');
    box.setAttribute('role','status');
    box.dataset.summary=summary;
    box.dataset.course=first.id;
    const link=document.createElement('a');
    link.textContent=summary;
    link.href='/hr/training';
    box.append(link);
    if (location.pathname==='/' || location.pathname==='/hr' || location.pathname==='/hr/training') {
      const course=document.createElement('a');
      course.textContent='Continue · '+first.title;
      course.href='/hr/training/'+encodeURIComponent(first.id);
      box.append(course);
    }
    if (old) old.replaceWith(box); else area.prepend(box);
  }
  async function refresh(force=false) {
    if (area.hidden || !account || document.hidden || (!force && Date.now()-last < 120000)) return;
    request?.abort();
    const ticket=++serial, controller=request=new AbortController();
    last=Date.now();
    const timeout=setTimeout(()=>controller.abort(),15000);
    try {
      const res=await fetch('/api/training/reminders',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
      if (ticket!==serial || area.hidden) return;
      if (!res.ok) {
        if (res.status===401 || res.status===403) clear();
        return;
      }
      const data=await res.json();
      if (ticket!==serial || area.hidden) return;
      if (data.user_id!==account) { clear(); return; }
      display(data);
    } catch { /* A failed background refresh must not interrupt the current task. */ }
    finally { clearTimeout(timeout); }
  }
  window.addEventListener('cu-team-status',event=>{
    const id=event.detail?.user_id;
    if (id!==account) { clear(); account=id; }
    refresh();
  });
  window.addEventListener('cu-team-clear',()=>{ account=''; clear(); });
  window.addEventListener('cu-training-changed',()=>{ clear(); refresh(true); });
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) refresh(true);});
  new MutationObserver(()=>{if (area.hidden) {account='';clear();}}).observe(area,{attributes:true,attributeFilter:['hidden']});
})();
