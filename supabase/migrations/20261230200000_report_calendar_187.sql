-- Lane selects an employee's role form, activity permissions and queue role.
-- Cadence is independent: a weekly reporter can also file a monthly report.
-- Enrolment dates are managed privately, outside this migration.
SELECT pg_advisory_xact_lock(184,184);
ALTER TABLE custom_u_production.report_people_184
 ADD COLUMN IF NOT EXISTS monthly_from date
 CHECK (monthly_from IS NULL OR (lane='weekly' AND extract(day FROM monthly_from)=1));
ALTER TABLE custom_u_production.reports_184
 ADD COLUMN IF NOT EXISTS cadence text CHECK(cadence IN ('weekly','monthly')),
 ADD COLUMN IF NOT EXISTS submit_from date;
UPDATE custom_u_production.reports_184
 SET cadence=lane,submit_from=ends+1 WHERE cadence IS NULL;
ALTER TABLE custom_u_production.reports_184
 ALTER COLUMN cadence SET NOT NULL, ALTER COLUMN submit_from SET NOT NULL;
-- A month can begin on Monday. Preserve IDs, versions, history, and mail receipts.
CREATE UNIQUE INDEX IF NOT EXISTS reports_period_187
 ON custom_u_production.reports_184(employee_id,cadence,starts);
ALTER TABLE custom_u_production.reports_184
 DROP CONSTRAINT IF EXISTS reports_184_employee_id_starts_key;

CREATE OR REPLACE FUNCTION custom_u_production.report_month_end_187(who uuid,period_end date)
RETURNS date LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE d date:=period_end; first_day date:=date_trunc('month',period_end::timestamp)::date;
BEGIN
 WHILE d>=first_day LOOP
  IF custom_u_production.report_workday_184(who,d) THEN RETURN d; END IF;
  d:=d-1;
 END LOOP;
 -- No working day in the month (e.g. extended approved leave).
 RETURN custom_u_production.report_next_184(who,period_end,1);
END $$;
REVOKE ALL ON FUNCTION custom_u_production.report_month_end_187(uuid,date) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.report_sync_184() RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 today date:=(now() AT TIME ZONE 'America/Nassau')::date;
 p record; r custom_u_production.reports_184%ROWTYPE;
 s date; e date; d date; old_day date; opens date; t time;
 deadline timestamptz; cutoff timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(184,184);
 FOR p IN
  SELECT a.employee_id,a.lane,f.frequency,f.first_day
  FROM custom_u_production.report_people_184 a
  JOIN custom_u_production.staff_members m ON m.user_id=a.employee_id AND m.active
  JOIN custom_u_production.staff_access_102 sa ON sa.user_id=a.employee_id AND sa.active
  CROSS JOIN LATERAL (VALUES(a.lane,a.first_period),('monthly',a.monthly_from)) f(frequency,first_day)
  WHERE a.enabled AND f.first_day IS NOT NULL
 LOOP
  t:=CASE WHEN p.frequency='weekly' THEN time '10:00' ELSE time '17:00' END;
  -- Fill gaps even when an upcoming report was already generated. Filter
  -- before insertion so repeat syncs do not touch existing versions.
  FOR s IN
   SELECT g.day::date FROM generate_series(p.first_day::timestamp,(today+7)::timestamp,
     CASE WHEN p.frequency='weekly' THEN interval '7 days' ELSE interval '1 month' END) AS g(day)
   WHERE NOT EXISTS(SELECT FROM custom_u_production.reports_184 a
     WHERE a.employee_id=p.employee_id AND a.cadence=p.frequency AND a.starts=g.day::date)
  LOOP
   IF p.frequency='weekly' THEN
    e:=s+6; opens:=e+1; d:=custom_u_production.report_next_184(p.employee_id,e,1);
   ELSE
    e:=(s+interval '1 month')::date-1;
    d:=custom_u_production.report_month_end_187(p.employee_id,e); opens:=d;
   END IF;
   INSERT INTO custom_u_production.reports_184(employee_id,lane,cadence,starts,ends,submit_from,due_at,half_until)
    VALUES(p.employee_id,p.lane,p.frequency,s,e,opens,(d+t) AT TIME ZONE 'America/Nassau',
     (custom_u_production.report_next_184(p.employee_id,d,1)+t) AT TIME ZONE 'America/Nassau')
    ON CONFLICT(employee_id,cadence,starts) DO NOTHING;
  END LOOP;
  FOR r IN SELECT * FROM custom_u_production.reports_184
   WHERE employee_id=p.employee_id AND cadence=p.frequency AND lane=p.lane
     AND first_submitted_at IS NULL AND NOT waived AND half_until>=now()-interval '2 days'
   FOR UPDATE LOOP
   old_day:=(r.due_at AT TIME ZONE 'America/Nassau')::date;
   IF r.cadence='weekly' THEN
    opens:=r.ends+1;
    d:=greatest(old_day,custom_u_production.report_next_184(p.employee_id,r.ends,1));
   ELSE
    d:=custom_u_production.report_month_end_187(p.employee_id,r.ends);
    -- Never make a person retroactively late if tomorrow is closed today.
    -- A last-minute closure moves the deadline to the next available day.
    IF d<today AND old_day>=today THEN
     d:=custom_u_production.report_next_184(p.employee_id,old_day-1,1);
    END IF;
    opens:=CASE WHEN r.submit_from<=today THEN least(r.submit_from,d) ELSE d END;
   END IF;
   IF r.extension IS NOT NULL THEN
    d:=greatest(old_day,d,custom_u_production.report_next_184(p.employee_id,r.extension-1,1));
   END IF;
   deadline:=(d+t) AT TIME ZONE 'America/Nassau';
   IF r.due_at<now() AND deadline<r.due_at THEN
    d:=old_day;deadline:=r.due_at;
   END IF;
   cutoff:=(custom_u_production.report_next_184(p.employee_id,d,1)+t) AT TIME ZONE 'America/Nassau';
   IF deadline>=r.due_at THEN cutoff:=greatest(cutoff,r.half_until); END IF;
   IF (deadline,cutoff,opens) IS DISTINCT FROM (r.due_at,r.half_until,r.submit_from) THEN
    UPDATE custom_u_production.reports_184 SET due_at=deadline,half_until=cutoff,submit_from=opens,
      version=version+1,updated_at=now() WHERE id=r.id RETURNING * INTO r;
    INSERT INTO custom_u_production.report_history_184(report_id,action,snapshot) VALUES(r.id,'calendar',to_jsonb(r));
   END IF;
  END LOOP;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION custom_u_production.report_sync_184() FROM PUBLIC,anon,authenticated;
