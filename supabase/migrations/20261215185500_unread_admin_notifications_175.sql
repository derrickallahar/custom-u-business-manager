-- The dashboard defaults to unread alerts. The Read folder uses the same
-- administrator's existing receipts, newest read first, in pages of 50.
-- Only the list operation changes. No events, receipts or messages are rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION custom_u_production.admin_alert_rpc_159(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='4s' AS $$
DECLARE actor uuid:=auth.uid(); me jsonb; admin boolean; op text; items jsonb; p jsonb; envelope jsonb;
 secret text; expires numeric; event_kind text; source_uuid uuid; delivery uuid; new_state text; batch jsonb;
 history boolean; cutoff_id bigint; cutoff_at timestamptz;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>16000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 PERFORM 1 FROM custom_u_production.staff_switch_102 WHERE id FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=actor FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=actor FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF actor IS NULL OR me IS NULL OR me ? 'error' OR me->>'user_id' IS DISTINCT FROM actor::text THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 admin:=coalesce(me->>'role'='admin',false);op:=payload->>'op';
 IF op='list' AND payload-ARRAY['op','folder','before']='{}'::jsonb THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  history:=payload ? 'folder';
  IF history AND payload->>'folder' IS DISTINCT FROM 'read' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  IF payload ? 'before' THEN
   IF NOT history OR jsonb_typeof(payload->'before') IS DISTINCT FROM 'string' OR
      coalesce(payload->>'before','')!~'^[1-9][0-9]{0,17}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
   SELECT event_id,read_at INTO cutoff_id,cutoff_at FROM custom_u_production.admin_alert_reads_159
    WHERE admin_id=actor AND event_id=(payload->>'before')::bigint;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.read_at DESC,x.id::bigint DESC),'[]') INTO items FROM (
   SELECT e.id::text AS id,e.kind,e.source_id,e.detail,e.created_at,
    coalesce(nullif(left(t.data->>'full_name',160),''),u.email,'Staff member') AS employee,
    (rd.event_id IS NOT NULL) AS seen, rd.read_at, mail.state AS email_state,
    CASE WHEN e.kind<>'training' THEN coalesce(h.data->>'status','unavailable') ELSE NULL END AS request_status
   FROM custom_u_production.admin_events_159 e
   LEFT JOIN auth.users u ON u.id=e.actor_id
   LEFT JOIN LATERAL (SELECT r.data FROM custom_u_production.team_records_116 r WHERE r.employee_id=e.actor_id AND r.kind='profile' LIMIT 1) t ON true
   LEFT JOIN custom_u_production.admin_alert_reads_159 rd ON rd.admin_id=actor AND rd.event_id=e.id
   LEFT JOIN custom_u_production.admin_alert_mail_159 mail ON mail.admin_id=actor AND mail.event_id=e.id
   LEFT JOIN custom_u_production.hr_records_115 h ON e.kind<>'training' AND h.id=e.source_id
   WHERE (rd.event_id IS NOT NULL)=history
    AND (cutoff_id IS NULL OR (rd.read_at,e.id)<(cutoff_at,cutoff_id))
   ORDER BY rd.read_at DESC,e.id DESC LIMIT 51
  ) x;
  -- Drop the lookahead row at zero-based index 50 when present.
  RETURN jsonb_build_object('data',items - 50,'has_more',jsonb_array_length(items)>50,
   'unread',(SELECT count(*) FROM custom_u_production.admin_events_159 e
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
COMMIT;
