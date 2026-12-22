import {db,who,admin,staff,manager} from './test_documents_131.mjs';
import readline from 'node:readline';
import fs from 'node:fs';
await db.exec(`COMMENT ON SCHEMA custom_u_production IS 'Custom U production identity foundation 090';
    CREATE FUNCTION public.custom_u_workspace_snapshot_142() RETURNS jsonb LANGUAGE sql AS
    $$ SELECT '{"format":"custom-u-workspace-snapshot-118"}'::jsonb $$;`);
for(const path of ['20261207211319_live_inventory_172','20261222180000_inventory_opening_stock'])await db.exec(fs.readFileSync('supabase/migrations/'+path+'.sql','utf8'));
await db.exec('RESET ROLE');
await db.query(`UPDATE custom_u_production.staff_access_102 SET permissions=permissions||'{"inventory.view":true,"inventory.receive":true}'::jsonb WHERE user_id=$1`,[staff]);
await db.query(`UPDATE custom_u_production.staff_access_102 SET permissions=permissions||'{"inventory.view":true,"inventory.receive":true,"inventory.issue":true}'::jsonb WHERE user_id=$1`,[manager]);
await who(admin);
console.log("READY");
for await(const line of readline.createInterface({input:process.stdin})){
 const {path,payload,role}=JSON.parse(line);
 await who(role==='admin'?admin:role==='full'?manager:staff);
 let out;
 if(path==='snapshot')out=(await db.query('SELECT public.custom_u_workspace_snapshot_172() r')).rows[0].r;
 else{
 const rpc=path.split('/').pop();
 if(!['custom_u_inventory_122','custom_u_inventory_opening'].includes(rpc))throw Error(rpc);
 out=(await db.query('SELECT public.'+rpc+'($1::jsonb) r',[JSON.stringify(payload)])).rows[0].r;
 }
 console.log(JSON.stringify(out));
}
await db.close();
