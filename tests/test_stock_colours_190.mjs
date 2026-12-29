// Local PGlite integration tests. Fixtures are artificial and no network is used.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const admin=randomUUID(),staff=randomUUID(),product=randomUUID();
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
const colours=p=>scalar('SELECT public.custom_u_stock_colours_190($1::jsonb)',JSON.stringify(p));
const success=async result=>{
  const r=await result;
  assert.ok(r && !r.error,JSON.stringify(r));return r;
};
const reject=async (request,code)=>{
  const r=await colours(request);
  assert.ok(r?.error,'Unexpected success for '+JSON.stringify(request));
  if(code)assert.equal(r.error,code,JSON.stringify(request));
};
const read=(id,mode='live')=>({op:'get',mode,id});
const group=async (id,mode)=>(await success(colours(read(id,mode)))).data;
const get=async (id,mode='live')=>(await success(stock({op:'get',id,mode,page:1}))).data;
const list=async (q='',mode='live')=>(await success(stock({op:'list',q,mode,state:'all',page:1}))).data;
const labels=async (ids,mode='live')=>(await stock({op:'labels',mode,ids}));
const row=(colour,quantity='3',location='Demo shelf')=>({colour,quantity,location});
const batch=(source,rows,base='14 oz - Rounded')=>({
  op:'create',mode:'live',confirm:true,request_id:randomUUID(),source_id:source?.id??null,
  version:source?.version??null,base_variant:base,template:null,rows
});
const sample={name:'Fixture pencil case',variant:'Wide',kind:'item',unit:'each',location:'Demo',
  notes:'Internal note',reorder_level:'2'};
