-- Administrator-only question review. No changes to attempts, grading, or assignments.
DO $review_guard$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('custom_u_production.training_rpc_127(jsonb)') AND md5(prosrc) IN ('d3655c768c3844dd37fae80296675fee','891ab929b03bac229407d68362a606d4')) THEN
  RAISE EXCEPTION 'Training SQL baseline changed; review this migration before applying it.';
 END IF;
END
$review_guard$;
CREATE OR REPLACE FUNCTION custom_u_production.training_rpc_127(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); who jsonb; manager boolean; op text:=payload->>'op'; c custom_u_production.training_courses_127%ROWTYPE;
 p custom_u_production.training_progress_127%ROWTYPE; receipt custom_u_production.training_requests_127%ROWTYPE;
 ident uuid; rid uuid; result jsonb; allowed text[]; i integer; correct integer:=0; total integer; score integer; passed boolean; ans jsonb; target uuid; t timestamptz; last_failed record; unlock_at timestamptz; review_attempt custom_u_production.training_attempts_127%ROWTYPE; misses jsonb;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=u FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=u FOR SHARE;
 who:=custom_u_production.session_access_102();
 IF u IS NULL OR who IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 -- Shares the HR approval lock, so permission changes cannot race a training write.
 PERFORM pg_advisory_xact_lock(115,115);
 t:=clock_timestamp();
 manager:=who->>'role'='admin' OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u AND data->'active'='true'::jsonb);
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>240000 THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
 IF op='list' THEN
  RETURN jsonb_build_object('manager',manager,'user_id',u,'courses',(SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',cc.id,'title',cc.data->>'title','edition',cc.data->>'edition','summary',cc.data->>'summary','pass_percent',cc.data->'pass_percent','estimated_minutes',cc.data->'estimated_minutes',
   'status',cc.status,'version',cc.version,'lesson_count',jsonb_array_length(cc.data->'lessons'),'question_count',jsonb_array_length(cc.data->'questions'),
   'assigned',cc.assigned_all OR aa.employee_id IS NOT NULL,'due_date',CASE WHEN cc.assigned_all THEN cc.due_date ELSE aa.due_date END,
   'progress',to_jsonb(pp)) ORDER BY cc.created_at DESC),'[]') FROM custom_u_production.training_courses_127 cc
   LEFT JOIN custom_u_production.training_progress_127 pp ON pp.course_id=cc.id AND pp.employee_id=u
   LEFT JOIN custom_u_production.training_assignments_127 aa ON aa.course_id=cc.id AND aa.employee_id=u
   WHERE manager OR cc.status='published' OR cc.status='archived' AND pp.employee_id IS NOT NULL),
   'retake_notices',(
    SELECT coalesce(jsonb_agg(jsonb_build_object('course_id',q.course_id,'title',q.title,'notice_id',q.notice_id) ORDER BY q.submitted_at DESC),'[]')
    FROM (
      SELECT cc.id AS course_id, cc.data->>'title' AS title, a.submitted_at, a.id AS notice_id
      FROM custom_u_production.training_courses_127 cc
      CROSS JOIN LATERAL (
        SELECT x.id,x.passed,x.submitted_at FROM custom_u_production.training_attempts_127 x
        WHERE x.course_id=cc.id AND x.employee_id=u ORDER BY x.submitted_at DESC,x.id DESC LIMIT 1
      ) a
      WHERE cc.status='published' AND NOT a.passed AND a.submitted_at + interval '24 hours' <= t
      AND NOT EXISTS(SELECT 1 FROM custom_u_production.training_retake_seen_157 seen WHERE seen.employee_id=u AND seen.attempt_id=a.id)
    ) q),
   'people',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'email',au.email,'active',m.active AND (m.role='admin' OR coalesce(sa.active,false))) ORDER BY au.email),'[]') FROM custom_u_production.staff_members m JOIN auth.users au ON au.id=m.user_id LEFT JOIN custom_u_production.staff_access_102 sa ON sa.user_id=m.user_id) ELSE '[]'::jsonb END);
 END IF;
 IF op='backup' THEN
  IF who->>'role'<>'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('courses',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_production.training_courses_127 x),
  'assignments',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY course_id,employee_id),'[]') FROM custom_u_production.training_assignments_127 x),
  'progress',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY course_id,employee_id),'[]') FROM custom_u_production.training_progress_127 x),
  'attempts',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY submitted_at,id),'[]') FROM custom_u_production.training_attempts_127 x),
  'audit',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_production.training_audit_127 x),
  'requests',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY actor_id,request_id),'[]') FROM custom_u_production.training_requests_127 x));
 END IF;
 IF op='review_attempt' THEN
  -- Scope to an existing quiz attempt in the exact, immutable course edition.
  IF who->>'role' IS DISTINCT FROM 'admin' THEN
   RETURN jsonb_build_object('error','ACCESS_DENIED');
  END IF;
  IF payload-ARRAY['op','id','attempt_id']<>'{}'::jsonb
   OR coalesce(payload->>'id','')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR coalesce(payload->>'attempt_id','')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
   RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');
  END IF;
  SELECT * INTO c FROM custom_u_production.training_courses_127 WHERE id=(payload->>'id')::uuid AND status IN ('published','archived');
  IF c.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  SELECT * INTO review_attempt FROM custom_u_production.training_attempts_127
   WHERE id=(payload->>'attempt_id')::uuid AND course_id=c.id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  IF jsonb_typeof(review_attempt.answers) IS DISTINCT FROM 'array'
   OR jsonb_typeof(c.data->'questions') IS DISTINCT FROM 'array' THEN
   RETURN jsonb_build_object('available',false);
  END IF;
  IF jsonb_array_length(review_attempt.answers)<>review_attempt.question_count
   OR jsonb_array_length(c.data->'questions')<>review_attempt.question_count
   OR NOT custom_u_production.training_valid_127(c.data) THEN
   RETURN jsonb_build_object('available',false);
  END IF;
  misses:='[]'::jsonb;
  FOR i IN 0..review_attempt.question_count-1 LOOP
   ans:=review_attempt.answers->i;
   IF jsonb_typeof(ans) IS DISTINCT FROM 'number' OR coalesce(ans#>>'{}','')!~'^[0-5]$' THEN
    RETURN jsonb_build_object('available',false);
   END IF;
   IF (ans#>>'{}')::int>=jsonb_array_length(c.data->'questions'->i->'options') THEN
    RETURN jsonb_build_object('available',false);
   END IF;
   IF ans IS DISTINCT FROM c.data->'questions'->i->'correct_index' THEN
    misses:=misses||jsonb_build_array(jsonb_build_object('number',i+1,
     'prompt',c.data->'questions'->i->>'prompt',
     'selected',c.data->'questions'->i->'options'->>((ans#>>'{}')::int),
     'correct',c.data->'questions'->i->'options'->>((c.data->'questions'->i->>'correct_index')::int)));
   END IF;
  END LOOP;
  IF jsonb_array_length(misses) IS DISTINCT FROM (review_attempt.question_count-review_attempt.correct_count) THEN
   RETURN jsonb_build_object('available',false);
  END IF;
  RETURN jsonb_build_object('available',true,'missed',misses);
 END IF;
 IF op NOT IN ('get','report','save','publish','archive','assign','read','submit','ack_retake') OR op IS NULL THEN RETURN jsonb_build_object('error','INVALID_OPERATION');END IF;
 IF op IN ('report','save','publish','archive','assign') AND NOT manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 ident:=(payload->>'id')::uuid;
 IF ident IS NULL THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
 SELECT * INTO c FROM custom_u_production.training_courses_127 WHERE id=ident FOR UPDATE;
 IF c.id IS NULL AND op<>'save' THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 IF c.id IS NOT NULL AND NOT manager AND (c.status='draft' OR c.status='archived' AND NOT EXISTS(SELECT 1 FROM custom_u_production.training_progress_127 WHERE course_id=ident AND employee_id=u)) THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 IF c.status='published' AND op IN ('get','read','submit','ack_retake') THEN
  SELECT a.id,a.score,a.passed,a.submitted_at INTO last_failed
  FROM custom_u_production.training_attempts_127 a
  WHERE a.course_id=ident AND a.employee_id=u ORDER BY a.submitted_at DESC,a.id DESC LIMIT 1;
  IF FOUND AND NOT last_failed.passed THEN unlock_at:=last_failed.submitted_at+interval '24 hours';END IF;
 END IF;
 IF op='ack_retake' THEN
  IF payload-ARRAY['op','id','request_id','notice_id']<>'{}'::jsonb OR unlock_at IS NULL OR t<unlock_at OR (payload->>'notice_id') IS DISTINCT FROM last_failed.id::text THEN
   RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');
  END IF;
  INSERT INTO custom_u_production.training_retake_seen_157(employee_id,attempt_id) VALUES(u,last_failed.id) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('acknowledged',true);
 END IF;
 IF op='get' THEN
  IF unlock_at IS NOT NULL AND t<unlock_at THEN
   RETURN jsonb_build_object(
     'course',to_jsonb(c)||jsonb_build_object('data',c.data||jsonb_build_object('lessons','[]'::jsonb,'questions','[]'::jsonb)),
     'progress',(SELECT to_jsonb(x) FROM custom_u_production.training_progress_127 x WHERE course_id=ident AND employee_id=u),
     'attempts','[]'::jsonb,'assignments','[]'::jsonb,
     'retake_lock',jsonb_build_object('unlock_at',unlock_at,'score',last_failed.score));
  END IF;
  RETURN jsonb_build_object('course',to_jsonb(c)||jsonb_build_object('data',CASE WHEN manager THEN c.data ELSE custom_u_production.training_public_127(c.data) END),
  'progress',(SELECT to_jsonb(x) FROM custom_u_production.training_progress_127 x WHERE course_id=ident AND employee_id=u),
  'attempts',(SELECT coalesce(jsonb_agg(to_jsonb(x)-'answers' ORDER BY submitted_at DESC),'[]') FROM (SELECT * FROM custom_u_production.training_attempts_127 WHERE course_id=ident AND employee_id=u ORDER BY submitted_at DESC LIMIT 100) x),
  'assignments',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.training_assignments_127 x WHERE course_id=ident) ELSE '[]'::jsonb END);
 END IF;
 IF op='report' THEN
  RETURN jsonb_build_object('course',jsonb_build_object('id',c.id,'title',c.data->>'title','edition',c.data->>'edition'),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('employee_id',m.user_id,'email',au.email,'active',m.active AND (m.role='admin' OR coalesce(sa.active,false)),
  'assigned',c.assigned_all OR aa.employee_id IS NOT NULL,'due_date',CASE WHEN c.assigned_all THEN c.due_date ELSE aa.due_date END,
  'progress',to_jsonb(pp),'attempt_count',(SELECT count(*) FROM custom_u_production.training_attempts_127 ta WHERE ta.course_id=ident AND ta.employee_id=m.user_id)) ORDER BY au.email),'[]')
  FROM custom_u_production.staff_members m JOIN auth.users au ON au.id=m.user_id LEFT JOIN custom_u_production.staff_access_102 sa ON sa.user_id=m.user_id
  LEFT JOIN custom_u_production.training_progress_127 pp ON pp.course_id=ident AND pp.employee_id=m.user_id LEFT JOIN custom_u_production.training_assignments_127 aa ON aa.course_id=ident AND aa.employee_id=m.user_id),
  'attempts',(SELECT coalesce(jsonb_agg(to_jsonb(x)-'answers' ORDER BY submitted_at DESC),'[]') FROM (SELECT * FROM custom_u_production.training_attempts_127 WHERE course_id=ident ORDER BY submitted_at DESC LIMIT 1000) x));
 END IF;
 allowed:=CASE op WHEN 'save' THEN ARRAY['op','id','request_id','version','data'] WHEN 'publish' THEN ARRAY['op','id','request_id','version'] WHEN 'archive' THEN ARRAY['op','id','request_id','version'] WHEN 'assign' THEN ARRAY['op','id','request_id','version','all','employees','due_date'] WHEN 'read' THEN ARRAY['op','id','request_id','lesson'] WHEN 'submit' THEN ARRAY['op','id','request_id','answers','acknowledge'] END;
 IF payload-allowed<>'{}'::jsonb OR coalesce(payload->>'request_id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
 rid:=(payload->>'request_id')::uuid;
 SELECT * INTO receipt FROM custom_u_production.training_requests_127 WHERE actor_id=u AND request_id=rid;
 IF FOUND THEN IF receipt.payload=payload THEN RETURN receipt.result;ELSE RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;END IF;
 IF op IN ('read','submit') AND unlock_at IS NOT NULL AND t<unlock_at THEN
  RETURN jsonb_build_object('error','TRAINING_RETAKE_LOCKED');
 END IF;
 IF (SELECT count(*) FROM custom_u_production.training_requests_127)>200000 THEN RETURN jsonb_build_object('error','TRAINING_HISTORY_LIMIT');END IF;
 IF op IN ('save','publish','archive','assign') THEN
  IF jsonb_typeof(payload->'version') IS DISTINCT FROM 'number' OR coalesce(payload->>'version','')!~'^[0-9]{1,9}$' OR (payload->>'version')::int<>coalesce(c.version,0) THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
 END IF;
 IF op='save' THEN
  IF c.id IS NOT NULL AND c.status<>'draft' THEN RETURN jsonb_build_object('error','COURSE_LOCKED');END IF;
  IF NOT custom_u_production.training_valid_127(payload->'data') THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
  INSERT INTO custom_u_production.training_courses_127(id,data,created_by) VALUES(ident,payload->'data',u)
  ON CONFLICT(id) DO UPDATE SET data=excluded.data,version=training_courses_127.version+1;
 ELSIF op='publish' THEN
  IF c.status<>'draft' THEN RETURN jsonb_build_object('error','COURSE_LOCKED');END IF;
  IF NOT custom_u_production.training_valid_127(c.data) THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
  UPDATE custom_u_production.training_courses_127 SET status='published',published_at=t,version=version+1 WHERE id=ident;
 ELSIF op='archive' THEN
  IF c.status='archived' THEN RETURN jsonb_build_object('error','COURSE_LOCKED');END IF;
  UPDATE custom_u_production.training_courses_127 SET status='archived',version=version+1 WHERE id=ident;
 ELSIF op='assign' THEN
  IF c.status<>'published' THEN RETURN jsonb_build_object('error','COURSE_NOT_PUBLISHED');END IF;
  IF jsonb_typeof(payload->'all') IS DISTINCT FROM 'boolean' OR jsonb_typeof(payload->'employees') IS DISTINCT FROM 'array' OR NOT (payload ? 'due_date') THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
  IF jsonb_array_length(payload->'employees')>1000 OR payload->'all'='true'::jsonb AND jsonb_array_length(payload->'employees')<>0 THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
  IF payload->'due_date'<>'null'::jsonb AND (jsonb_typeof(payload->'due_date')<>'string' OR (payload->>'due_date')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
  -- Validate the whole assignment before deleting any earlier selection.
  FOR ans IN SELECT value FROM jsonb_array_elements(payload->'employees') LOOP
   target:=(ans#>>'{}')::uuid;
   IF target IS NULL OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=target) THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
  END LOOP;
  DELETE FROM custom_u_production.training_assignments_127 WHERE course_id=ident;
  FOR ans IN SELECT DISTINCT value FROM jsonb_array_elements(payload->'employees') LOOP
   INSERT INTO custom_u_production.training_assignments_127(course_id,employee_id,due_date,assigned_by) VALUES(ident,(ans#>>'{}')::uuid,(payload->>'due_date')::date,u);
  END LOOP;
  UPDATE custom_u_production.training_courses_127 SET assigned_all=(payload->>'all')::boolean,due_date=(payload->>'due_date')::date,version=version+1 WHERE id=ident;
 ELSE
  IF c.status<>'published' THEN RETURN jsonb_build_object('error','COURSE_NOT_PUBLISHED');END IF;
  IF op='read' THEN
   IF jsonb_typeof(payload->'lesson') IS DISTINCT FROM 'number' OR coalesce(payload->>'lesson','')!~'^[0-9]{1,2}$' OR (payload->>'lesson')::int>=jsonb_array_length(c.data->'lessons') THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
   INSERT INTO custom_u_production.training_progress_127(course_id,employee_id) VALUES(ident,u) ON CONFLICT DO NOTHING;
   UPDATE custom_u_production.training_progress_127 SET read_lessons=ARRAY(SELECT DISTINCT x FROM unnest(read_lessons||ARRAY[(payload->>'lesson')::int]) x ORDER BY x) WHERE course_id=ident AND employee_id=u;
  ELSE
   SELECT * INTO p FROM custom_u_production.training_progress_127 WHERE course_id=ident AND employee_id=u;
   IF p.course_id IS NULL OR cardinality(p.read_lessons)<>jsonb_array_length(c.data->'lessons') THEN RETURN jsonb_build_object('error','READ_LESSONS_FIRST');END IF;
   IF payload->'acknowledge' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(payload->'answers') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');END IF;
   total:=jsonb_array_length(c.data->'questions');
   IF jsonb_array_length(payload->'answers')<>total THEN RETURN jsonb_build_object('error','ANSWER_EVERY_QUESTION');END IF;
   FOR i IN 0..total-1 LOOP
    ans:=payload->'answers'->i;
    IF jsonb_typeof(ans) IS DISTINCT FROM 'number' OR (ans#>>'{}')!~'^[0-5]$' OR (ans#>>'{}')::int>=jsonb_array_length(c.data->'questions'->i->'options') THEN RETURN jsonb_build_object('error','ANSWER_EVERY_QUESTION');END IF;
    IF ans=c.data->'questions'->i->'correct_index' THEN correct:=correct+1;END IF;
   END LOOP;
   score:=floor(correct*100.0/total);passed:=correct*100 >= (c.data->>'pass_percent')::int*total;
   INSERT INTO custom_u_production.training_attempts_127(id,course_id,employee_id,answers,correct_count,question_count,score,passed,submitted_at) VALUES(rid,ident,u,payload->'answers',correct,total,score,passed,t);
   UPDATE custom_u_production.training_progress_127 SET best_score=greatest(coalesce(best_score,0),score),completed_at=CASE WHEN passed THEN coalesce(completed_at,t) ELSE completed_at END WHERE course_id=ident AND employee_id=u;
  END IF;
 END IF;
 IF op IN ('save','publish','archive','assign') THEN
  SELECT * INTO c FROM custom_u_production.training_courses_127 WHERE id=ident;
  INSERT INTO custom_u_production.training_audit_127(actor_id,course_id,action,details) VALUES(u,ident,op,jsonb_build_object('course',to_jsonb(c),'assignments',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_production.training_assignments_127 x WHERE course_id=ident)));
  result:=jsonb_build_object('id',ident,'version',c.version,'status',c.status);
 ELSE
  SELECT * INTO p FROM custom_u_production.training_progress_127 WHERE course_id=ident AND employee_id=u;
  result:=jsonb_build_object('progress',to_jsonb(p));
  IF op='submit' THEN result:=result||jsonb_build_object('attempt',(SELECT to_jsonb(x)-'answers' FROM custom_u_production.training_attempts_127 x WHERE id=rid));END IF;
 END IF;
 INSERT INTO custom_u_production.training_requests_127(actor_id,request_id,payload,result) VALUES(u,rid,payload,result);
 RETURN result;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range OR check_violation OR not_null_violation OR unique_violation THEN RETURN jsonb_build_object('error','INVALID_TRAINING_DATA');
END $$;
