import fs from 'node:fs';
import {fixture} from '../lieu173/fixture.mjs';
export {uid,employee} from '../lieu173/fixture.mjs';
export async function setup(){
 const ctx=await fixture(),{db,as}=ctx;
 const migration=suffix=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(f=>f.endsWith(suffix+'.sql')),'utf8');
 await db.exec('RESET ROLE');
 await db.exec(migration('_admin_alerts_159').split('CREATE TABLE custom_u_production.admin_alert_preferences_159')[0]+'COMMIT;');
 await db.exec(migration('_admin_time_off_override'));
 await as(10);
 const override=async payload=>(await db.query('select public.custom_u_admin_time_off_override($1::jsonb) as result',[JSON.stringify(payload)])).rows[0].result;
 return {...ctx,override};
}
