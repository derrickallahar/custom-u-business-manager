-- Internal admin alerts and a per-admin email outbox. No past events are backfilled.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE custom_u_production.admin_events_159 (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('time_off','early_start','training')),
 source_id uuid NOT NULL, actor_id uuid NOT NULL, detail jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE (kind,source_id)
);
CREATE TABLE custom_u_production.admin_alert_preferences_159 (
 admin_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 email_enabled boolean NOT NULL, updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE custom_u_production.admin_alert_reads_159 (
 admin_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 event_id bigint REFERENCES custom_u_production.admin_events_159(id) ON DELETE CASCADE,
 read_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(admin_id,event_id)
);
CREATE TABLE custom_u_production.admin_alert_mail_159 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id bigint NOT NULL REFERENCES custom_u_production.admin_events_159(id) ON DELETE CASCADE,
 admin_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','attempted','accepted','rejected','uncertain')),
 provider_id text, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(event_id,admin_id)
);
CREATE INDEX admin_alert_mail_pending_159 ON custom_u_production.admin_alert_mail_159(admin_id,event_id) WHERE state='pending';
ALTER TABLE custom_u_production.admin_events_159 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.admin_alert_preferences_159 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.admin_alert_reads_159 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.admin_alert_mail_159 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.admin_events_159,custom_u_production.admin_alert_preferences_159,custom_u_production.admin_alert_reads_159,custom_u_production.admin_alert_mail_159 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION custom_u_production.admin_event_capture_159() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; detail jsonb; event_no bigint;
BEGIN
 IF TG_TABLE_NAME='hr_records_115' THEN
  IF NEW.kind NOT IN ('leave','early') OR NEW.data->>'status' IS DISTINCT FROM 'pending' OR NEW.employee_id IS NULL THEN RETURN NEW;END IF;
  IF NEW.kind='leave' THEN
   k:='time_off'; detail:=jsonb_build_object('start_date',NEW.data->>'start_date','end_date',NEW.data->>'end_date');
  ELSE
   k:='early_start';detail:=jsonb_build_object('start_date',NEW.data->>'day','start_time',NEW.data->>'start');
  END IF;
 ELSE
  k:='training';
  SELECT jsonb_build_object('course_id',c.id,'course_title',left(c.data->>'title',160),
       'course_edition',left(c.data->>'edition',32),'score',NEW.score,'passed',NEW.passed)
    INTO detail FROM custom_u_production.training_courses_127 c WHERE c.id=NEW.course_id;
  IF detail IS NULL THEN RETURN NEW;END IF;
 END IF;
 INSERT INTO custom_u_production.admin_events_159(kind,source_id,actor_id,detail)
 VALUES(k,NEW.id,NEW.employee_id,detail) ON CONFLICT (kind,source_id) DO NOTHING RETURNING id INTO event_no;
 IF event_no IS NOT NULL THEN
  INSERT INTO custom_u_production.admin_alert_mail_159(event_id,admin_id)
  SELECT event_no,p.admin_id FROM custom_u_production.admin_alert_preferences_159 p
   JOIN custom_u_production.staff_members s ON s.user_id=p.admin_id AND s.active AND s.role='admin'
   JOIN auth.users u ON u.id=p.admin_id AND u.email_confirmed_at IS NOT NULL
  WHERE p.email_enabled AND nullif(u.email,'') IS NOT NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER admin_hr_insert_159 AFTER INSERT ON custom_u_production.hr_records_115
 FOR EACH ROW EXECUTE FUNCTION custom_u_production.admin_event_capture_159();
CREATE TRIGGER admin_training_insert_159 AFTER INSERT ON custom_u_production.training_attempts_127
 FOR EACH ROW EXECUTE FUNCTION custom_u_production.admin_event_capture_159();

