// Isolated PostgreSQL attendance backend for the local Flask integration test.
import fs from 'node:fs';
import readline from 'node:readline';
import {db,who,admin,staff,manager} from './test_quote_responses_133.mjs';
const users={admin,alice:staff,ben:manager};
const migration=s=>db.exec(fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(x=>x.endsWith(s)),'utf8'));
const send=x=>process.stdout.write('WEEKLY_RESULT '+JSON.stringify(x)+'\n');
try {
 await db.exec('RESET ROLE');await db.exec(fs.readFileSync('tests/support/hr_before_128.sql','utf8'));
 await db.exec("CREATE OR REPLACE FUNCTION custom_u_production.catalogue_text_108(v jsonb,n int,needed boolean) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT jsonb_typeof(v)='string' AND length(v#>>'{}')<=n AND (NOT needed OR length(btrim(v#>>'{}'))>0) $$;");
 await migration('_hr_training_127.sql');await migration('_leave_notice_128.sql');await migration('_early_work_review_130.sql');
 await db.exec(fs.readFileSync('tests/support/team_before_138.sql','utf8'));
 await migration('_digital_proofs_135.sql');await migration('_customer_branding_staff_titles_and_manual_time_138.sql');
 await db.query('UPDATE custom_u_production.staff_access_102 SET active=true WHERE user_id=$1',[manager]);
 await db.exec("CREATE OR REPLACE FUNCTION custom_u_production.hr_now_115() RETURNS timestamptz LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT current_setting('weekly.fixture_now')::timestamptz $$;");
 send(users);
 const input=readline.createInterface({input:process.stdin});
 for await(const line of input){
  try{
   const {user,now,p}=JSON.parse(line);
   if(!Object.hasOwn(users,user))throw Error('Unexpected fixture identity');
   await who(users[user]);
   await db.query("SELECT set_config('weekly.fixture_now',$1,false)",[now]);
   const r=(await db.query('SELECT public.custom_u_hr_115($1::jsonb) AS r',[JSON.stringify(p)])).rows[0].r;
   send(r);
  }catch(e){send({fixture_error:e.message});}
 }
} catch(e){console.error(e.message,e.where||'');process.exitCode=1;}
finally{await db.close();}
