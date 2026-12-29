-- The same rubrics drive validation, quarterly review, forms and reporting PDFs.
CREATE OR REPLACE FUNCTION custom_u_production.report_definitions_184() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $sql$
SELECT $json$
{
 "weekly": {
  "fields": [
   {
    "key": "orders",
    "label": "Outstanding and completed orders",
    "hint": "Check completed, open, waiting and overdue work. For each risk, include the work order, responsible person, deadline and next action.",
    "required": true
   },
   {
    "key": "documents",
    "label": "Quotes, invoices and customers",
    "hint": "Confirm values and sent counts, including offline sends. Flag failed deliveries, open quotes, replies due and corrections.",
    "required": true
   },
   {
    "key": "payments",
    "label": "Payments and follow-ups",
    "hint": "Check collections and overdue invoices. Record your contacts, outcomes and next contact dates. Never include payment card details.",
    "required": true
   },
   {
    "key": "stock",
    "label": "Inventory and order checks",
    "hint": "Confirm stock receipts, issues, counts, variances, reorders and any orders held for discrepancies.",
    "required": true
   },
   {
    "key": "admin",
    "label": "Office and administration",
    "hint": "Confirm expense receipts, calendar changes, meeting decisions and follow-up actions, and office checks.",
    "required": true
   },
   {
    "key": "decision",
    "label": "Decisions needed",
    "hint": "State what needs approval, the deadline and the impact. Enter “None” if no decision is needed.",
    "required": true
   },
   {
    "key": "next",
    "label": "Priorities and improvements",
    "hint": "List next actions, owners and dates. Include improvements and problems still open.",
    "required": true
   }
  ],
  "measures": [
   {
    "key": "prepared",
    "label": "Quotes, invoices and orders",
    "weight": 15,
    "target": 95,
    "hint": "Accurate and ready for review within 24 hours of receiving complete details."
   },
   {
    "key": "tracking",
    "label": "Order follow-through",
    "weight": 15,
    "target": 95,
    "hint": "Track owner, deadline and next step to pickup or delivery. Flag risks before the deadline."
   },
   {
    "key": "communication",
    "label": "Customer communication",
    "weight": 10,
    "target": 95,
    "hint": "Reply or follow up by the promised time for enquiries you own."
   },
   {
    "key": "followup",
    "label": "Payment follow-up",
    "weight": 5,
    "target": 100,
    "hint": "Log due contacts, outcomes and next dates regardless of when the customer pays."
   },
   {
    "key": "expenses",
    "label": "Receipts and expenses",
    "weight": 5,
    "target": 100,
    "hint": "File receipts accurately on time and flag missing documents."
   },
   {
    "key": "inventory",
    "label": "Inventory accuracy",
    "weight": 15,
    "target": 98,
    "hint": "Compare physical and recorded counts, log movements and investigate differences."
   },
   {
    "key": "calendar",
    "label": "Calendar management",
    "weight": 5,
    "target": 100,
    "hint": "Confirm each booking or change, send reminders and flag conflicts."
   },
   {
    "key": "meetings",
    "label": "Meeting actions",
    "weight": 5,
    "target": 100,
    "hint": "Record decisions, send notes on time and follow up on actions."
   },
   {
    "key": "checks",
    "label": "Order checks",
    "weight": 10,
    "target": 100,
    "hint": "Check quantity, finish and special instructions. Hold discrepancies."
   },
   {
    "key": "office",
    "label": "Office organisation",
    "weight": 5,
    "target": 95,
    "hint": "Complete weekly checks and resolve or flag issues proactively."
   },
   {
    "key": "attendance",
    "label": "Attendance and punctuality",
    "weight": 5,
    "target": 100,
    "hint": "Check approved time records. Exclude approved leave and use adjusted start times."
   },
   {
    "key": "conduct",
    "label": "Professional conduct",
    "weight": 5,
    "target": 100,
    "hint": "Count weeks of professional communication and response to feedback. Use dated examples."
   }
  ]
 },
 "monthly": {
  "fields": [
   {
    "key": "output",
    "label": "Design and production",
    "hint": "Confirm unique job counts, assigned stages, graphic requests, actual working times and work carried forward. Note shared work by job number.",
    "required": true
   },
   {
    "key": "timing",
    "label": "Turnaround and holds",
    "hint": "Give time from a ready brief to first proof and finished artwork. Record production handoffs, missed deadlines and approved holds by job.",
    "required": true
   },
   {
    "key": "quality",
    "label": "Quality and rework",
    "hint": "Confirm mistakes, reprints, waste and costs or record none. Add individual incidents below and distinguish client changes from internal errors.",
    "required": true
   },
   {
    "key": "feedback",
    "label": "Feedback and revisions",
    "hint": "Summarise client and team comments, first-proof approvals, requested changes and your response.",
    "required": true
   },
   {
    "key": "care",
    "label": "Maintenance and risks",
    "hint": "Record machine care, downtime, faults, fixes and risks raised before work continued.",
    "required": true
   },
   {
    "key": "decision",
    "label": "Decisions needed",
    "hint": "State what needs approval, the deadline and the impact. Enter “None” if no decision is needed.",
    "required": true
   },
   {
    "key": "next",
    "label": "Priorities and improvements",
    "hint": "List next actions, owners and dates. Include improvements and problems still open.",
    "required": true
   }
  ],
  "measures": [
   {
    "key": "queue",
    "label": "Queue priority",
    "weight": 15,
    "target": 95,
    "hint": "Follow the highest ready priority then earliest deadline. Record approved changes."
   },
   {
    "key": "production",
    "label": "Production deadlines",
    "weight": 10,
    "target": 95,
    "hint": "Record assigned stages handed off on time, regardless of reviewer availability."
   },
   {
    "key": "proof",
    "label": "First proofs",
    "weight": 15,
    "target": 95,
    "hint": "From complete brief and files to usable proof. Simple within 4 working hours, moderate 1 working day, complex 2."
   },
   {
    "key": "notes",
    "label": "Job notes",
    "weight": 15,
    "target": 100,
    "hint": "Before starting or resuming, record version, dimensions, finish, instructions and due time."
   },
   {
    "key": "checks",
    "label": "Production checks",
    "weight": 15,
    "target": 100,
    "hint": "Verify first item, hidden work and special instructions before handoff."
   },
   {
    "key": "materials",
    "label": "Material use",
    "weight": 5,
    "target": 98,
    "hint": "Jobs without preventable waste or reprints. Exclude normal setup and confirmed machine faults."
   },
   {
    "key": "care",
    "label": "Equipment care",
    "weight": 5,
    "target": 100,
    "hint": "Log scheduled maintenance and report faults immediately."
   },
   {
    "key": "risks",
    "label": "Problem solving",
    "weight": 10,
    "target": 95,
    "hint": "Explain risks, checks, proposed fixes and escalation in time."
   },
   {
    "key": "attendance",
    "label": "Attendance and punctuality",
    "weight": 5,
    "target": 100,
    "hint": "Check approved time records. Exclude approved leave and use adjusted start times."
   },
   {
    "key": "conduct",
    "label": "Professional conduct",
    "weight": 5,
    "target": 100,
    "hint": "Count weeks of professional communication and response to feedback. Use dated examples."
   }
  ]
 }
}
$json$::jsonb
$sql$;
REVOKE ALL ON FUNCTION custom_u_production.report_definitions_184() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.report_valid_counts_184(rubric jsonb, counts jsonb, complete boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text; x jsonb; keys text[];
BEGIN
 SELECT array_agg(v->>'key') INTO keys FROM jsonb_array_elements(rubric->'measures') v;
 IF jsonb_typeof(counts) IS DISTINCT FROM 'object' OR counts-keys<>'{}'::jsonb
  OR (complete AND NOT counts ?& keys) THEN RETURN false; END IF;
 FOR k,x IN SELECT * FROM jsonb_each(counts) LOOP
  IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR x-ARRAY['passed','eligible']<>'{}'::jsonb
   OR jsonb_typeof(x->'passed') IS DISTINCT FROM 'number' OR jsonb_typeof(x->'eligible') IS DISTINCT FROM 'number'
   OR x->>'passed' !~ '^[0-9]{1,7}$' OR x->>'eligible' !~ '^[0-9]{1,7}$'
   OR (x->>'passed')::integer>(x->>'eligible')::integer OR (x->>'eligible')::integer>1000000 THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;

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
 who:=r.employee_id; form:=defs->r.lane;
 IF op='get' THEN
  fresh:=custom_u_production.report_metrics_184(who,r.lane,r.starts,r.ends);
  IF r.metrics IS NULL THEN r.metrics:=fresh;
  ELSE
   SELECT coalesce(jsonb_agg(g),'[]') INTO visible FROM jsonb_array_elements(r.metrics->'groups') g
      WHERE EXISTS(SELECT FROM jsonb_array_elements(fresh->'groups') f WHERE f->>'title'=g->>'title');
   r.metrics:=jsonb_build_object('groups',visible);
  END IF;
  RETURN jsonb_build_object('today',today,'now',stamp,'people',persons,'definitions',defs,'report',to_jsonb(r),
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
  IF today<r.starts OR (op='submit' AND today<=r.ends) THEN RETURN jsonb_build_object('error','PERIOD_OPEN'); END IF;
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
CREATE OR REPLACE FUNCTION public.custom_u_reports_184(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.reports_rpc_184(payload)
$$;
REVOKE ALL ON FUNCTION custom_u_production.report_valid_counts_184(jsonb,jsonb,boolean),
 custom_u_production.reports_rpc_184(jsonb),public.custom_u_reports_184(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.reports_rpc_184(jsonb),public.custom_u_reports_184(jsonb) TO authenticated;