CREATE FUNCTION custom_u_production.admin_alert_rpc_159(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='4s' AS $$
DECLARE actor uuid:=auth.uid(); me jsonb; admin boolean; op text; items jsonb; p jsonb; envelope jsonb;
 secret text; expires numeric; event_kind text; source_uuid uuid; delivery uuid; new_state text; batch jsonb;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>16000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 PERFORM 1 FROM custom_u_production.staff_switch_102 WHERE id FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=actor FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=actor FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF actor IS NULL OR me IS NULL OR me ? 'error' OR me->>'user_id' IS DISTINCT FROM actor::text THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 admin:=coalesce(me->>'role'='admin',false);op:=payload->>'op';
 IF op='list' AND payload-ARRAY['op']='{}'::jsonb THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id::bigint DESC),'[]') INTO items FROM (
   SELECT e.id::text AS id,e.kind,e.source_id,e.detail,e.created_at,
    coalesce(nullif(left(t.data->>'full_name',160),''),u.email,'Staff member') AS employee,
    (rd.event_id IS NOT NULL) AS seen, mail.state AS email_state,
    CASE WHEN e.kind<>'training' THEN coalesce(h.data->>'status','unavailable') ELSE NULL END AS request_status
   FROM custom_u_production.admin_events_159 e
   LEFT JOIN auth.users u ON u.id=e.actor_id
   LEFT JOIN LATERAL (SELECT r.data FROM custom_u_production.team_records_116 r WHERE r.employee_id=e.actor_id AND r.kind='profile' LIMIT 1) t ON true
   LEFT JOIN custom_u_production.admin_alert_reads_159 rd ON rd.admin_id=actor AND rd.event_id=e.id
   LEFT JOIN custom_u_production.admin_alert_mail_159 mail ON mail.admin_id=actor AND mail.event_id=e.id
   LEFT JOIN custom_u_production.hr_records_115 h ON e.kind<>'training' AND h.id=e.source_id
   ORDER BY e.id DESC LIMIT 50
  ) x;
  RETURN jsonb_build_object('data',items,'unread',(SELECT count(*) FROM custom_u_production.admin_events_159 e
    WHERE NOT EXISTS(SELECT 1 FROM custom_u_production.admin_alert_reads_159 r WHERE r.admin_id=actor AND r.event_id=e.id)),
    'email_enabled',coalesce((SELECT q.email_enabled FROM custom_u_production.admin_alert_preferences_159 q WHERE q.admin_id=actor),false),
    'has_queued',EXISTS(SELECT 1 FROM custom_u_production.admin_alert_mail_159 m WHERE m.admin_id=actor AND m.state='pending'),
    'confirmed_email',(SELECT CASE WHEN u.email_confirmed_at IS NOT NULL THEN u.email ELSE NULL END FROM auth.users u WHERE u.id=actor));
 ELSIF op='preference' AND payload-ARRAY['op','enabled']='{}'::jsonb AND jsonb_typeof(payload->'enabled')='boolean' THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF (payload->>'enabled')::boolean AND NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL) THEN
   RETURN jsonb_build_object('error','ADMIN_EMAIL_NOT_CONFIRMED');END IF;
  INSERT INTO custom_u_production.admin_alert_preferences_159(admin_id,email_enabled) VALUES(actor,(payload->>'enabled')::boolean)
  ON CONFLICT(admin_id) DO UPDATE SET email_enabled=excluded.email_enabled,updated_at=clock_timestamp();
  IF NOT (payload->>'enabled')::boolean THEN
   DELETE FROM custom_u_production.admin_alert_mail_159 WHERE admin_id=actor AND state='pending';
  END IF;
  RETURN jsonb_build_object('saved',true);
 ELSIF op='seen' AND payload-ARRAY['op','id']='{}'::jsonb AND coalesce(payload->>'id','')~'^[1-9][0-9]{0,17}$' THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  INSERT INTO custom_u_production.admin_alert_reads_159(admin_id,event_id)
   SELECT actor,id FROM custom_u_production.admin_events_159 WHERE id=(payload->>'id')::bigint ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('saved',true);
 ELSIF op<>'signed' OR op IS NULL OR payload-ARRAY['op','message','signature']<>'{}'::jsonb OR jsonb_typeof(payload->'message') IS DISTINCT FROM 'string'
  OR coalesce(payload->>'signature','')!~'^[a-f0-9]{64}$' THEN
  RETURN jsonb_build_object('error','ACCESS_DENIED');
 END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF custom_u_production.email_hmac_109(E'rpc109\n'||(payload->>'message'),secret) IS DISTINCT FROM payload->>'signature' THEN RETURN jsonb_build_object('error','EMAIL_SERVER_AUTH_REQUIRED');END IF;
 envelope:=(payload->>'message')::jsonb;expires:=(envelope->>'expires')::numeric;
 IF envelope->>'actor_id' IS DISTINCT FROM actor::text OR expires IS NULL OR expires<extract(epoch FROM clock_timestamp()) OR expires>extract(epoch FROM clock_timestamp())+120 THEN
  RETURN jsonb_build_object('error','EMAIL_SERVER_AUTH_REQUIRED');END IF;
 p:=envelope->'payload';op:=p->>'op';
 IF op='claim_admin_event_mail' AND p-ARRAY['op','kind','source_id','test_inbox']='{}'::jsonb THEN
  event_kind:=p->>'kind';source_uuid:=(p->>'source_id')::uuid;
  IF (event_kind IS NULL)<>(source_uuid IS NULL) OR (event_kind IS NULL AND NOT admin) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  WITH eligible AS (
   SELECT m.id,e.kind,u.email
   FROM custom_u_production.admin_alert_mail_159 m
   JOIN custom_u_production.admin_events_159 e ON e.id=m.event_id
   JOIN custom_u_production.admin_alert_preferences_159 pref ON pref.admin_id=m.admin_id AND pref.email_enabled
   JOIN custom_u_production.staff_members s ON s.user_id=m.admin_id AND s.active AND s.role='admin'
   JOIN auth.users u ON u.id=m.admin_id AND u.email_confirmed_at IS NOT NULL
   WHERE m.state='pending' AND u.email IS NOT NULL AND (p->>'test_inbox' IS NULL OR lower(u.email)=p->>'test_inbox')
    AND ((e.actor_id=actor AND e.kind=event_kind AND e.source_id=source_uuid) OR (event_kind IS NULL AND m.admin_id=actor))
   ORDER BY m.event_id,m.id LIMIT 10 FOR UPDATE OF m SKIP LOCKED
  ), saved AS (
   UPDATE custom_u_production.admin_alert_mail_159 m SET state='attempted',updated_at=clock_timestamp()
    FROM eligible q WHERE m.id=q.id RETURNING m.id,q.kind,q.email
  ) SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO batch FROM saved x;
  RETURN jsonb_build_object('data',batch);
 ELSIF op='settle_admin_event_mail' AND p-ARRAY['op','id','state','provider_id']='{}'::jsonb THEN
  delivery:=(p->>'id')::uuid;new_state:=p->>'state';
  IF new_state IS NULL OR new_state NOT IN ('accepted','rejected','uncertain') OR
     (new_state='accepted' AND coalesce(p->>'provider_id','')!~'^[A-Za-z0-9_-]{1,100}$') OR
     (new_state<>'accepted' AND p->>'provider_id' IS NOT NULL) THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  UPDATE custom_u_production.admin_alert_mail_159 m SET state=new_state,provider_id=p->>'provider_id',updated_at=clock_timestamp()
   FROM custom_u_production.admin_events_159 e WHERE m.id=delivery AND m.event_id=e.id AND m.state='attempted'
    AND (e.actor_id=actor OR (admin AND m.admin_id=actor));
  RETURN jsonb_build_object('saved',FOUND);
 END IF;
 RETURN jsonb_build_object('error','INVALID_REQUEST');
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('error','INVALID_REQUEST');
END $$;
REVOKE ALL ON FUNCTION custom_u_production.admin_event_capture_159(),custom_u_production.admin_alert_rpc_159(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.admin_alert_rpc_159(jsonb) TO authenticated;
CREATE FUNCTION public.custom_u_admin_alerts_159(payload jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.admin_alert_rpc_159(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_admin_alerts_159(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_admin_alerts_159(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
