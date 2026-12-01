-- Editable onboarding only. No payroll/payslip schema or dispatch changes.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE custom_u_production.onboarding_plans_143 ADD COLUMN version int NOT NULL DEFAULT 1;
ALTER TABLE custom_u_production.onboarding_tasks_143
 ADD COLUMN kind text NOT NULL DEFAULT 'task' CHECK(kind IN ('task','question','checklist')),
 ADD COLUMN required boolean NOT NULL DEFAULT true,
 ADD COLUMN answer text NOT NULL DEFAULT '' CHECK(length(answer)<=10000),
 ADD COLUMN archived boolean NOT NULL DEFAULT false,
 ADD COLUMN revision_of uuid REFERENCES custom_u_production.onboarding_tasks_143(id),
 ADD COLUMN signed_off_by uuid,
 ADD COLUMN signed_off_at timestamptz;
ALTER TABLE custom_u_production.onboarding_tasks_143 DROP CONSTRAINT onboarding_tasks_143_plan_id_position_key;
CREATE INDEX onboarding_tasks_plan_position_144 ON custom_u_production.onboarding_tasks_143(plan_id,position);
CREATE INDEX onboarding_tasks_revision_144 ON custom_u_production.onboarding_tasks_143(revision_of);
ALTER TABLE custom_u_production.onboarding_audit_143 ADD COLUMN reason text NOT NULL DEFAULT '' CHECK(length(reason)<=1000);
CREATE FUNCTION custom_u_production.onboarding_hr_144(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT custom_u_production.onboarding_staff_143(uid) AND (EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=uid AND role='admin') OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=uid AND data->'active'='true'::jsonb));
$$;
CREATE OR REPLACE FUNCTION custom_u_production.onboarding_manager_143(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT custom_u_production.onboarding_hr_144(uid) AND (EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=uid AND role='admin') OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_managers_143 WHERE manager_id=uid AND active));
$$;
CREATE OR REPLACE FUNCTION custom_u_production.onboarding_manages_143(uid uuid,eid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT custom_u_production.onboarding_manager_143(uid) AND (EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=uid AND role='admin') OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_scopes_143 WHERE manager_id=uid AND employee_id=eid));
$$;
CREATE FUNCTION custom_u_production.onboarding_item_144(d jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_object('kind','task','required',true,'archived',false,'reviewer_id',NULL,'due_offset',CASE d->>'milestone' WHEN 'day1' THEN 0 WHEN 'week1' THEN 6 WHEN 'day30' THEN 29 END)||d;
$$;
CREATE FUNCTION custom_u_production.onboarding_valid_144(d jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE t jsonb;BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR d-ARRAY['title','summary','tasks']<>'{}' OR jsonb_typeof(d->'title') IS DISTINCT FROM 'string' OR length(btrim(d->>'title')) NOT BETWEEN 1 AND 160 OR jsonb_typeof(d->'summary') IS DISTINCT FROM 'string' OR length(d->>'summary')>2000 OR jsonb_typeof(d->'tasks') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'tasks') NOT BETWEEN 1 AND 100 THEN RETURN false;END IF;
 FOR t IN SELECT custom_u_production.onboarding_item_144(value) FROM jsonb_array_elements(d->'tasks') LOOP
  IF jsonb_typeof(t) IS DISTINCT FROM 'object' OR t-ARRAY['title','instructions','audience','milestone','review_required','kind','required','archived','due_offset','reviewer_id']<>'{}' OR NOT t ?& ARRAY['title','instructions','audience','milestone','review_required'] OR jsonb_typeof(t->'title') IS DISTINCT FROM 'string' OR length(btrim(t->>'title')) NOT BETWEEN 1 AND 160 OR jsonb_typeof(t->'instructions') IS DISTINCT FROM 'string' OR length(t->>'instructions')>2000 OR coalesce(t->>'audience','') NOT IN ('employee','management') OR coalesce(t->>'milestone','') NOT IN ('day1','week1','day30') OR jsonb_typeof(t->'review_required') IS DISTINCT FROM 'boolean' OR jsonb_typeof(t->'required') IS DISTINCT FROM 'boolean' OR jsonb_typeof(t->'archived') IS DISTINCT FROM 'boolean' OR (t->'reviewer_id'<>'null'::jsonb AND (jsonb_typeof(t->'reviewer_id') IS DISTINCT FROM 'string' OR coalesce(t->>'reviewer_id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR t->'review_required'<>'true'::jsonb)) OR coalesce(t->>'kind','') NOT IN ('task','question','checklist') OR jsonb_typeof(t->'due_offset') IS DISTINCT FROM 'number' OR coalesce(t->>'due_offset','')!~'^-?[0-9]{1,4}$' OR (t->>'due_offset')::int NOT BETWEEN -365 AND 3660 THEN RETURN false;END IF;
 END LOOP;RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;END $$;
CREATE FUNCTION custom_u_production.onboarding_rpc_144(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE u uuid:=auth.uid();me jsonb;admin boolean;manager boolean;manage boolean;op text:=p->>'op';rid uuid;ident uuid;eid uuid;mid uuid;reviewer uuid;owner uuid;start_day date;v int;seq int;item jsonb;result jsonb;old jsonb;stamp timestamptz:=clock_timestamp();c custom_u_production.onboarding_templates_143;plan custom_u_production.onboarding_plans_143;task custom_u_production.onboarding_tasks_143;receipt custom_u_production.onboarding_requests_143;target_status text;fields text[];reason text;d jsonb;newid uuid;mode text;tid uuid;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=u FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=u FOR SHARE;
 PERFORM 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF u IS NULL OR me IS NULL OR custom_u_production.onboarding_staff_143(u) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 PERFORM pg_advisory_xact_lock(143,143);
 admin:=me->>'role'='admin';manager:=custom_u_production.onboarding_manager_143(u);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>180000 THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
 IF op='backup' THEN
  IF NOT admin OR p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('format','onboarding-144','managers',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.onboarding_managers_143 x),'scopes',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.onboarding_scopes_143 x),'templates',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.onboarding_templates_143 x),'plans',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.onboarding_plans_143 x),'tasks',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.onboarding_tasks_143 x),'audit',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_production.onboarding_audit_143 x),'requests',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.onboarding_requests_143 x));
 END IF;
 IF op='preview' THEN
  IF NOT manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF p-ARRAY['op','id','start_date']<>'{}' OR coalesce(p->>'start_date','')!~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
  start_day:=(p->>'start_date')::date;SELECT * INTO c FROM custom_u_production.onboarding_templates_143 WHERE id=(p->>'id')::uuid;
  IF c.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  RETURN jsonb_build_object('title',c.data->>'title','version',c.version,'start_date',start_day,'tasks',(SELECT coalesce(jsonb_agg(custom_u_production.onboarding_item_144(value)||jsonb_build_object('due_date',start_day+(custom_u_production.onboarding_item_144(value)->>'due_offset')::int)),'[]') FROM jsonb_array_elements(c.data->'tasks') WHERE coalesce(value->'archived','false'::jsonb)='false'::jsonb));
 END IF;
 IF op='home' THEN
  IF p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
  RETURN jsonb_build_object('user_id',u,'admin',admin,'manager',manager,
   'reviewer_options',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'name',a.email) ORDER BY a.email),'[]') FROM custom_u_production.staff_members s JOIN auth.users a ON a.id=s.user_id WHERE custom_u_production.onboarding_manager_143(s.user_id)) ELSE '[]' END,
   'templates',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.data->>'title'),'[]') FROM custom_u_production.onboarding_templates_143 t) ELSE '[]' END,
   'people',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'name',a.email) ORDER BY a.email),'[]') FROM custom_u_production.staff_members s JOIN auth.users a ON a.id=s.user_id WHERE custom_u_production.onboarding_staff_143(s.user_id) AND custom_u_production.onboarding_manages_143(u,s.user_id)) ELSE '[]' END,
   'plans',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'employee_id',x.employee_id,'employee',a.email,'title',x.template_snapshot->>'title','start_date',x.start_date,'created_at',x.created_at,'total',(SELECT count(*) FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=x.id AND NOT t.archived AND t.required AND (custom_u_production.onboarding_manages_143(u,x.employee_id) OR t.audience='employee')),'done',(SELECT count(*) FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=x.id AND NOT t.archived AND t.required AND t.status='done' AND (custom_u_production.onboarding_manages_143(u,x.employee_id) OR t.audience='employee')),'ready',(SELECT count(*) FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=x.id AND NOT t.archived AND t.required AND t.status='ready' AND (custom_u_production.onboarding_manages_143(u,x.employee_id) OR t.audience='employee'))) ORDER BY x.created_at DESC),'[]') FROM custom_u_production.onboarding_plans_143 x JOIN auth.users a ON a.id=x.employee_id WHERE x.employee_id=u OR custom_u_production.onboarding_manages_143(u,x.employee_id)));
 END IF;
 IF op='access' THEN
  IF NOT admin OR p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('people',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',a.email,'role',m.role,'hr_manager',custom_u_production.onboarding_hr_144(m.user_id)) ORDER BY a.email),'[]') FROM custom_u_production.staff_members m JOIN auth.users a ON a.id=m.user_id WHERE custom_u_production.onboarding_staff_143(m.user_id)),
   'grants',(SELECT coalesce(jsonb_agg(to_jsonb(g)||jsonb_build_object('employees',(SELECT coalesce(jsonb_agg(s.employee_id),'[]') FROM custom_u_production.onboarding_scopes_143 s WHERE s.manager_id=g.manager_id))),'[]') FROM custom_u_production.onboarding_managers_143 g));
 END IF;
 IF op='reviewers' THEN
  eid:=(p->>'employee_id')::uuid;
  IF p-ARRAY['op','employee_id']<>'{}' OR custom_u_production.onboarding_manages_143(u,eid) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('people',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',a.email) ORDER BY a.email),'[]') FROM custom_u_production.staff_members m JOIN auth.users a ON a.id=m.user_id WHERE m.user_id<>eid AND custom_u_production.onboarding_manages_143(m.user_id,eid)));
 END IF;
 IF op IN ('plan','task_update','task_edit','task_archive','task_add','task_reorder') THEN
  IF op='plan' THEN
   IF p-ARRAY['op','id']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   SELECT * INTO plan FROM custom_u_production.onboarding_plans_143 WHERE id=(p->>'id')::uuid;
  ELSIF op IN ('task_add','task_reorder') THEN
   SELECT * INTO plan FROM custom_u_production.onboarding_plans_143 WHERE id=(p->>'plan_id')::uuid FOR UPDATE;
  ELSE
   SELECT * INTO task FROM custom_u_production.onboarding_tasks_143 WHERE id=(p->>'id')::uuid FOR UPDATE;
   SELECT * INTO plan FROM custom_u_production.onboarding_plans_143 WHERE id=task.plan_id;
  END IF;
  manage:=custom_u_production.onboarding_manages_143(u,plan.employee_id);
  IF plan.id IS NULL OR (NOT manage AND plan.employee_id<>u) OR (op IN ('task_update','task_edit','task_archive') AND NOT manage AND task.audience<>'employee') THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF op='plan' THEN
   RETURN jsonb_build_object('plan',jsonb_build_object('id',plan.id,'employee_id',plan.employee_id,'employee',(SELECT email FROM auth.users WHERE id=plan.employee_id),'title',plan.template_snapshot->>'title','summary',plan.template_snapshot->>'summary','template_version',plan.template_version,'start_date',plan.start_date,'created_at',plan.created_at,'version',plan.version),'manager',manage,'user_id',u,
    'tasks',(SELECT coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('owner',(SELECT email FROM auth.users WHERE id=t.owner_id),'reviewer',(SELECT email FROM auth.users WHERE id=t.reviewer_id),'can_update',t.owner_id=u OR (t.reviewer_id=u AND manage)) ORDER BY t.position),'[]') FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=plan.id AND (manage OR t.audience='employee')),
    'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'task_id',a.task_id,'actor_id',a.actor_id,'actor',(SELECT email FROM auth.users WHERE id=a.actor_id),'action',a.action,'before',a.before_record,'after',a.after_record,'at',a.happened_at,'reason',a.reason) ORDER BY a.id),'[]') FROM custom_u_production.onboarding_audit_143 a JOIN custom_u_production.onboarding_tasks_143 t ON t.id=a.task_id WHERE a.plan_id=plan.id AND (manage OR t.audience='employee')));
  END IF;
  IF op<>'task_update' AND NOT manage THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF op='task_update' AND task.owner_id<>u AND (task.reviewer_id IS DISTINCT FROM u OR NOT manage) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 END IF;
 IF op NOT IN ('template_save','template_active','assign','task_update','access_save','task_add','task_edit','task_archive','task_reorder') OR op IS NULL THEN RETURN jsonb_build_object('error','INVALID_OPERATION');END IF;
 IF op IN ('template_save','template_active','assign') AND NOT manager OR op='access_save' AND NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 fields:=CASE op WHEN 'template_save' THEN ARRAY['id','version','data'] WHEN 'template_active' THEN ARRAY['id','version','active'] WHEN 'assign' THEN ARRAY['id','template_id','template_version','employee_id','start_date','manager_id','reviewer_id','confirm'] WHEN 'access_save' THEN ARRAY['manager_id','employees','active','version'] WHEN 'task_update' THEN ARRAY['id','version','status','blocker_note','answer','reason'] WHEN 'task_add' THEN ARRAY['id','plan_id','version','data','reason'] WHEN 'task_edit' THEN ARRAY['id','version','data','mode','reason'] WHEN 'task_archive' THEN ARRAY['id','version','archived','reason'] WHEN 'task_reorder' THEN ARRAY['plan_id','version','ids','reason'] END;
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
  IF custom_u_production.onboarding_hr_144(mid) IS DISTINCT FROM true OR jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p->'employees') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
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
   IF custom_u_production.onboarding_valid_144(p->'data') IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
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
  FOR item IN SELECT custom_u_production.onboarding_item_144(value) FROM jsonb_array_elements(c.data->'tasks') WHERE coalesce(value->'archived','false'::jsonb)='false'::jsonb LOOP
   IF item->'review_required'='true'::jsonb AND (coalesce((item->>'reviewer_id')::uuid,reviewer)=eid OR custom_u_production.onboarding_manages_143(coalesce((item->>'reviewer_id')::uuid,reviewer),eid) IS DISTINCT FROM true) THEN RETURN jsonb_build_object('error','AUTHORIZED_MANAGER_REQUIRED');END IF;
  END LOOP;
  INSERT INTO custom_u_production.onboarding_plans_143(id,employee_id,template_id,template_version,template_snapshot,start_date,created_by) VALUES(ident,eid,c.id,c.version,c.data,start_day,u) RETURNING * INTO plan;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c.data->'tasks') WHERE coalesce(value->'archived','false'::jsonb)='false'::jsonb) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NO_ACTIVE_ITEMS';END IF;
  seq:=0;FOR item IN SELECT custom_u_production.onboarding_item_144(value) FROM jsonb_array_elements(c.data->'tasks') WHERE coalesce(value->'archived','false'::jsonb)='false'::jsonb LOOP
   seq:=seq+1;owner:=CASE WHEN item->>'audience'='employee' THEN eid ELSE mid END;
   INSERT INTO custom_u_production.onboarding_tasks_143(id,plan_id,position,title,instructions,audience,milestone,owner_id,reviewer_id,due_date,updated_by,kind,required) VALUES(gen_random_uuid(),ident,seq,item->>'title',item->>'instructions',item->>'audience',item->>'milestone',owner,CASE WHEN item->'review_required'='true'::jsonb THEN coalesce((item->>'reviewer_id')::uuid,reviewer) ELSE NULL END,start_day+(item->>'due_offset')::int,u,item->>'kind',(item->>'required')::boolean) RETURNING * INTO task;
   INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,after_record) VALUES(u,'task_created',ident,task.id,task.id,to_jsonb(task));
  END LOOP;
  result:=jsonb_build_object('id',ident);
  INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,entity_id,after_record) VALUES(u,op,ident,ident,to_jsonb(plan));
 ELSIF op IN ('task_add','task_edit','task_archive','task_reorder') THEN
  reason:=btrim(p->>'reason');
  IF jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(reason) NOT BETWEEN 1 AND 1000 THEN RETURN jsonb_build_object('error','CHANGE_REASON_REQUIRED');END IF;
  IF op IN ('task_add','task_reorder') THEN v:=plan.version;ELSE v:=task.version;END IF;
  IF v IS DISTINCT FROM (p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF op='task_reorder' THEN
   IF jsonb_typeof(p->'ids') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   IF (SELECT count(*) FROM custom_u_production.onboarding_tasks_143 WHERE plan_id=plan.id AND NOT archived)<>jsonb_array_length(p->'ids') OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p->'ids'))<>jsonb_array_length(p->'ids') OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p->'ids') i WHERE NOT EXISTS(SELECT 1 FROM custom_u_production.onboarding_tasks_143 t WHERE t.plan_id=plan.id AND NOT t.archived AND t.id::text=i.value)) THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   seq:=0;FOR item IN SELECT value FROM jsonb_array_elements(p->'ids') LOOP
    seq:=seq+1;SELECT * INTO task FROM custom_u_production.onboarding_tasks_143 WHERE id=(item#>>'{}')::uuid FOR UPDATE;old:=to_jsonb(task);
    IF task.position<>seq THEN
     UPDATE custom_u_production.onboarding_tasks_143 SET position=seq,version=version+1,updated_by=u,updated_at=stamp WHERE id=task.id RETURNING to_jsonb(onboarding_tasks_143) INTO result;
     INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,before_record,after_record,reason) VALUES(u,op,plan.id,task.id,task.id,old,result,reason);
    END IF;
   END LOOP;result:=jsonb_build_object('id',plan.id);
  ELSIF op='task_archive' THEN
   IF jsonb_typeof(p->'archived') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   old:=to_jsonb(task);UPDATE custom_u_production.onboarding_tasks_143 SET archived=(p->>'archived')::boolean,version=version+1,updated_by=u,updated_at=stamp WHERE id=task.id RETURNING to_jsonb(onboarding_tasks_143) INTO result;
   INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,before_record,after_record,reason) VALUES(u,op,plan.id,task.id,task.id,old,result,reason);
  ELSE
   d:=p->'data';
   IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR d-ARRAY['title','instructions','kind','audience','milestone','required','owner_id','reviewer_id','due_date']<>'{}' OR NOT d ?& ARRAY['title','instructions','kind','audience','milestone','required','owner_id','reviewer_id','due_date'] OR coalesce(d->>'due_date','')!~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   item:=(d-ARRAY['owner_id','reviewer_id','due_date'])||jsonb_build_object('review_required',d->'reviewer_id'<>'null'::jsonb,'due_offset',0,'archived',false);
   IF NOT custom_u_production.onboarding_valid_144(jsonb_build_object('title','Item','summary','','tasks',jsonb_build_array(item))) THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
   owner:=(d->>'owner_id')::uuid;reviewer:=(d->>'reviewer_id')::uuid;start_day:=(d->>'due_date')::date;
   IF custom_u_production.onboarding_staff_143(owner) IS DISTINCT FROM true OR (d->>'audience'='employee' AND owner IS DISTINCT FROM plan.employee_id) OR (d->>'audience'='management' AND (owner=plan.employee_id OR custom_u_production.onboarding_manages_143(owner,plan.employee_id) IS DISTINCT FROM true)) OR (reviewer IS NOT NULL AND (reviewer=plan.employee_id OR custom_u_production.onboarding_manages_143(reviewer,plan.employee_id) IS DISTINCT FROM true)) THEN RETURN jsonb_build_object('error','AUTHORIZED_MANAGER_REQUIRED');END IF;
   IF op='task_edit' THEN
    IF task.archived THEN RETURN jsonb_build_object('error','ITEM_ARCHIVED');END IF;
    IF task.audience<>d->>'audience' THEN RETURN jsonb_build_object('error','AUDIENCE_IMMUTABLE');END IF;
    mode:=p->>'mode';
    IF mode IS NULL OR mode NOT IN ('edit','revise','reopen') OR (task.status IN ('ready','done') AND mode='edit') THEN RETURN jsonb_build_object('error','REVISION_OR_REOPEN_REQUIRED');END IF;
    IF mode='revise' AND reviewer IS NULL THEN RETURN jsonb_build_object('error','REVIEWER_REQUIRED');END IF;
    old:=to_jsonb(task);
    IF mode='revise' THEN
     UPDATE custom_u_production.onboarding_tasks_143 SET archived=true,version=version+1,updated_by=u,updated_at=stamp WHERE id=task.id RETURNING to_jsonb(onboarding_tasks_143) INTO result;
     INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,before_record,after_record,reason) VALUES(u,'task_superseded',plan.id,task.id,task.id,old,result,reason);
    ELSE
     UPDATE custom_u_production.onboarding_tasks_143 SET title=d->>'title',instructions=d->>'instructions',kind=d->>'kind',milestone=d->>'milestone',required=(d->>'required')::boolean,owner_id=owner,reviewer_id=reviewer,due_date=start_day,status='todo',signed_off_by=NULL,signed_off_at=NULL,version=version+1,updated_by=u,updated_at=stamp WHERE id=task.id RETURNING to_jsonb(onboarding_tasks_143) INTO result;
     INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,before_record,after_record,reason) VALUES(u,CASE WHEN mode='reopen' THEN 'task_reopened' ELSE op END,plan.id,task.id,task.id,old,result,reason);
    END IF;
   END IF;
   IF op='task_add' OR mode='revise' THEN
    newid:=CASE WHEN op='task_add' THEN (p->>'id')::uuid ELSE gen_random_uuid() END;
    SELECT coalesce(max(position),0)+1 INTO seq FROM custom_u_production.onboarding_tasks_143 WHERE plan_id=plan.id;
    INSERT INTO custom_u_production.onboarding_tasks_143(id,plan_id,position,title,instructions,audience,milestone,owner_id,reviewer_id,due_date,updated_by,kind,required,revision_of) VALUES(newid,plan.id,CASE WHEN mode='revise' THEN task.position ELSE seq END,d->>'title',d->>'instructions',d->>'audience',d->>'milestone',owner,reviewer,start_day,u,d->>'kind',(d->>'required')::boolean,CASE WHEN mode='revise' THEN task.id ELSE NULL END) RETURNING to_jsonb(onboarding_tasks_143) INTO result;
    INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,after_record,reason) VALUES(u,CASE WHEN mode='revise' THEN 'task_revised' ELSE op END,plan.id,newid,newid,result,reason);
   END IF;
  END IF;
  UPDATE custom_u_production.onboarding_plans_143 SET version=version+1 WHERE id=plan.id;
 ELSE
  IF task.archived THEN RETURN jsonb_build_object('error','ITEM_ARCHIVED');END IF;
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
  IF jsonb_typeof(p->'answer') IS DISTINCT FROM 'string' OR length(p->>'answer')>10000 OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(p->>'reason')>1000 THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');END IF;
  IF p->>'answer'<>task.answer AND (u<>task.owner_id OR task.status<>'todo') THEN RETURN jsonb_build_object('error','SUBMISSION_LOCKED');END IF;
  IF task.status='done' AND target_status='todo' AND length(btrim(p->>'reason'))=0 THEN RETURN jsonb_build_object('error','CHANGE_REASON_REQUIRED');END IF;
  IF task.kind='question' AND task.required AND target_status IN ('ready','done') AND length(btrim(p->>'answer'))=0 THEN RETURN jsonb_build_object('error','ANSWER_REQUIRED');END IF;
  old:=to_jsonb(task);
  UPDATE custom_u_production.onboarding_tasks_143 SET answer=p->>'answer',signed_off_by=CASE WHEN target_status='done' AND task.status<>'done' AND task.reviewer_id IS NOT NULL THEN u WHEN target_status='todo' THEN NULL ELSE signed_off_by END,signed_off_at=CASE WHEN target_status='done' AND task.status<>'done' AND task.reviewer_id IS NOT NULL THEN stamp WHEN target_status='todo' THEN NULL ELSE signed_off_at END,status=target_status,blocker_note=p->>'blocker_note',version=version+1,updated_by=u,updated_at=stamp WHERE id=task.id RETURNING to_jsonb(onboarding_tasks_143) INTO result;
  INSERT INTO custom_u_production.onboarding_audit_143(actor_id,action,plan_id,task_id,entity_id,before_record,after_record,reason) VALUES(u,'task_updated',task.plan_id,task.id,task.id,old,result,p->>'reason');
  UPDATE custom_u_production.onboarding_plans_143 SET version=version+1 WHERE id=task.plan_id;
 END IF;
 result:=jsonb_build_object('data',result);
 INSERT INTO custom_u_production.onboarding_requests_143(actor_id,request_id,payload,result) VALUES(u,rid,p,result);
 RETURN result;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range OR not_null_violation OR check_violation THEN RETURN jsonb_build_object('error','INVALID_ONBOARDING_DATA');WHEN unique_violation THEN RETURN jsonb_build_object('error','REQUEST_CONFLICT');
END $$;

REVOKE ALL ON FUNCTION public.custom_u_onboarding_143(jsonb),custom_u_production.onboarding_rpc_143(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION custom_u_production.onboarding_hr_144(uuid),custom_u_production.onboarding_item_144(jsonb),custom_u_production.onboarding_valid_144(jsonb),custom_u_production.onboarding_rpc_144(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.onboarding_rpc_144(jsonb) TO authenticated;
CREATE FUNCTION public.custom_u_onboarding_144(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.onboarding_rpc_144(payload) $$;
REVOKE ALL ON FUNCTION public.custom_u_onboarding_144(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_onboarding_144(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
