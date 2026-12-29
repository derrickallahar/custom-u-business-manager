-- Assigned courses only. Mail is off until explicitly enabled in the live database.
CREATE TABLE IF NOT EXISTS custom_u_production.training_mail_control_180 (
 id boolean PRIMARY KEY DEFAULT true CHECK (id), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO custom_u_production.training_mail_control_180(id) VALUES (true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS custom_u_production.training_mail_180 (
 id uuid PRIMARY KEY, employee_id uuid NOT NULL, local_day date NOT NULL,
 claim_time timestamptz NOT NULL DEFAULT clock_timestamp(), settled_at timestamptz,
 state text NOT NULL DEFAULT 'claimed' CHECK(state IN ('claimed','attempted','skipped','accepted','rejected','uncertain')),
 module_count integer, provider_id text, UNIQUE(employee_id,local_day)
);
ALTER TABLE custom_u_production.training_mail_control_180 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.training_mail_180 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.training_mail_control_180,custom_u_production.training_mail_180 FROM PUBLIC,anon,authenticated;

-- No manager override. A general assignment targets staff, not administrators.
CREATE OR REPLACE FUNCTION custom_u_production.training_pending_180(target uuid)
RETURNS TABLE(employee uuid,course uuid,title text,due date) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.user_id,c.id,c.data->>'title',CASE WHEN c.assigned_all THEN c.due_date ELSE a.due_date END
 FROM custom_u_production.staff_members m
 JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())
 LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
 JOIN custom_u_production.training_courses_127 c ON c.status='published'
 LEFT JOIN custom_u_production.training_assignments_127 a ON a.course_id=c.id AND a.employee_id=m.user_id
 LEFT JOIN custom_u_production.training_progress_127 p ON p.course_id=c.id AND p.employee_id=m.user_id
 WHERE m.active AND (target IS NULL OR m.user_id=target)
 AND (m.role='admin' OR (s.active AND EXISTS(SELECT 1 FROM custom_u_production.staff_switch_102 WHERE id AND enabled)))
 AND ((c.assigned_all AND m.role<>'admin') OR a.employee_id IS NOT NULL)
 AND p.completed_at IS NULL
$$;
REVOKE ALL ON FUNCTION custom_u_production.training_pending_180(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.my_training_reminders_180() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); today date:=(now() AT TIME ZONE 'America/Nassau')::date;
BEGIN
 IF actor IS NULL OR custom_u_production.session_access_102() IS NULL THEN
   RETURN jsonb_build_object('error','ACCESS_DENIED');
 END IF;
 RETURN jsonb_build_object('user_id',actor,'today',today,'pending',(
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',course,'title',title,'due',due) ORDER BY due,title,course),'[]')
  FROM custom_u_production.training_pending_180(actor)));
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_my_training_reminders_180() RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.my_training_reminders_180()
$$;
REVOKE ALL ON FUNCTION custom_u_production.my_training_reminders_180(), public.custom_u_my_training_reminders_180() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.my_training_reminders_180(), public.custom_u_my_training_reminders_180() TO authenticated;

-- At most one grouped message per employee and Nassau day. Daily from three
-- days before a deadline through the due date, weekly outside that window.
CREATE OR REPLACE FUNCTION custom_u_production.training_due_180(today date)
RETURNS TABLE(employee_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT t.employee FROM custom_u_production.training_pending_180(NULL) t
 JOIN auth.users u ON u.id=t.employee AND nullif(btrim(u.email),'') IS NOT NULL
 WHERE NOT EXISTS (SELECT 1 FROM custom_u_production.training_mail_180 q
    WHERE q.employee_id=t.employee AND q.local_day=today)
 GROUP BY t.employee
 HAVING bool_or(t.due BETWEEN today AND today+3) OR NOT EXISTS (
   SELECT 1 FROM custom_u_production.training_mail_180 q WHERE q.employee_id=t.employee
   AND q.local_day>today-7 AND q.local_day<=today AND q.state<>'skipped')
$$;
REVOKE ALL ON FUNCTION custom_u_production.training_due_180(date) FROM PUBLIC,anon,authenticated;

-- Uses the same domain-separated worker authentication as the existing
-- scheduled workers. The claim does not reveal an address. Only a fresh,
-- single-use attempt can return the confirmed recipient and updated counts.
CREATE OR REPLACE FUNCTION public.custom_u_training_mail_worker_180(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 secret text; packet jsonb; op text; ident uuid; expiry numeric; who uuid;
 local_now timestamp:=clock_timestamp() AT TIME ZONE 'America/Nassau';
 today date:=local_now::date; entry custom_u_production.training_mail_180%ROWTYPE;
 dest text; total integer; dates jsonb;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>3000
    OR jsonb_typeof(payload->'message') IS DISTINCT FROM 'string'
    OR coalesce(payload->>'signature','')!~'^[0-9a-f]{64}$' THEN
  RETURN jsonb_build_object('error','AUTH_REQUIRED');
 END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF secret IS NULL OR custom_u_production.email_hmac_109(E'training180\n'||(payload->>'message'),secret) IS DISTINCT FROM payload->>'signature' THEN
  RETURN jsonb_build_object('error','AUTH_REQUIRED');
 END IF;
 BEGIN
  packet:=(payload->>'message')::jsonb;
  expiry:=(packet->>'expires')::numeric; op:=packet->>'op'; ident:=(packet->>'id')::uuid;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');
 END;
 IF expiry IS NULL OR expiry<extract(epoch FROM clock_timestamp()) OR expiry>extract(epoch FROM clock_timestamp())+120
    OR ident IS NULL OR packet->'live' IS DISTINCT FROM 'true'::jsonb OR op IS NULL OR op NOT IN ('claim','attempt','settle') THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');
 END IF;
 IF op<>'settle' AND (local_now::time<time '09:00' OR local_now::time>=time '17:00'
    OR NOT EXISTS (SELECT 1 FROM custom_u_production.training_mail_control_180 WHERE id AND enabled)) THEN
  RETURN jsonb_build_object('ready',false);
 END IF;
 IF op='claim' THEN
  SELECT employee_id INTO who FROM custom_u_production.training_due_180(today) ORDER BY employee_id LIMIT 1;
  IF who IS NULL THEN RETURN jsonb_build_object('ready',false); END IF;
  INSERT INTO custom_u_production.training_mail_180(id,employee_id,local_day) VALUES(ident,who,today) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ready',FOUND);
 END IF;
 SELECT * INTO entry FROM custom_u_production.training_mail_180 WHERE id=ident FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF op='attempt' THEN
  IF entry.state<>'claimed' OR entry.local_day<>today OR entry.claim_time<clock_timestamp()-interval '2 minutes' THEN
   RETURN jsonb_build_object('ready',false);
  END IF;
  PERFORM pg_advisory_xact_lock(115,115);
  SELECT u.email INTO dest FROM auth.users u WHERE u.id=entry.employee_id;
  SELECT sum(n)::integer,jsonb_agg(jsonb_build_object('due',due,'count',n) ORDER BY due) INTO total,dates FROM (
   SELECT due,count(*) n FROM custom_u_production.training_pending_180(entry.employee_id) GROUP BY due
  ) grouped;
  IF coalesce(total,0)=0 OR nullif(btrim(dest),'') IS NULL THEN
   UPDATE custom_u_production.training_mail_180 SET state='skipped',settled_at=clock_timestamp() WHERE id=ident;
   RETURN jsonb_build_object('ready',false);
  END IF;
  UPDATE custom_u_production.training_mail_180 SET state='attempted',module_count=total WHERE id=ident;
  RETURN jsonb_build_object('ready',true,'email',dest,'today',today,'dates',dates,'count',total);
 END IF;
 IF entry.state<>'attempted' OR coalesce(packet->>'state','') NOT IN ('accepted','rejected','uncertain') THEN
  RETURN jsonb_build_object('error','INVALID_STATE');
 END IF;
 UPDATE custom_u_production.training_mail_180 SET state=packet->>'state',
   provider_id=left(packet->>'provider_id',100),settled_at=clock_timestamp() WHERE id=ident;
 RETURN jsonb_build_object('settled',true);
END $$;
REVOKE ALL ON FUNCTION public.custom_u_training_mail_worker_180(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_training_mail_worker_180(jsonb) TO anon;
NOTIFY pgrst, 'reload schema';
