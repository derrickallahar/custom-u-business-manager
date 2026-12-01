-- Onboarding v1. No email, payroll, identity-document or notification integration.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE custom_u_production.onboarding_managers_143(manager_id uuid PRIMARY KEY REFERENCES auth.users(id),active boolean NOT NULL DEFAULT true,version int NOT NULL DEFAULT 1);
CREATE TABLE custom_u_production.onboarding_scopes_143(manager_id uuid REFERENCES custom_u_production.onboarding_managers_143(manager_id),employee_id uuid REFERENCES auth.users(id),PRIMARY KEY(manager_id,employee_id),CHECK(manager_id<>employee_id));
CREATE INDEX onboarding_scopes_employee_143 ON custom_u_production.onboarding_scopes_143(employee_id);
CREATE TABLE custom_u_production.onboarding_templates_143(id uuid PRIMARY KEY,data jsonb NOT NULL,active boolean NOT NULL DEFAULT true,version int NOT NULL DEFAULT 1,created_by uuid,updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE custom_u_production.onboarding_plans_143(id uuid PRIMARY KEY,employee_id uuid NOT NULL REFERENCES auth.users(id),template_id uuid NOT NULL REFERENCES custom_u_production.onboarding_templates_143(id),template_version int NOT NULL,template_snapshot jsonb NOT NULL,start_date date NOT NULL,created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX onboarding_plans_employee_143 ON custom_u_production.onboarding_plans_143(employee_id);
CREATE INDEX onboarding_plans_template_143 ON custom_u_production.onboarding_plans_143(template_id);
CREATE TABLE custom_u_production.onboarding_tasks_143(id uuid PRIMARY KEY,plan_id uuid NOT NULL REFERENCES custom_u_production.onboarding_plans_143(id),position int NOT NULL,title text NOT NULL,instructions text NOT NULL,audience text NOT NULL CHECK(audience IN ('employee','management')),milestone text NOT NULL CHECK(milestone IN ('day1','week1','day30')),owner_id uuid NOT NULL REFERENCES auth.users(id),reviewer_id uuid REFERENCES auth.users(id),due_date date NOT NULL,status text NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','ready','done')),blocker_note text NOT NULL DEFAULT '' CHECK(length(blocker_note)<=1000),version int NOT NULL DEFAULT 1,updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(plan_id,position));
CREATE INDEX onboarding_tasks_owner_143 ON custom_u_production.onboarding_tasks_143(owner_id);
CREATE INDEX onboarding_tasks_reviewer_143 ON custom_u_production.onboarding_tasks_143(reviewer_id);
CREATE TABLE custom_u_production.onboarding_audit_143(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,actor_id uuid NOT NULL,action text NOT NULL,plan_id uuid,task_id uuid,entity_id uuid NOT NULL,before_record jsonb,after_record jsonb NOT NULL,happened_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX onboarding_audit_plan_143 ON custom_u_production.onboarding_audit_143(plan_id,task_id,happened_at);
CREATE TABLE custom_u_production.onboarding_requests_143(actor_id uuid NOT NULL,request_id uuid NOT NULL,payload jsonb NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor_id,request_id));
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['onboarding_managers_143','onboarding_scopes_143','onboarding_templates_143','onboarding_plans_143','onboarding_tasks_143','onboarding_audit_143','onboarding_requests_143'] LOOP
 EXECUTE format('ALTER TABLE custom_u_production.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON custom_u_production.%I FROM PUBLIC,anon,authenticated',t);
 EXECUTE format('CREATE POLICY rpc_only ON custom_u_production.%I FOR ALL TO authenticated USING(false) WITH CHECK(false)',t);
 END LOOP;
END $$;

CREATE FUNCTION custom_u_production.onboarding_staff_143(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM custom_u_production.staff_members m LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id WHERE m.user_id=uid AND m.active AND (m.role='admin' OR s.active));
$$;
CREATE FUNCTION custom_u_production.onboarding_manager_143(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT custom_u_production.onboarding_staff_143(uid) AND (EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=uid AND role='admin') OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_managers_143 WHERE manager_id=uid AND active));
$$;
CREATE FUNCTION custom_u_production.onboarding_manages_143(uid uuid,eid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT custom_u_production.onboarding_staff_143(uid) AND (EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=uid AND role='admin') OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_managers_143 m JOIN custom_u_production.onboarding_scopes_143 s ON s.manager_id=m.manager_id WHERE m.manager_id=uid AND m.active AND s.employee_id=eid));
$$;
CREATE FUNCTION custom_u_production.onboarding_due_143(start_date date,milestone text) RETURNS date LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT start_date+CASE milestone WHEN 'day1' THEN 0 WHEN 'week1' THEN 6 WHEN 'day30' THEN 29 END;
$$;
CREATE FUNCTION custom_u_production.onboarding_valid_143(d jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE t jsonb;BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR d-ARRAY['title','summary','tasks']<>'{}' OR jsonb_typeof(d->'title') IS DISTINCT FROM 'string' OR length(btrim(d->>'title')) NOT BETWEEN 1 AND 160 OR jsonb_typeof(d->'summary') IS DISTINCT FROM 'string' OR length(d->>'summary')>2000 OR jsonb_typeof(d->'tasks') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
 IF jsonb_array_length(d->'tasks') NOT BETWEEN 1 AND 60 THEN RETURN false;END IF;
 FOR t IN SELECT value FROM jsonb_array_elements(d->'tasks') LOOP
  IF jsonb_typeof(t) IS DISTINCT FROM 'object' OR t-ARRAY['title','instructions','audience','milestone','review_required']<>'{}' OR NOT t ?& ARRAY['title','instructions','audience','milestone','review_required'] OR jsonb_typeof(t->'title') IS DISTINCT FROM 'string' OR length(btrim(t->>'title')) NOT BETWEEN 1 AND 160 OR jsonb_typeof(t->'instructions') IS DISTINCT FROM 'string' OR length(t->>'instructions')>2000 OR coalesce(t->>'audience','') NOT IN ('employee','management') OR coalesce(t->>'milestone','') NOT IN ('day1','week1','day30') OR jsonb_typeof(t->'review_required') IS DISTINCT FROM 'boolean' THEN RETURN false;END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;END $$;

CREATE FUNCTION custom_u_production.onboarding_rpc_143(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE u uuid:=auth.uid();me jsonb;admin boolean;manager boolean;manage boolean;op text:=p->>'op';rid uuid;ident uuid;eid uuid;mid uuid;reviewer uuid;owner uuid;start_day date;v int;seq int;item jsonb;result jsonb;old jsonb;stamp timestamptz:=clock_timestamp();c custom_u_production.onboarding_templates_143;plan custom_u_production.onboarding_plans_143;task custom_u_production.onboarding_tasks_143;receipt custom_u_production.onboarding_requests_143;target_status text;fields text[];
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=u FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=u FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF u IS NULL OR me IS NULL OR custom_u_production.onboarding_staff_143(u) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 PERFORM pg_advisory_xact_lock(143,143);
 admin:=me->>'role'='admin';manager:=custom_u_production.onboarding_manager_143(u);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>180000 THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
 IF op='home' THEN
  IF p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
  RETURN jsonb_build_object('user_id',u,'admin',admin,'manager',manager,
   'templates',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.data->>'title'),'[]') FROM custom_u_production.onboarding_templates_143 t) ELSE '[]' END,
   'people',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'name',a.email) ORDER BY a.email),'[]') FROM custom_u_production.staff_members s JOIN auth.users a ON a.id=s.user_id WHERE custom_u_production.onboarding_staff_143(s.user_id) AND custom_u_production.onboarding_manages_143(u,s.user_id)) ELSE '[]' END,
   'plans',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'employee_id',x.employee_id,'employee',a.email,'title',x.template_snapshot->>'title','start_date',x.start_date,'created_at',x.created_at,'total',(SELECT count(*) FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=x.id AND (custom_u_production.onboarding_manages_143(u,x.employee_id) OR t.audience='employee')),'done',(SELECT count(*) FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=x.id AND t.status='done' AND (custom_u_production.onboarding_manages_143(u,x.employee_id) OR t.audience='employee')),'ready',(SELECT count(*) FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=x.id AND t.status='ready' AND (custom_u_production.onboarding_manages_143(u,x.employee_id) OR t.audience='employee'))) ORDER BY x.created_at DESC),'[]') FROM custom_u_production.onboarding_plans_143 x JOIN auth.users a ON a.id=x.employee_id WHERE x.employee_id=u OR custom_u_production.onboarding_manages_143(u,x.employee_id)));
 END IF;
 IF op='access' THEN
  IF NOT admin OR p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('people',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',a.email,'role',m.role) ORDER BY a.email),'[]') FROM custom_u_production.staff_members m JOIN auth.users a ON a.id=m.user_id WHERE custom_u_production.onboarding_staff_143(m.user_id)),
   'grants',(SELECT coalesce(jsonb_agg(to_jsonb(g)||jsonb_build_object('employees',(SELECT coalesce(jsonb_agg(s.employee_id),'[]') FROM custom_u_production.onboarding_scopes_143 s WHERE s.manager_id=g.manager_id))),'[]') FROM custom_u_production.onboarding_managers_143 g));
 END IF;
 IF op='reviewers' THEN
  eid:=(p->>'employee_id')::uuid;
  IF p-ARRAY['op','employee_id']<>'{}' OR custom_u_production.onboarding_manages_143(u,eid) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('people',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',a.email) ORDER BY a.email),'[]') FROM custom_u_production.staff_members m JOIN auth.users a ON a.id=m.user_id WHERE m.user_id<>eid AND custom_u_production.onboarding_manages_143(m.user_id,eid)));
 END IF;
 IF op IN ('plan','task_update') THEN
  IF op='plan' THEN
   IF p-ARRAY['op','id']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   SELECT * INTO plan FROM custom_u_production.onboarding_plans_143 WHERE id=(p->>'id')::uuid;
  ELSE
   SELECT * INTO task FROM custom_u_production.onboarding_tasks_143 WHERE id=(p->>'id')::uuid FOR UPDATE;
   SELECT * INTO plan FROM custom_u_production.onboarding_plans_143 WHERE id=task.plan_id;
  END IF;
  manage:=custom_u_production.onboarding_manages_143(u,plan.employee_id);
  IF plan.id IS NULL OR (NOT manage AND plan.employee_id<>u) OR (op='task_update' AND NOT manage AND task.audience<>'employee') THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF op='plan' THEN
   RETURN jsonb_build_object('plan',jsonb_build_object('id',plan.id,'employee_id',plan.employee_id,'employee',(SELECT email FROM auth.users WHERE id=plan.employee_id),'title',plan.template_snapshot->>'title','summary',plan.template_snapshot->>'summary','template_version',plan.template_version,'start_date',plan.start_date,'created_at',plan.created_at),'manager',manage,'user_id',u,
    'tasks',(SELECT coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('owner',(SELECT email FROM auth.users WHERE id=t.owner_id),'reviewer',(SELECT email FROM auth.users WHERE id=t.reviewer_id),'can_update',t.owner_id=u OR (t.reviewer_id=u AND manage)) ORDER BY t.position),'[]') FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=plan.id AND (manage OR t.audience='employee')),
    'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'task_id',a.task_id,'actor_id',a.actor_id,'actor',(SELECT email FROM auth.users WHERE id=a.actor_id),'action',a.action,'before',a.before_record,'after',a.after_record,'at',a.happened_at) ORDER BY a.id),'[]') FROM custom_u_production.onboarding_audit_143 a JOIN custom_u_production.onboarding_tasks_143 t ON t.id=a.task_id WHERE a.plan_id=plan.id AND (manage OR t.audience='employee')));
  END IF;
  IF task.owner_id<>u AND (task.reviewer_id IS DISTINCT FROM u OR NOT manage) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 END IF;
 IF op NOT IN ('template_save','template_active','assign','task_update','access_save') OR op IS NULL THEN RETURN jsonb_build_object('error','INVALID_OPERATION');END IF;
 IF op IN ('template_save','template_active','assign') AND NOT manager OR op='access_save' AND NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 fields:=CASE op WHEN 'template_save' THEN ARRAY['id','version','data'] WHEN 'template_active' THEN ARRAY['id','version','active'] WHEN 'assign' THEN ARRAY['id','template_id','template_version','employee_id','start_date','manager_id','reviewer_id','confirm'] WHEN 'access_save' THEN ARRAY['manager_id','employees','active','version'] WHEN 'task_update' THEN ARRAY['id','version','status','blocker_note'] END;
 IF p-(fields||ARRAY['op','request_id'])<>'{}' OR NOT p ?& (fields||ARRAY['op','request_id']) OR coalesce(p->>'request_id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
 rid:=(p->>'request_id')::uuid;
 IF op='assign' THEN
  eid:=(p->>'employee_id')::uuid;mid:=(p->>'manager_id')::uuid;reviewer:=(p->>'reviewer_id')::uuid;
  IF custom_u_production.onboarding_manages_143(u,eid) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 END IF;
 SELECT * INTO receipt FROM custom_u_production.onboarding_requests_143 WHERE actor_id=u AND request_id=rid;
 IF FOUND THEN IF receipt.payload=p THEN RETURN receipt.result;ELSE RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;END IF;
 IF p ? 'version' AND (jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR coalesce(p->>'version','')!~'^[0-9]{1,8}$') THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
 IF op='access_save' THEN
  mid:=(p->>'manager_id')::uuid;
  IF custom_u_production.onboarding_staff_143(mid) IS DISTINCT FROM true OR jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p->'employees') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
  IF jsonb_array_length(p->'employees')>200 THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p->'employees') LOOP
   eid:=(item#>>'{}')::uuid;
   IF eid=mid OR custom_u_production.onboarding_staff_143(eid) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
  END LOOP;
  SELECT to_jsonb(m)||jsonb_build_object('employees',(SELECT coalesce(jsonb_agg(s.employee_id),'[]') FROM custom_u_production.onboarding_scopes_143 s WHERE s.manager_id=mid)) INTO old FROM custom_u_production.onboarding_managers_143 m WHERE manager_id=mid;
  IF coalesce((old->>'version')::int,0)<>(p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  INSERT INTO custom_u_production.onboarding_managers_143(manager_id,active) VALUES(mid,(p->>'active')::boolean) ON CONFLICT(manager_id) DO UPDATE SET active=excluded.active,version=onboarding_managers_143.version+1;
  DELETE FROM custom_u_production.onboarding_scopes_143 WHERE manager_id=mid;
  INSERT INTO custom_u_production.onboarding_scopes_143 SELECT mid,(value#>>'{}')::uuid FROM jsonb_array_elements(p->'employees') ON CONFLICT DO NOTHING;
  SELECT to_jsonb(m)||jsonb_build_object('employees',p->'employees') INTO result FROM custom_u_production.onboarding_managers_143 m WHERE manager_id=mid;
  INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,entity_id,before_record,after_record) VALUES(u,op,mid,old,result);
 ELSIF op IN ('template_save','template_active') THEN
  ident:=(p->>'id')::uuid;SELECT * INTO c FROM custom_u_production.onboarding_templates_143 WHERE id=ident FOR UPDATE;old:=CASE WHEN c.id IS NULL THEN NULL ELSE to_jsonb(c) END;
  IF coalesce(c.version,0)<>(p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF op='template_active' THEN
   IF c.id IS NULL OR jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   UPDATE custom_u_production.onboarding_templates_143 SET active=(p->>'active')::boolean,version=version+1,updated_at=stamp WHERE id=ident RETURNING to_jsonb(onboarding_templates_143) INTO result;
  ELSE
   IF custom_u_production.onboarding_valid_143(p->'data') IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   INSERT INTO custom_u_production.onboarding_templates_143(id,data,created_by) VALUES(ident,p->'data',u) ON CONFLICT(id) DO UPDATE SET data=excluded.data,version=onboarding_templates_143.version+1,updated_at=stamp RETURNING to_jsonb(onboarding_templates_143) INTO result;
  END IF;
  INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,entity_id,before_record,after_record) VALUES(u,op,ident,old,result);
 ELSIF op='assign' THEN
  IF p->'confirm' IS DISTINCT FROM 'true'::jsonb OR custom_u_production.onboarding_staff_143(eid) IS DISTINCT FROM true OR mid=eid OR reviewer=eid OR custom_u_production.onboarding_manages_143(mid,eid) IS DISTINCT FROM true OR custom_u_production.onboarding_manages_143(reviewer,eid) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','AUTHORIZED_MANAGER_REQUIRED');END IF;
  IF coalesce(p->>'start_date','')!~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN RETURN jsonb_build_object('error','INVALID_START_DATE');END IF;
  start_day:=(p->>'start_date')::date;ident:=(p->>'id')::uuid;
  SELECT * INTO c FROM custom_u_production.onboarding_templates_143 WHERE id=(p->>'template_id')::uuid FOR SHARE;
  IF c.id IS NULL OR NOT c.active THEN RETURN jsonb_build_object('error','TEMPLATE_UNAVAILABLE');END IF;
  IF c.version IS DISTINCT FROM (p->>'template_version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  INSERT INTO custom_u_production.onboarding_plans_143(id,employee_id,template_id,template_version,template_snapshot,start_date,created_by) VALUES(ident,eid,c.id,c.version,c.data,start_day,u) RETURNING * INTO plan;
  seq:=0;FOR item IN SELECT value FROM jsonb_array_elements(c.data->'tasks') LOOP
   seq:=seq+1;owner:=CASE WHEN item->>'audience'='employee' THEN eid ELSE mid END;
   INSERT INTO custom_u_production.onboarding_tasks_143(id,plan_id,position,title,instructions,audience,milestone,owner_id,reviewer_id,due_date,updated_by) VALUES(gen_random_uuid(),ident,seq,item->>'title',item->>'instructions',item->>'audience',item->>'milestone',owner,CASE WHEN item->'review_required'='true'::jsonb THEN reviewer ELSE NULL END,custom_u_production.onboarding_due_143(start_day,item->>'milestone'),u) RETURNING * INTO task;
   INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,after_record) VALUES(u,'task_created',ident,task.id,task.id,to_jsonb(task));
  END LOOP;
  result:=jsonb_build_object('id',ident);
  INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,entity_id,after_record) VALUES(u,op,ident,ident,to_jsonb(plan));
 ELSE
  IF task.version<>(p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  target_status:=p->>'status';
  IF target_status IS NULL OR target_status NOT IN ('todo','ready','done') OR jsonb_typeof(p->'blocker_note') IS DISTINCT FROM 'string' OR length(p->>'blocker_note')>1000 THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
  IF target_status<>task.status THEN
   IF task.reviewer_id IS NOT NULL THEN
    IF target_status='done' AND (task.reviewer_id<>u OR NOT manage OR task.status<>'ready') THEN RETURN jsonb_build_object('error','REVIEWER_APPROVAL_REQUIRED');END IF;
    IF target_status='ready' AND (task.owner_id<>u OR task.status<>'todo') THEN RETURN jsonb_build_object('error','OWNER_SUBMISSION_REQUIRED');END IF;
    IF target_status='todo' AND (task.status='done' AND (task.reviewer_id<>u OR NOT manage)) THEN RETURN jsonb_build_object('error','REVIEWER_APPROVAL_REQUIRED');END IF;
   ELSIF task.owner_id<>u THEN RETURN jsonb_build_object('error','OWNER_REQUIRED');END IF;
  END IF;
  old:=to_jsonb(task);
  UPDATE custom_u_production.onboarding_tasks_143 SET status=target_status,blocker_note=p->>'blocker_note',version=version+1,updated_by=u,updated_at=stamp WHERE id=task.id RETURNING to_jsonb(onboarding_tasks_143) INTO result;
  INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,before_record,after_record) VALUES(u,'task_updated',task.plan_id,task.id,task.id,old,result);
 END IF;
 result:=jsonb_build_object('data',result);
 INSERT INTO custom_u_production.onboarding_requests_143(actor_id,request_id,payload,result) VALUES(u,rid,p,result);
 RETURN result;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range OR not_null_violation OR check_violation THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');WHEN unique_violation THEN RETURN jsonb_build_object('error','REQUEST_CONFLICT');
END $$;
DO $$ DECLARE n text;BEGIN
 FOR n IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='custom_u_production' AND p.proname LIKE 'onboarding_%_143' LOOP EXECUTE 'REVOKE ALL ON FUNCTION '||n||' FROM PUBLIC,anon,authenticated';END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION custom_u_production.onboarding_rpc_143(jsonb) TO authenticated;
CREATE FUNCTION public.custom_u_onboarding_143(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.onboarding_rpc_143(payload) $$;
REVOKE ALL ON FUNCTION public.custom_u_onboarding_143(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_onboarding_143(jsonb) TO authenticated;
-- Starter template is data only. It assigns no plan and creates no notification.
INSERT INTO custom_u_production.onboarding_templates_143(id,data) VALUES('14300000-0000-4000-8000-000000000001', $starter${"title": "Personal Assistant", "summary": "A practical first-month plan covering access, job administration, communication and reporting.", "tasks": [{"title": "Meet the team", "milestone": "day1", "review_required": false, "instructions": "Meet colleagues and discuss how your role supports them.", "audience": "employee"}, {"title": "Test access", "milestone": "day1", "review_required": false, "instructions": "Check your approved computer and assigned Business Manager areas. Report any access problem.", "audience": "employee"}, {"title": "Review a completed quote-to-invoice job", "milestone": "day1", "review_required": true, "instructions": "Walk through a completed example with your reviewer.", "audience": "employee"}, {"title": "Prepare a sample work order", "milestone": "week1", "review_required": true, "instructions": "Prepare a fictional practice work order for review.", "audience": "employee"}, {"title": "Log a receipt", "milestone": "week1", "review_required": true, "instructions": "Use a fictional practice receipt. Do not record a real payment for this exercise.", "audience": "employee"}, {"title": "Draft an invoice follow-up", "milestone": "week1", "review_required": true, "instructions": "Prepare a sample follow-up for review. Do not send it to a customer.", "audience": "employee"}, {"title": "Hold a short check-in", "milestone": "week1", "review_required": false, "instructions": "Discuss progress, questions and support needed with your manager.", "audience": "employee"}, {"title": "Submit the first monthly report", "milestone": "day30", "review_required": true, "instructions": "Summarize completed work, outstanding items and next priorities.", "audience": "employee"}, {"title": "Review the KPI baseline", "milestone": "day30", "review_required": true, "instructions": "Review starting KPI measures and agree the next goals.", "audience": "employee"}, {"title": "Confirm account permissions", "milestone": "day1", "review_required": false, "instructions": "Confirm approved access is appropriate for the role.", "audience": "management"}, {"title": "Confirm payroll setup", "milestone": "day1", "review_required": false, "instructions": "Record completion only. Do not enter payroll documents, bank information or ID details.", "audience": "management"}, {"title": "Identify the reviewer", "milestone": "day1", "review_required": false, "instructions": "Confirm the designated reviewer knows which submissions they will review.", "audience": "management"}]}$starter$::jsonb);
NOTIFY pgrst,'reload schema';
COMMIT;
