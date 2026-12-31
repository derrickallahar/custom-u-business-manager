-- Disposable PostgreSQL only. All people, assignments and times are fictional.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL TIME ZONE 'UTC';
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE SCHEMA auth;
CREATE SCHEMA custom_u_production;
CREATE TABLE auth.users(id uuid PRIMARY KEY, created_at timestamptz, email_confirmed_at timestamptz, deleted_at timestamptz,banned_until timestamptz);
CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY,role text,active boolean);
CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY,active boolean);
CREATE TABLE custom_u_production.staff_switch_102(id boolean,enabled boolean);
GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
CREATE TABLE custom_u_production.hr_records_115(employee_id uuid,kind text,data jsonb);
CREATE TABLE custom_u_production.team_records_116(employee_id uuid,kind text,data jsonb);
CREATE TABLE custom_u_production.pickup_closures_161(closed_date date);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION custom_u_production.fixture_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT '2027-02-05T15:00:00Z'::timestamptz $$;
CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('role',m.role,'user_id',m.user_id) FROM custom_u_production.staff_members m
 JOIN custom_u_production.staff_access_102 s USING(user_id)
 WHERE m.user_id=auth.uid() AND m.active AND s.active $$;
CREATE FUNCTION custom_u_production.report_metrics_184(uuid,text,date,date) RETURNS jsonb LANGUAGE sql AS $$
 SELECT '{"groups":[]}'::jsonb $$;
