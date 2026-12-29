-- Private recurring staff reports. The production enrolment is deliberately
-- separate from this migration. No employee names, accounts or HR data here.
CREATE TABLE IF NOT EXISTS custom_u_production.report_people_184 (
 employee_id uuid PRIMARY KEY REFERENCES custom_u_production.staff_members(user_id),
 reviewer_id uuid NOT NULL REFERENCES custom_u_production.staff_members(user_id),
 lane text NOT NULL CHECK(lane IN ('weekly','monthly')),
 first_period date NOT NULL, enabled boolean NOT NULL DEFAULT false,
 CHECK(reviewer_id<>employee_id),
 CHECK((lane='weekly' AND extract(isodow FROM first_period)=1) OR
       (lane='monthly' AND extract(day FROM first_period)=1))
);
CREATE TABLE IF NOT EXISTS custom_u_production.report_closures_184 (
 day date PRIMARY KEY, note text NOT NULL
);
CREATE TABLE IF NOT EXISTS custom_u_production.reports_184 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 employee_id uuid NOT NULL REFERENCES custom_u_production.report_people_184(employee_id),
 lane text NOT NULL CHECK(lane IN ('weekly','monthly')),
 starts date NOT NULL, ends date NOT NULL, due_at timestamptz NOT NULL,
 half_until timestamptz NOT NULL, extension date, first_submitted_at timestamptz,
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','returned','acknowledged')),
 waived boolean NOT NULL DEFAULT false, version int NOT NULL DEFAULT 1,
 fields jsonb NOT NULL DEFAULT '{}', evidence jsonb NOT NULL DEFAULT '{}',
 entries jsonb NOT NULL DEFAULT '[]', metrics jsonb, urgent boolean NOT NULL DEFAULT false,
 note text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends>=starts AND half_until>due_at), UNIQUE(employee_id,starts)
);
CREATE TABLE IF NOT EXISTS custom_u_production.report_history_184 (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,report_id uuid REFERENCES custom_u_production.reports_184(id),
 actor_id uuid,action text NOT NULL,at timestamptz NOT NULL DEFAULT now(),note text NOT NULL DEFAULT '',
 snapshot jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS report_history_target_184 ON custom_u_production.report_history_184(report_id,id);
ALTER TABLE custom_u_production.report_people_184 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.report_closures_184 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.reports_184 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.report_history_184 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.report_people_184,custom_u_production.report_closures_184,
 custom_u_production.reports_184,custom_u_production.report_history_184 FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.report_workday_184(who uuid,d date)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT extract(isodow FROM d)<=5 AND
 NOT EXISTS(SELECT FROM custom_u_production.report_closures_184 WHERE day=d) AND
 NOT EXISTS(SELECT FROM custom_u_production.pickup_closures_161 WHERE closed_date=d) AND
 NOT EXISTS(SELECT FROM custom_u_production.hr_records_115 h WHERE h.employee_id=who AND h.kind='leave'
   AND h.data->>'status'='approved' AND d::text BETWEEN h.data->>'start_date' AND h.data->>'end_date')
$$;
CREATE OR REPLACE FUNCTION custom_u_production.report_next_184(who uuid,after_day date,n integer)
RETURNS date LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE d date:=after_day;
BEGIN
 FOR i IN 1..1100 LOOP
  d:=d+1;
  IF custom_u_production.report_workday_184(who,d) THEN
   n:=n-1;
   IF n=0 THEN RETURN d; END IF;
  END IF;
 END LOOP;
 RAISE EXCEPTION 'NO_REPORT_WORKDAY';
END $$;

-- Generate the current and next periods independent of employee sign-in. The
-- worker and interactive reads share the same idempotent calendar function.
CREATE OR REPLACE FUNCTION custom_u_production.report_sync_184() RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE today date:=(now() AT TIME ZONE 'America/Nassau')::date;
 p record; r custom_u_production.reports_184%ROWTYPE; s date; e date; d date;
 t time; deadline timestamptz; cutoff timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(184,184);
 FOR p IN SELECT a.* FROM custom_u_production.report_people_184 a
    JOIN custom_u_production.staff_members m ON m.user_id=a.employee_id AND m.active
    JOIN custom_u_production.staff_access_102 sa ON sa.user_id=a.employee_id AND sa.active
    WHERE a.enabled LOOP
  t:=CASE WHEN p.lane='weekly' THEN time '10:00' ELSE time '12:00' END;
  SELECT max(ends)+1 INTO s FROM custom_u_production.reports_184 WHERE employee_id=p.employee_id;
  s:=coalesce(s,p.first_period);
  WHILE s<=today+7 LOOP
   e:=CASE WHEN p.lane='weekly' THEN s+6 ELSE (s+interval '1 month')::date-1 END;
   d:=custom_u_production.report_next_184(p.employee_id,e,CASE WHEN p.lane='weekly' THEN 1 ELSE 2 END);
   INSERT INTO custom_u_production.reports_184(employee_id,lane,starts,ends,due_at,half_until)
    VALUES(p.employee_id,p.lane,s,e,(d+t) AT TIME ZONE 'America/Nassau',
     (custom_u_production.report_next_184(p.employee_id,d,1)+t) AT TIME ZONE 'America/Nassau')
    ON CONFLICT(employee_id,starts) DO NOTHING;
   s:=e+1;
  END LOOP;
  FOR r IN SELECT * FROM custom_u_production.reports_184 WHERE employee_id=p.employee_id
   AND first_submitted_at IS NULL AND NOT waived AND half_until>=now()-interval '2 days' FOR UPDATE LOOP
   d:=custom_u_production.report_next_184(p.employee_id,r.ends,CASE WHEN r.lane='weekly' THEN 1 ELSE 2 END);
   IF r.extension IS NOT NULL THEN d:=greatest(d,custom_u_production.report_next_184(p.employee_id,r.extension-1,1)); END IF;
   deadline:=(d+t) AT TIME ZONE 'America/Nassau';
   -- Never shorten a previously offered deadline when a leave entry changes.
   IF deadline<r.due_at THEN d:=(r.due_at AT TIME ZONE 'America/Nassau')::date; deadline:=r.due_at; END IF;
   cutoff:=greatest(r.half_until,(custom_u_production.report_next_184(p.employee_id,d,1)+t) AT TIME ZONE 'America/Nassau');
   IF (deadline,cutoff) IS DISTINCT FROM (r.due_at,r.half_until) THEN
    UPDATE custom_u_production.reports_184 SET due_at=deadline,half_until=cutoff,version=version+1,updated_at=now()
      WHERE id=r.id RETURNING * INTO r;
    INSERT INTO custom_u_production.report_history_184(report_id,action,snapshot)
     VALUES(r.id,'calendar',to_jsonb(r));
   END IF;
  END LOOP;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION custom_u_production.report_workday_184(uuid,date),
 custom_u_production.report_next_184(uuid,date,integer),custom_u_production.report_sync_184() FROM PUBLIC,anon,authenticated;
