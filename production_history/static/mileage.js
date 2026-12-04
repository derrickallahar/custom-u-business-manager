'use strict';
const $=id=>document.getElementById(id);
const mode=location.pathname.split('/').at(-1);
const endpoint='/api/hr/mileage/'+encodeURIComponent(mode);
const form=$('trip-form');
let home,active,editId,editVersion,busy=false,runs=[],evidenceReady={opening:false,closing:false};
let idForSubmit=null;
const labels={
 MILEAGE_DISABLED:'Mileage Claims is not enabled in this area yet.',
 FUEL_RATE_REQUIRED:'Ask an administrator to add a verified fuel price dated within the seven days up to this trip.',
 INVALID_TRIP:'Check the vehicle, trip date, purpose and odometer entries.',
 CHECK_ODOMETER_READINGS:'The closing reading must be greater after excluding personal distance.',
 USE_TWO_DIFFERENT_READABLE_PHOTOS:'Choose two separate, readable photos (JPEG, PNG or WebP), up to 5 MB each.',
 CONFIRM_BOTH_READINGS_OR_RETURN:'Check both readings to approve. Include a reason if sending it back.',
 OPEN_DRAFT_PAY_RUN_REQUIRED:'The employee needs an open draft pay run. Reload if it has changed.',
 SETTLEMENT_METHOD_ALREADY_SELECTED:'This claim already has a payment method. A paid claim cannot be paid again.',
 APPROVED_COMPUTER_REQUIRED:'Sign in on your approved work computer.',
 MILEAGE_RECORD_ALREADY_EXISTS:'This may have already been saved. Check Claims before trying again.',
 SUBMIT_STATE_CHANGED:'This claim has already been submitted or was updated. Reopen it in Claims to check.',
 CLAIM_VERSION_CONFLICT:'The claim has changed. Reopen it in Claims before continuing.',
 LOGIN_REQUIRED:'Sign in to Business Manager to continue.',
 NOT_FOUND:'The claim is not available.'
};
function status(s){$('notice').textContent=s;}
function message(code){return labels[code]||'Could not complete that action. Reload the claim and try again.';}
function bd(n){return 'B$'+Number(n).toFixed(2);}
function owners(u){return home.staff?.find(x=>x.id===u)?.name||'Employee';}
function fields(f){return Object.fromEntries(new FormData(f));}
function opt(sel,values,caption){
 sel.replaceChildren(new Option(caption,''));
 for(const [v,label] of values)sel.add(new Option(label,v));
}
async function api(op,data={}){
 const resp=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({op,...data})});
 const obj=await resp.json();
 if(!resp.ok||obj.error)throw Error(message(obj.error));return obj;
}
async function handle(f){
 if(busy)return;busy=true;
 document.querySelectorAll('button:not(:disabled)').forEach(b=>{b.disabled=true;b.dataset.working='true';});
 try{await f();}catch(e){status(e.message||'Could not complete that action.');}
 finally{busy=false;document.querySelectorAll('button[data-working]').forEach(b=>{b.disabled=false;delete b.dataset.working;});if(!$('review').hidden)$('approve').disabled=!(evidenceReady.opening&&evidenceReady.closing);}
}
function activateHome(){
 const vehicle=form.elements.vehicle, selected=vehicle.value;
 opt(vehicle,home.vehicles.map(v=>[v.id,`${v.name} · ${v.mpg} mpg`]),'Choose an approved vehicle');
 if(home.vehicles.some(v=>v.id===selected))vehicle.value=selected;
 $('setup').hidden=!home.admin;
 opt($('vehicle-form').elements.employee,(home.staff||[]).map(v=>[v.id,v.name]),'Choose an employee');
}
async function list(){
 const {claims}=await api('list');$('claims').replaceChildren();
 if(!claims.length)$('claims').textContent='No mileage claims yet.';
 for(const x of claims){
  const b=document.createElement('button'); b.className='secondary';
  b.textContent=`${x.trip} · ${home.admin?owners(x.owner)+' · ':''}${bd(x.amount)} · ${x.state}${x.payment_state?' · '+x.payment_state:''}`;
  b.onclick=()=>handle(()=>details(x.id));$('claims').append(b);
 }
}
function makeKey(){return [active.claim.id,active.claim.revision];}
async function details(id){
 active=await api('get',{id});
 const {claim:c,trip:t,settlement:s,history}=active;const mine=c.owner===home.user_id;
 $('detail').hidden=false;
 $('summary').textContent=`${owners(c.owner)} · ${t.trip} · ${t.vehicle_name}\n${t.purpose}\n${Number(t.miles).toFixed(2)} business miles · ${bd(t.amount)} fuel only\n${t.mpg} miles per US gallon · ${bd(t.price)} per US gallon on ${t.price_date}\nVerified price reference: ${t.price_source}\nClaim: ${c.state}${c.note?' · '+c.note:''}`;
 evidenceReady={opening:false,closing:false};$('approve').disabled=true;
 for(const k of ['opening','closing']){
  const img=$(k);img.onload=()=>{evidenceReady[k]=true;$('approve').disabled=busy||!(evidenceReady.opening&&evidenceReady.closing);};
  img.onerror=()=>{evidenceReady[k]=false;$('approve').disabled=true;};
  img.src=`${endpoint}/${encodeURIComponent(id)}/${c.revision}/${k}.jpg`;
  $(k+'-caption').textContent=`${k==='opening'?'Opening':'Closing'} reading: ${t[k]} ${t.unit}`;
 }
 $('history').textContent=history.map(x=>x.action.replaceAll('_',' ')).join(' → ');
 $('edit').hidden=!(mine&&c.state==='returned');
 $('review').hidden=!(home.admin&&!mine&&c.state==='submitted');$('review').reset();
 const canSettle=home.admin&&!mine&&c.state==='approved';
 $('settle').hidden=!canSettle;
 $('settle-state').textContent=s?`${s.method==='cash'?'Cash':'Payroll'} · ${s.state}`:'Choose one payment method.';
 $('choose-cash').hidden=!!s;
 $('print-cash').hidden=s?.method!=='cash';
 $('cash-confirm').hidden=mode!=='live'||s?.method!=='cash'||s.state!=='pending';
 $('cancel-method').hidden=s?.state!=='pending';
 $('payroll').hidden=true;runs=[];
 if(canSettle&&mode==='live'&&(!s||s.method==='payroll')){
  const response=await api('routes',{id});runs=response.runs||[];
  opt($('payroll').elements.run,runs.map(r=>[r.id,r.start+' to '+r.end]),'Choose an open pay run');
  $('payroll').hidden=!!s;
  if(!s&&!runs.length)$('settle-state').textContent+=' Create a draft pay run in Payroll to use the salary option.';
  if(s?.method==='payroll'&&!runs.some(r=>r.id===s.run))$('cancel-method').hidden=true;
 }
 $('detail').scrollIntoView?.({behavior:'smooth',block:'start'});
}
function fresh(){
 form.reset(); editId=null;editVersion=0;idForSubmit=null;$('edit-banner').textContent='';
}
function toPhoto(f){
 if(!f||typeof f.size!=='number'||f.size<1||f.size>5*1024*1024)throw Error(labels.USE_TWO_DIFFERENT_READABLE_PHOTOS);
 return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('The photo could not be read.'));reader.readAsDataURL(f);});
}
$('new-claim').onclick=fresh;
$('edit').onclick=()=>{
 const {claim,trip}=active;fresh();editId=claim.id;editVersion=claim.revision;
 for(const k of ['trip','vehicle','purpose','opening','closing','unit','excluded'])form.elements[k].value=trip[k];
 $('edit-banner').textContent='Editing a returned claim. Attach both odometer photos again.';
 form.scrollIntoView?.({behavior:'smooth'});
};
form.onsubmit=e=>{e.preventDefault();handle(async()=>{
 const p=fields(form);
 const [opening_photo,closing_photo]=await Promise.all([toPhoto(p.opening_photo),toPhoto(p.closing_photo)]);
 idForSubmit??=editId||crypto.randomUUID();
 const out=await api('submit',{...p,opening_photo,closing_photo,id:idForSubmit,revision:editVersion||0});
 fresh();await list();await details(out.id);status('Claim submitted for review. Estimated reimbursement: '+bd(out.amount)+'.');
});};
$('vehicle-form').onsubmit=e=>{e.preventDefault();handle(async()=>{
 await api('vehicle',fields(e.target));e.target.reset();home=await api('home');activateHome();status('Approved vehicle added.');
});};
$('price-form').onsubmit=e=>{e.preventDefault();handle(async()=>{
 await api('price',fields(e.target));e.target.reset();status('Verified fuel price saved.');
});};
$('review').onsubmit=e=>{e.preventDefault();handle(async()=>{
 const [id,revision]=makeKey(), decision=e.submitter?.value, f=e.target;
 if(decision==='approved'&&!(evidenceReady.opening&&evidenceReady.closing))throw Error('Wait for both odometer images to load or return the claim.');
 await api('review',{id,revision,decision,note:f.elements.note.value,opening_verified:f.elements.opening_verified.checked,closing_verified:f.elements.closing_verified.checked});
 await list();await details(id);status(decision==='approved'?'Approved. No payment has been made.':'Returned to the employee for correction.');
});};
$('choose-cash').onclick=()=>handle(async()=>{const [id,revision]=makeKey();await api('cash',{id,revision});await list();await details(id);status('Cash selected. Print the voucher and obtain a signature when handing over the cash.');});
$('print-cash').onclick=()=>{
 const {claim:c,trip:t,settlement:s}=active;
 $('voucher-lines').textContent=`Claim: ${c.id}\nEmployee: ${owners(c.owner)}\nTrip: ${t.trip} · ${t.purpose}\nApproved business miles: ${Number(t.miles).toFixed(2)}\nCash amount: ${bd(t.amount)}${s.paid_on?'\nRecorded payment date: '+s.paid_on:''}${mode==='test'?'\nTEST voucher · Not for disbursement':''}`;
 document.body.classList.add('voucher');window.print();document.body.classList.remove('voucher');
};
$('cash-confirm').onsubmit=e=>{e.preventDefault();handle(async()=>{
 const [id,revision]=makeKey();await api('cash_paid',{id,revision,...fields(e.target),receipt_confirmed:e.target.elements.receipt_confirmed.checked});e.target.reset();await list();await details(id);status('Cash reimbursement recorded.');
});};
$('payroll').onsubmit=e=>{e.preventDefault();handle(async()=>{
 const [id,revision]=makeKey(), r=runs.find(row=>row.id===e.target.elements.run.value);
 if(!r)throw Error('Choose a draft pay run.');
 await api('link',{id,revision,run:r.id,run_version:r.version});await list();await details(id);status('Mileage added to the draft as a separate reimbursement. Nothing has been paid.');
});};
$('cancel-method').onsubmit=e=>{e.preventDefault();handle(async()=>{
 const [id,revision]=makeKey(), note=e.target.elements.note.value;
 if(active.settlement?.method==='payroll'){
  const r=runs.find(row=>row.id===active.settlement.run);
  if(!r)throw Error(labels.OPEN_DRAFT_PAY_RUN_REQUIRED);
  await api('unlink',{id,revision,run:r.id,run_version:r.version,reason:note});
 }else await api('cancel',{id,revision,note});
 e.target.reset();await list();await details(id);status('Pending payment method removed.');
});};
handle(async()=>{home=await api('home');$('mode').textContent=mode==='test'?'TEST · Fictional records only':'';activateHome();await list();$('workflow').hidden=false;status('Ready.');});
