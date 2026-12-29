// Local PGlite integration tests. Fixtures are artificial and no network is used.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const admin=randomUUID(),staff=randomUUID(),mug=randomUUID(),service=randomUUID(),inactive=randomUUID();
const legacyProduct=randomUUID(),shirt=randomUUID(),duplicate=randomUUID();
const migrate=name=>db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'));
const scalar=async(sql,...args)=>Object.values((await db.query(sql,args)).rows[0])[0];
const stock=p=>scalar('SELECT public.custom_u_stocktake_188($1::jsonb)',JSON.stringify(p));
const legacy=p=>scalar('SELECT public.custom_u_inventory_122($1::jsonb)',JSON.stringify(p));
const snapshot=async()=>(await scalar('SELECT public.custom_u_workspace_snapshot_172()')).inventory;
const as=async(user,mask=15)=>{
  await db.exec('RESET ROLE');
  const permissions={'inventory.view':!!(mask&1),'inventory.receive':!!(mask&2),
    'inventory.issue':!!(mask&4),'products.view':!!(mask&8)};
  await db.query('UPDATE custom_u_production.staff_access_102 SET permissions=$2::jsonb WHERE user_id=$1',
    [user,JSON.stringify(permissions)]);
  await scalar("SELECT set_config('fixture.user',$1,false)",user||'');
  await db.exec('SET ROLE authenticated');
};
const ok=async p=>{
  const result=await stock(p);
  assert.ok(result&&!result.error,p.op+' failed '+JSON.stringify(result));
  return result;
};
const reject=async p=>{
  const result=await stock(p);
  assert.ok(result?.error,'Unexpected success for '+JSON.stringify(p));
};
const denied=async p=>assert.equal((await stock(p)).error,'ACCESS_DENIED',p.op);
const list=(q='',state='active',mode='live')=>ok({op:'list',mode,q,state,page:1});
const get=(id,mode='live')=>ok({op:'get',mode,id,page:1});
const catalogue={op:'catalogue',mode:'live'};
const prepare={op:'prepare',mode:'live',product_id:mug,variant:'Blue 11 oz',unit:'each',kind:'item',confirm:true};
const link=(id,code='008123456789',mode='live')=>({op:'link',mode,id,code,confirm:true});
const opening=(id,quantity='12',mode='live')=>({op:'opening',mode,id,location:'Demo shelf',quantity,confirm:true});
const edit=(card,data={},active=true)=>({op:'edit',mode:'live',id:card.id,version:card.version,
  active,data:{...card.data,...data},confirm:true});
const labels=(ids,mode='live')=>({op:'labels',mode,ids});
const row=(name,active)=>({op:'create',id:randomUUID(),opening_quantity:active?'4':'0',is_test:false,active,
  data:{name,variant:'Standard',location:'Store',unit:'each',kind:'item',notes:'',reorder_level:'1'}});
