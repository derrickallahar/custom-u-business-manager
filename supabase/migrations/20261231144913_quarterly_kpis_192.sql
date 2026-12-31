-- Effective by period start. Do not change an existing December report, its
-- history, or any previously signed evidence. The lane, not cadence, picks the job.
CREATE OR REPLACE FUNCTION custom_u_production.report_definitions_192()
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $rubric$
 WITH original AS (SELECT custom_u_production.report_definitions_184() AS defs),
 adjusted AS (
    SELECT jsonb_agg(jsonb_set(m,'{weight}',to_jsonb(round((m->>'weight')::numeric * 0.85,2)))
                     ORDER BY n) AS measures
    FROM original, jsonb_array_elements(defs#>'{weekly,measures}') WITH ORDINALITY AS rows(m,n)
 ), fields AS (
    SELECT jsonb_agg(f ORDER BY n) AS questions FROM (
       SELECT f,n*2 AS n FROM original,
         jsonb_array_elements(defs#>'{weekly,fields}') WITH ORDINALITY AS rows(f,n)
       UNION ALL
       SELECT jsonb_build_object('key','financial_checks','label','Cash, card terminals and weekly reconciliation',
           'hint','List close dates and references, variances, who was notified and the next action. Confirm any days or weeks with no assigned close. Keep card, bank and customer details out of this report.',
           'required',true),7
    ) q
 )
 SELECT jsonb_set(jsonb_set(defs,'{weekly,fields}',fields.questions),'{weekly,measures}',
   adjusted.measures || $controls$[
    {"key":"cash_balance","label":"Daily cash balance","weight":5,"target":100,
     "hint":"Count each assigned closing day. Count a success when you balance counted cash against the float, receipts, refunds and payouts that day. Log and report any difference."},
    {"key":"terminal_settlement","label":"Daily card terminal settlement","weight":5,"target":100,
     "hint":"Count one day when settlement was required. All terminals due must be settled that day, checked against card receipts and supported by settlement slips. Flag mismatches."},
    {"key":"weekly_reconciliation","label":"Weekly invoice and expense reconciliation","weight":5,"target":100,
     "hint":"Count each weekly close due in this period once. Reconcile invoices to receipts and outstanding balances, and expenses to receipts and payment records by the weekly deadline. Report discrepancies."}
   ]$controls$::jsonb)
 FROM original, adjusted, fields
$rubric$;
REVOKE ALL ON FUNCTION custom_u_production.report_definitions_192() FROM PUBLIC,anon,authenticated;

-- Apply the same maximums to staff submissions, saved drafts and reviewer changes.
-- A multi-terminal day is a single case. Weekly closes belong to their due period.
CREATE OR REPLACE FUNCTION custom_u_production.report_closes_valid_192(
 counts jsonb, starts date, ends date, cadence text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $bounds$
 SELECT coalesce((counts#>>'{cash_balance,eligible}')::integer,0)<=ends-starts+1
    AND coalesce((counts#>>'{terminal_settlement,eligible}')::integer,0)<=ends-starts+1
    AND coalesce((counts#>>'{weekly_reconciliation,eligible}')::integer,0)
       <=CASE WHEN cadence='weekly' THEN 1 ELSE 5 END
$bounds$;
REVOKE ALL ON FUNCTION custom_u_production.report_closes_valid_192(jsonb,date,date,text) FROM PUBLIC,anon,authenticated;

-- Called only inside the report RPC, after it derives the permitted team.
-- Expose deadlines and the first successful completion, never test answers.
CREATE OR REPLACE FUNCTION custom_u_production.report_training_192(team uuid[],today_local date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $training$
 WITH people AS (
  SELECT r.employee_id, m.role,
    greatest(date '2027-01-01', least(r.first_period,r.monthly_from),
             (u.created_at AT TIME ZONE 'America/Nassau')::date) AS first_day
  FROM custom_u_production.report_people_184 r
  JOIN custom_u_production.staff_members m ON m.user_id=r.employee_id AND m.active
  JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL
   AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
  LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
  WHERE r.enabled AND r.employee_id=ANY(team)
   AND (m.role='admin' OR (s.active AND EXISTS (
      SELECT FROM custom_u_production.staff_switch_102 WHERE id AND enabled)))
 ), changes AS (
  -- Every assignment replaces the full recipient list. The next change
  -- closes its window, including when the manager archives a course.
  SELECT h.course_id,h.action,h.details#>'{course,assigned_all}'='true'::jsonb AS assigned_all,
    h.details#>>'{course,due_date}' AS due_date,h.details->'assignments' AS recipients,
    (h.happened_at AT TIME ZONE 'America/Nassau')::date AS assigned_on,
    lead((h.happened_at AT TIME ZONE 'America/Nassau')::date)
      OVER (PARTITION BY h.course_id ORDER BY h.happened_at,h.id) AS replaced_on
  FROM custom_u_production.training_audit_127 h
  WHERE h.action IN ('assign','archive')
 ), required AS (
  -- The live tables also cover published assignments without an audit trail.
  SELECT e.employee_id,c.id AS course_id,
     CASE WHEN c.assigned_all THEN c.due_date ELSE a.due_date END AS due_date,
     greatest(e.first_day,h.assigned_on,(c.published_at AT TIME ZONE 'America/Nassau')::date,
       CASE WHEN NOT c.assigned_all THEN (a.assigned_at AT TIME ZONE 'America/Nassau')::date END) AS since,
     NULL::date AS replaced_on
  FROM people e
  JOIN custom_u_production.training_courses_127 c ON c.status='published'
  LEFT JOIN custom_u_production.training_assignments_127 a ON a.course_id=c.id AND a.employee_id=e.employee_id
  LEFT JOIN changes h ON h.course_id=c.id AND h.replaced_on IS NULL AND h.action='assign'
  WHERE (c.assigned_all AND e.role<>'admin') OR a.employee_id IS NOT NULL
  UNION ALL
  -- Keep a deadline that already elapsed before a subsequent assignment
  -- change. A same-day extension or withdrawal replaces the previous due date.
  SELECT e.employee_id,h.course_id,
    CASE WHEN h.assigned_all THEN h.due_date::date ELSE a.due_date END,
    greatest(e.first_day,h.assigned_on),h.replaced_on
  FROM changes h CROSS JOIN people e
  LEFT JOIN LATERAL jsonb_to_recordset(h.recipients) AS a(employee_id uuid,due_date date)
    ON a.employee_id=e.employee_id
  WHERE h.action='assign' AND h.replaced_on IS NOT NULL
    AND ((h.assigned_all AND e.role<>'admin') OR a.employee_id IS NOT NULL)
 ), modules AS (
  -- Progress is unique per person and course. Never count a retake or
  -- reassignment twice. Keep undated current assignments visible but unscored.
  SELECT employee_id,course_id,min(due_date) AS due_date FROM required
  WHERE (due_date IS NULL AND replaced_on IS NULL) OR
    (due_date>=since AND (replaced_on IS NULL OR (due_date<replaced_on AND due_date<today_local)))
  GROUP BY employee_id,course_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('employee_id',x.employee_id,
   'title',c.data->>'title','due_date',x.due_date,'completed_at',p.completed_at)
   ORDER BY x.employee_id,x.due_date,c.id),'[]'::jsonb)
 FROM modules x JOIN custom_u_production.training_courses_127 c ON c.id=x.course_id
 LEFT JOIN custom_u_production.training_progress_127 p ON p.course_id=x.course_id AND p.employee_id=x.employee_id
$training$;
REVOKE ALL ON FUNCTION custom_u_production.report_training_192(uuid[],date) FROM PUBLIC,anon,authenticated;

-- Both draft and submission dates come from the stored calendar. Keep the
-- original access, complete evidence, freeze, extension and history checks.
CREATE OR REPLACE FUNCTION custom_u_production.reports_rpc_184(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET statement_timeout='15s' SET lock_timeout='5s' AS $$
DECLARE
 u uuid:=auth.uid(); stamp timestamptz:=now(); today date:=(stamp AT TIME ZONE 'America/Nassau')::date;
 me jsonb; mgr boolean; who uuid; ident uuid; op text:=p->>'op'; note_in text:=btrim(coalesce(p->>'note',''));
 r custom_u_production.reports_184%ROWTYPE; defs jsonb:=custom_u_production.report_definitions_184(); form jsonb;
 persons jsonb; team uuid[]; k text; x jsonb; keys text[]; chosen date; t time; fresh jsonb; visible jsonb;
BEGIN
 IF u IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 mgr:=coalesce(me->>'role'='admin',false) AND EXISTS(SELECT FROM custom_u_production.report_people_184 a WHERE a.enabled AND a.reviewer_id=u);
 SELECT array_agg(a.employee_id),jsonb_agg(jsonb_build_object('employee_id',a.employee_id,'lane',a.lane,
   'label',coalesce(nullif((SELECT t1.data->>'full_name' FROM custom_u_production.team_records_116 t1 WHERE t1.kind='profile' AND t1.employee_id=a.employee_id LIMIT 1),''),initcap(a.lane)||' reporter')) ORDER BY a.lane DESC)
  INTO team,persons FROM custom_u_production.report_people_184 a
  WHERE a.enabled AND ((mgr AND a.reviewer_id=u) OR (NOT mgr AND a.employee_id=u));
 IF team IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>220000 OR op IS NULL
   OR op NOT IN ('list','get','save','submit','acknowledge','return','extend','waive','restore','close_day','open_day')
   OR (p ? 'note' AND jsonb_typeof(p->'note')<>'string') OR length(note_in)>1000
   THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 IF op IN ('close_day','open_day','waive','extend','restore','return') AND length(note_in)<3
   THEN RETURN jsonb_build_object('error','REASON_REQUIRED'); END IF;
 IF op IN ('close_day','open_day') THEN
  IF NOT mgr OR p-ARRAY['op','day','note']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  chosen:=(p->>'day')::date;
  IF chosen IS NULL OR chosen::text<>p->>'day' OR chosen NOT BETWEEN today AND today+730
   THEN RETURN jsonb_build_object('error','INVALID_DATE'); END IF;
  PERFORM pg_advisory_xact_lock(184,184);
  IF op='close_day' THEN
   INSERT INTO custom_u_production.report_closures_184(day,note) VALUES(chosen,note_in) ON CONFLICT(day) DO UPDATE SET note=excluded.note;
  ELSE DELETE FROM custom_u_production.report_closures_184 WHERE day=chosen;
  END IF;
  INSERT INTO custom_u_production.report_history_184(actor_id,action,note,snapshot) VALUES(u,op,note_in,p);
  PERFORM custom_u_production.report_sync_184();
  RETURN jsonb_build_object('ok',true);
 END IF;
 PERFORM custom_u_production.report_sync_184();
 IF op='list' THEN
  RETURN jsonb_build_object('today',today,'now',stamp,'manager',mgr,'people',persons,'definitions',defs,
   'training',custom_u_production.report_training_192(team,today),
   'definitions_192',custom_u_production.report_definitions_192(),
   'closures',CASE WHEN mgr THEN (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.day),'[]') FROM custom_u_production.report_closures_184 c WHERE c.day>=today) ELSE '[]'::jsonb END,
   'reports',(SELECT coalesce(jsonb_agg((to_jsonb(a)-ARRAY['fields','metrics','entries','note'])||jsonb_build_object(
     'decision',coalesce(a.fields->>'decision',''),
     'loss_cents',coalesce((SELECT sum((nullif(j->>'cost','')::numeric*100)::bigint) FROM jsonb_array_elements(a.entries) j),0),
     'errors',(SELECT count(*) FROM jsonb_array_elements(a.entries) j WHERE j->>'category' IN ('Mistake','Reprint')),
     'reprints',(SELECT count(*) FROM jsonb_array_elements(a.entries) j WHERE j->>'category'='Reprint'),
     'causes',(SELECT coalesce(jsonb_agg(jsonb_build_object('category',j->>'category','cause',left(j->>'cause',120))),'[]') FROM jsonb_array_elements(a.entries) j WHERE j->>'category' IN ('Mistake','Reprint','Equipment')))
     ORDER BY a.starts DESC,a.lane),'[]') FROM custom_u_production.reports_184 a WHERE a.employee_id=ANY(team)));
 END IF;
 ident:=(p->>'id')::uuid;
 SELECT * INTO r FROM custom_u_production.reports_184 a WHERE a.id=ident AND a.employee_id=ANY(team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 who:=r.employee_id;
 IF r.starts>=date '2027-01-01' THEN defs:=custom_u_production.report_definitions_192(); END IF;
 form:=defs->r.lane;
 IF op='get' THEN
  fresh:=custom_u_production.report_metrics_184(who,r.lane,r.starts,r.ends);
  IF r.metrics IS NULL THEN r.metrics:=fresh;
  ELSE
   SELECT coalesce(jsonb_agg(g),'[]') INTO visible FROM jsonb_array_elements(r.metrics->'groups') g
      WHERE EXISTS(SELECT FROM jsonb_array_elements(fresh->'groups') f WHERE f->>'title'=g->>'title');
   r.metrics:=jsonb_build_object('groups',visible);
  END IF;
  RETURN jsonb_build_object('today',today,'now',stamp,'people',persons,'definitions',defs,'report',to_jsonb(r),
    'training',CASE WHEN r.starts>=date '2027-01-01' THEN (
       SELECT coalesce(jsonb_agg(v),'[]'::jsonb)
       FROM jsonb_array_elements(custom_u_production.report_training_192(ARRAY[who],today)) v
       WHERE (v->>'due_date')::date BETWEEN r.starts AND r.ends
    ) ELSE '[]'::jsonb END,
    'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('at',h.at,'action',h.action,'note',h.note,'version',h.snapshot->'version',
      'actor',CASE WHEN h.actor_id IS NULL THEN 'Calendar' WHEN h.actor_id=who THEN 'Employee' ELSE 'Reviewer' END) ORDER BY h.id DESC),'[]')
      FROM custom_u_production.report_history_184 h WHERE h.report_id=ident));
 END IF;
 IF jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR p->>'version'<>r.version::text THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
 IF (mgr AND op IN ('save','submit')) OR (NOT mgr AND op NOT IN ('save','submit'))
   THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF r.waived AND op<>'restore' THEN RETURN jsonb_build_object('error','INVALID_TRANSITION'); END IF;
 IF op IN ('save','submit') THEN
  IF r.state NOT IN ('draft','returned') THEN RETURN jsonb_build_object('error','INVALID_TRANSITION'); END IF;
  IF today<r.starts OR (op='submit' AND today<r.submit_from) THEN RETURN jsonb_build_object('error','PERIOD_OPEN'); END IF;
  SELECT array_agg(v->>'key') INTO keys FROM jsonb_array_elements(form->'fields') v;
  IF p-ARRAY['op','id','version','fields','entries','evidence','urgent']<>'{}'::jsonb
    OR jsonb_typeof(p->'fields') IS DISTINCT FROM 'object' OR (p->'fields')-keys<>'{}'::jsonb
    OR jsonb_typeof(p->'entries') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'entries')>40
    OR jsonb_typeof(p->'urgent') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  FOREACH k IN ARRAY keys LOOP
   x:=p->'fields'->k;
   IF x IS NOT NULL AND (jsonb_typeof(x)<>'string' OR length(x#>>'{}')>1500) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   IF op='submit' AND coalesce(x#>>'{}','') !~ '[^[:space:]]' THEN RETURN jsonb_build_object('error','REPORT_INCOMPLETE'); END IF;
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(p->'entries') LOOP
   IF jsonb_typeof(x)<>'object' OR x-ARRAY['reference','category','cause','action','cost']<>'{}'::jsonb
     OR coalesce(x->>'category','') NOT IN ('Mistake','Reprint','Equipment','Client change','Feedback','Delay','Other')
     OR length(x->>'reference')>100 OR length(x->>'cause')>400 OR length(x->>'action')>400
     OR (x ? 'cost' AND (jsonb_typeof(x->'cost')<>'string' OR (x->>'cost'<>'' AND x->>'cost'!~'^[0-9]{1,8}(\.[0-9]{1,2})?$')))
     THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   FOREACH k IN ARRAY ARRAY['reference','cause','action'] LOOP
    IF jsonb_typeof(x->k) IS DISTINCT FROM 'string' OR (op='submit' AND x->>k !~ '[^[:space:]]')
     THEN RETURN jsonb_build_object('error','REPORT_INCOMPLETE'); END IF;
   END LOOP;
  END LOOP;
  IF NOT custom_u_production.report_valid_counts_184(form,p->'evidence',op='submit') THEN RETURN jsonb_build_object('error','INVALID_EVIDENCE'); END IF;
  IF NOT custom_u_production.report_closes_valid_192(p->'evidence',r.starts,r.ends,r.cadence)
   THEN RETURN jsonb_build_object('error','INVALID_CLOSE_COUNTS'); END IF;
  r.fields:=p->'fields';r.evidence:=p->'evidence';r.entries:=p->'entries';r.urgent:=(p->>'urgent')::boolean;
  IF op='submit' THEN
   r.state:='submitted';r.first_submitted_at:=coalesce(r.first_submitted_at,stamp);
   IF r.metrics IS NULL THEN r.metrics:=custom_u_production.report_metrics_184(who,r.lane,r.starts,r.ends); END IF;
  END IF;
 ELSE
  IF p-ARRAY['op','id','version','note','evidence','date']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF op IN ('acknowledge','return') THEN
   IF r.state<>'submitted' THEN RETURN jsonb_build_object('error','INVALID_TRANSITION'); END IF;
   IF op='acknowledge' THEN
    IF NOT custom_u_production.report_valid_counts_184(form,p->'evidence',true) THEN RETURN jsonb_build_object('error','INVALID_EVIDENCE'); END IF;
    IF NOT custom_u_production.report_closes_valid_192(p->'evidence',r.starts,r.ends,r.cadence)
     THEN RETURN jsonb_build_object('error','INVALID_CLOSE_COUNTS'); END IF;
    IF p->'evidence'<>r.evidence AND length(note_in)<3 THEN RETURN jsonb_build_object('error','REASON_REQUIRED'); END IF;
    r.evidence:=p->'evidence';r.state:='acknowledged';
   ELSE r.state:='returned'; END IF;
  ELSIF op='waive' THEN r.waived:=true;
  ELSIF op='restore' AND r.waived THEN r.waived:=false;
  ELSIF op='extend' THEN
   chosen:=(p->>'date')::date;
   IF chosen IS NULL OR chosen::text<>p->>'date' OR chosen<=(r.due_at AT TIME ZONE 'America/Nassau')::date
     OR chosen>greatest(today,r.ends)+730 OR NOT custom_u_production.report_workday_184(who,chosen) THEN RETURN jsonb_build_object('error','INVALID_DATE'); END IF;
   r.extension:=chosen;t:=(r.due_at AT TIME ZONE 'America/Nassau')::time;
   r.due_at:=(chosen+t) AT TIME ZONE 'America/Nassau';
   r.half_until:=(custom_u_production.report_next_184(who,chosen,1)+t) AT TIME ZONE 'America/Nassau';
  ELSE RETURN jsonb_build_object('error','INVALID_TRANSITION'); END IF;
  r.note:=note_in;
 END IF;
 UPDATE custom_u_production.reports_184 SET fields=r.fields,evidence=r.evidence,entries=r.entries,metrics=r.metrics,
   urgent=r.urgent,version=r.version+1,state=r.state,note=r.note,updated_at=stamp,first_submitted_at=r.first_submitted_at,
   due_at=r.due_at,half_until=r.half_until,extension=r.extension,waived=r.waived WHERE id=ident RETURNING * INTO r;
 INSERT INTO custom_u_production.report_history_184(report_id,actor_id,action,note,snapshot)
   VALUES(ident,u,op,note_in,to_jsonb(r));
 RETURN jsonb_build_object('ok',true);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');
END $$;
REVOKE ALL ON FUNCTION custom_u_production.reports_rpc_184(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.reports_rpc_184(jsonb) TO authenticated;