const manual=(rows,template=sample)=>({...batch(null,rows,template.variant),template});
const inspect=(group,colour)=>{
  const item=group.items.find(x=>x.colour===colour);
  assert.ok(item,'Missing colour '+colour);return item;
};
const quantity=(group,colour)=>Number(inspect(group,colour).quantity);
const migration='20261230220000_inventory_colours_190';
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
  const productData={name:'Fixture bottle',unit:'Each',category:'Drinkware',unit_price:'321.09',
    pricing:{mode:'matrix',axes:[{label:'Size',values:['10 oz','14 oz']}]}};
  await db.query('INSERT INTO custom_u_production.products_105 VALUES ($1,$2::jsonb,true)',
    [product,JSON.stringify(productData)]);
  for(const file of ['20261207211319_live_inventory_172','20261222180000_inventory_opening_stock',
    '20261230210000_inventory_stocktake_188','20261230210500_inventory_access_188'])await migrate(file);
  await as(admin);
  const prepare={op:'prepare',mode:'live',confirm:true,product_id:product,variant:'14 oz',unit:'each',kind:'item'};
  const source=(await success(stock(prepare))).data;
  const existing=(await success(scalar('SELECT public.custom_u_inventory_opening($1::jsonb)',JSON.stringify({
    op:'create',id:randomUUID(),is_test:false,active:true,opening_quantity:'8',data:{...sample,name:'Sample pad'}
  })))).data;
  await success(stock({op:'link',id:existing.id,mode:'live',code:'Sample-Original',confirm:true}));
  const before=await snapshot();
  await db.exec('RESET ROLE');await migrate(migration);await migrate(migration);
  await as(admin,0);assert.deepEqual(await snapshot(),before);
  assert.equal(await group(source.id),null);
  assert.equal(await group(existing.id),null);
  const request=batch(source,[row('Red','7','Shelf A'),row('Sky Blue','4','Shelf B'),row('Green','0')]);

  // Staff still need all stock permissions to create. Access may change between retries.
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(()=>colours(request),/permission denied/);
  await as(null);await reject(request,'ACCESS_DENIED');
  for(let mask=0;mask<7;mask++){
    await as(staff,mask|8);
    await reject(request,'ACCESS_DENIED');await reject(manual([row('Tan')]),'ACCESS_DENIED');
    if(!(mask&1))await reject(read(source.id),'ACCESS_DENIED');
  }
  await as(staff);
  for(const table of ['colour_members_190','colour_batches_190','colour_groups_190'])
    await assert.rejects(()=>db.query('SELECT * FROM custom_u_production.'+table),/permission denied/);
  await assert.rejects(()=>db.query('SELECT custom_u_production.colour_summary_190($1)',[source.id]),/permission denied/);
  await db.exec('RESET ROLE;UPDATE custom_u_production.staff_switch_102 SET enabled=false;SET ROLE authenticated');
  await reject(request,'ACCESS_DENIED');
  await db.exec('RESET ROLE;UPDATE custom_u_production.staff_switch_102 SET enabled=true;SET ROLE authenticated');
  for(const change of [
    {confirm:false},{mode:'unknown'},{mode:'test'},{source_id:randomUUID()},{source_id:null},{version:null},
    {version:1},{version:'0'},{request_id:null},{request_id:'invalid'},{base_variant:'10 oz'},
    {template:sample},{extra:true},{rows:[]},{rows:'Red'},{rows:[row('Red'),row('reD')]},
    {rows:[row('Light Blue'),row(' light   blue ')]},{rows:Array.from({length:25},(_,i)=>row('Colour '+i))}
  ])await reject({...request,...change});
  for(const invalid of [row(''),row(' '),row('Invalid\nname'),row('X'.repeat(121)),row('Gold','1','x'.repeat(121)),
    {...row('Amber'),extra:'x'},...['-1','1.5','1e2','1.0001','1000000000','',0,null].map(q=>row('Gold',q))])
    await reject({...request,rows:[row('Silver'),invalid]});
  assert.equal((await list()).length,2);assert.equal(await group(source.id),null);
  const created=await success(colours(request));
  assert.equal(created.existing,false);
  const info=created.data;
  const detail=await success(colours({op:'detail',mode:'live',id:source.id,page:'1'}));
  assert.deepEqual(detail.colours,info);
  assert.deepEqual(detail.data,await get(source.id));
  await reject({op:'detail',mode:'test',id:source.id,page:1});
  await reject({op:'detail',mode:'live',id:source.id,page:0});
  assert.equal(info.items.length,3);assert.equal(info.source_id,source.id);
  assert.equal(info.base_variant,request.base_variant);
  assert.deepEqual(new Set(created.created_ids),new Set(info.items.map(i=>i.id)));
  assert.equal(new Set([source.barcode,...info.items.map(i=>i.barcode)]).size,4);
  assert.equal((await get(source.id)).uncounted,true);
  assert.equal((await get(source.id)).barcode,source.barcode);
  for(const entry of request.rows){
    const item=inspect(info,entry.colour);
    assert.equal(item.variant,info.base_variant+' - '+entry.colour);
    assert.match(item.barcode,/^CU-S-\d{8,}$/);
    assert.equal(item.name,productData.name);assert.equal(item.active,true);
    assert.equal(item.unit,'each');assert.equal(item.location,entry.location);
    assert.equal(Number(item.quantity),Number(entry.quantity));
    const matches=await list(item.barcode);
    assert.equal(matches.length,1);
    assert.equal(matches[0].product_id,product);
    assert.equal(matches[0].data.variant,item.variant);
    assert.equal(matches[0].uncounted,false);
    assert.equal((await list(item.barcode,'test')).length,0);
    assert.deepEqual(await group(item.id),await group(source.id));
  }
  assert.doesNotMatch(JSON.stringify(info),/321\.09|unit_price|Internal note/);
  const red=inspect(info,'Red'),blue=inspect(info,'Sky Blue'),green=inspect(info,'Green');
  const print=await success(labels([blue.id,red.id,green.id]));
  assert.deepEqual(print.data.map(i=>i.barcode),[blue.barcode,red.barcode,green.barcode]);
  await success(stock({op:'link',id:blue.id,mode:'live',code:'Package-Blue',confirm:true}));
  assert.equal((await list('package-blue'))[0].id,blue.id);
  assert.deepEqual((await get(red.id)).aliases,[]);
  await as(staff,1);assert.deepEqual(await group(source.id),info);
  await reject(request,'ACCESS_DENIED');
  await as(admin);await reject(request); // Same request ID submitted by someone else.
  const after=await snapshot();
  const own=after.movements.filter(x=>created.created_ids.includes(x.item_id));
  assert.equal(own.length,2);
  assert.ok(own.every(m=>m.actor_id===staff&&m.kind==='receive'&&m.item_id!==green.id));
  assert.equal(after.audit.filter(x=>created.created_ids.includes(x.item_id)&&x.operation==='create').length,3);

  await as(staff);
  const savedRed=await get(red.id);
  await success(legacy({op:'move',kind:'issue',id:red.id,version:savedRed.version,request_id:randomUUID(),
    quantity:'2',reference:'',reason:'Sample order',confirm:true}));
  const again=await success(colours(request));
  assert.equal(again.existing,true);
  assert.deepEqual(again.created_ids,created.created_ids);
  await reject({...request,rows:[row('Purple')]});
  const updated=await group(source.id);
  assert.equal(quantity(updated,'Red'),5);assert.equal(quantity(updated,'Sky Blue'),4);
  const childDetail=await success(colours({op:'detail',mode:'live',id:red.id,page:1}));
  assert.deepEqual(childDetail.colours,updated);assert.equal(childDetail.history.length,2);
  assert.equal(childDetail.data.quantity,'5.000');
  await reject(batch(savedRed,[row('Blush')]));
  await reject(batch(source,[row('Blush')],'14 oz - Other style'));
  await reject(batch(source,[row('Lavender'),row('sky BLUE')]),'DUPLICATE_COLOUR');
  assert.deepEqual(await group(source.id),updated);
  assert.equal((await list('Lavender')).length,0);
  await success(colours(batch(await get(red.id),[row('Purple')])));
  await success(colours(batch(source,[row('White','10')])));
  const all=await group(blue.id);
  assert.equal(all.items.length,5);assert.equal(quantity(all,'White'),10);
  assert.equal(quantity(all,'Purple'),3);
  assert.equal((await list('Rounded - Purple'))[0].product_id,product);
  assert.equal((await get(source.id)).quantity,null);
  // Deactivate an empty colour. Its label and history remain reserved for restoration.
  await as(admin,0);
  const zero=await get(green.id);
  const toggle={op:'save',id:zero.id,version:zero.version,is_test:false,active:false,data:zero.data};
  const archived=(await success(legacy(toggle))).data;
  assert.ok(!(await group(source.id)).items.some(i=>i.id===green.id&&i.active));
  await reject(batch(archived,[row('Gray')]));
  await reject(batch(source,[row('Green')]));
  await success(legacy({...toggle,active:true,version:archived.version}));
  assert.equal(inspect(await group(source.id),'Green').barcode,green.barcode);

  // Existing manual stock and its packaging code must remain separate from new colours.
  const preserved=await get(existing.id);
  const siblings=(await success(colours(batch(existing,[row('Ink')],existing.data.variant)))).data;
  assert.equal(siblings.items.length,1);assert.equal(siblings.source_id,existing.id);
  assert.deepEqual(await get(existing.id),preserved);
  assert.equal((await list('Sample-Original'))[0].id,existing.id);

  // A manual item can start with colours and no artificial parent stock.
  await as(staff,7);
  const manualBatch=manual([row('Sunset','11'),row('Cream','0')]);
  const made=await success(colours(manualBatch));
  assert.equal(made.data.items.length,2);
  assert.equal((await list(sample.name)).length,2);
  assert.equal(inspect(made.data,'Sunset').variant,'Wide - Sunset');
  const cream=await get(inspect(made.data,'Cream').id);
  const append=await success(colours(batch(cream,[row('Forest')],sample.variant)));
  assert.equal(append.data.items.length,3);
  assert.equal((await list(sample.name)).length,3);
  assert.equal(made.data.source_id,null);
  await reject({...manualBatch,request_id:randomUUID()},'DUPLICATE_COLOUR');
  await reject(manual([row('Slate')],{...sample,name:'Fixture   PENCIL case',variant:'wide'}),'GROUP_EXISTS');
  await reject({...manualBatch,request_id:randomUUID(),rows:[row('Slate')],base_variant:'Slim'});
  const material=manual([row('Pale lilac','1.375')],{...sample,name:'Fixture ribbon',kind:'material',unit:'m',variant:''});
  const reel=(await success(colours(material))).data;
  assert.equal(inspect(reel,'Pale lilac').variant,'Pale lilac');
  assert.equal(quantity(reel,'Pale lilac'),1.375);
  assert.equal((await success(colours(material))).existing,true);

  const fullSheet=manual(Array.from({length:24},(_,i)=>row('Swatch '+i,String(i))),
    {...sample,name:'Sample sheet set',unit:'sheet'});
  const sheet=await success(colours(fullSheet));
  assert.equal(sheet.created_ids.length,24);
  assert.equal(new Set(sheet.data.items.map(i=>i.barcode)).size,24);
  assert.equal((await success(labels(sheet.created_ids))).data.length,24);
  const practice=await success(colours({...manualBatch,mode:'test',request_id:randomUUID()}));
  const first=inspect(practice.data,'Sunset');assert.match(first.barcode,/^CU-T-\d{8,}$/);
  assert.notEqual(first.id,inspect(made.data,'Sunset').id);
  assert.equal((await list(first.barcode)).length,0);
  await reject(read(first.id));await reject(read(cream.id,'test'));
  assert.ok((await labels([first.id])).error);
  assert.equal((await group(first.id,'test')).items.length,2);
  await as(staff);
  const testSource=(await success(stock({...prepare,mode:'test'}))).data;
  await as(staff,7);
  const linkedTest=await success(colours({...batch(testSource,[row('Red')]),mode:'test'}));
  const testRed=inspect(linkedTest.data,'Red');
  assert.notEqual(testRed.id,red.id);
  assert.equal((await list(testRed.barcode,'test'))[0].product_id,product);
  assert.equal(quantity(await group(red.id),'Red'),5);

  // Simulate a late database error after the first insert. Neither the first
  // colour nor its receipt may survive. The exact request must still work.
  await as(admin);
  const rollback=manual([row('Saffron','3'),row('Violet','6')],{...sample,name:'Test sample roll'});
  const checkpoint=await snapshot();
  await db.exec(`RESET ROLE;
    CREATE FUNCTION custom_u_production.test_fail_second() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.data->>'variant'='Wide - Violet' THEN RAISE unique_violation; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER test_second BEFORE INSERT ON custom_u_production.inventory_items_122
      FOR EACH ROW EXECUTE FUNCTION custom_u_production.test_fail_second();`);
  await as(admin);
  const failed=await colours(rollback).catch(e=>{if(e.code!=='23505')throw e;return {error:e.code};});
  assert.ok(failed.error);
  assert.deepEqual(await snapshot(),checkpoint);
  await db.exec('RESET ROLE;DROP TRIGGER test_second ON custom_u_production.inventory_items_122');
  await as(admin);
  const recovered=await success(colours(rollback));
  assert.equal(recovered.data.items.length,2);assert.equal(recovered.existing,false);
  const end=await snapshot();
  assert.deepEqual(end.items.find(x=>x.id===existing.id),existing);
  assert.deepEqual(end.audit.filter(a=>a.item_id===existing.id),before.audit.filter(a=>a.item_id===existing.id));
  assert.equal(end.movements.filter(m=>m.item_id===red.id).length,2);
  assert.equal(end.movements.filter(m=>m.item_id===green.id).length,0);
  execFileSync('python3',['-B','-c',`
import json,sys
from production_history.inventory_rules import validate_inventory
validate_inventory(json.load(sys.stdin))
`],{input:JSON.stringify({inventory:end})});
  await db.exec('RESET ROLE');
  assert.deepEqual(await scalar('SELECT data FROM custom_u_production.products_105 WHERE id=$1',product),productData);
  console.log('PASS colour batches, linked and manual stock, stock changes, barcode lookup, labels, role and mode isolation, atomic retries, audit and backup replay.');
}finally{await db.close();}
