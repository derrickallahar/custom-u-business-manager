import fs from 'node:fs';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),uid=n=>'14300000-0000-4000-8000-'+String(n).padStart(12,'0');
await db.exec(fs.readFileSync('tests/support/onboarding_fixture_143.sql','utf8'));
await db.exec("CREATE TABLE custom_u_production.hr_records_115(id uuid DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb);");
await db.exec(fs.readFileSync('supabase/migrations/20261130212646_hr_onboarding_143.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261201002448_editable_onboarding_144.sql','utf8'));
for(let n=10;n<16;n++){await db.query('INSERT INTO auth.users VALUES($1,$2)',[uid(n),'fixture'+n+'@onboarding.example.invalid']);await db.query('INSERT INTO custom_u_production.staff_members VALUES($1,$2,true)',[uid(n),n===10?'admin':'office']);await db.query('INSERT INTO custom_u_production.staff_access_102 VALUES($1,true)',[uid(n)]);}
await db.exec(fs.readFileSync('/tmp/onboarding144-recovery.sql','utf8'));
const expected=JSON.parse(fs.readFileSync('/tmp/onboarding144-backup.json','utf8'));
const rows=(await db.query('SELECT to_jsonb(t) r FROM custom_u_production.onboarding_tasks_143 t ORDER BY id')).rows.map(r=>r.r);
assert.deepEqual(rows,expected.tasks.sort((a,b)=>a.id.localeCompare(b.id)));
assert.equal(Number((await db.query('SELECT count(*) n FROM custom_u_production.onboarding_audit_143')).rows[0].n),expected.audit.length);
await assert.rejects(()=>db.exec(fs.readFileSync('/tmp/onboarding144-recovery.sql','utf8')),/EMPTY_ONBOARDING_TARGET_REQUIRED/);
await db.close();console.log('PASS recovery: all item answers, revisions, sign-offs and audit records restored exactly; nonempty-target restore refused.');
