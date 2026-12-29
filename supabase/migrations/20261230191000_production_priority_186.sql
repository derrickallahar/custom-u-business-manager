-- Reporting schedules are already assigned privately. Keep one source of role membership.
CREATE OR REPLACE VIEW custom_u_production.queue_roles_186 WITH (security_invoker=true) AS
 SELECT employee_id AS user_id, t.is_test,
    CASE lane WHEN 'monthly' THEN 'production' ELSE 'assistant' END AS role
 FROM custom_u_production.report_people_184 CROSS JOIN (VALUES(false),(true)) t(is_test)
 WHERE enabled AND lane IN ('monthly','weekly');
REVOKE ALL ON custom_u_production.queue_roles_186 FROM PUBLIC,anon,authenticated;

-- Queue enrollment is explicit. No existing job is enrolled or scored by this migration.
-- The queue is a scheduling and inspection layer. Only Jobs can release or hand over work.
CREATE TABLE IF NOT EXISTS custom_u_production.priority_queue_184 (
 job_id uuid PRIMARY KEY REFERENCES custom_u_production.jobs_103(id),
 is_test boolean NOT NULL, version integer NOT NULL CHECK (version>0),
 priority integer NOT NULL CHECK (priority BETWEEN 1 AND 9999),
 owner_id uuid NOT NULL, assistant_id uuid NOT NULL, cover_id uuid,
 complexity text NOT NULL CHECK(complexity IN ('none','simple','moderate','complex')),
 state text NOT NULL CHECK(state IN ('ready','active','blocked','checking','done')),
 ready_at timestamptz NOT NULL, due_at timestamptz NOT NULL, started_at timestamptz,
 proof_at timestamptz, handoff_at timestamptz, first_handoff_at timestamptz,
 instructions text NOT NULL, notes text, hold_reason text, checks jsonb NOT NULL DEFAULT '{}',
 CHECK (owner_id<>assistant_id AND (cover_id IS NULL OR cover_id NOT IN (owner_id,assistant_id)))
);
CREATE INDEX IF NOT EXISTS queue_order_184 ON custom_u_production.priority_queue_184
 (is_test,owner_id,priority,due_at,job_id) WHERE state='ready';
