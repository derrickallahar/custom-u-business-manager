import {db,who,admin,staff,manager} from './test_documents_131.mjs';
import readline from 'node:readline';
import fs from 'node:fs';
await db.exec(`COMMENT ON SCHEMA custom_u_production IS 'Custom U production identity foundation 090';
    CREATE FUNCTION public.custom_u_workspace_snapshot_142() RETURNS jsonb LANGUAGE sql AS
    $$ SELECT '{"format":"custom-u-workspace-snapshot-118"}'::jsonb $$;`);
for(const path of ['20261207211319_live_inventory_172','20261222180000_inventory_opening_stock'])await db.exec(fs.readFileSync('supabase/migrations/'+path+'.sql','utf8'));
await db.exec('RESET ROLE');
await db.exec('CREATE TABLE IF NOT EXISTS custom_u_production.products_105(id uuid PRIMARY KEY,data jsonb NOT NULL,active boolean)');
const sample={name:'Sample vessel',category:'Drinkware',unit:'Each',code:'BATCH-01',
 pricing:{mode:'matrix',axes:[{label:'Qty',values:['50','100']},{label:'Print',values:['Laser','Logo']},
  {label:'Size',values:['11 oz','15 oz']}]}};
await db.query('INSERT INTO custom_u_production.products_105(id,data,active) VALUES ($1,$2::jsonb,true)',
 ['00000000-0000-4000-8000-000000000188',JSON.stringify(sample)]);
await db.exec(fs.readFileSync('supabase/migrations/20261230210000_inventory_stocktake_188.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261230210500_inventory_access_188.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261230220000_inventory_colours_190.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261230220001_inventory_colour_wheel_191.sql','utf8'));
await db.query(`UPDATE custom_u_production.staff_access_102 SET permissions=permissions||'{"inventory.view":true,"inventory.receive":true}'::jsonb WHERE user_id=$1`,[staff]);
await db.query(`UPDATE custom_u_production.staff_access_102 SET permissions=permissions||'{"inventory.view":true,"inventory.receive":true,"inventory.issue":true,"products.view":true}'::jsonb WHERE user_id=$1`,[manager]);
await who(admin);
console.log("READY");
for await(const line of readline.createInterface({input:process.stdin})){
 const {path,payload,role}=JSON.parse(line);
 await who(role==='admin'?admin:role==='full'?manager:staff);
 let out;
 if(path==='snapshot')out=(await db.query('SELECT public.custom_u_workspace_snapshot_172() r')).rows[0].r;
 else{
 const rpc=path.split('/').pop();
 if(!['custom_u_inventory_122','custom_u_inventory_opening','custom_u_stocktake_188','custom_u_stock_colours_190','custom_u_stock_shades_191'].includes(rpc))throw Error(rpc);
 out=(await db.query('SELECT public.'+rpc+'($1::jsonb) r',[JSON.stringify(payload)])).rows[0].r;
 }
 console.log(JSON.stringify(out));
}
await db.close();
