const STAGE='https://vgzvihrimfalvdfqpvuk.supabase.co';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Expose-Headers':'Content-Disposition','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
export function createHandler({env,fetch,render}) { return async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'METHOD_NOT_ALLOWED'},405);
 if(env('SUPABASE_URL')!==STAGE)return reply({error:'STAGING_ONLY'},503);
 const token=req.headers.get('Authorization')||'';
 if(!/^Bearer [A-Za-z0-9._-]+$/.test(token))return reply({error:'SIGN_IN_REQUIRED'},401);
 const key=env('SUPABASE_ANON_KEY');
 if(!key)return reply({error:'SERVICE_UNAVAILABLE'},503);
 const headers={apikey:key,Authorization:token,'Content-Type':'application/json'};
 let id;
 const rpc=async(op)=>{
  const r=await fetch(STAGE+'/rest/v1/rpc/custom_u_payroll_staging_146',{method:'POST',headers,body:JSON.stringify({payload:{op,id}}),signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('ACCESS_OR_CONNECTION_FAILED');return r.json();
 };
 try{
  const user=await fetch(STAGE+'/auth/v1/user',{headers,signal:AbortSignal.timeout(10000)});
  if(!user.ok)return reply({error:'SIGN_IN_REQUIRED'},401);
  const body=await req.text();if(body.length>150)return reply({error:'INVALID_REQUEST'},400);
  const p=JSON.parse(body);if(Object.keys(p).length!==1||typeof p.id!=='string'||!/^[a-f0-9-]{36}$/.test(p.id))return reply({error:'INVALID_REQUEST'},400);id=p.id;
  const result=await rpc('statement');
  if(result.error)return reply({error:'PAYSLIP_UNAVAILABLE'},404);
  const bytes=await render(result.statement);
  // Reauthorize after rendering as well: revocation is respected on each request.
  const check=await rpc('pdf_opened');if(check.error)return reply({error:'PAYSLIP_UNAVAILABLE'},404);
  return new Response(bytes,{headers:{...cors,'Content-Type':'application/pdf','Content-Disposition':`inline; filename="${result.statement.payslip_number}.pdf"`}});
 }catch{
  if(id){try{await rpc('pdf_failed');}catch{/* The UI also reports a failed attempt when the service cannot be reached. */}}
  return reply({error:'PDF_UNAVAILABLE_RETRY_OR_PRIVATE_PRINT'},503);
 }
};}
