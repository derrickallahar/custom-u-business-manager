-- Reminder events use the employee's work calendar, not a fixed weekday offset.
-- Nothing is emailed until explicitly enabled on the production database.
CREATE TABLE IF NOT EXISTS custom_u_production.report_mail_control_184 (
 id boolean PRIMARY KEY DEFAULT true CHECK (id), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO custom_u_production.report_mail_control_184(id) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS custom_u_production.report_mail_184 (
 id uuid PRIMARY KEY, report_id uuid NOT NULL, recipient uuid NOT NULL, due_at timestamptz NOT NULL,
 event text NOT NULL CHECK(event IN ('soon','today','late','escalation')),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(), settled_at timestamptz,
 state text NOT NULL DEFAULT 'claimed' CHECK(state IN ('claimed','attempted','skipped','accepted','rejected','uncertain')),
 provider_id text
);
-- An abandoned claim can be replaced only if no mail attempt ever began.
CREATE UNIQUE INDEX IF NOT EXISTS report_mail_event_184
 ON custom_u_production.report_mail_184 (report_id,recipient,due_at,event) WHERE state<>'skipped';
ALTER TABLE custom_u_production.report_mail_control_184 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.report_mail_184 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.report_mail_control_184,custom_u_production.report_mail_184 FROM PUBLIC,anon,authenticated;

-- Private input to both the scheduled worker and the authenticated notice.
-- The latter returns no name, address, comments, amounts or KPI scores.
CREATE OR REPLACE FUNCTION custom_u_production.report_alert_rows_184(target uuid, instant timestamptz)
RETURNS TABLE (report_id uuid, recipient uuid, due_at timestamptz, lane text, event text)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH candidates AS (
  SELECT r.id, r.employee_id, r.due_at, r.lane, r.state, r.urgent, r.first_submitted_at,
         (r.due_at AT TIME ZONE 'America/Nassau')::date AS deadline,
         (instant AT TIME ZONE 'America/Nassau')::date AS today, a.person, a.is_reviewer
  FROM custom_u_production.reports_184 r
  JOIN custom_u_production.report_people_184 p ON p.employee_id=r.employee_id AND p.enabled AND p.lane=r.lane
  CROSS JOIN LATERAL (VALUES (r.employee_id,false),(p.reviewer_id,true)) a(person,is_reviewer)
  JOIN custom_u_production.staff_members m ON m.user_id=a.person AND m.active
  JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
       AND (u.banned_until IS NULL OR u.banned_until<=instant)
  LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
  WHERE NOT r.waived AND (target IS NULL OR a.person=target)
    AND (r.first_submitted_at IS NULL OR r.state IN ('submitted','returned'))
    AND (m.role='admin' OR (NOT a.is_reviewer AND s.active
         AND EXISTS(SELECT 1 FROM custom_u_production.staff_switch_102 WHERE id AND enabled)))
 ), alerts AS (
  SELECT c.*, CASE
    WHEN c.is_reviewer AND c.urgent AND c.state<>'acknowledged'
         AND (c.first_submitted_at IS NOT NULL OR instant<=c.due_at) THEN 'urgent'
    WHEN c.first_submitted_at IS NOT NULL THEN CASE
      WHEN c.state='submitted' AND c.is_reviewer THEN 'review'
      WHEN c.state='returned' AND NOT c.is_reviewer THEN 'returned' END
    WHEN instant>c.due_at THEN CASE WHEN c.is_reviewer THEN 'escalation' ELSE 'late' END
    WHEN c.is_reviewer THEN NULL
    WHEN c.deadline=c.today THEN 'today'
    WHEN c.deadline>c.today AND NOT EXISTS (
      SELECT 1 FROM generate_series(1,c.deadline-c.today-1) offset_day
      WHERE custom_u_production.report_workday_184(c.employee_id,c.today+offset_day)
    ) THEN 'soon'
  END AS event
  FROM candidates c
 )
 SELECT id, person, due_at, lane, event FROM alerts WHERE event IS NOT NULL
$$;
REVOKE ALL ON FUNCTION custom_u_production.report_alert_rows_184(uuid,timestamptz) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.my_report_alerts_184() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR custom_u_production.session_access_102() IS NULL THEN
  RETURN jsonb_build_object('error','ACCESS_DENIED');
 END IF;
 RETURN jsonb_build_object('user_id',actor,'enrolled',EXISTS(
   SELECT FROM custom_u_production.report_people_184 p JOIN custom_u_production.staff_members sm ON sm.user_id=actor
    WHERE p.enabled AND (p.employee_id=actor OR (p.reviewer_id=actor AND sm.role='admin'))),'pending',(
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',report_id,'due_at',due_at,'lane',lane,'event',event)
   ORDER BY event='urgent' DESC,event IN ('late','escalation','returned') DESC,due_at,report_id),'[]'::jsonb)
   FROM custom_u_production.report_alert_rows_184(actor,now())));
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_my_report_alerts_184() RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.my_report_alerts_184()
$$;
REVOKE ALL ON FUNCTION custom_u_production.my_report_alerts_184(),public.custom_u_my_report_alerts_184() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.my_report_alerts_184(),public.custom_u_my_report_alerts_184() TO authenticated;

