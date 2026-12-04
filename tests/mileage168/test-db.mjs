import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001', admin='00000000-0000-4000-8000-000000000002', other='00000000-0000-4000-8000-000000000003';
const proof='a'.repeat(64), device='e'.repeat(64);
await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema custom_u_production; create schema custom_u_payroll;
 create table auth.users(id uuid primary key,email text);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
 create table custom_u_production.staff_members(user_id uuid primary key,active boolean);
 create table custom_u_production.controls_118(key text,data jsonb);
 create table custom_u_production.hr_records_115(kind text,data jsonb);
 create function custom_u_payroll.employee_name_158(uuid) returns text language sql as $$select 'Fixture'::text$$;
 create function custom_u_production.session_access_102() returns jsonb language sql stable as $$
  select jsonb_build_object('user_id',id,'role',CASE WHEN id='${admin}' THEN 'admin' ELSE 'office' END)
  FROM auth.users WHERE id=auth.uid()$$;
 insert into auth.users values ('${owner}','driver@test.invalid'),('${admin}','reviewer@test.invalid'),('${other}','other@test.invalid');
 insert into custom_u_production.staff_members select id,true from auth.users;
 insert into custom_u_production.controls_118 values ('policy',jsonb_build_object('gateway_hash',encode(sha256(convert_to('${proof}','UTF8')),'hex')));
 insert into custom_u_production.hr_records_115 values ('device',jsonb_build_object('digest','${device}','active',true));
 grant usage on schema public to authenticated,anon;
`);
await db.exec(readFileSync('supamigrations/20261204163500_mileage_claims.sql','utf8'));
async function rpc(who,op,data={},mode='test',options={}) {
  await db.query("select set_config('fixture.uid',$1,false),set_config('request.headers',$2,false)",[who,JSON.stringify({'x-customu-gateway':options.proof??proof})]);
  await db.exec('set role authenticated');
  try{return (await db.query('select public.custom_u_mileage_claims_168($1::jsonb) as x',[JSON.stringify({op,mode,device_digest:options.device??device,...data})])).rows[0].x;}
  finally{await db.exec('reset role');}
}
const dt=(await db.query("select (now() at time zone 'America/Nassau')::date::text as d")).rows[0].d;
const ident='00000000-0000-4000-8000-0000000000ff';
const ident2='00000000-0000-4000-8000-0000000000fe';
const photos=JSON.parse(execFileSync('python',['-c',"import sys,base64,json; sys.path.extend(['production_history','tests/mileage168']); from photo_fixture import fixture; from mileage_photo import pair; print(json.dumps([base64.b64encode(p.data).decode() for p in pair(fixture(1000),fixture(1020))]))"]).toString());
assert.equal((await rpc(admin,'home')).error,'MILEAGE_DISABLED');
await db.exec('update custom_u_mileage.control set test_enabled=true');
assert.equal((await rpc(admin,'home',{},'live')).error,'MILEAGE_DISABLED');
assert.equal((await rpc(admin,'home',{},'test',{proof:''})).error,'ACCESS_DENIED');
assert.equal((await rpc(owner,'home',{},'test',{device:''})).error,'APPROVED_COMPUTER_REQUIRED');
await db.exec('set role anon');
await assert.rejects(db.query("select public.custom_u_mileage_claims_168('{}')"),/permission denied/i);
await db.exec('reset role; set role authenticated');
await assert.rejects(db.query('select * from custom_u_mileage.evidence'),/permission denied/i);
await db.exec('reset role');
assert.equal((await rpc(owner,'price',{effective:dt,price:6,fuel:'gasoline',source:'Synthetic receipt'})).error,'ACCESS_DENIED');
assert.equal((await rpc(admin,'price',{effective:dt,price:6,fuel:'gasoline',source:'Synthetic receipt'})).saved,true);
const vehicle=(await rpc(admin,'vehicle',{employee:owner,mpg:24,fuel:'gasoline',name:'Fictional car'})).id;
const input={id:ident,revision:0,vehicle,trip:dt,purpose:'Fictional print delivery',opening:'1000',closing:'1020',unit:'km',excluded:'0',opening_photo:photos[0],closing_photo:photos[1]};
assert.equal((await rpc(owner,'submit',{...input,closing_photo:''})).error,'PAIRED_PHOTOS_REQUIRED');
assert.equal((await rpc(owner,'submit',{...input,closing_photo:photos[0]})).error,'DISTINCT_JPEG_EVIDENCE_REQUIRED');
assert.equal((await rpc(owner,'submit',input)).amount,3.11);
assert.equal((await rpc(owner,'submit',input)).error,'SUBMIT_STATE_CHANGED');
assert.equal((await rpc(owner,'submit',{...input,id:ident2,closing:1012,unit:'mi'})).amount,3);
assert.equal((await rpc(other,'get',{id:ident})).error,'NOT_FOUND');
const img={id:ident,revision:1,slot:'opening'};
assert.equal((await rpc(other,'image',img)).error,'NOT_FOUND');
assert.equal((await rpc(admin,'image',img)).jpeg.replaceAll(/\s/g,''),photos[0]);
const review={id:ident,revision:1,decision:'approved',note:'',opening_verified:true,closing_verified:true};
assert.equal((await rpc(owner,'review',review)).error,'INDEPENDENT_ADMIN_REQUIRED');
assert.equal((await rpc(admin,'review',{...review,closing_verified:false})).error,'CONFIRM_BOTH_READINGS_OR_RETURN');
assert.equal((await rpc(admin,'review',{...review,decision:'returned',note:'Photo not clear.'})).state,'returned');
assert.equal((await rpc(owner,'submit',{...input,revision:1})).revision,2);
assert.equal((await rpc(admin,'review',review)).error,'CLAIM_VERSION_CONFLICT');
assert.equal((await rpc(admin,'review',{...review,revision:2})).state,'approved');
assert.equal((await rpc(admin,'cash',{id:ident,revision:2})).method,'cash');
assert.equal((await rpc(admin,'cash_paid',{id:ident,revision:2,signed_receipt_ref:'Test ledger',paid_on:dt,receipt_confirmed:true})).error,'TEST_SETTLEMENT_NEVER_RECORDS_REAL_PAYMENT');
assert.equal((await rpc(admin,'get',{id:ident})).settlement.state,'pending');
await db.exec('update custom_u_mileage.control set live_enabled=true');
assert.equal((await rpc(admin,'list',{},'live')).claims.length,0);
assert.equal((await rpc(admin,'get',{id:ident},'live')).error,'NOT_FOUND');
console.log('Passed: default-off, private evidence, admin and approved-device checks, two units, return/resubmit, cash lock and TEST isolation.');
await db.close();
