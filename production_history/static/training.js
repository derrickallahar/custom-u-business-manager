(() => {
'use strict';
const $=id=>document.getElementById(id),node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const link=(text,url)=>{const a=node('a',text);a.href=url;return a;},date=v=>v?new Intl.DateTimeFormat('en-US',{timeZone:'America/Nassau',dateStyle:'medium',timeStyle:'short'}).format(new Date(v)):'—';
let canReviewAttempts=false,state=null,current=null,busy=false,pending=null,lessonIndex=0,quizOpen=false,dirty=false;
const errors={ACCESS_DENIED:'You do not have access to this action. Sign in again or ask an administrator.',LOGIN_REQUIRED:'Please sign in again.',VERSION_CONFLICT:'This course changed. Reopen it and review the latest version before saving.',COURSE_LOCKED:'This edition is locked. Create a new edition to change its content.',COURSE_NOT_PUBLISHED:'Publish the course before assigning it or recording training.',READ_LESSONS_FIRST:'Read and mark every lesson before submitting the test.',ANSWER_EVERY_QUESTION:'Select one answer for every question.',INVALID_TRAINING_DATA:'Check every field, question, answer and date.',REQUEST_CONFLICT:'This request has already been used for different data. Reopen the course.',NOT_FOUND:'This course is not available to your account.',STAFF_REQUIRED:'An employee selection is no longer valid. Reopen the course.',TRAINING_RETAKE_LOCKED:'Training is locked after a failed test. Reload the course to see when it reopens.',TRAINING_HISTORY_LIMIT:'Training history needs administrator review before more results can be saved.'};
function message(s,error=false){$('status').textContent=s;$('status').dataset.error=String(error);}
function clear(){canReviewAttempts=false;state=current=pending=null;dirty=false;$('workspace').hidden=true;$('content').replaceChildren();$('identity').textContent='';$('retry').hidden=true;window.CustomUShell?.clear();}
async function api(path,body){let r,d;try{r=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});}catch{throw Object.assign(Error('Connection interrupted. The last action may have saved; use Retry or reopen this course to check.'),{uncertain:!!body});}
 if(r.status===401||r.status===403){clear();throw Error('Access ended. Return to the dashboard to sign in or ask an administrator to check access.');}
 try{d=await r.json();}catch{throw Object.assign(Error('The response could not be read. The last action is not confirmed.'),{uncertain:!!body});}
 if(!r.ok||d.error)throw Object.assign(Error(errors[d.error]||'The request failed. Reopen the course to check saved progress.'),{uncertain:!!body&&r.status>=500,code:d.error});return d;
}
function controls(){for(const x of $('workspace').querySelectorAll('button,input,textarea,select'))x.disabled=busy||!!pending||x.dataset.locked==='true';$('retry').hidden=!pending;$('retry-action').disabled=busy;}
async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){message(e.message,true);}finally{busy=false;controls();}}
function button(text,fn,cls){const b=node('button',text,cls);b.type='button';b.addEventListener('click',()=>{if(!busy&&!pending)run(fn);});return b;}
function badge(s){return node('span',s,'badge');}
function statusOf(p){return p?.completed_at?'Completed':p?'In progress':'Not started';}
function input(label,type,value,required=true,max){const l=node('label',label),x=node(type==='textarea'?'textarea':'input');if(type!=='textarea')x.type=type;x.value=value??'';x.required=required;if(max)x.maxLength=max;l.append(x);return {label:l,input:x};}
function card(title){const c=node('section',undefined,'card');if(title)c.append(node('h2',title));return c;}
function lessonBody(value){
 const div=node('div',undefined,'lesson-body');
 const safeHosts=new Set(['support.xtool.com','www.youtube.com','youtu.be','help.cricut.com','www.rolanddga.com','downloadcenter.rolanddg.com','support.eufymake.com','service.eufymake.com','www.support.xerox.com','www.eufymake.com','www.xtool.com','support.eufy.com','www.cricut.com','www.xerox.com','download.support.xerox.com','wiki.eufymake.com','creativehousewives.com']);
 for(const token of value.split(/(https:\/\/[^\s<>"']+)/g)){
  let target;try{target=new URL(token);}catch{}
  if(target?.protocol==='https:'&&!target.username&&!target.password&&!target.port&&safeHosts.has(target.hostname)){
   const a=link(token,target.href);a.target='_blank';a.rel='noopener noreferrer';div.append(a);
  }else div.append(document.createTextNode(token));
 }
 return div;
}
function courseLink(id){return '/hr/training/'+encodeURIComponent(id);}
async function sendPending(){const item=pending;if(!item)return;let r;try{r=await api('/api/training/action',item.payload);}catch(e){if(!e.uncertain)pending=null;if(e.code==='TRAINING_RETAKE_LOCKED'&&current){dirty=false;await getCourse(current.course.id);renderCourse();}throw e;}
 pending=null;dirty=false;
 if(['submit','archive','assign'].includes(item.payload.op))window.dispatchEvent(new CustomEvent('cu-training-changed'));
 await item.success(r);
}
async function act(payload,success){if(pending)return;pending={payload:{...payload,request_id:crypto.randomUUID()},success};controls();await sendPending();}
$('retry-action').onclick=()=>run(sendPending);
$('logout').onclick=()=>run(async()=>{await api('/api/logout',{});clear();location.assign('/');});
window.addEventListener('beforeunload',e=>{if(dirty||pending){e.preventDefault();e.returnValue='';}});
function renderList(){const out=$('content');out.replaceChildren();const head=card('My training');head.append(node('p','Complete assigned courses and revisit published guides. Completion belongs to your account and the exact course edition.'));const actions=node('div',undefined,'actions');if(state.manager)actions.append(link('Create training','/hr/training/new'));actions.append(link('Back to HR','/hr'));head.append(actions);out.append(head);
 for(const item of state.retake_notices||[]){
  const notice=card('Training available again');
  notice.setAttribute('role','status');
  notice.append(node('p','Review the lessons, then retake the quiz when you’re ready.'),link(item.title,courseLink(item.course_id)),
   button('Dismiss reminder',async()=>{await act({op:'ack_retake',id:item.course_id,notice_id:item.notice_id},async()=>{state=await api('/api/training?op=list');renderList();});}));
  out.append(notice);
 }
 const priority=c=>c.assigned&&c.status==='published'&&!c.progress?.completed_at;
 const courses=[...state.courses].sort((a,b)=>Number(priority(b))-Number(priority(a))||(priority(a)?(a.due_date||'9999').localeCompare(b.due_date||'9999'):0));if(!courses.length)out.append(node('p','No published training is available yet.','card empty'));
 const grid=node('div',undefined,'grid');for(const c of courses){const box=card(c.title);box.append(badge('Edition '+c.edition),node('p',c.summary),node('p',`${c.estimated_minutes} minutes · ${c.lesson_count} lessons · ${c.question_count} questions · Pass ${c.pass_percent}%`),node('p',statusOf(c.progress)+(c.progress?.best_score!==null&&c.progress?.best_score!==undefined?' · Best score '+c.progress.best_score+'%':'')));
  if(priority(c))box.append(node('p','Assigned to you'+(c.due_date?' · Due '+c.due_date:''),'notice'));
  if(c.status!=='published')box.append(badge(c.status==='draft'?'Draft · managers only':'Archived'));
  box.append(link(c.status==='draft'?'Review draft':c.progress?.completed_at?'Review course':'Open course',courseLink(c.id)));grid.append(box);
 }out.append(grid);
}
async function getCourse(id){current=await api('/api/training?op=get&id='+encodeURIComponent(id));}
function renderCourse(){const out=$('content');out.replaceChildren();const c=current.course,d=c.data,p=current.progress;const head=card();head.append(link('All training','/hr/training'),node('h2',d.title),badge('Edition '+d.edition),node('p',d.summary),node('p',`${d.estimated_minutes} minutes · Pass mark ${d.pass_percent}% · ${statusOf(p)}`));
 if(current.retake_lock){
  const lock=current.retake_lock;
  head.append(node('p',`Last score: ${lock.score}%. Lessons and the quiz reopen ${date(lock.unlock_at)} Nassau time.`,'notice'),
   button('Check availability',async()=>{await getCourse(c.id);quizOpen=false;renderCourse();}));
  out.append(head);return;
 }
 head.append(link('Download training guide (PDF)','/api/training/'+c.id+'/guide.pdf'));
 if(p?.completed_at)head.append(node('p',`Completed ${date(p.completed_at)} · Best score ${p.best_score}%. Earlier completion is retained if you retake the test.`,'success'));
 if(c.status!=='published')head.append(node('p',c.status==='draft'?'Draft preview. Publish before staff can train or take the test.':'Archived edition. Existing results are retained; new attempts are closed.','notice'));
 out.append(head);
 const body=card(),layout=node('div',undefined,'layout'),nav=node('nav',undefined,'lesson-nav');nav.setAttribute('aria-label','Course lessons');
 d.lessons.forEach((l,i)=>{const b=button(`${p?.read_lessons?.includes(i)?'✓ ':''}${i+1}. ${l.title}`,async()=>{if(dirty&&!confirm('Leave this unsent test? Your lesson progress is saved, but these answers will be cleared.'))return;dirty=false;lessonIndex=i;quizOpen=false;renderCourse();});if(i===lessonIndex&&!quizOpen)b.setAttribute('aria-current','step');nav.append(b);});
 nav.append(button('Final knowledge test',async()=>{quizOpen=true;renderCourse();}));layout.append(nav);const pane=node('div');
 if(!quizOpen){lessonIndex=Math.min(lessonIndex,d.lessons.length-1);pane.append(node('h2',`${lessonIndex+1}. ${d.lessons[lessonIndex].title}`),lessonBody(d.lessons[lessonIndex].body));
  if(c.status==='published'){const done=p?.read_lessons?.includes(lessonIndex);pane.append(button(done?'Read · Continue':'Mark read and continue',async()=>{if(done){lessonIndex++;if(lessonIndex>=d.lessons.length){lessonIndex=d.lessons.length-1;quizOpen=true;}renderCourse();return;}
   await act({op:'read',id:c.id,lesson:lessonIndex},async()=>{lessonIndex++;if(lessonIndex>=d.lessons.length){lessonIndex=d.lessons.length-1;quizOpen=true;}await getCourse(c.id);renderCourse();message('Lesson progress saved.');});},'primary'));}
 }else renderQuiz(pane);
 layout.append(pane);body.append(layout);out.append(body);
 if(current.attempts.length){const history=card('My test attempts');const table=node('table'),thead=node('thead'),tr=node('tr');['Submitted (Nassau)','Correct','Score','Result'].forEach(s=>tr.append(node('th',s)));thead.append(tr);table.append(thead);const tb=node('tbody');for(const a of current.attempts){const row=node('tr');[date(a.submitted_at),`${a.correct_count} / ${a.question_count}`,a.score+'%',a.passed?'Passed':'Review and retake'].forEach(s=>row.append(node('td',s)));tb.append(row);}table.append(tb);const wrap=node('div',undefined,'scroll');wrap.append(table);history.append(wrap,node('small','Latest 100 attempts shown. All attempts are retained.','muted'));out.append(history);}
 if(state.manager)renderManagement(out);
}
function renderQuiz(pane){const c=current.course,d=c.data;pane.append(node('h2','Final knowledge test'),node('p',`Select one answer for each question. Pass mark: ${d.pass_percent}%. Retakes are allowed.`));
 if(c.status!=='published'||(current.progress?.read_lessons?.length||0)!==d.lessons.length){pane.append(node('p',c.status==='published'?'Read and mark all lessons before taking the test.':'This edition is not open for test attempts.','notice'));return;}
 const f=node('form');f.id='training-test';d.questions.forEach((q,i)=>{const fs=node('fieldset');fs.append(node('legend',`${i+1}. ${q.prompt}`));q.options.forEach((s,j)=>{const l=node('label'),r=node('input');r.type='radio';r.name='q'+i;r.value=j;r.required=true;l.append(r,document.createTextNode(s));fs.append(l);});f.append(fs);});
 const label=node('label'),ack=node('input');ack.type='checkbox';ack.required=true;ack.name='acknowledge';label.append(ack,document.createTextNode('I have read every lesson and completed this test myself.'));f.append(label);const submit=node('button','Submit test','primary');submit.type='submit';f.append(submit);
 f.addEventListener('change',()=>{dirty=true;});f.onsubmit=e=>{e.preventDefault();if(busy||pending||!f.reportValidity())return;const answers=d.questions.map((_,i)=>Number(f.elements['q'+i].value));run(()=>act({op:'submit',id:c.id,answers,acknowledge:ack.checked},async r=>{await getCourse(c.id);renderCourse();const a=r.attempt;message(`${a.passed?'Passed — completion recorded.':(current.retake_lock?'Not passed. Lessons and the test are locked for 24 hours.':'Not passed yet.')} ${a.score}%.`);$('status').scrollIntoView?.({block:'start'});}));};pane.append(f);
}
function renderManagement(out){const c=current.course,box=card('Manage this training');box.append(node('p','HR managers and administrators can publish, assign and review training. Published lessons and questions are locked; new editions retain earlier completion history.'));const actions=node('div',undefined,'actions');
 if(c.status==='draft'){actions.append(link('Edit draft',courseLink(c.id)+'/edit'),button('Publish course',async()=>{if(!confirm('Publish this reviewed edition for staff to read and take its test? Published content cannot be edited.'))return;await act({op:'publish',id:c.id,version:c.version},async()=>{await getCourse(c.id);renderCourse();message('Course published. Assign it below when staff need to complete it.');});},'primary'));}
 actions.append(link('Create a new edition','/hr/training/new?copy='+c.id),link('Manager answer key (PDF)','/api/training/'+c.id+'/answer-key.pdf'));
 if(c.status!=='archived')actions.append(button('Archive course',async()=>{if(!confirm('Archive this edition? New attempts will close. Existing progress and results will be kept.'))return;await act({op:'archive',id:c.id,version:c.version},async()=>{await getCourse(c.id);renderCourse();message('Course archived; existing results retained.');});}));box.append(actions);
 if(c.status==='published'){const details=node('details');details.append(node('summary','Assign course and set a due date'));const f=node('form');const all=node('input');all.type='checkbox';all.checked=c.assigned_all;const l=node('label');l.append(all,document.createTextNode('Assign to all staff, including future staff accounts'));f.append(l);const due=input('Due date (optional)','date',c.due_date||current.assignments[0]?.due_date||'',false);f.append(due.label);const people=node('div',undefined,'checklist');const choices=[];
 for(const person of state.people){const label=node('label'),check=node('input');check.type='checkbox';check.value=person.id;check.checked=current.assignments.some(x=>x.employee_id===person.id);label.append(check,document.createTextNode(person.email+(person.active?'':' (inactive account)')));people.append(label);choices.push(check);}people.hidden=all.checked;all.onchange=()=>{people.hidden=all.checked;};f.append(people,node('p','Saving replaces this edition’s assignment list. An empty selection makes it optional. Existing completion records stay intact.','muted'));const save=node('button','Save assignments','primary');save.type='submit';f.append(save);f.onsubmit=e=>{e.preventDefault();if(busy||pending||!f.reportValidity())return;run(()=>act({op:'assign',id:c.id,version:c.version,all:all.checked,employees:all.checked?[]:choices.filter(x=>x.checked).map(x=>x.value),due_date:due.input.value||null},async()=>{await getCourse(c.id);renderCourse();message('Training assignments saved.');}));};details.append(f);box.append(details);}
 const report=node('div');report.id='training-team-results';box.append(button('View team progress and results',async()=>{const r=await api('/api/training?op=report&id='+c.id);renderReport(report,r);}),report);out.append(box);
}
function renderReport(box,r){box.replaceChildren();box.append(node('h3','Team progress'),link('Download results CSV','/api/training/'+r.course.id+'/results.csv'));const table=node('table'),head=node('tr');['Employee','Assignment','Progress','Best score','Attempts','Completed (Nassau)'].forEach(s=>head.append(node('th',s)));const th=node('thead');th.append(head);table.append(th);const tb=node('tbody');for(const row of r.rows){const tr=node('tr'),p=row.progress;[row.email+(row.active?'':' (inactive)'),(row.assigned?'Assigned':'Optional')+(row.due_date?' · Due '+row.due_date:''),statusOf(p)+(p?' · '+p.read_lessons.length+' lessons read':''),p?.best_score!==null&&p?.best_score!==undefined?p.best_score+'%':'—',row.attempt_count,date(p?.completed_at)].forEach(s=>tr.append(node('td',s)));tb.append(tr);}table.append(tb);const wrap=node('div',undefined,'scroll');wrap.append(table);box.append(wrap);
 if(r.attempts.length){const detail=node('details');detail.append(node('summary','Test attempt history (latest 1,000)'));for(const a of r.attempts){const email=r.rows.find(x=>x.employee_id===a.employee_id)?.email||'Staff member';detail.append(node('p',`${email} · ${date(a.submitted_at)} · ${a.correct_count}/${a.question_count} (${a.score}%) · ${a.passed?'Passed':'Not passed'}`));
  if(canReviewAttempts&&a.correct_count<a.question_count&&a.id){
   const review=node('section'),target=node('div');
   const toggle=button('Review missed questions',async()=>{
    if(!target.hidden){target.hidden=true;target.replaceChildren();toggle.textContent='Review missed questions';return;}
    const result=await api('/api/training?op=review_attempt&id='+encodeURIComponent(r.course.id)+'&attempt_id='+encodeURIComponent(a.id));
    if(!result.available)target.append(node('p','Question details could not be verified for this attempt. The saved score is unchanged.'));
    else for(const miss of result.missed){const block=node('div');block.append(node('h4','Question '+miss.number+': '+miss.prompt),node('p','Selected: '+miss.selected),node('p','Correct answer: '+miss.correct));target.append(block);}
    target.hidden=false;toggle.textContent='Hide missed questions';
   });
   toggle.setAttribute('aria-label','Review missed questions for '+email+' on '+date(a.submitted_at));target.hidden=true;review.append(toggle,target);detail.append(review);
  }}box.append(detail);}
}
function renderEditor(source=null,editing=false){if(!state.manager)throw Error(errors.ACCESS_DENIED);if(editing&&source.course.status!=='draft')throw Error(errors.COURSE_LOCKED);const old=source?.course,d=old?.data||{title:'',edition:'1',summary:'',estimated_minutes:30,pass_percent:80,lessons:[{title:'',body:''}],questions:[{prompt:'',options:['','',''],correct_index:0,explanation:''}]};const id=editing?old.id:crypto.randomUUID(),version=editing?old.version:0;
 const out=$('content');out.replaceChildren();const box=card(editing?'Edit training draft':source?'Create a new edition':'Create training');box.append(link('All training','/hr/training'),node('p','Add lessons and multiple-choice questions. Save and review the draft before publishing. Only HR managers and administrators can see drafts or the answer key.'));const f=node('form');f.id='training-editor';
 const title=input('Course title','text',d.title,true,160),edition=input('Edition','text',source&&!editing?'':d.edition,true,40),summary=input('Short introduction','textarea',d.summary,true,2000),mins=input('Estimated minutes','number',d.estimated_minutes),pass=input('Pass mark (%)','number',d.pass_percent);mins.input.min='1';mins.input.max='999';mins.input.step='1';pass.input.min='1';pass.input.max='100';pass.input.step='1';f.append(title.label,edition.label,summary.label);const grid=node('div',undefined,'grid');grid.append(mins.label,pass.label);f.append(grid);const lessonBox=node('div'),questionBox=node('div');let lessons=[],questions=[];
 function addLesson(l){if(lessons.length>=30){message('A course can have up to 30 lessons.',true);return;}const fs=node('fieldset'),row={};fs.append(node('legend','Lesson'));row.title=input('Lesson title','text',l.title,true,160);row.body=input('Lesson text','textarea',l.body,true,20000);row.body.input.rows=9;fs.append(row.title.label,row.body.label,button('Remove lesson',async()=>{if(lessons.length===1)return;lessons=lessons.filter(x=>x!==row);fs.remove();dirty=true;}));lessons.push(row);lessonBox.append(fs);}
 function addQuestion(q){if(questions.length>=50){message('A course can have up to 50 questions.',true);return;}const fs=node('fieldset'),row={};fs.append(node('legend','Test question'));row.prompt=input('Question','textarea',q.prompt,true,1000);row.options=input('Answer choices (one per line, 2 to 6 choices)','textarea',q.options.join('\n'),true,3100);row.correct=input('Correct answer number (first choice is 1)','number',q.correct_index+1);row.correct.input.min='1';row.correct.input.max='6';row.correct.input.step='1';row.explanation=input('Manager explanation of the correct answer','textarea',q.explanation,true,2000);fs.append(row.prompt.label,row.options.label,row.correct.label,row.explanation.label,button('Remove question',async()=>{if(questions.length===1)return;questions=questions.filter(x=>x!==row);fs.remove();dirty=true;}));questions.push(row);questionBox.append(fs);}
 d.lessons.forEach(addLesson);d.questions.forEach(addQuestion);f.append(node('h3','Lessons'),lessonBox,button('Add lesson',async()=>{addLesson({title:'',body:''});dirty=true;}),node('h3','Final knowledge test'),questionBox,button('Add question',async()=>{addQuestion({prompt:'',options:['','',''],correct_index:0,explanation:''});dirty=true;}));const save=node('button','Save draft','primary');save.type='submit';const actions=node('div',undefined,'actions');actions.append(save);f.append(actions);f.addEventListener('input',()=>{dirty=true;});
 f.onsubmit=e=>{e.preventDefault();if(busy||pending||!f.reportValidity())return;const data={title:title.input.value.trim(),edition:edition.input.value.trim(),summary:summary.input.value.trim(),estimated_minutes:Number(mins.input.value),pass_percent:Number(pass.input.value),lessons:lessons.map(x=>({title:x.title.input.value.trim(),body:x.body.input.value.trim()})),questions:questions.map(x=>({prompt:x.prompt.input.value.trim(),options:x.options.input.value.split('\n').map(s=>s.trim()),correct_index:Number(x.correct.input.value)-1,explanation:x.explanation.input.value.trim()}))};
  if(data.questions.some(q=>q.options.length<2||q.options.length>6||q.options.some(s=>!s||s.length>500)||q.correct_index>=q.options.length)){message('Each question needs 2 to 6 non-empty choices (up to 500 characters each), and a correct answer number within those choices.',true);return;}
  run(()=>act({op:'save',id,version,data},async()=>{location.assign(courseLink(id));}));};box.append(f);out.append(box);
}
async function boot(){const session=await api('/api/session');canReviewAttempts=session.me.role==='admin';state=await api('/api/training?op=list');$('identity').textContent=session.me.email;$('workspace').hidden=false;window.CustomUShell?.setSession(session);const pieces=location.pathname.split('/').filter(Boolean),id=pieces[2];
 if(id==='new'){const copy=new URLSearchParams(location.search).get('copy');if(copy){await getCourse(copy);renderEditor(current);}else renderEditor();}
 else if(id){await getCourse(id);if(pieces[3]==='edit')renderEditor(current,true);else {renderCourse();const report=$('training-team-results');if(report&&state.manager&&new URLSearchParams(location.search).get('results')==='1'){renderReport(report,await api('/api/training?op=report&id='+encodeURIComponent(id)));report.scrollIntoView?.({block:'start'});}}}
 else renderList();message('Training ready.');}
run(boot);
})();
