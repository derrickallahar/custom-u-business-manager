/* Keep private report reminders tied to the current workspace session. */
(() => {
  'use strict';
  const area = document.getElementById('workspace') || document.getElementById('viewer');
  if (!area) return;
  const when = new Intl.DateTimeFormat('en-US', {
    month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZone:'America/Nassau'
  });
  const labels = {
    soon:'Due soon', today:'Due today', late:'Overdue', escalation:'Staff report overdue',
    returned:'Correction requested', review:'Ready for review', urgent:'Urgent flag for review'
  };
  let account = '', ticket = 0, last = 0, request;
  const notice = () => document.getElementById('cu-report-reminder');
  function clear() {
    ++ticket;
    request?.abort();
    notice()?.remove();
    document.getElementById('cu-kpi-link')?.remove();
    document.body.classList.remove('cu-no-reports');
    last = 0;
  }
  // Only the dashboard shows a shortcut. The notice never contains results.
  function dashboard(enrolled) {
    const existing = document.getElementById('cu-kpi-link');
    if (location.pathname !== '/' || enrolled !== true) { existing?.remove(); return; }
    if (existing) return;
    const panel = document.createElement('aside');
    panel.id = 'cu-kpi-link';
    panel.className = 'cu-team-notice';
    const link = document.createElement('a'), scores = document.createElement('a');
    link.href = '/hr/reports';
    link.textContent = 'Reports';
    scores.href = '/hr/reports?view=quarterly';
    scores.textContent = 'Quarterly scores';
    panel.append(link, scores, 'From January 2027 · Role KPIs 85 points · Training 10 · Reports 5');
    area.prepend(panel);
  }
  function display(rows) {
    if (!rows?.length) { notice()?.remove(); return; }
    const summary = JSON.stringify(rows);
    if (notice()?.dataset.summary === summary) return;
    const box = document.createElement('aside');
    box.id = 'cu-report-reminder';
    box.className = 'cu-team-notice';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-label', 'Report reminders');
    box.dataset.summary = summary;
    for (const row of rows.slice(0, 3)) {
      const link = document.createElement('a');
      link.href = '/hr/reports?id=' + encodeURIComponent(row.id);
      const title = row.lane === 'weekly' ? 'Weekly report' : 'Monthly report';
      const due = ['returned','review','urgent'].includes(row.event) ? '' : ' · ' + when.format(new Date(row.due_at)) + ' Nassau';
      link.textContent = title + ' · ' + labels[row.event] + due;
      box.append(link);
    }
    if (rows.length > 3) {
      const link = document.createElement('a');
      link.href = '/hr/reports';
      link.textContent = 'View all ' + rows.length + ' report notices';
      box.append(link);
    }
    if (notice()) notice().replaceWith(box); else area.prepend(box);
  }
  async function refresh(force=false) {
    if (!account || area.hidden || document.hidden || (!force && Date.now()-last < 90000)) return;
    request?.abort();
    const id = ++ticket, controller = request = new AbortController();
    last = Date.now();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch('/api/hr/report-alerts', {credentials:'same-origin', cache:'no-store', signal:controller.signal});
      if (id !== ticket || area.hidden) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) clear();
        return;
      }
      const data = await res.json();
      if (id !== ticket || area.hidden) return;
      if (data.user_id !== account) { clear(); return; }
      document.body.classList.toggle('cu-no-reports',data.enrolled===false);
      dashboard(data.enrolled);
      display(data.pending);
    } catch { /* A background alert failure must not interrupt work. */ }
    finally { clearTimeout(timeout); }
  }
  window.addEventListener('cu-team-status', event => {
    const id = event.detail?.user_id;
    if (id !== account) { clear(); account = id; }
    refresh();
  });
  window.addEventListener('cu-team-clear', () => { account=''; clear(); });
  window.addEventListener('cu-reports-changed', () => { clear(); refresh(true); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
  new MutationObserver(() => { if (area.hidden) { account=''; clear(); } })
    .observe(area, {attributes:true, attributeFilter:['hidden']});
})();