-- Worker-only RPC using the existing signed, short-lived mail protocol. Attempt
-- authorization is single-use and rechecks assignment, schedule and submission.
CREATE OR REPLACE FUNCTION public.custom_u_report_mail_worker_184(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='15s' SET lock_timeout='4s' AS $$
DECLARE
 secret text; packet jsonb; op text; ident uuid; expiry numeric;
 instant timestamptz:=clock_timestamp();
 local_now timestamp:=instant AT TIME ZONE 'America/Nassau';
 entry custom_u_production.report_mail_184%ROWTYPE; dest text; report_lane text;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>3000
    OR jsonb_typeof(payload->'message') IS DISTINCT FROM 'string'
    OR coalesce(payload->>'signature','')!~'^[0-9a-f]{64}$' THEN
  RETURN jsonb_build_object('error','AUTH_REQUIRED');
 END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF secret IS NULL OR custom_u_production.email_hmac_109(E'reports184\n'||(payload->>'message'),secret) IS DISTINCT FROM payload->>'signature' THEN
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
    OR NOT EXISTS(SELECT 1 FROM custom_u_production.report_mail_control_184 WHERE id AND enabled)) THEN
  RETURN jsonb_build_object('ready',false);
 END IF;
 IF op='claim' THEN
  PERFORM custom_u_production.report_sync_184();
  UPDATE custom_u_production.report_mail_184 SET state='skipped',settled_at=instant
   WHERE state='claimed' AND claimed_at<instant-interval '2 minutes';
  UPDATE custom_u_production.report_mail_184 SET state='uncertain',settled_at=instant
   WHERE state='attempted' AND claimed_at<instant-interval '15 minutes';
  INSERT INTO custom_u_production.report_mail_184(id,report_id,recipient,due_at,event,claimed_at)
   SELECT ident,a.report_id,a.recipient,a.due_at,a.event,instant
   FROM custom_u_production.report_alert_rows_184(NULL,instant) a
   JOIN auth.users u ON u.id=a.recipient AND nullif(btrim(u.email),'') IS NOT NULL
   WHERE a.event IN ('soon','today','late','escalation')
    AND custom_u_production.report_workday_184(a.recipient,local_now::date)
    AND NOT EXISTS (
     SELECT 1 FROM custom_u_production.report_mail_184 q WHERE q.report_id=a.report_id
      AND q.recipient=a.recipient AND q.due_at=a.due_at AND q.event=a.event AND q.state<>'skipped'
    )
   ORDER BY a.due_at,a.report_id,a.recipient LIMIT 1 ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ready',FOUND);
 END IF;
 SELECT * INTO entry FROM custom_u_production.report_mail_184 WHERE id=ident FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF op='attempt' THEN
  IF entry.state<>'claimed' OR entry.claimed_at<instant-interval '2 minutes' THEN
   RETURN jsonb_build_object('ready',false);
  END IF;
  PERFORM 1 FROM custom_u_production.reports_184 r WHERE r.id=entry.report_id FOR SHARE;
  SELECT u.email,a.lane INTO dest,report_lane
   FROM custom_u_production.report_alert_rows_184(entry.recipient,instant) a
   JOIN auth.users u ON u.id=a.recipient
   WHERE a.report_id=entry.report_id AND a.due_at=entry.due_at AND a.event=entry.event
    AND custom_u_production.report_workday_184(a.recipient,local_now::date);
  IF nullif(btrim(dest),'') IS NULL THEN
   UPDATE custom_u_production.report_mail_184 SET state='skipped',settled_at=instant WHERE id=ident;
   RETURN jsonb_build_object('ready',false);
  END IF;
  UPDATE custom_u_production.report_mail_184 SET state='attempted' WHERE id=ident;
  RETURN jsonb_build_object('ready',true,'email',dest,'due_at',entry.due_at,'lane',report_lane,'event',entry.event);
 END IF;
 IF entry.state<>'attempted' OR coalesce(packet->>'state','') NOT IN ('accepted','rejected','uncertain') THEN
  RETURN jsonb_build_object('error','INVALID_STATE');
 END IF;
 UPDATE custom_u_production.report_mail_184 SET state=packet->>'state',
   provider_id=left(packet->>'provider_id',100),settled_at=clock_timestamp() WHERE id=ident;
 RETURN jsonb_build_object('settled',true);
END $$;
REVOKE ALL ON FUNCTION public.custom_u_report_mail_worker_184(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_report_mail_worker_184(jsonb) TO anon;
NOTIFY pgrst, 'reload schema';