-- INSTALL REPORTING HERE
CREATE TABLE custom_u_production.training_courses_127(id uuid PRIMARY KEY,status text,data jsonb,assigned_all boolean,due_date date,published_at timestamptz);
CREATE TABLE custom_u_production.training_assignments_127(course_id uuid,employee_id uuid,due_date date,assigned_at timestamptz,PRIMARY KEY(course_id,employee_id));
CREATE TABLE custom_u_production.training_progress_127(course_id uuid,employee_id uuid,completed_at timestamptz,PRIMARY KEY(course_id,employee_id));
CREATE TABLE custom_u_production.training_audit_127(id bigint GENERATED ALWAYS AS IDENTITY,course_id uuid,action text,details jsonb,happened_at timestamptz);
CREATE FUNCTION public.person(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid$$;
INSERT INTO auth.users SELECT person(n),CASE WHEN n=3 THEN '2027-02-01' ELSE '2026-11-01' END::timestamptz,'2026-12-01',NULL,NULL FROM generate_series(1,6) n;
INSERT INTO custom_u_production.staff_members SELECT person(n),CASE WHEN n=4 THEN 'admin' ELSE 'office' END,n<>5 FROM generate_series(1,6) n;
INSERT INTO custom_u_production.staff_access_102 SELECT id,true FROM auth.users;
INSERT INTO custom_u_production.staff_switch_102 VALUES(true,true);
INSERT INTO custom_u_production.report_people_184(employee_id,reviewer_id,lane,enabled,first_period,monthly_from)
 SELECT person(n),CASE WHEN n=4 THEN person(5) ELSE person(4) END,CASE WHEN n=2 THEN 'monthly' ELSE 'weekly' END,
 n<>6,CASE WHEN n=2 THEN '2026-12-01'::date ELSE '2027-01-04'::date END,
 CASE WHEN n=2 THEN NULL ELSE '2026-12-01'::date END FROM generate_series(1,6) n;
INSERT INTO custom_u_production.training_courses_127
 SELECT person(n),CASE WHEN n IN (15,16,21) THEN 'archived' WHEN n=17 THEN 'draft' ELSE 'published' END,
 jsonb_build_object('title','Course '||n,'questions','PRIVATE'),n IN (10,12,14,17,18,19,20,21),
 CASE WHEN n=12 THEN NULL WHEN n=14 THEN '2026-12-31' WHEN n=18 THEN '2027-04-17' WHEN n IN (19,20) THEN '2027-03-15'
 ELSE '2027-01-15' END::date, '2026-12-20'::timestamptz FROM generate_series(10,22) n;
INSERT INTO custom_u_production.training_assignments_127 VALUES
 (person(11),person(1),'2027-01-02','2026-12-21'),(person(11),person(2),'2027-01-12','2026-12-21'),
 (person(22),person(1),'2027-01-07','2027-02-01');
INSERT INTO custom_u_production.training_progress_127 VALUES
 (person(10),person(1),'2027-01-16 04:59:00+00'),(person(11),person(1),'2027-01-03 05:00:00+00'),
 (person(13),person(1),'2027-01-04'),(person(15),person(1),NULL);
-- 15 archived immediately after the last eligible day and 16 during it.
-- 19 extended on its due date and 20 reassigned after a missed deadline.
INSERT INTO custom_u_production.training_audit_127(course_id,action,details,happened_at)
 SELECT person(n),'assign',jsonb_build_object('course',jsonb_build_object('assigned_all',n>16,'due_date','2027-01-15'),
 'assignments',CASE WHEN n<=16 THEN jsonb_build_array(jsonb_build_object('employee_id',person(1),'due_date','2027-01-15')) ELSE '[]'::jsonb END),
 '2027-01-01 09:00:00-05' FROM unnest(ARRAY[15,16,19,20,21]) n;
INSERT INTO custom_u_production.training_audit_127(course_id,action,details,happened_at)
 SELECT person(n),CASE WHEN n IN (19,20) THEN 'assign' ELSE 'archive' END,
 '{"course":{"assigned_all":true,"due_date":"2027-03-15"},"assignments":[]}',
 CASE WHEN n IN (16,19) THEN '2027-01-16 04:59:00+00' ELSE '2027-01-16 05:00:00+00' END::timestamptz
 FROM unnest(ARRAY[15,16,19,20,21]) n;
-- INSTALL KPI HERE
DO $fixture$
DECLARE rows jsonb; result jsonb; stamp date:='2027-02-05';
BEGIN
 ASSERT NOT has_function_privilege('anon','custom_u_production.report_training_192(uuid[],date)','execute');
 ASSERT NOT has_function_privilege('authenticated','custom_u_production.report_training_192(uuid[],date)','execute');
 ASSERT custom_u_production.report_training_192(ARRAY[]::uuid[],stamp)='[]'::jsonb;
 ASSERT custom_u_production.report_training_192(ARRAY[person(4),person(5),person(6)],stamp)='[]'::jsonb;
 rows:=custom_u_production.report_training_192(ARRAY[person(1),person(1)],stamp);
 ASSERT jsonb_array_length(rows)=8,rows::text;
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(rows) x WHERE x->>'employee_id'<>person(1)::text
  OR x-ARRAY['employee_id','title','due_date','completed_at']<>'{}'::jsonb);
 SELECT jsonb_object_agg(x->>'title',x->'due_date') INTO result FROM jsonb_array_elements(rows) x;
 ASSERT result='{"Course 10":"2027-01-15","Course 11":"2027-01-02","Course 12":null,"Course 15":"2027-01-15",
  "Course 18":"2027-04-17","Course 19":"2027-03-15","Course 20":"2027-01-15","Course 21":"2027-01-15"}'::jsonb,result::text;
 ASSERT rows @> '[{"title":"Course 10","completed_at":"2027-01-16T04:59:00+00:00"},{"title":"Course 11","completed_at":"2027-01-03T05:00:00+00:00"}]'::jsonb;
 rows:=custom_u_production.report_training_192(ARRAY[person(2)],stamp);
 ASSERT rows @> '[{"title":"Course 11","due_date":"2027-01-12","completed_at":null}]'::jsonb;
 ASSERT NOT rows @> '[{"title":"Course 15"}]'::jsonb;
 rows:=custom_u_production.report_training_192(ARRAY[person(3)],stamp);
 ASSERT NOT rows @> '[{"title":"Course 10"}]'::jsonb;
 ASSERT NOT rows @> '[{"title":"Course 21"}]'::jsonb;
 ASSERT rows @> '[{"title":"Course 18"}]'::jsonb;
