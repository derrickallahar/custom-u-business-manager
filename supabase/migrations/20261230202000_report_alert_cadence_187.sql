-- CREATE OR REPLACE preserves the existing alert function grants.
-- The form lane still controls who owns a report. The notice contract's lane
-- identifies its frequency, including monthly reports using the weekly form.
-- Private input to both the scheduled worker and the authenticated notice.
-- The latter returns no name, address, comments, amounts or KPI scores.
CREATE OR REPLACE FUNCTION custom_u_production.report_alert_rows_184(target uuid, instant timestamptz)
RETURNS TABLE (report_id uuid, recipient uuid, due_at timestamptz, lane text, event text)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH candidates AS (
  SELECT r.id, r.employee_id, r.due_at, r.cadence AS lane, r.state, r.urgent, r.first_submitted_at,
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
   -- Up to three links appear in the workspace. Keep today's deadlines visible.
   ORDER BY event='urgent' DESC,event='today' DESC,event IN ('late','escalation','returned') DESC,due_at,report_id),'[]'::jsonb)
   FROM custom_u_production.report_alert_rows_184(actor,now())));
END $$;
