import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
export const uid=n=>`15000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const testSql=`
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA custom_u_production;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text NOT NULL);
CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY,role text,active boolean);
CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY,active boolean);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('user_id',user_id,'role',role) FROM custom_u_production.staff_members s
 WHERE user_id=auth.uid() AND active AND (role='admin' OR EXISTS(SELECT 1 FROM custom_u_production.staff_access_102 a WHERE a.user_id=s.user_id AND a.active))
   AND current_setting('test.office_network',true)='ok'
$$;
GRANT USAGE ON SCHEMA custom_u_production,auth TO authenticated;
`;
export async function setup(){
 const db=new PGlite();await db.exec(testSql);
 const migration=s=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.endsWith(s)),'utf8');
 await db.exec(fs.readFileSync('tests/support/hr_before_128.sql','utf8'));
 await db.exec(fs.readFileSync('tests/support/team_before_138.sql','utf8'));
 await db.exec(migration('_team_attention_alerts_139.sql'));
 // Install the exact existing team RPC without touching the separate 141 proofs feature.
 const v141=migration('_document_sender_signatures_141.sql');
 await db.exec(v141.slice(v141.indexOf('CREATE OR REPLACE FUNCTION custom_u_production.team_rpc_116'),v141.indexOf('-- No profile ID parameter')));
 await db.exec(migration('_first_sign_in_personal_details_150.sql'));
 for(const n of [1,2,3,4,5,6,7]){
  await db.query('INSERT INTO auth.users VALUES($1,$2)',[uid(n),`staff${n}@test.example.invalid`]);
  await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[uid(n),n===1?'admin':'office']);
  await db.query('INSERT INTO custom_u_production.staff_access_102 VALUES($1,$2)',[uid(n),n!==7]);
 }
 await db.query("INSERT INTO custom_u_production.hr_records_115 VALUES(gen_random_uuid(),'manager',$1,'{\"active\":true}',1,now(),now())",[uid(6)]);
 async function as(n,network=true){await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('test.office_network',$2,false)",[n?uid(n):'',network?'ok':'no']);await db.exec('SET ROLE authenticated');}
 async function rpc(p,legacy=false){return (await db.query(`SELECT public.${legacy?'custom_u_team_116':'custom_u_first_sign_in_150'}($1::jsonb) result`,[JSON.stringify(p)])).rows[0].result;}
 return {db,as,rpc};
}
