// This adapter is deliberately limited to the isolated fictional staging project.
const STAGE='https://vgzvihrimfalvdfqpvuk.supabase.co';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Expose-Headers':'Content-Disposition','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
const ops=new Set(['home','run','statement','preview','access_save','opening_save','save','approve','reopen','pay','void','discard','pay_profile','pay_profile_save','salary_save','salary_archive','review_save','prefill']);
export function createHandler({env,fetch,render}){return async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'METHOD_NOT_ALLOWED'},405);
 if(env('SUPABASE_URL')!==STAGE)return reply({error:'STAGING_ONLY'},503);
 const token=req.headers.get('Authorization')||'';
 if(!/^Bearer [A-Za-z0-9._-]+$/.test(token))return reply({error:'LOGIN_REQUIRED'},401);
 const headers={apikey:env('SUPABASE_ANON_KEY'),Authorization:token,'Content-Type':'application/json','x-customu-gateway':'a'.repeat(64)};
 const rpc=async p=>{const r=await fetch(STAGE+'/rest/v1/rpc/custom_u_payroll_148',{method:'POST',headers,body:JSON.stringify({payload:{...p,device_digest:'b'.repeat(64)}}),signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('UPSTREAM');return r.json();};
 let id;
 try{
  const userResponse=await fetch(STAGE+'/auth/v1/user',{headers,signal:AbortSignal.timeout(10000)});
  if(!userResponse.ok)return reply({error:'LOGIN_REQUIRED'},401);
  const user=await userResponse.json();if(!user.email?.endsWith('@onboarding.example.invalid'))return reply({error:'FICTIONAL_STAGING_ACCOUNTS_ONLY'},403);
  const raw=await req.text();if(raw.length>120000)return reply({error:'INVALID_REQUEST'},400);const p=JSON.parse(raw);
  if(p.mode==='pdf'){
   if(Object.keys(p).length!==2||!/^[a-f0-9-]{36}$/.test(p.id))return reply({error:'INVALID_REQUEST'},400);id=p.id;
   const before=await rpc({op:'statement',id});if(before.error)return reply({error:'PAYSLIP_UNAVAILABLE'},404);
   const bytes=await render(before.statement);
   const after=await rpc({op:'pdf_opened',id});if(after.error)return reply({error:'PAYSLIP_UNAVAILABLE'},404);
   if(JSON.stringify(before.statement)!==JSON.stringify(after.statement))return reply({error:'PAYSLIP_CHANGED'},409);
   return new Response(bytes,{headers:{...cors,'Content-Type':'application/pdf','Content-Disposition':`inline; filename="${before.statement.payslip_number}.pdf"`}});
  }
  if(!ops.has(p.op)||'device_digest' in p)return reply({error:'INVALID_REQUEST'},400);
  const data=await rpc(p);
  if(!data.error&&['pay_profile','prefill','run'].includes(p.op)){
   const fresh=await rpc({op:'home'});
   if(fresh.error||!(fresh.payroll||p.op==='pay_profile'&&fresh.manage_profiles))return reply({error:'ACCESS_DENIED'},403);
  }
  return reply(data,data.error?(['ACCESS_DENIED','APPROVED_COMPUTER_REQUIRED'].includes(data.error)?403:data.error==='NOT_FOUND'?404:409):200);
 }catch{if(id){try{await rpc({op:'pdf_failed',id});}catch{}}return reply({error:'REQUEST_UNCONFIRMED_RETRY'},503);}
};}
