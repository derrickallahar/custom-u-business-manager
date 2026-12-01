(()=>{
 const base='https://vgzvihrimfalvdfqpvuk.supabase.co',key='sb_publishable_qZaIOWTpNGc0_F9ARlswng_kV-tAvUb',nativeFetch=window.fetch.bind(window);let token=null,me=null,urls=[];
 const edge=(body)=>nativeFetch(base+'/functions/v1/payroll-preview-148',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 window.CustomUPayrollTestTransport=async p=>{const r=await edge(p),d=await r.json();if(!r.ok||d.error)throw Error(d.error||'Staging connection failed');return d;};
 window.fetch=async(path,options)=>{if(path==='/api/session')return new Response(JSON.stringify(token?{me,crm_enabled:true,payroll_enabled:true}:{error:'LOGIN_REQUIRED'}),{status:token?200:401,headers:{'Content-Type':'application/json'}});if(path==='/api/logout'){token=null;me=null;urls.forEach(URL.revokeObjectURL);urls=[];return new Response('{}',{status:200});}return nativeFetch(path,options);};
 const showFile=(blob,download,tab)=>{
  const url=URL.createObjectURL(blob);urls.push(url);
  if(download){const a=document.createElement('a');a.href=url;a.download='Custom-U-Fictional-Payslip.pdf';a.click();}
  else tab.location.replace(url);
 };
 const showInTab=()=>{const tab=window.open('about:blank','_blank');if(!tab)throw Error('Allow pop-ups for this preview, or use Download PDF.');tab.opener=null;return tab;};
 window.stagePDF=async(id,download)=>{
  const tab=download?null:showInTab();
  try{const r=await edge({mode:'pdf',id});if(!r.ok)throw Error((await r.json()).error||'Payslip unavailable');showFile(await r.blob(),download,tab);}
  catch(error){tab?.close();throw error;}
 };
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>new Intl.NumberFormat('en-BS',{style:'currency',currency:'BSD'}).format(v);
 window.stagePrint=async id=>{
  const tab=showInTab();
  try{
   const {statement:s}=await window.CustomUPayrollTestTransport({op:'statement',id});
   const rows=lines=>lines.map(l=>`<tr><td>${esc(l.name)}</td><td>${esc(money(l.amount))}</td></tr>`).join('');
   const logo=document.getElementById('logo').src;
   const html=`<!doctype html><meta charset="utf-8"><title>Private fictional payslip</title>
   <style>body{font:15px Arial,sans-serif;max-width:680px;margin:40px auto;color:#232832;padding:0 24px}img{width:135px}table{width:100%;border-collapse:collapse}td{padding:7px 0;border-bottom:1px solid #eee}td:last-child{text-align:right}h1,h2{margin-bottom:8px}h2{font-size:18px}</style>
   <img src="${esc(logo)}" alt="Custom U"><h1>${s.voided?'VOID · ':''}Payslip</h1>
   <p>Fictional staging copy · ${esc(s.payslip_number)}</p><p>${esc(s.employee_name)} · ${esc(s.staff_id)}<br>${esc(s.period_start)} to ${esc(s.period_end)} · Paid ${esc(s.payment_date)}</p>
   <h2>Earnings</h2><table>${rows(s.earnings)}${rows([{name:'Gross earnings',amount:s.gross}])}</table>
   <h2>Deductions &amp; payments</h2><table>${rows(s.deductions)}${rows([{name:'Net wages',amount:s.net},...s.reimbursements,{name:'Actual paid',amount:s.actual_paid},{name:'Employer NIB (not deducted)',amount:s.employer_nib}])}</table>
   <h2>Verified year to date</h2><table>${rows([{name:'Gross earnings',amount:s.ytd.gross},{name:'Employee NIB',amount:s.ytd.employee_nib},{name:'Net wages',amount:s.ytd.net}])}</table>`;
   showFile(new Blob([html],{type:'text/html'}),false,tab);
  }catch(error){tab.close();throw error;}
 };
 document.getElementById('stage-login').addEventListener('submit',async e=>{e.preventDefault();const status=document.getElementById('status'),button=e.target.querySelector('button');button.disabled=true;try{const email=document.getElementById('stage-account').value+'@onboarding.example.invalid';const r=await nativeFetch(base+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email,password:document.getElementById('stage-password').value})});const d=await r.json();if(!r.ok)throw Error('Staging sign-in failed. Check the preview password.');token=d.access_token;me={user_id:d.user.id,email,role:email.startsWith('admin148')?'admin':'office',permissions:{}};document.getElementById('stage-password').value='';window.dispatchEvent(new Event('customu-staging-login'));}catch(e){status.textContent=e.message;}finally{button.disabled=false;}});
})();
