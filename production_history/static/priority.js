(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const zone = 'America/Nassau';
  const format = new Intl.DateTimeFormat('en-GB',{timeZone:zone,day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const clock = new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short',timeStyle:'short',hourCycle:'h23'});
  const display = iso => iso ? format.format(new Date(iso)) : 'No deadline';
  const local = iso => clock.format(new Date(iso)).replace(' ','T');
  // A browser might be in another time zone. Never let it shift a Nassau deadline.
  function deadline(value) {
    const utc = Date.parse(value + ':00Z');
    const dates = [4,5].map(offset => new Date(utc + offset * 3600000)).filter(d => local(d) === value);
    if (dates.length !== 1) throw Error('Choose an unambiguous time outside the daylight saving change.');
    return dates[0].toISOString();
  }
  const role = {production:'Production',assistant:'Order check',manager:'Final review'};
  const labels = {plan:'Schedule job',rank:'Change priority',start:'Start work',proof:'Record first proof',handoff:'Send to checks',
    note:'Add a note',hold:'Place on hold',resume:'Resume work',sign:'Sign check',reject:'Return for rework'};
  const errors = {
    VERSION_CONFLICT:'Another person updated this job. Copy your note and reload the queue before continuing.',
    JOB_LOCKED:'The production stage changed. Reload the queue.',
    INVALID_TRANSITION:'This action is no longer available. Check the production workflow and refresh.',
    INVALID_REQUEST:'Check the roles, deadline and note. All checks require different people.',
    REASON_REQUIRED:'Give a reason of at least three characters.',
    ACCESS_DENIED:'Your account does not have permission for this action.',
    NOT_FOUND:'This job is unavailable in the selected mode. Refresh the list.',
    CHECKS_REQUIRED:'Finish the production, order and manager checks before release.',
    REVIEWER_REQUIRED:'Choose an active production owner and order checker, then verify the final reviewer is independent.',
    LIVE_WORKFLOW_DISABLED:'Live scheduling is not enabled. Switch to TEST for practice.'
  };
  const params = new URLSearchParams(location.search);
  let mode = params.get('mode') === 'live' ? 'live' : 'test';
  let query = (params.get('q') || '').slice(0,100);
  let state = '', page = 1, queue = null, job = null, busy = false, dirty = false, historyTicket = 0;
  const test = () => mode === 'test';
  const node = (tag,text,cls) => {
    const n = document.createElement(tag);
    n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const label = id => queue.staff?.find(s => s.id === id)?.label || (id === queue.user_id ? 'You' : '');
  const stateName = s => Array.from($('state').options).find(o => o.value === s)?.textContent || 'Unscheduled';
  const owner = j => j.owner_id === queue.user_id;
  function message(id,text='',error=false) {
    $(id).textContent = text;
    $(id).dataset.error = String(error);
  }
  function lock(value) {
    busy = value;
    $('workspace').inert = value;
    $('workspace').setAttribute('aria-busy',String(value));
    for (const id of ['fields','close','logout','reload']) $(id).disabled = value;
  }
  function close() {
    job = null;
    dirty = false;
    historyTicket++;
    $('editor').close();
    $('trail').open = false;
    $('action-form').reset();
    for (const id of ['owner','assistant','cover','action','events','job-ref','job-title','job-summary','brief','last-note','milestones','signatures','stage-warning']) $(id).replaceChildren();
    $('open-job').href = '/jobs';
    message('feedback');
  }
  function clear() {
    close();
    $('workspace').hidden = true;
    $('rows').replaceChildren();
    $('query').value = '';
    $('logout').hidden = true;
    $('range').textContent = '';
    queue = null;
    window.CustomUShell?.clear();
  }
  async function call(body,url='/api/priority') {
    let response;
    try {
      response = await fetch(url,{method:'POST',cache:'no-store',credentials:'same-origin',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    } catch {
      throw Error('Connection lost. Reload the queue to verify any changes.');
    }
    if (response.status === 401 || response.status === 403) {
      clear();
      throw Error('Access unavailable. Sign in through Workspace or ask your administrator to check your permissions.');
    }
    let result;
    try { result = await response.json(); } catch { throw Error('Response unavailable. Reload the queue to verify any changes.'); }
    if (!response.ok || result?.error) throw Error(errors[result?.error] || 'The queue could not confirm this action. Refresh before retrying.');
    return result;
  }
  function choices(j) {
    const options = [];
    if (['completed','cancelled','ready'].includes(j.status)) return options;
    if (!j.version) return queue.admin ? ['plan'] : [];
    if (!j.job_hold) {
      if (j.can_sign) options.push('sign');
      if (owner(j) && (queue.can_progress || queue.admin)) {
        if (j.state === 'ready') options.push('start');
        if (j.state === 'active') {
          if (j.complexity !== 'none' && !j.proof_at) options.push('proof');
          else if (j.phase === 'qc' || (!j.phase && j.status === 'in_production')) options.push('handoff');
        }
      }
    }
    if (queue.admin) options.push('rank');
    if (!j.job_hold && (queue.admin || (owner(j) && queue.can_progress))) {
      if (['ready','active'].includes(j.state)) options.push('hold');
      if (j.state === 'blocked') options.push('resume');
    }
    if (owner(j) || queue.admin || [j.assistant_id,j.cover_id].includes(queue.user_id)) options.push('note');
    if (queue.admin) options.push('plan');
    if (!j.job_hold && j.can_reject) options.push('reject');
    return options;
  }
  function showRows() {
    const rows = $('rows');
    rows.replaceChildren();
    if (!queue.data.length) rows.append(node('p',query || state ? 'No matching jobs. Try another filter.' : 'No open jobs in this mode.','pq-empty'));
    for (const j of queue.data) {
      const row = node('article','','pq-grid');
      row.dataset.next = String(!!j.next);
      const rank = node('div',j.priority || '—','pq-rank');
      rank.setAttribute('aria-label',j.priority ? 'Priority ' + j.priority : 'Not scheduled');
      if (j.next) rank.append(node('small','Next'));
      const title = node('div','');
      title.append(node('strong',j.title || j.number), node('span',[j.number, label(j.owner_id) || j.job_assigned_to].filter(Boolean).join(' · '),'pq-meta'));
      const late = j.due_at && !j.handoff_at && Date.parse(j.due_at) < Date.now();
      const due = node('div',display(j.due_at),'pq-due' + (late ? ' pq-late' : ''));
      if (late) due.append(node('span','Overdue','pq-meta'));
      const info = node('div','','pq-info');
      info.append(node('span',j.job_hold ? 'On hold in Jobs' : stateName(j.state),'pq-chip pq-' + (j.job_hold ? 'blocked' : j.state)));
      if (j.state === 'checking') info.append(node('span',Object.keys(j.checks || {}).length + ' of 3 signed','pq-meta'));
      const first = choices(j)[0];
      const open = node('button',first === 'plan' ? 'Schedule' : first === 'start' ? 'Start work' : first === 'sign' ? 'Review check' : 'View job',j.next || first === 'sign' ? 'primary' : '');
      open.type = 'button';
      open.setAttribute('aria-label',open.textContent + ' · ' + j.number);
      open.onclick = () => openJob(j);
      row.append(rank,title,due,info,open);
      rows.append(row);
    }
    const start = (page-1)*50;
    $('range').textContent = (queue.data.length ? (start+1) + '–' + (start+queue.data.length) + ' of ' : '') + queue.total + (queue.total===1?' job':' jobs');
    $('prev').disabled = page <= 1;
    $('next').disabled = start+queue.data.length >= queue.total;
  }
  async function load(saved='') {
    if (busy) return;
    lock(true);
    queue = null;
    $('rows').replaceChildren();
    $('prev').disabled = $('next').disabled = true;
    $('range').textContent = '';
    $('mode').value = mode;
    $('state').value = state;
    $('query').value = query;
    $('scope').textContent = test() ? 'TEST · Practice jobs' : 'LIVE · Real jobs';
    $('scope').dataset.live = String(!test());
    $('jobs-link').href = '/jobs?mode=' + mode;
    $('performance-link').href = '/hr/reports?mode=' + mode;
    message('status',saved || 'Loading the queue…');
    try {
      const fetchPage = () => call({op:'list',is_test:test(),page,...(query?{q:query}:{}),...(state?{state}:{})});
      queue = await fetchPage();
      if (!queue.data.length && page>1) {
        page = 1;
        queue = await fetchPage();
      }
      showRows();
      $('workspace').hidden = false;
      $('logout').hidden = false;
      const url = new URL(location.href);
      url.searchParams.set('mode',mode);
      url.searchParams.delete('q');
      history.replaceState(null,'',url);
      message('status',saved);
    } catch(e) {
      message('status',(saved ? saved + ' ' : '') + e.message,true);
      if (!queue && $('workspace').hidden && !saved) {
        const link = node('a','Try again');
        link.href = location.href;
        $('status').append(' ',link);
      }
    } finally { lock(false); }
  }
  function staffSelect(id,kind,selected,placeholder) {
    const select = $(id);
    select.replaceChildren(new Option(placeholder,''));
    for (const staff of queue.staff || []) {
      if (!kind || staff.role === kind) select.add(new Option(staff.label,staff.id));
    }
    if (selected && !Array.from(select.options).some(o => o.value === selected)) select.add(new Option('Reassign unavailable account',''));
    select.value = selected || '';
  }
  function openJob(j) {
    if (busy) return;
    job = j;
    $('job-ref').textContent = mode.toUpperCase() + ' · ' + j.number;
    $('job-ref').dataset.live = String(!test());
    $('job-title').textContent = j.title || 'Production job';
    $('job-summary').textContent = [stateName(j.state),j.priority && 'Priority '+j.priority,j.due_at && 'Due '+display(j.due_at),
      j.job_due_date && 'Job due '+j.job_due_date].filter(Boolean).join(' · ');
    $('open-job').href = '/jobs?mode=' + mode + '&id=' + encodeURIComponent(j.id);
    const warning = j.job_hold ? 'Resume this job in Jobs & production first.' :
      j.state === 'blocked' ? 'On hold. ' + (j.hold_reason || '') :
      j.state === 'done' ? 'Checks complete. Continue in the production workflow to release this job.' :
      j.state === 'active' && j.phase && j.phase !== 'qc' ? 'Advance the job to quality control in the production workflow before handoff.' : '';
    $('stage-warning').textContent = warning;
    $('stage-warning').hidden = !warning;
    $('detail').hidden = !j.version && !j.job_instructions;
    $('brief').textContent = [...new Set([j.job_instructions,j.instructions].filter(Boolean))].join('\n') || 'No instructions recorded.';
    $('last-note').textContent = j.notes ? 'Note · ' + j.notes : '';
    const proof = j.complexity && j.complexity !== 'none' ? 'First proof within ' +
      ({simple:'4 working hours',moderate:'1 working day',complex:'2 working days'})[j.complexity] + (j.proof_due_at ? ' · Due '+display(j.proof_due_at) : '') : '';
    $('milestones').textContent = [proof,...[['Ready',j.ready_at],['Started',j.started_at],['Proof',j.proof_at],['Handoff',j.handoff_at]]
      .filter(([,value]) => value).map(([name,value]) => name+' '+display(value))].filter(Boolean).join(' · ');
    for (const [key,title] of Object.entries(role)) {
      const signature = j.checks?.[key];
      const signee = label(signature?.actor || ({production:j.owner_id,assistant:j.assistant_id,manager:j.cover_id})[key]);
      $('signatures').append(node('li',[title,signee,signature ? display(signature.at) : 'Pending',signature?.note].filter(Boolean).join(' · ')));
    }
    $('trail').hidden = !j.version;
    $('rank').value = j.priority || 10;
    $('due').value = j.due_at ? local(j.due_at) : j.job_due_date ? j.job_due_date + 'T17:00' : '';
    $('instructions').value = j.instructions || j.job_instructions || '';
    $('complexity').value = j.complexity || 'none';
    staffSelect('owner','production',j.owner_id,'Select production owner');
    $('owner').disabled = $('complexity').disabled = !!(j.proof_at || j.first_handoff_at || j.handoff_at);
    staffSelect('assistant','assistant',j.assistant_id,'Select order checker');
    staffSelect('cover',null,j.cover_id,'Administrator');
    $('staff-guide').hidden = $('owner').options.length > 1 && $('assistant').options.length > 1;
    const ops = choices(j);
    $('action-form').hidden = !ops.length;
    for (const op of ops) $('action').add(new Option(op === 'plan' && j.version ? 'Revise schedule' : labels[op],op));
    $('reload').hidden = true;
    updateAction();
    $('editor').showModal();
    $('editor').scrollTop = 0;
  }
  function updateAction() {
    const op = $('action').value;
    const hints = {
      plan: job.version ? 'Changes to instructions or staffing can require fresh checks. Use Change priority to move the job only.' :
        'Schedule when the brief and files are ready. This starts the proof clock and requires all three checks before release.',
      rank:'A smaller number moves the job up. Enter the approved reason for changing the order.',
      start: job.next ? 'Check the artwork, dimensions, finish and special instructions. Record the details you verified.' : 'Another job is ahead. Record why this job needs to start first and what you checked.',
      proof:'Record the time the first usable proof is sent. Artwork approval stays in the job workflow.',
      handoff:'Record the stage finish time and send the job for three independent checks.',
      hold:'Record the blocker, the next action, who owns it and when to follow up.',
      resume:'Explain how the blocker was resolved.',
      note:'Record instructions, a change or a proposed solution. Use the performance page for private review notes.',
      sign:'Review the work order and all special instructions. Record what you checked.',
      reject:'Describe what must be corrected. The team will need to repeat the checks.'
    };
    $('hint').textContent = hints[op] || '';
    $('plan-fields').hidden = $('plan-fields').disabled = op !== 'plan';
    $('documented-label').hidden = $('documented').disabled = op !== 'start';
    $('pause-label').hidden = $('pause').disabled = !(queue.admin && op === 'resume' && job.complexity !== 'none' && !job.proof_at);
    $('pause').checked = false;
    $('missed-label').hidden = $('missed').disabled = !(queue.admin && op === 'reject');
    $('missed').value = '';
    $('rank-fields').hidden = $('rank-fields').disabled = !['rank','plan'].includes(op);
    $('note-label').textContent = op === 'sign' ? 'Check record' : op === 'note' ? 'Job note' : 'Reason or reference';
    const acknowledgements = {
      production:'I checked the artwork, first item and hidden finishing details before packing.',
      assistant:'I checked quantities, finish and special instructions against the work order.',
      manager:'I reviewed the previous checks and inspected the finished job.'
    };
    const confirmation = op === 'sign' ? acknowledgements[job.can_sign] :
      op === 'reject' ? 'I found an issue and understand that all three checks must be repeated.' :
      op === 'plan' && !job.version ? 'The brief and required files are ready.' : '';
    $('confirmation').textContent = confirmation || '';
    $('confirm').required = !!confirmation;
    $('confirm').checked = false;
    $('confirm-label').hidden = !confirmation;
    $('save').textContent = $('action').selectedOptions[0]?.textContent || 'Save';
    message('feedback');
  }
  function command() {
    const op = $('action').value;
    if (!choices(job).includes(op)) throw Error('Select an available action.');
    const note = $('note').value.trim();
    if (note.length < 3) throw Error('Enter a note of at least three characters.');
    const payload = {op,is_test:test(),id:job.id,version:job.version,job_version:job.job_version,note};
    if (op === 'plan' || op === 'rank') payload.priority = Number($('rank').value);
    if (op === 'plan') {
      const ids = [$('owner').value,$('assistant').value,$('cover').value || null];
      if (new Set(ids).size !== ids.length) throw Error('Choose a different person for each check.');
      const instructions = $('instructions').value.trim();
      if (!instructions) throw Error('Record the job instructions before scheduling.');
      Object.assign(payload,{instructions,due_at:deadline($('due').value),owner_id:ids[0],assistant_id:ids[1],
        cover_id:ids[2],complexity:$('complexity').value});
    }
    if (op === 'sign') payload.confirm = $('confirm').checked;
    if (op === 'start') payload.documented = $('documented').value === 'yes';
    if (queue.admin && op === 'resume' && !$('pause').disabled && $('pause').checked) payload.approve_pause = true;
    if (queue.admin && op === 'reject' && $('missed').value) payload.missed_check = $('missed').value;
    return payload;
  }
  function discard() { return !dirty || window.confirm('Discard your unsaved changes?'); }
  $('action-form').onsubmit = async event => {
    event.preventDefault();
    if (busy || !job || !event.target.reportValidity()) return;
    let payload;
    try { payload = command(); } catch(e) { message('feedback',e.message,true); return; }
    const reference = job.number;
    lock(true);
    message('feedback','Saving…');
    try {
      const result = await call(payload);
      if (!result?.ok) throw Error('Save unconfirmed. Reload the queue to verify this job.');
    } catch(e) {
      if (!job) message('status',e.message,true);
      else {
        message('feedback',e.message,true);
        $('feedback').focus();
        $('reload').hidden = false;
      }
      return;
    } finally { lock(false); }
    close();
    await load(reference + ' updated.');
  };
  $('action').onchange = updateAction;
  $('action-form').oninput = e => { if (e.target !== $('action')) dirty = true; };
  $('editor').oncancel = e => { e.preventDefault(); if (!busy && discard()) close(); };
  $('close').onclick = () => { if (!busy && discard()) close(); };
  $('reload').onclick = () => { if (!busy && discard()) { close(); load(); } };
  $('trail').ontoggle = async () => {
    if (!$('trail').open || !job || busy) return;
    const stamp = ++historyTicket;
    $('events').replaceChildren(node('li','Loading…'));
    try {
      const {data} = await call({op:'history',is_test:test(),id:job.id});
      if (stamp !== historyTicket) return;
      $('events').replaceChildren(...data.map(e => node('li',
        [display(e.at),labels[e.op] || e.op,label(e.actor),e.priority && 'Priority ' + e.priority,
          e.due_at && 'Due ' + display(e.due_at),e.note].filter(Boolean).join(' · '))));
      if (!data.length) $('events').append(node('li','No entries yet.'));
    } catch(e) {
      if (!job) message('status',e.message,true);
      else if (stamp === historyTicket) $('events').replaceChildren(node('li',e.message));
    }
  };
  function search() {
    if (busy) return;
    page = 1;
    query = $('query').value.trim();
    state = $('state').value;
    mode = $('mode').value;
    load();
  }
  $('mode').onchange = () => { $('query').value = ''; $('state').value = ''; search(); };
  $('state').onchange = search;
  $('filters').onsubmit = e => { e.preventDefault(); search(); };
  $('prev').onclick = () => { if (!busy && page > 1) { page--; load(); } };
  $('next').onclick = () => { if (!busy && queue && page * 50 < queue.total) { page++; load(); } };
  $('logout').onclick = async () => {
    if (busy || !discard()) return;
    lock(true);
    clear();
    try { await call({},'/api/logout'); message('status','Signed out.'); }
    catch { message('status','Sign-out unconfirmed. Return to Workspace to check your session.',true); }
    finally { lock(false); }
  };
  window.addEventListener('beforeunload',e => {
    if (dirty || (busy && job)) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('pageshow',e => { if (e.persisted) { clear(); location.reload(); } });
  load();
})();