try{
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth; CREATE SCHEMA custom_u_production;
    GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
    COMMENT ON SCHEMA custom_u_production IS 'Custom U production identity foundation 090';
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('fixture.user',true),'')::uuid $$;
    CREATE TABLE custom_u_production.staff_switch_102(id boolean PRIMARY KEY, enabled boolean);
    INSERT INTO custom_u_production.staff_switch_102 VALUES (true,true);
    CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY, role text, active boolean);
    CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY, permissions jsonb,active boolean);
    CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
      SELECT jsonb_build_object('user_id',m.user_id,'role',m.role,'permissions',a.permissions)
      FROM custom_u_production.staff_members m JOIN custom_u_production.staff_access_102 a USING(user_id)
      WHERE m.user_id=auth.uid() AND m.active AND a.active
      AND EXISTS(SELECT FROM custom_u_production.staff_switch_102 WHERE id AND enabled) $$;
    CREATE FUNCTION custom_u_production.can_102(cap text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
      SELECT coalesce(custom_u_production.session_access_102()->>'role'='admin' OR
        custom_u_production.session_access_102()->'permissions'->cap='true'::jsonb,false) $$;
    CREATE FUNCTION custom_u_production.permission_keys_102() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
      SELECT ARRAY['products.view']::text[] $$;
    CREATE FUNCTION public.custom_u_workspace_snapshot_142() RETURNS jsonb LANGUAGE sql AS $$
      SELECT '{"format":"custom-u-workspace-snapshot-118"}'::jsonb $$;
    CREATE TABLE custom_u_production.products_105(id uuid PRIMARY KEY,data jsonb NOT NULL,active boolean);
  `);
  for(const [user,role] of [[admin,'admin'],[staff,'office']]){
    await db.query('INSERT INTO auth.users VALUES($1,$2)',[user,role+'@example.invalid']);
    await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[user,role]);
    await db.query("INSERT INTO custom_u_production.staff_access_102 VALUES($1,'{}',true)",[user]);
  }
  for(const [id,name,category,unit] of [[mug,'Example mug','Drinkware','Each'],
      [service,'Sample installation','Labor','Hr'],[inactive,'Retired blank','Custom','Each'],
      [legacyProduct,'Original item','Equipment','Each'],[shirt,'Sample shirt','Clothing','Each'],
      [duplicate,'Sample bottle','Drinkware','Each'],[randomUUID(),'SAMPLE BOTTLE','Drinkware','Each']]){
    const data={name,category,unit,code:'FIXTURE-'+id,description:'Private description',unit_price:'1234.56',
      pricing:{mode:'matrix',axes:[{label:'Qty',values:['50','100']},{label:'Print',values:['Laser','Logo']},
        {label:'Size',values:['11 oz','15 oz']}],options:[{values:['50','Logo','11 oz'],price:'1234.56'}]}};
    if(id===shirt)data.pricing.axes=[{label:'Size',values:['S-XL','XS-XL','4XL-5XL']},
      {label:'Print Area',values:['Center','Left']},{label:'Type',values:['Cotton','Polyester']}];
    if(id!==mug&&id!==shirt)delete data.pricing;
    await db.query('INSERT INTO custom_u_production.products_105 VALUES ($1,$2::jsonb,$3)',
      [id,JSON.stringify(data),id!==inactive]);
  }
  await migrate('20261207211319_live_inventory_172');
  await migrate('20261222180000_inventory_opening_stock');
  await as(admin);
  const create=async p=>(await scalar('SELECT public.custom_u_inventory_opening($1::jsonb)',JSON.stringify(p))).data;
  const original=await create(row('Original item',true)),archived=await create(row('Retired item',false));
  const before=await snapshot();
  await db.exec('RESET ROLE');
  await migrate('20261230210000_inventory_stocktake_188');
  await migrate('20261230210500_inventory_access_188');
  await migrate('20261230210000_inventory_stocktake_188');
  await migrate('20261230210500_inventory_access_188');
  await as(admin);
  assert.deepEqual(await snapshot(),before,'Installing must not alter existing ledger records');
  assert.equal((await get(original.id)).data.uncounted,false);
  const match=await ok({...prepare,product_id:legacyProduct,variant:' standard '});
  assert.equal(match.existing,true);assert.equal(match.data.id,original.id);
  assert.equal(match.data.barcode,original.barcode);assert.equal(match.data.quantity,'4.000');
  await reject(opening(original.id));
  await reject(labels([archived.id]));
  await reject({...prepare,product_id:inactive});
  await reject({...prepare,product_id:service});
  await reject({...prepare,product_id:duplicate});
  await reject({...prepare,variant:''});
  await reject({...prepare,confirm:false});
  await reject({...prepare,unit:'Hr'});
  await reject({...prepare,mode:'invalid'});
  await reject({...prepare,mode:null});
  await reject({...prepare,product_id:randomUUID()});
  await db.exec('RESET ROLE;SET ROLE anon');
  await assert.rejects(()=>stock(catalogue),/permission denied/);
  await as(null);
  await denied(catalogue);
  await denied({op:'list',mode:'live',q:'',state:'all',page:1});
  for(let mask=0;mask<15;mask++){
    await as(staff,mask);
    await denied(prepare);
    if((mask&7)!==7)await denied(link(original.id));
    await denied(catalogue);
    if(!(mask&1)){
      await denied({op:'get',id:original.id,mode:'live',page:1});
      await denied(labels([original.id]));
    }
  }
  await as(staff);
  for(const table of ['stock_plan_188','stock_plan_audit_188','stock_alias_188','stock_cards_188','stock_products_188'])
    await assert.rejects(()=>db.query('SELECT * FROM custom_u_production.'+table),/permission denied/);
  await assert.rejects(()=>db.query("SELECT custom_u_production.stock_prepare_188($1,false,'Large','each','item',$2)",[mug,staff]),/permission denied/);
  const products=(await ok(catalogue)).data;
  assert.deepEqual(products.find(x=>x.id===mug).axes,[{label:'Size',values:['11 oz','15 oz']}]);
  assert.deepEqual(products.find(x=>x.id===shirt).axes,[
    {label:'Size',values:['S','M','L','XL','XS','4XL','5XL']},{label:'Type',values:['Cotton','Polyester']}]);
  assert.ok(!products.some(x=>x.id===inactive||x.id===service&&x.can_prepare));
  assert.doesNotMatch(JSON.stringify(products),/unit_price|1234\.56|Private description/);
  const first=await ok(prepare),blue=first.data;
  assert.equal(first.existing,false);assert.equal(blue.uncounted,true);
  assert.equal(blue.quantity,null);
  assert.equal((await legacy({op:'get',id:blue.id,page:1})).error,'NOT_FOUND');
  assert.match(blue.barcode,/^CU-S-\d{8,}$/);
  assert.equal(blue.data.name,'Example mug');
  assert.equal(blue.data.variant,'Blue 11 oz');
  const again=await ok({...prepare,variant:' blue   11 OZ '});
  assert.equal(again.existing,true);assert.equal(again.data.id,blue.id);
  assert.equal(again.data.barcode,blue.barcode);
  const red=(await ok({...prepare,variant:'Red 15 oz'})).data;
  const test=(await ok({...prepare,mode:'test'})).data;
  assert.equal(new Set([test.id,red.id,blue.id]).size,3);
  assert.equal(new Set([test.barcode,red.barcode,blue.barcode,original.barcode]).size,4);
  assert.match(test.barcode,/^CU-T-\d{8,}$/);
  const pending=await list('','uncounted');
  assert.equal(pending.total,2);
  assert.equal(pending.uncounted,2);
  assert.equal((await list('','low')).total,0);
  assert.equal((await list('','uncounted','test')).total,1);
  assert.equal((await list(test.barcode)).total,0);
  assert.equal((await list(blue.barcode)).data[0].id,blue.id);
  assert.equal((await list('','inactive')).data[0].id,archived.id);
  const mapped=(await ok(catalogue)).data.find(p=>p.id===mug).items;
  assert.deepEqual(new Set(mapped.map(x=>x.id)),new Set([red.id,blue.id]));
  await reject({op:'get',mode:'live',id:test.id,page:1});
  await reject(opening(test.id));
  await reject(link(test.id));
  const ids=[red.id,original.id,blue.id];
  assert.deepEqual((await ok(labels(ids))).data.map(r=>r.id),ids);
  for(const invalid of [[],[blue.id,blue.id],[original.id,test.id],[randomUUID()],Array.from({length:101},()=>randomUUID())])
    await reject(labels(invalid));
  for(const bad of ['',blue.barcode,original.barcode.toLowerCase(),test.barcode,'BLANK\nCODE'])
    await reject(link(blue.id,bad));
  await reject({...link(blue.id),confirm:false});
  assert.deepEqual(await ok(link(blue.id)),{ok:true,existing:false});
  assert.deepEqual(await ok(link(blue.id)),{ok:true,existing:true});
  await reject(link(red.id));
  const unlink={...link(blue.id),op:'unlink'};
  await denied(unlink);
  await ok(link(test.id,'008123456789','test'));
  assert.equal((await list('008123456789')).data[0].id,blue.id);
  assert.equal((await list('00812345678')).total,0);
  assert.equal((await list('008123456789','active','test')).data[0].id,test.id);
  assert.deepEqual((await get(blue.id)).data.aliases,['008123456789']);
  for(let mask=0;mask<7;mask++){
    await as(staff,mask);
    await denied(opening(blue.id));
  }
  await as(staff);
  for(const quantity of ['-1','1.25','1e2','1.2345','1000000000','',null,2])
    await reject(opening(blue.id,quantity));
  await reject({...opening(blue.id),confirm:false});
  await reject({...opening(blue.id),version:1});
  await reject({...opening(blue.id),version:'0'});
  assert.equal((await get(blue.id)).data.uncounted,true);
  await ok({...opening(blue.id),version:0});
  const opened=(await get(blue.id)).data;
  assert.equal(opened.uncounted,false);
  assert.equal(opened.quantity,'12.000');
  assert.equal(opened.data.location,'Demo shelf');
  assert.equal(opened.barcode,blue.barcode);
  assert.deepEqual(opened.aliases,['008123456789']);
  assert.equal((await list('008123456789')).data[0].id,blue.id);
  assert.equal((await list('','uncounted')).total,1);
  // A retry after a lost response returns the confirmed entry, even after an issue.
  assert.equal((await ok(opening(blue.id))).existing,true);
  await reject(opening(blue.id,'14'));
  await reject({...opening(blue.id),location:'Other shelf'});
  assert.equal((await get(blue.id)).data.quantity,'12.000');
  assert.equal((await get(blue.id)).history.length,1);
  assert.equal((await ok(prepare)).data.id,blue.id);
  const move={op:'move',kind:'count',version:opened.version,id:blue.id,request_id:randomUUID(),
    quantity:'2',reason:'Demo issue',reference:'',confirm:true};
  assert.equal((await legacy(move)).error,'ACCESS_DENIED');
  const issued=await legacy({...move,kind:'issue'});
  assert.equal(issued.data.quantity,'10.000');
  assert.equal((await ok(opening(blue.id))).existing,true);
  assert.equal((await get(blue.id)).data.quantity,'10.000');
  await ok(opening(red.id,'0'));
  assert.equal((await ok(opening(red.id,'0'))).existing,true);
  assert.equal((await get(red.id)).data.uncounted,false);
  assert.equal((await get(red.id)).data.quantity,'0.000');
  assert.equal((await list('','low')).data[0].id,red.id);
  assert.equal((await list('','uncounted')).total,0);
  await reject(opening(red.id,'2'));
  assert.equal((await get(red.id)).history.length,0);
  await as(staff,7);
  await ok(link(blue.id,'Supplier-1'));
  assert.equal((await ok(link(blue.id,'SUPPLIER-1'))).existing,true);
  await reject(link(red.id,'supplier-1'));
  await as(staff,1);
  assert.equal((await list('supplier-1')).data[0].id,blue.id);
  assert.deepEqual(new Set((await get(blue.id)).data.aliases),new Set(['008123456789','Supplier-1']));
  assert.equal((await ok(labels([blue.id]))).data[0].barcode,blue.barcode);
  await as(admin,0);
  await reject(opening(blue.id));
  await reject({...unlink,confirm:false});
  await reject({...unlink,id:red.id});
  await ok(unlink);
  await reject(unlink);
  assert.deepEqual((await get(blue.id)).data.aliases,['Supplier-1']);
  assert.equal((await list('008123456789')).total,0);
  assert.equal((await list('008123456789','active','test')).data[0].id,test.id);
  assert.equal((await list(blue.barcode)).data[0].id,blue.id);
  await ok(link(red.id));
  assert.equal((await list('008123456789')).data[0].id,red.id);
  // Only administrators can correct a reserved label before the first count.
  assert.equal((await stock(edit(opened))).error,'ALREADY_COUNTED');
  const green=(await ok({...prepare,variant:'Green 11 oz'})).data;
  const change={name:'Example blank mug',variant:'Emerald 11 oz',location:'Tray 1',reorder_level:'2'};
  assert.equal(green.version,0);
  await assert.rejects(()=>create({...row('ID in use',true),id:green.id}),/STOCK_ID_RESERVED/);
  assert.equal((await get(green.id)).data.uncounted,true);
  await as(staff);
  await denied(edit(green,change));
  await denied(edit(green,{},false));
  await ok(link(green.id,'Demo-Green'));
  await as(admin,0);
  for(const invalid of [{version:undefined},{version:'0'},{version:null},{version:-1},{version:1.5},
    {data:{}},{data:{...green.data,barcode:'changed'}},{active:'false'},{active:null},{extra:true},
    {confirm:false},{mode:'test'}])await reject({...edit(green,change),...invalid});
  assert.equal((await stock(edit(green,{variant:''}))).error,'VARIANT_REQUIRED');
  for(const duplicate of [{variant:'blue    11 OZ'},original.data])
    assert.equal((await stock(edit(green,duplicate))).error,'DUPLICATE_VARIANT');
  const renamed=(await ok(edit(green,change))).data;
  assert.equal(renamed.version,1);
  assert.equal((await ok(edit(green,change))).existing,true);
  assert.equal(renamed.data.location,'Tray 1');
  assert.equal(renamed.barcode,green.barcode);
  assert.deepEqual(renamed.aliases,['Demo-Green']);
  assert.equal((await stock(edit(green,{},false))).error,'VERSION_CONFLICT');
  assert.equal((await ok({...prepare,variant:change.variant})).data.id,green.id);
  const hidden=(await ok(edit(renamed,{},false))).data;
  assert.equal(hidden.active,false);
  assert.equal(hidden.uncounted,true);
  assert.equal(hidden.version,2);
  assert.equal((await list('','uncounted')).total,0);
  assert.equal((await list('','all')).uncounted,0);
  assert.equal((await list('Demo-Green')).total,0);
  assert.equal((await list('Demo-Green','inactive')).data[0].id,green.id);
  assert.equal((await ok({...prepare,variant:change.variant})).data.active,false);
  await reject(labels([green.id]));
  await reject({...opening(green.id),version:2});
  const restored=(await ok(edit(hidden))).data;
  assert.equal(restored.version,3);
  assert.equal((await list('','uncounted')).total,1);
  assert.equal((await list('Demo-Green')).data[0].id,green.id);
  await as(staff);
  const count={...opening(green.id,'7'),location:undefined};
  for(const version of [undefined,0,1,2,4])
    assert.equal((await stock({...count,version})).error,'VERSION_CONFLICT');
  const recorded=(await ok({...count,version:3})).data;
  assert.equal(recorded.data.name,change.name);
  assert.equal(recorded.data.variant,change.variant);
  assert.equal(recorded.data.location,change.location);
  assert.equal(recorded.quantity,'7.000');
  assert.equal(recorded.barcode,green.barcode);
  assert.equal((await ok({...count,version:3,location:''})).existing,true);
  assert.equal((await stock(count)).error,'VERSION_CONFLICT');
  assert.equal((await get(green.id)).history.length,1);
  await db.exec('RESET ROLE');
  const edits=(await db.query('SELECT * FROM custom_u_production.stock_plan_audit_188 WHERE item_id=$1 ORDER BY version',[green.id])).rows;
  assert.deepEqual(edits.map(a=>[a.actor_id,a.version,a.before_record.active,a.after_record.active]),
    [[admin,1,true,true],[admin,2,true,false],[admin,3,false,true]]);
  assert.deepEqual(edits[0].before_record.data,green.data);
  assert.deepEqual(edits[0].after_record.data,renamed.data);
  assert.deepEqual(edits[1].before_record,edits[0].after_record);
  assert.deepEqual(edits[2].before_record,edits[1].after_record);
  await as(admin);
  // A ledger edit after conversion leaves the prior product/variant reserved.
  const save={op:'save',id:recorded.id,version:recorded.version,is_test:false,
    active:true,data:{...recorded.data,variant:'Emerald 15 oz'}};
  assert.equal((await legacy({...save,active:false})).error,'STOCK_REMAINS');
  assert.equal((await legacy(save)).data.id,green.id);
  assert.equal((await stock({...prepare,variant:change.variant})).error,'DUPLICATE_VARIANT');
  assert.equal((await ok({...prepare,variant:save.data.variant})).data.id,green.id);
  const white=(await ok({...prepare,variant:'White 15 oz'})).data;
  assert.equal((await stock(edit(white,change))).error,'DUPLICATE_VARIANT');
  const after=await snapshot();
  const movements=after.movements.filter(m=>m.item_id===blue.id);
  assert.deepEqual(movements.map(m=>[m.kind,m.after_quantity,m.actor_id]),
    [['receive','12.000',staff],['issue','10.000',staff]]);
  assert.deepEqual(after.items.find(x=>x.id===original.id),original);
  assert.deepEqual(after.audit.filter(a=>a.item_id===original.id),before.audit.filter(a=>a.item_id===original.id));
  // Exercise the real strict backup validator, including all audit before/after images.
  execFileSync('python3',['-B','-c',`
import json,sys
from production_history.inventory_rules import validate_inventory
validate_inventory(json.load(sys.stdin))
`],{input:JSON.stringify({inventory:after})});
  console.log('PASS catalogue, scanner aliases, mixed labels, opening counts, edits, archiving, stale versions, mode isolation, permissions, retries and inventory audit replay.');
}finally{await db.close();}