END $fixture$;
SELECT 'PASS scoped training evidence, enrollment, extensions, archival, deadlines and missing dates' AS result;
SET ROLE authenticated;
DO $reports$
DECLARE v jsonb; d jsonb; rec jsonb; rubric jsonb; cnt jsonb; payload jsonb; chosen uuid; old_id uuid; team_report jsonb;
BEGIN
 ASSERT NOT has_function_privilege('authenticated','custom_u_production.report_definitions_192()','execute');
 ASSERT NOT has_function_privilege('anon','public.custom_u_reports_184(jsonb)','execute');
 ASSERT public.custom_u_reports_184('{"op":"list"}')->>'error'='ACCESS_DENIED';
 PERFORM set_config('fixture.actor',person(1)::text,true);
 v:=public.custom_u_reports_184('{"op":"list"}');
 ASSERT v->>'manager'='false' AND jsonb_array_length(v->'training')=8, v::text;
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(v->'training') k WHERE k->>'employee_id'<>person(1)::text);
 ASSERT v#>'{definitions_192,monthly}'=v#>'{definitions,monthly}';
 SELECT (r->>'id')::uuid INTO old_id FROM jsonb_array_elements(v->'reports') r WHERE r->>'starts'='2026-12-01';
 d:=public.custom_u_reports_184(jsonb_build_object('op','get','id',old_id));
 ASSERT d->'definitions'=v->'definitions' AND d->'training'='[]'::jsonb;
 FOR rec IN SELECT r FROM jsonb_array_elements(v->'reports') r WHERE r->>'starts' IN ('2027-01-01','2027-01-04') LOOP
   chosen:=(rec->>'id')::uuid;
   d:=public.custom_u_reports_184(jsonb_build_object('op','get','id',chosen));
   rubric:=d#>'{definitions,weekly}';
   ASSERT jsonb_array_length(rubric->'measures')=15;
   ASSERT (SELECT sum((m->>'weight')::numeric) FROM jsonb_array_elements(rubric->'measures') m)=100;
   ASSERT (SELECT count(*) FROM jsonb_array_elements(rubric->'measures') m
     WHERE m->>'key' IN ('cash_balance','terminal_settlement','weekly_reconciliation')
     AND (m->>'weight')::numeric=5 AND (m->>'target')::int=100)=3;
   ASSERT (rubric#>>'{measures,0,weight}')::numeric=12.75;
   ASSERT d->'definitions'=v->'definitions_192';
   ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(d->'training') a
      WHERE (a->>'due_date') IS NULL OR a->>'due_date' NOT BETWEEN rec->>'starts' AND rec->>'ends');
   SELECT jsonb_object_agg(m->>'key',jsonb_build_object('passed',1,'eligible',1)) INTO cnt FROM jsonb_array_elements(rubric->'measures') m;
   payload:=jsonb_build_object('op','submit','version',rec->'version','id',chosen,'entries','[]'::jsonb,
       'urgent',false,'fields',(SELECT jsonb_object_agg(m->>'key','Checked'::text) FROM jsonb_array_elements(rubric->'fields') m),
       'evidence',cnt);
   ASSERT public.custom_u_reports_184(payload#-'{fields,financial_checks}')->>'error'='REPORT_INCOMPLETE';
   ASSERT public.custom_u_reports_184(payload#-'{evidence,cash_balance}')->>'error'='INVALID_EVIDENCE';
   ASSERT public.custom_u_reports_184(jsonb_set(payload,'{evidence,terminal_settlement,eligible}','32'))->>'error'='INVALID_CLOSE_COUNTS';
   ASSERT public.custom_u_reports_184(jsonb_set(payload,'{evidence,weekly_reconciliation,eligible}',
       CASE WHEN rec->>'cadence'='monthly' THEN '6'::jsonb ELSE '2'::jsonb END))->>'error'='INVALID_CLOSE_COUNTS';
   ASSERT public.custom_u_reports_184(payload||'{"training":[]}'::jsonb)->>'error'='INVALID_REQUEST';
   ASSERT public.custom_u_reports_184(payload)->>'ok'='true';
   ASSERT public.custom_u_reports_184(payload)->>'error'='VERSION_CONFLICT';
   PERFORM set_config('fixture.actor',person(2)::text,true);
   ASSERT public.custom_u_reports_184(jsonb_build_object('op','get','id',chosen))->>'error'='NOT_FOUND';
   PERFORM set_config('fixture.actor',person(4)::text,true);
   d:=public.custom_u_reports_184(jsonb_build_object('op','get','id',chosen));
   ASSERT d#>>'{report,state}'='submitted';
   ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(d->'training') a WHERE a->>'employee_id'<>person(1)::text);
   payload:=jsonb_build_object('op','acknowledge','id',chosen,'version',d#>'{report,version}','evidence',cnt);
   ASSERT public.custom_u_reports_184(jsonb_set(payload,'{evidence,cash_balance,eligible}','32'))->>'error'='INVALID_CLOSE_COUNTS';
   ASSERT public.custom_u_reports_184(payload)->>'ok'='true';
   PERFORM set_config('fixture.actor',person(1)::text,true);
 END LOOP;
 ASSERT chosen IS NOT NULL;
 PERFORM set_config('fixture.actor',person(4)::text,true);
 team_report:=public.custom_u_reports_184('{"op":"list"}');
 ASSERT team_report->>'manager'='true';
 ASSERT jsonb_array_length(team_report->'training')>8;
 ASSERT (SELECT count(*) FROM jsonb_array_elements(team_report->'reports') x WHERE x->>'state'='acknowledged')=2;
END $reports$;
SELECT 'PASS report dates, caps, assignment visibility, validation, reviewer controls and legacy rubric' AS result;
ROLLBACK;
