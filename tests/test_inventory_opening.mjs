import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {db,who,admin,staff,valid} from './test_documents_131.mjs';

try {
  await db.exec(`COMMENT ON SCHEMA custom_u_production IS 'Custom U production identity foundation 090';
    CREATE FUNCTION public.custom_u_workspace_snapshot_142() RETURNS jsonb LANGUAGE sql AS
    $$ SELECT '{"format":"custom-u-workspace-snapshot-118"}'::jsonb $$;`);
  const install=path=>db.exec(fs.readFileSync('supabase/migrations/'+path+'.sql','utf8'));
  await install('20261207211319_live_inventory_172');
  await install('20261222180000_inventory_opening_stock');
  await install('20261222180000_inventory_opening_stock');
  const rpc=async p=>(await db.query('SELECT public.custom_u_inventory_122($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
  const create=async p=>(await db.query('SELECT public.custom_u_inventory_opening($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
  const snapshot=async()=>(await db.query('SELECT public.custom_u_workspace_snapshot_172() r')).rows[0].r.inventory;
  const fixture=(q,unit='each')=>({op:'create',id:randomUUID(),active:true,is_test:true,opening_quantity:q,
    data:{name:'Demo shirt',variant:'Black cotton · Large',kind:'item',unit,location:'Shelf A',reorder_level:'6',notes:''}});
  const list=(q,mode='test')=>rpc({op:'list',mode,q,state:'active',page:1});
  const issue=(r,q)=>rpc({op:'move',kind:'issue',id:r.id,version:r.version,request_id:randomUUID(),quantity:q,reference:'Demo job',reason:'Test issue',confirm:true});
  await who(admin);
  const empty=await snapshot();
  for (const q of ['-1','1.1234','1000000000','1e5','',null, 1]){
    assert.equal((await create(fixture(q))).error,'INVALID_OPENING');
  }
  for (const unit of ['each','box','pack','sheet','roll']){
    assert.equal((await create(fixture('1.125',unit))).error,'WHOLE_UNITS_REQUIRED');
  }
  assert.equal((await create({...fixture('2'),active:false})).error,'ITEM_INACTIVE');
  assert.equal((await create({...fixture('1'),version:1})).error,'INVALID_REQUEST');
  assert.deepEqual(await snapshot(),empty,'No residual item or audit after a failed receipt');
  const item=fixture('24');
  const saved=await create(item),row=valid(saved);
  assert.match(row.barcode,/^CU-T-\d{8}$/);
  assert.equal(row.quantity,'24.000');
  assert.equal(saved.movement.reason,'Opening stock');
  assert.equal(saved.movement.before_quantity,'0.000');
  assert.equal(saved.movement.after_quantity,'24.000');
  assert.equal(saved.movement.id,row.id);
  assert.equal((await create(item)).existing,true);
  assert.equal((await create({...item,opening_quantity:'25'})).error,'ID_CONFLICT');
  assert.equal((await create({...item,opening_quantity:'0'})).error,'ID_CONFLICT');
  assert.equal((await list(row.barcode)).data[0].quantity,'24.000');
  assert.equal((await list(row.barcode,'live')).total,0);
  assert.equal((await snapshot()).movements.length,1);
  const result=valid(await issue(row,'5'));
  assert.equal(result.quantity,'19.000');
  assert.equal(valid(await create(item)).quantity,'19.000');
  assert.equal((await issue(result,'20')).error,'INSUFFICIENT_STOCK');
  const blank={...fixture('0'),is_test:false};
  const live=valid(await create(blank));
  assert.match(live.barcode,/^CU-S-\d{8}$/);
  assert.equal((await create(blank)).existing,true);
  assert.equal((await create({...blank,opening_quantity:'1'})).error,'ID_CONFLICT');
  assert.equal((await list(live.barcode)).total,0);
  const vinyl=fixture('12.375','ft');
  vinyl.data.name='Demo vinyl';vinyl.data.variant='54 inch';vinyl.data.kind='material';
  assert.equal(valid(await create(vinyl)).quantity,'12.375');
  const end=await snapshot();
  assert.deepEqual([end.items.length,end.movements.length,end.audit.length],[3,3,6]);
  // Exercise every partial combination and then full inventory access as ordinary staff.
  const setAccess=async mask=>{
    await db.exec('RESET ROLE');
    const perms={'inventory.view':!!(mask&1),'inventory.receive':!!(mask&2),'inventory.issue':!!(mask&4)};
    await db.query('UPDATE custom_u_production.staff_access_102 SET permissions=permissions||$2::jsonb WHERE user_id=$1',[staff,JSON.stringify(perms)]);
    await who(staff);
  };
  for(let mask=0;mask<7;mask++){
    await setAccess(mask);
    assert.equal((await create(fixture('10'))).error,'ACCESS_DENIED');
    assert.equal((await create(fixture('0'))).error,'ACCESS_DENIED');
  }
  await who(admin,'no');
  assert.equal((await create(fixture('10'))).error,'ACCESS_DENIED');
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(create(fixture('2')),/permission denied/);
  await who(admin);
  assert.deepEqual(await snapshot(),end);
  await setAccess(7);
  const staffItem={...fixture('24'),is_test:false};
  const first=await create(staffItem);
  const stock=valid(first);
  assert.match(stock.barcode,/^CU-S-\d{8}$/);
  assert.equal(stock.quantity,'24.000');
  assert.equal(first.movement.actor_id,staff);
  assert.equal(first.movement.kind,'receive');
  assert.equal(first.movement.reason,'Opening stock');
  assert.equal((await create(staffItem)).existing,true);
  assert.equal((await list(stock.barcode,'live')).total,1);
  assert.equal((await list(stock.barcode)).total,0);
  assert.equal((await create({...staffItem,opening_quantity:'17'})).error,'ID_CONFLICT');
  assert.equal((await create({...fixture('0'),active:false})).error,'ACCESS_DENIED');
  assert.equal((await create(fixture('1.2'))).error,'WHOLE_UNITS_REQUIRED');
  const staffEmpty=valid(await create(fixture('0')));
  assert.equal(staffEmpty.quantity,'0.000');
  const modify={op:'save',version:staffEmpty.version,is_test:true,id:staffEmpty.id,active:true,data:staffEmpty.data};
  assert.equal((await rpc({...modify,active:false})).error,'ACCESS_DENIED');
  assert.equal((await rpc({...modify,data:{...modify.data,name:'Blocked edit'}})).error,'ACCESS_DENIED');
  assert.equal((await rpc({...modify,version:0,data:{...modify.data,name:'Conflicting name'}})).error,'ID_CONFLICT');
  assert.equal((await rpc({op:'move',id:stock.id,request_id:randomUUID(),kind:'count',version:stock.version,
    quantity:'20',reference:'',reason:'Test correction',confirm:true})).error,'ACCESS_DENIED');
  assert.equal(valid(await issue(stock,'5')).quantity,'19.000');
  assert.equal(valid(await create(staffItem)).quantity,'19.000');
  await who(staff,'no');
  assert.equal((await create(fixture('3'))).error,'ACCESS_DENIED');
  await setAccess(3);
  assert.equal((await create(staffItem)).error,'ACCESS_DENIED');
  await who(admin);
  const all=await snapshot();
  assert.deepEqual([all.items.length,all.movements.length,all.audit.length],[5,5,10]);
  assert.deepEqual(all.audit.filter(x=>x.item_id===stock.id).map(a=>[a.actor_id,a.operation]),
                   [[staff,'create'],[staff,'move'],[staff,'move']]);
  assert.equal(valid(await rpc({...modify,active:false})).active,false);
  console.log('PASS all inventory roles, audit attribution, new items, rollback, deduplication and administrator-only actions.');
} finally { await db.close(); }