CREATE TABLE IF NOT EXISTS custom_u_production.queue_history_184 (
 job_id uuid NOT NULL REFERENCES custom_u_production.priority_queue_184(job_id),
 version integer NOT NULL, actor uuid, op text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
 note text NOT NULL, snapshot jsonb NOT NULL, priority_met boolean, notes_met boolean,
 approved_pause tstzrange, missed_check text CHECK (missed_check IN ('production','assistant','both')),
 PRIMARY KEY(job_id,version)
);
ALTER TABLE custom_u_production.priority_queue_184 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.queue_history_184 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.priority_queue_184,custom_u_production.queue_history_184 FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.queue_next_184(lane boolean,owner_uid uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT x.job_id FROM custom_u_production.priority_queue_184 x
 JOIN custom_u_production.jobs_103 j ON j.id=x.job_id AND j.is_test=x.is_test
 WHERE x.owner_id=owner_uid AND x.is_test=lane AND x.state='ready'
   AND j.status NOT IN ('ready','on_hold','completed','cancelled')
 ORDER BY x.priority,x.due_at,x.job_id LIMIT 1
$$;

-- A reviewer cannot sign for a colleague. A nominated stand-in replaces only the final reviewer.
CREATE OR REPLACE FUNCTION custom_u_production.queue_checker_184(x custom_u_production.priority_queue_184,uid uuid,admin boolean)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE
  WHEN x.owner_id=uid AND EXISTS(SELECT 1 FROM custom_u_production.queue_roles_186 a
     WHERE a.user_id=uid AND a.is_test=x.is_test AND a.role='production') THEN 'production'
  WHEN x.assistant_id=uid AND EXISTS(SELECT 1 FROM custom_u_production.queue_roles_186 a
     WHERE a.user_id=uid AND a.is_test=x.is_test AND a.role='assistant') THEN 'assistant'
  WHEN uid NOT IN (x.owner_id,x.assistant_id) AND (admin OR uid=x.cover_id) THEN 'manager'
 END
$$;

-- Guard both the existing production workflow and legacy status changes. Row locks always
-- follow the order job, then queue. Rework or revised work invalidates the entire checklist.
CREATE OR REPLACE FUNCTION custom_u_production.guard_queue_184() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 x custom_u_production.priority_queue_184;
 a text:=OLD.source#>>'{workflow_162,phase}'; b text:=NEW.source#>>'{workflow_162,phase}';
 material_change boolean:=(OLD.details IS DISTINCT FROM NEW.details OR
       (OLD.source-'workflow_162') IS DISTINCT FROM (NEW.source-'workflow_162'));
 rework boolean:=coalesce((a='qc' AND b IN ('print','finishing')) OR
       (a IN ('proof','release','print','finishing','qc','ready') AND b IN ('design','check_artwork'))
       OR (OLD.status IN ('completed','cancelled','ready') AND NEW.status NOT IN ('ready','completed','cancelled'))
       OR (OLD.status='on_hold' AND b='qc'),false);
BEGIN
 SELECT * INTO x FROM custom_u_production.priority_queue_184 WHERE job_id=OLD.id FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NEW.is_test IS DISTINCT FROM x.is_test OR
   (NEW.status IN ('ready','completed') AND (OLD.status IS DISTINCT FROM NEW.status OR material_change)
      AND (material_change OR x.state<>'done' OR NOT (x.checks ?& ARRAY['production','assistant','manager']))) THEN
    RAISE EXCEPTION 'QUEUE_CHECKS_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF x.state='blocked' AND NEW.status NOT IN ('on_hold','cancelled') AND OLD.status<>'on_hold'
      AND (a IS DISTINCT FROM b OR OLD.status IS DISTINCT FROM NEW.status) THEN
    RAISE EXCEPTION 'QUEUE_ON_HOLD' USING ERRCODE='23514';
 END IF;
 IF rework OR (material_change AND x.state IN ('checking','done')) THEN
   UPDATE custom_u_production.priority_queue_184 SET checks='{}',handoff_at=NULL,version=version+1,
     state=CASE WHEN state='blocked' THEN state ELSE 'ready' END
    WHERE job_id=OLD.id RETURNING * INTO x;
   INSERT INTO custom_u_production.queue_history_184(job_id,version,actor,op,note,snapshot)
    VALUES(OLD.id,x.version,auth.uid(),'reset','Job revised. Repeat the checks before release.',to_jsonb(x));
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_queue_184 ON custom_u_production.jobs_103;
CREATE TRIGGER guard_queue_184 BEFORE UPDATE ON custom_u_production.jobs_103
 FOR EACH ROW EXECUTE FUNCTION custom_u_production.guard_queue_184();

-- Decisions at the time of each start are immutable. Count the first proof and production
-- handoff only once. Returning a job for rework never implies fault in itself.
CREATE OR REPLACE FUNCTION custom_u_production.queue_evidence_184(
 lane boolean,employee uuid,lo timestamptz,hi timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH items AS (
  SELECT x.*,j.number FROM custom_u_production.priority_queue_184 x
   JOIN custom_u_production.jobs_103 j ON j.id=x.job_id AND j.is_test=x.is_test
   WHERE x.is_test=lane AND j.status<>'cancelled' AND employee IN (x.owner_id,x.assistant_id)
 ), facts AS (
  SELECT k.metric, h.at AS due_at, k.met::integer AS met, j.number AS ref,h.note,
      NULL::timestamptz AS ready_at, NULL::text AS complexity,NULL::timestamptz AS finished_at,
      '[]'::jsonb AS pauses
   FROM custom_u_production.queue_history_184 h
   JOIN custom_u_production.jobs_103 j ON j.id=h.job_id AND j.is_test=lane AND j.status<>'cancelled'
   CROSS JOIN LATERAL (VALUES ('priority',h.priority_met),('notes',h.notes_met)) k(metric,met)
   WHERE h.actor=employee AND h.op='start' AND k.met IS NOT NULL
  UNION ALL
  SELECT 'handoff', x.due_at,(x.first_handoff_at IS NOT NULL AND x.first_handoff_at<=x.due_at)::integer,
     x.number,'Production handoff',x.ready_at,NULL,x.first_handoff_at,'[]' FROM items x WHERE owner_id=employee
  UNION ALL
  SELECT 'proof',x.ready_at,NULL::integer,x.number,'First proof',x.ready_at,x.complexity,x.proof_at,
    coalesce((SELECT jsonb_agg(jsonb_build_array(lower(h.approved_pause),upper(h.approved_pause)) ORDER BY h.version)
      FROM custom_u_production.queue_history_184 h
      WHERE h.job_id=x.job_id AND h.approved_pause IS NOT NULL),'[]')
   FROM items x WHERE x.owner_id=employee AND x.complexity<>'none'
  UNION ALL
  SELECT CASE WHEN x.owner_id=employee THEN 'quality' ELSE 'order_check' END,
    coalesce(f.first_at,x.due_at),CASE WHEN f.op IS NULL THEN NULL
      WHEN f.missed THEN 0 ELSE 1 END,x.number,coalesce(f.note,'Check pending'),
      NULL,NULL,NULL,'[]'
   FROM items x LEFT JOIN LATERAL (
     SELECT min(h.at) OVER () AS first_at,h.op,h.note,
       coalesce(h.missed_check IN ('both',CASE WHEN employee=x.owner_id THEN 'production' ELSE 'assistant' END),false) AS missed
     FROM custom_u_production.queue_history_184 h
      WHERE h.job_id=x.job_id AND ((h.op IN ('sign','reject') AND h.actor=employee)
        OR h.missed_check IN ('both',CASE WHEN employee=x.owner_id THEN 'production' ELSE 'assistant' END))
      ORDER BY missed DESC,h.version LIMIT 1
   ) f ON true
   WHERE f.op IS NOT NULL OR x.first_handoff_at IS NOT NULL
 )
 SELECT jsonb_build_object('closures',(SELECT coalesce(jsonb_agg(day ORDER BY day),'[]'::jsonb) FROM (
    SELECT day FROM custom_u_production.report_closures_184
    UNION SELECT closed_date AS day FROM custom_u_production.pickup_closures_161
   ) AS days_off),'data',coalesce(jsonb_agg(to_jsonb(f)||jsonb_build_object('eligible',1)
   ORDER BY f.due_at,f.ref,f.metric),'[]'::jsonb))
 FROM facts f WHERE (f.due_at>=lo OR f.metric='proof') AND f.due_at<hi
$$;

CREATE OR REPLACE FUNCTION custom_u_production.queue_rpc_184(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='15s' AS $$
DECLARE
 uid uuid:=auth.uid(); me jsonb; admin boolean; progress boolean; lane boolean;
 action text:=p->>'op'; reason text:=btrim(coalesce(p->>'note',''));
 j custom_u_production.jobs_103; x custom_u_production.priority_queue_184;
 rid uuid; employee uuid; checker text; expected text;
 new_owner uuid; assistant uuid; cover uuid; due timestamptz; code text; instr text;
 page_number integer; result jsonb; term text; filter_state text; choices jsonb:='[]';
 priority_met boolean; notes_met boolean; stamp timestamptz; lo date; hi date;
 approved_interval tstzrange; missed text; held_at timestamptz;
BEGIN
 IF uid IS NULL OR custom_u_production.jobs_access_103('{"op":"get"}') IS NOT TRUE THEN
    RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 admin:=coalesce(me->>'role'='admin',false);
 progress:=admin OR coalesce(custom_u_production.can_102('jobs.progress'),false);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p->'is_test') IS DISTINCT FROM 'boolean'
     OR octet_length(p::text)>9000 OR action IS NULL OR action NOT IN (
     'list','history','evidence','plan','rank','note','start','hold','resume','proof','handoff','sign','reject')
    THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 lane:=(p->>'is_test')::boolean;
 IF action='evidence' THEN
   employee:=(p->>'employee_id')::uuid;
   IF employee IS NULL OR (employee<>uid AND NOT admin) THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
   lo:=(p->>'from')::date;hi:=(p->>'through')::date;
   IF lo IS NULL OR hi IS NULL OR NOT isfinite(lo) OR NOT isfinite(hi) OR hi<lo OR hi-lo>366 THEN
     RETURN '{"error":"INVALID_REQUEST"}'; END IF;
   RETURN custom_u_production.queue_evidence_184(lane,employee,
       lo::timestamp AT TIME ZONE 'America/Nassau',(hi+1)::timestamp AT TIME ZONE 'America/Nassau');
 END IF;
 IF action='list' THEN
   term:=lower(btrim(coalesce(p->>'q','')));filter_state:=coalesce(p->>'state','');
   page_number:=coalesce(p->>'page','1')::integer;
   IF length(term)>180 OR page_number NOT BETWEEN 1 AND 10000 OR
     filter_state NOT IN ('','unassigned','ready','active','blocked','checking','done') THEN
     RETURN '{"error":"INVALID_REQUEST"}'; END IF;
   IF admin THEN
     SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'label',s.label,'role',coalesce(a.role,
       CASE WHEN m.role='admin' THEN 'manager' ELSE 'cover' END)) ORDER BY s.label),'[]'::jsonb)
       INTO choices FROM custom_u_production.intake_recipients_183() s
       JOIN custom_u_production.staff_members m ON m.user_id=s.user_id
       LEFT JOIN custom_u_production.queue_roles_186 a ON a.user_id=s.user_id AND a.is_test=lane;
   END IF;
   WITH filtered AS (
    SELECT jb.id,jb.number,jb.status,jb.source#>>'{workflow_162,phase}' AS phase,jb.source->>'title' AS title,
     jb.details->>'assigned_to' AS job_assigned_to,jb.details->>'due_date' AS job_due_date,
     jb.details->>'instructions' AS job_instructions,jb.status='on_hold' AS job_hold,jb.version AS job_version,
     coalesce(q.version,0) AS version,q.priority,q.due_at,q.owner_id,q.assistant_id,q.cover_id,
     q.complexity,coalesce(q.state,'unassigned') AS state,q.instructions,q.notes,q.ready_at,q.started_at,
     q.proof_at,q.first_handoff_at,q.handoff_at,q.hold_reason,q.checks,
     coalesce((SELECT jsonb_agg(jsonb_build_array(lower(h.approved_pause),upper(h.approved_pause)))
       FROM custom_u_production.queue_history_184 h
       WHERE h.job_id=q.job_id AND h.approved_pause IS NOT NULL),'[]') AS pauses,
     CASE WHEN q.state IN ('checking','done') THEN custom_u_production.queue_checker_184(q,uid,admin) END AS reviewer
    FROM custom_u_production.jobs_103 jb
    LEFT JOIN custom_u_production.priority_queue_184 q ON q.job_id=jb.id AND q.is_test=jb.is_test
    WHERE jb.is_test=lane AND jb.status NOT IN ('completed','cancelled')
     AND (jb.status<>'ready' OR q.job_id IS NOT NULL)
     AND (filter_state='' OR filter_state=coalesce(q.state,'unassigned'))
     AND strpos(lower(concat_ws(' ',jb.number,jb.source->>'title',jb.details->>'assigned_to')),term)>0
   ), ordered AS (
    SELECT * FROM filtered z ORDER BY (z.version=0),z.priority,z.due_at,z.id LIMIT 50 OFFSET (page_number-1)*50
   )
   SELECT jsonb_build_object('admin',admin,'can_progress',progress,'user_id',uid,'staff',choices,
     'closures',(SELECT coalesce(jsonb_agg(day ORDER BY day),'[]'::jsonb) FROM (
        SELECT day FROM custom_u_production.report_closures_184 UNION SELECT closed_date FROM custom_u_production.pickup_closures_161
       ) days_off),
     'total',(SELECT count(*) FROM filtered),'data',coalesce(jsonb_agg(
      (to_jsonb(r)-'reviewer')||jsonb_build_object(
       'next',coalesce(r.id=custom_u_production.queue_next_184(lane,r.owner_id),false),
       'can_reject',(r.reviewer IS NOT NULL OR admin) AND r.state IN ('checking','done') AND r.status NOT IN ('ready','on_hold'),
       'can_sign',CASE WHEN r.state='checking' AND NOT r.job_hold AND
         r.reviewer=(CASE WHEN NOT r.checks ? 'production' THEN 'production'
            WHEN NOT r.checks ? 'assistant' THEN 'assistant' ELSE 'manager' END) THEN r.reviewer END
       ) ORDER BY (r.version=0),r.priority,r.due_at,r.id),'[]'::jsonb)) INTO result FROM ordered r;
   RETURN result;
 END IF;
 rid:=(p->>'id')::uuid;
 IF action='history' THEN
   IF NOT EXISTS(SELECT 1 FROM custom_u_production.jobs_103 jb WHERE jb.id=rid AND jb.is_test=lane) THEN
     RETURN '{"error":"NOT_FOUND"}'; END IF;
   RETURN (SELECT jsonb_build_object('data',coalesce(jsonb_agg(t ORDER BY t.version DESC),'[]'::jsonb))
    FROM (SELECT h.version,h.at,h.op,h.actor,h.note,h.snapshot->>'priority' AS priority,
           h.snapshot->>'due_at' AS due_at
      FROM custom_u_production.queue_history_184 h WHERE h.job_id=rid ORDER BY h.version DESC LIMIT 100) t);
 END IF;
 IF NOT lane AND NOT EXISTS (SELECT 1 FROM custom_u_production.workflow_release_162 WHERE singleton AND live_enabled)
   AND action='plan' AND NOT EXISTS(SELECT 1 FROM custom_u_production.priority_queue_184 WHERE job_id=rid AND is_test=lane)
   THEN RETURN '{"error":"LIVE_WORKFLOW_DISABLED"}'; END IF;
 IF action IN ('plan','rank') AND NOT admin THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 IF p ?| ARRAY['approve_pause','missed_check'] AND NOT admin THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 IF length(reason) NOT BETWEEN 3 AND 500 OR jsonb_typeof(p->'note') IS DISTINCT FROM 'string'
     OR reason !~ '[^[:space:]]' THEN RETURN '{"error":"REASON_REQUIRED"}'; END IF;
 IF p-ARRAY['op','is_test','id','version','job_version','note']-
    (CASE action WHEN 'plan' THEN ARRAY['priority','due_at','owner_id','assistant_id','cover_id','complexity','instructions']
      WHEN 'rank' THEN ARRAY['priority'] WHEN 'sign' THEN ARRAY['confirm'] WHEN 'start' THEN ARRAY['documented']
      WHEN 'resume' THEN ARRAY['approve_pause'] WHEN 'reject' THEN ARRAY['missed_check']
      ELSE ARRAY[]::text[] END)<>'{}'::jsonb THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 -- Serialize independent starts and re-prioritisations in this mode before deciding compliance.
 PERFORM pg_advisory_xact_lock(184,CASE WHEN lane THEN 1 ELSE 0 END);
 SELECT * INTO j FROM custom_u_production.jobs_103 WHERE id=rid AND is_test=lane FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"error":"NOT_FOUND"}'; END IF;
 IF j.status IN ('cancelled','completed','ready') THEN RETURN '{"error":"JOB_LOCKED"}'; END IF;
 SELECT * INTO x FROM custom_u_production.priority_queue_184 WHERE job_id=rid AND is_test=lane FOR UPDATE;
 IF x.job_id IS NULL AND action<>'plan' THEN RETURN '{"error":"NOT_FOUND"}'; END IF;
 IF p->>'version' IS DISTINCT FROM coalesce(x.version,0)::text OR
      p->>'job_version' IS DISTINCT FROM j.version::text THEN RETURN '{"error":"VERSION_CONFLICT"}'; END IF;
 IF j.status='on_hold' AND action NOT IN ('plan','rank','note','hold','resume') THEN
   RETURN '{"error":"JOB_LOCKED"}'; END IF;
 checker:=custom_u_production.queue_checker_184(x,uid,admin);
 IF action IN ('start','proof','handoff') AND (checker IS DISTINCT FROM 'production' OR NOT progress) OR
    action IN ('hold','resume') AND NOT admin AND (checker IS DISTINCT FROM 'production' OR NOT progress) OR
    action='note' AND checker IS NULL AND NOT admin OR
    action='reject' AND checker IS NULL AND NOT admin OR
    action='sign' AND checker IS NULL THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 stamp:=clock_timestamp();
 IF action IN ('plan','rank') THEN
   IF coalesce(p->>'priority','') !~ '^[1-9][0-9]{0,3}$' THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
   x.priority:=(p->>'priority')::integer;
 END IF;
 IF action='plan' THEN
   new_owner:=(p->>'owner_id')::uuid;assistant:=(p->>'assistant_id')::uuid;
   cover:=nullif(p->>'cover_id','')::uuid;
   IF NOT EXISTS(SELECT 1 FROM custom_u_production.queue_roles_186 a
       JOIN custom_u_production.intake_recipients_183() s ON s.user_id=a.user_id
       WHERE a.user_id=new_owner AND a.is_test=lane AND a.role='production') OR
      NOT EXISTS(SELECT 1 FROM custom_u_production.queue_roles_186 a
       JOIN custom_u_production.intake_recipients_183() s ON s.user_id=a.user_id
       WHERE a.user_id=assistant AND a.is_test=lane AND a.role='assistant') OR
      new_owner=assistant OR cover IN (new_owner,assistant) OR (cover IS NOT NULL AND
        NOT EXISTS(SELECT 1 FROM custom_u_production.intake_recipients_183() s WHERE s.user_id=cover)) THEN
     RETURN '{"error":"REVIEWER_REQUIRED"}'; END IF;
   IF coalesce(p->>'due_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
     RETURN '{"error":"INVALID_REQUEST"}'; END IF;
   due:=(p->>'due_at')::timestamptz;
   code:=p->>'complexity'; instr:=btrim(p->>'instructions');
   IF code IS NULL OR code NOT IN ('none','simple','moderate','complex') OR
      jsonb_typeof(p->'instructions') IS DISTINCT FROM 'string' OR instr !~ '[^[:space:]]' OR length(instr)>1500 THEN
     RETURN '{"error":"INVALID_REQUEST"}'; END IF;
   IF x.job_id IS NULL THEN
     x.job_id:=rid;x.is_test:=lane;x.state:='ready';x.ready_at:=stamp;x.checks:='{}';
   ELSE
     IF (x.first_handoff_at IS NOT NULL OR x.proof_at IS NOT NULL)
       AND (x.owner_id<>new_owner OR x.complexity<>code) THEN RETURN '{"error":"JOB_LOCKED"}'; END IF;
     IF x.instructions<>instr OR x.owner_id<>new_owner OR x.assistant_id<>assistant
        OR x.cover_id IS DISTINCT FROM cover OR x.complexity<>code THEN
       x.checks:='{}';x.handoff_at:=NULL;
       IF x.state<>'blocked' THEN x.state:='ready'; END IF;
     END IF;
   END IF;
   x.due_at:=due;x.owner_id:=new_owner;x.assistant_id:=assistant;x.cover_id:=cover;
   x.instructions:=instr;x.complexity:=code;
 ELSIF action='start' AND x.state='ready' THEN
   IF jsonb_typeof(p->'documented') IS DISTINCT FROM 'boolean' THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
   priority_met:=custom_u_production.queue_next_184(lane,uid) IS NOT DISTINCT FROM rid;
   notes_met:=(p->>'documented')::boolean;
   x.state:='active';x.started_at:=coalesce(x.started_at,stamp);x.notes:=reason;
 ELSIF action='hold' AND x.state IN ('active','ready') THEN
   x.state:='blocked';x.hold_reason:=reason;
 ELSIF action='resume' AND x.state='blocked' THEN
   IF p ? 'approve_pause' THEN
     IF p->'approve_pause' IS DISTINCT FROM 'true'::jsonb OR x.complexity='none' OR x.proof_at IS NOT NULL THEN
       RETURN '{"error":"INVALID_REQUEST"}'; END IF;
     SELECT h.at INTO held_at FROM custom_u_production.queue_history_184 h
       WHERE h.job_id=rid AND h.op='hold' ORDER BY h.version DESC LIMIT 1;
     IF held_at IS NULL OR held_at>=stamp THEN RETURN '{"error":"INVALID_TRANSITION"}'; END IF;
     approved_interval:=tstzrange(held_at,stamp,'[)');
   END IF;
   x.state:='ready';x.hold_reason:=NULL;
 ELSIF action='proof' AND x.state='active' AND x.complexity<>'none' AND x.proof_at IS NULL THEN
   x.proof_at:=stamp;
 ELSIF action='handoff' AND x.state='active' AND (x.complexity='none' OR x.proof_at IS NOT NULL)
       AND j.status='in_production' AND (NOT (j.source ? 'workflow_162') OR j.source#>>'{workflow_162,phase}'='qc') THEN
   x.state:='checking';x.handoff_at:=stamp;x.first_handoff_at:=coalesce(x.first_handoff_at,stamp);x.checks:='{}';
 ELSIF action='reject' AND x.state IN ('checking','done') THEN
   missed:=p->>'missed_check';
   IF missed IS NOT NULL AND missed NOT IN ('production','assistant','both') THEN
      RETURN '{"error":"INVALID_REQUEST"}'; END IF;
   x.state:='ready';x.handoff_at:=NULL;x.checks:='{}';x.notes:=reason;
 ELSIF action='sign' AND x.state='checking' THEN
   expected:=CASE WHEN NOT x.checks ? 'production' THEN 'production'
            WHEN NOT x.checks ? 'assistant' THEN 'assistant' ELSE 'manager' END;
   IF checker IS DISTINCT FROM expected OR p->'confirm' IS DISTINCT FROM 'true'::jsonb THEN
     RETURN '{"error":"CHECKS_REQUIRED"}'; END IF;
   x.checks:=x.checks||jsonb_build_object(checker,jsonb_build_object('actor',uid,'at',stamp,'note',reason));
   IF checker='manager' THEN x.state:='done'; END IF;
 ELSIF action='note' THEN x.notes:=reason;
 ELSIF action<>'rank' THEN RETURN '{"error":"INVALID_TRANSITION"}';
 END IF;
 x.version:=coalesce(x.version,0)+1;
 INSERT INTO custom_u_production.priority_queue_184 SELECT x.*
 ON CONFLICT (job_id) DO UPDATE SET version=x.version,priority=x.priority,owner_id=x.owner_id,
   assistant_id=x.assistant_id,cover_id=x.cover_id,complexity=x.complexity,state=x.state,
   due_at=x.due_at,started_at=x.started_at,proof_at=x.proof_at,handoff_at=x.handoff_at,
   first_handoff_at=x.first_handoff_at,instructions=x.instructions,notes=x.notes,hold_reason=x.hold_reason,
   checks=x.checks;
 INSERT INTO custom_u_production.queue_history_184(job_id,version,actor,op,at,note,snapshot,priority_met,notes_met,
     approved_pause,missed_check)
 VALUES(rid,x.version,uid,action,stamp,reason,to_jsonb(x),priority_met,notes_met,approved_interval,missed);
 RETURN jsonb_build_object('ok',true,'version',x.version);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow
   OR invalid_datetime_format OR invalid_time_zone_displacement_value THEN
   RETURN '{"error":"INVALID_REQUEST"}';
END $$;

CREATE OR REPLACE FUNCTION public.custom_u_queue_184(p jsonb) RETURNS jsonb
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.queue_rpc_184(p) $$;
REVOKE ALL ON FUNCTION custom_u_production.queue_next_184(boolean,uuid),
 custom_u_production.queue_checker_184(custom_u_production.priority_queue_184,uuid,boolean),
 custom_u_production.guard_queue_184(),custom_u_production.queue_evidence_184(boolean,uuid,timestamptz,timestamptz),
 custom_u_production.queue_rpc_184(jsonb),public.custom_u_queue_184(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.queue_rpc_184(jsonb),public.custom_u_queue_184(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
