-- Run in a disposable database ONLY. All identities and jobs are fabricated.
BEGIN;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA custom_u_production;
GRANT USAGE ON SCHEMA custom_u_production,auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.actor',true),'')::uuid$$;
CREATE TABLE custom_u_production.staff_members (user_id uuid PRIMARY KEY,role text,active boolean DEFAULT true);
CREATE TABLE custom_u_production.report_people_184 (employee_id uuid PRIMARY KEY,lane text, enabled boolean);
CREATE TABLE custom_u_production.report_closures_184 (day date);
CREATE TABLE custom_u_production.pickup_closures_161 (closed_date date);
INSERT INTO custom_u_production.report_closures_184 VALUES('2027-01-01');
CREATE TABLE custom_u_production.jobs_103 (
 id uuid PRIMARY KEY, number text NOT NULL, status text DEFAULT 'in_production', is_test boolean DEFAULT true,
 source jsonb DEFAULT '{"workflow_162":{"phase":"qc"},"title":"Fictional example"}',details jsonb DEFAULT '{}', version integer DEFAULT 1
);
CREATE TABLE custom_u_production.workflow_release_162 (singleton boolean,live_enabled boolean);
INSERT INTO custom_u_production.workflow_release_162 VALUES(true,false);
CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('role',role) FROM custom_u_production.staff_members WHERE user_id=auth.uid() AND active
$$;
CREATE FUNCTION custom_u_production.jobs_access_103(jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT custom_u_production.session_access_102() IS NOT NULL
$$;
CREATE FUNCTION custom_u_production.can_102(text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT $1='jobs.progress' AND custom_u_production.session_access_102()->>'role' IN ('admin','production')
$$;
CREATE FUNCTION custom_u_production.intake_recipients_183() RETURNS TABLE(user_id uuid,label text)
 LANGUAGE sql STABLE AS $$SELECT user_id,role FROM custom_u_production.staff_members WHERE active$$;
CREATE FUNCTION public.fixture_user(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
INSERT INTO custom_u_production.staff_members(user_id,role) VALUES (fixture_user(1),'admin'),(fixture_user(2),'production'),
 (fixture_user(3),'assistant'),(fixture_user(4),'reviewer'),(fixture_user(5),'other');
INSERT INTO custom_u_production.report_people_184
 SELECT user_id,CASE role WHEN 'production' THEN 'monthly' ELSE 'weekly' END,true
 FROM custom_u_production.staff_members WHERE role IN ('production','assistant');
INSERT INTO custom_u_production.jobs_103(id,number,is_test) SELECT fixture_user(n),'TEST-'||n,n<>13 FROM generate_series(10,15) n;

\ir ../../supabase/migrations/20261230191000_production_priority_186.sql
-- Exercise the real RPC through its public entry point.
CREATE FUNCTION public.fixture_call(who int, op text, n int DEFAULT 10, v int DEFAULT 0, extras jsonb DEFAULT '{}') RETURNS jsonb
 LANGUAGE plpgsql AS $$
 BEGIN
  PERFORM set_config('fixture.actor',fixture_user(who)::text,true);
  RETURN public.custom_u_queue_184(jsonb_build_object('op',op,'id',fixture_user(n),'is_test',true,
   'job_version',1,'version',v,'note','Fictional queue operation')||extras);
 END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
 today date:=(now() AT TIME ZONE 'America/Nassau')::date;
 plan jsonb:=jsonb_build_object('priority',20,'owner_id',fixture_user(2),'assistant_id',fixture_user(3),
  'cover_id',fixture_user(4),'due_at',to_char((today+1)::timestamp,'YYYY-MM-DD')||'T12:00:00-05:00',
  'instructions','Confirm both faces','complexity','simple');
 evidence jsonb:=jsonb_build_object('employee_id',fixture_user(2),'from',today,'through',today+4);
 r jsonb;
BEGIN
 ASSERT NOT has_table_privilege(current_user,'custom_u_production.queue_history_184','select');
 ASSERT NOT has_table_privilege(current_user,'custom_u_production.priority_queue_184','update');
 ASSERT NOT has_function_privilege('anon','public.custom_u_queue_184(jsonb)','execute');
 ASSERT NOT has_function_privilege(current_user,'custom_u_production.queue_evidence_184(boolean,uuid,timestamptz,timestamptz)','execute');
 ASSERT (public.custom_u_queue_184('{"op":"list","is_test":true}')->>'error')='ACCESS_DENIED';
 ASSERT fixture_call(99,'list')->>'error'='ACCESS_DENIED';
 ASSERT fixture_call(2,'list')->'staff'='[]';
 ASSERT fixture_call(1,'list')->>'total'='5';
 ASSERT fixture_call(1,'list',10,0,'{"is_test":false}')->>'total'='1';
 ASSERT fixture_call(2,'plan',10,0,plan)->>'error'='ACCESS_DENIED';
 ASSERT fixture_call(1,'plan',13,0,plan)->>'error'='NOT_FOUND';
 ASSERT fixture_call(1,'plan',13,0,plan||'{"is_test":false}')->>'error'='LIVE_WORKFLOW_DISABLED';
 ASSERT fixture_call(1,'plan',10,0,plan||jsonb_build_object('cover_id',fixture_user(3)))->>'error'='REVIEWER_REQUIRED';
 ASSERT fixture_call(1,'plan',10,0,plan||'{"priority":0}')->>'error'='INVALID_REQUEST';
 ASSERT fixture_call(1,'plan',10,0,plan||'{"due_at":"not a date"}')->>'error'='INVALID_REQUEST';
 ASSERT fixture_call(1,'plan',10,0,plan)->>'ok'='true';
 ASSERT fixture_call(1,'plan',11,0,plan||'{"priority":10}')->>'ok'='true';
 ASSERT fixture_call(1,'plan',12,0,plan||jsonb_build_object('priority',10,'due_at',
  to_char((today+1)::timestamp,'YYYY-MM-DD')||'T10:00:00-05:00'))->>'ok'='true';
 ASSERT fixture_call(2,'list')#>>'{data,0,number}'='TEST-12';
 ASSERT fixture_call(2,'list')#>>'{data,0,next}'='true';
 ASSERT fixture_call(1,'rank',10,0,'{"priority":1}')->>'error'='VERSION_CONFLICT';
 ASSERT fixture_call(2,'rank',10,1,'{"priority":1}')->>'error'='ACCESS_DENIED';
 ASSERT fixture_call(1,'rank',10,1,'{"priority":1}')->>'ok'='true';
 ASSERT fixture_call(2,'list')#>>'{data,0,number}'='TEST-10';
 ASSERT fixture_call(2,'start',10,2,'{"documented":true,"due_at":"2027-01-01"}')->>'error'='INVALID_REQUEST';
 ASSERT fixture_call(2,'hold',10,2)->>'ok'='true';
 ASSERT fixture_call(2,'list')#>>'{data,1,next}'='true';
 ASSERT fixture_call(2,'start',10,3,'{"documented":true}')->>'error'='INVALID_TRANSITION';
 ASSERT fixture_call(2,'start',11,1,'{"documented":false}')->>'ok'='true';
 ASSERT fixture_call(2,'resume',10,3,'{"approve_pause":true}')->>'error'='ACCESS_DENIED';
 PERFORM pg_sleep(0.01);
 ASSERT fixture_call(1,'resume',10,3,'{"approve_pause":true}')->>'ok'='true';
 ASSERT fixture_call(2,'start',10,4,'{"documented":true}')->>'ok'='true';
 ASSERT fixture_call(2,'handoff',10,5)->>'error'='INVALID_TRANSITION';
 ASSERT fixture_call(2,'proof',10,5)->>'ok'='true';
 ASSERT fixture_call(2,'handoff',10,6)->>'ok'='true';
 ASSERT fixture_call(2,'list',10,0,'{"state":"checking"}')#>>'{data,0,can_sign}'='production';
 ASSERT fixture_call(1,'sign',10,7,'{"confirm":true}')->>'error'='CHECKS_REQUIRED';
 ASSERT fixture_call(3,'sign',10,7,'{"confirm":true}')->>'error'='CHECKS_REQUIRED';
 ASSERT fixture_call(2,'sign',10,7,'{"confirm":true}')->>'ok'='true';
 ASSERT fixture_call(2,'sign',10,8,'{"confirm":true}')->>'error'='CHECKS_REQUIRED';
 ASSERT fixture_call(3,'reject',10,8,'{"missed_check":"production"}')->>'error'='ACCESS_DENIED';
 ASSERT fixture_call(3,'reject',10,8)->>'ok'='true';
 ASSERT fixture_call(2,'list')#>'{data,0,checks}'='{}'::jsonb;
 ASSERT fixture_call(2,'start',10,9,'{"documented":true}')->>'ok'='true';
 ASSERT fixture_call(2,'handoff',10,10)->>'ok'='true';
 ASSERT fixture_call(2,'sign',10,11,'{"confirm":true}')->>'ok'='true';
 ASSERT fixture_call(3,'sign',10,12,'{"confirm":true}')->>'ok'='true';
 ASSERT fixture_call(5,'sign',10,13,'{"confirm":true}')->>'error'='ACCESS_DENIED';
 ASSERT fixture_call(4,'sign',10,13,'{"confirm":true}')->>'ok'='true';
 ASSERT fixture_call(2,'list')#>>'{data,0,state}'='done';
 ASSERT fixture_call(2,'history',10,0,'{"is_test":false}')->>'error'='NOT_FOUND';
 ASSERT fixture_call(2,'history',10,0)#>>'{data,0,version}'='14';
 ASSERT fixture_call(3,'evidence',10,0,evidence)->>'error'='ACCESS_DENIED';
 r:=fixture_call(2,'evidence',10,0,evidence);
 ASSERT r->'data' @> '[{"metric":"priority","met":0,"ref":"TEST-11"}]'::jsonb;
 ASSERT r->'data' @> '[{"metric":"notes","met":0,"ref":"TEST-11"}]'::jsonb;
 ASSERT r->'data' @> '[{"metric":"priority","met":1,"ref":"TEST-10"}]'::jsonb;
 ASSERT r->'data' @> '[{"metric":"proof","complexity":"simple","ref":"TEST-10"}]'::jsonb;
 ASSERT (SELECT jsonb_array_length(v->'pauses')=1 AND (v#>>'{pauses,0,0}')::timestamptz < (v#>>'{pauses,0,1}')::timestamptz
           FROM jsonb_array_elements(r->'data') v WHERE v->>'ref'='TEST-10' AND v->>'metric'='proof');
 ASSERT r->'data' @> '[{"metric":"quality","met":1,"ref":"TEST-10"}]'::jsonb;
 ASSERT r->'data' @> '[{"metric":"handoff","met":1,"ref":"TEST-10"}]'::jsonb;
 ASSERT fixture_call(2,'evidence',10,0,evidence||'{"is_test":false}')->'data'='[]'::jsonb;
 ASSERT fixture_call(1,'evidence',10,0,evidence||jsonb_build_object('employee_id',fixture_user(3)))->'data'
   @> '[{"metric":"order_check","met":1,"ref":"TEST-10"}]'::jsonb;
 ASSERT fixture_call(2,'proof',11,2)->>'ok'='true';
 ASSERT fixture_call(2,'handoff',11,3)->>'ok'='true';
 ASSERT fixture_call(2,'sign',11,4,'{"confirm":true}')->>'ok'='true';
 ASSERT fixture_call(1,'reject',11,5,'{"missed_check":"production"}')->>'ok'='true';
 ASSERT fixture_call(1,'evidence',10,0,evidence)->'data' @> '[{"metric":"quality","met":0,"ref":"TEST-11"}]'::jsonb;
END $$;
RESET ROLE;
DO $$
BEGIN
 BEGIN
   UPDATE custom_u_production.jobs_103 SET status='ready' WHERE id=fixture_user(11);
   RAISE EXCEPTION 'Missing release guard';
 EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='QUEUE_CHECKS_REQUIRED'; END;
 UPDATE custom_u_production.jobs_103 SET status='ready' WHERE id=fixture_user(14);
 UPDATE custom_u_production.jobs_103 SET status='ready' WHERE id=fixture_user(10);
 UPDATE custom_u_production.jobs_103 SET status='in_production' WHERE id=fixture_user(10);
 ASSERT (SELECT checks='{}'::jsonb AND state='ready' FROM custom_u_production.priority_queue_184 WHERE job_id=fixture_user(10));
 ASSERT fixture_call(2,'start',10,15,'{"documented":true}')->>'ok'='true';
 ASSERT fixture_call(2,'handoff',10,16)->>'ok'='true';
 ASSERT fixture_call(2,'sign',10,17,'{"confirm":true}')->>'ok'='true';
 UPDATE custom_u_production.jobs_103 SET details='{"instructions":"Check both sides"}' WHERE id=fixture_user(10);
 ASSERT (SELECT checks='{}'::jsonb AND state='ready' FROM custom_u_production.priority_queue_184 WHERE job_id=fixture_user(10));
END $$;
SELECT 'PASS queue clock, signing, access, ranking, release and evidence' AS result;
ROLLBACK;
