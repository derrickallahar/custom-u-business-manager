// Isolated real HR and payroll functions on the same fictional PostgreSQL database.
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

export const uid=n=>'17300000-0000-4000-8000-'+String(n).padStart(12,'0');
export const employee=uid(11);
export async function fixture(){
 const db=new PGlite(),read=f=>fs.readFileSync(f,'utf8');
 const migration=end=>read('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_'+end+'.sql')));
 await db.exec(read('tests/payroll158/fixture.sql').split('CREATE TABLE custom_u_production.hr_records_115')[0]);
 await db.exec('CREATE TABLE custom_u_production.team_records_116(id uuid DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb)');
 await db.exec('SET check_function_bodies=off');
 await db.exec(read('tests/support/hr_before_128.sql'));
 for(const end of [128,130])await db.exec(migration(end).split('DO $edition')[0]);
 const hr138=migration(138);
 await db.exec(hr138.slice(hr138.indexOf('CREATE OR REPLACE FUNCTION custom_u_production.hr_rpc_115'),hr138.lastIndexOf('COMMIT;')));
 await db.exec('RESET check_function_bodies');
 await db.exec("CREATE OR REPLACE FUNCTION custom_u_production.hr_now_115() RETURNS timestamptz LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT '2026-12-15T17:00:00-05:00'::timestamptz $$;");
 for(const [n,role,name] of [[10,'admin','admin'],[11,'office','alex'],[12,'production','jo'],[13,'sales','inactive']]){
  await db.query('INSERT INTO auth.users VALUES($1,$2)',[uid(n),name+'@example.invalid']);
  await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[uid(n),role]);
  await db.query('INSERT INTO custom_u_production.staff_access_102 VALUES($1,$2)',[uid(n),n!==13]);
 }
 for(const end of [147,158,160,163,173])await db.exec(migration(end));
 const as=async n=>{
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[n?uid(n):'']);
  await db.exec('SET ROLE authenticated');
 };
 const rpc=name=>async p=>(await db.query('SELECT public.'+name+'($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
 const payroll=rpc('custom_u_payroll_158'),hr=rpc('custom_u_hr_115'),lieu=rpc('custom_u_record_lieu_173');
 const change=(op,params={})=>lieu({op,employee_id:employee,request_id:randomUUID(),day:'2026-12-14',lieu_minutes:120,reason:'Fictional entry',...params});
 const month=(day='2026-12-01',employee_id=employee)=>lieu({op:'lieu_month',employee_id,day});
 await as(10);
 return {db,as,payroll,hr,lieu,change,month};
}
