-- Keep the prior TEST records. Install an explicit, initially disabled LIVE lane.
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('custom_u_production.intake_rpc_166(jsonb)')
  AND md5(prosrc) IN ('030bd7d40ac67dbcaa935bd7c6b24356','27b9b2449ecd63a37bf571fb7d84a317')) THEN RAISE EXCEPTION 'Unexpected intake baseline'; END IF;
END
$guard$;
ALTER TABLE custom_u_production.intake_requests_166 ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS custom_u_production.intake_release_167(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), live_enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE custom_u_production.intake_release_167 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE custom_u_production.intake_release_167 FROM PUBLIC,anon,authenticated;
INSERT INTO custom_u_production.intake_release_167(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION custom_u_production.intake_live_available_167() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM custom_u_production.intake_release_167 x WHERE x.singleton AND x.live_enabled)
  AND EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='custom-u-intake-live-167' AND b.public=false)
$$;
REVOKE ALL ON FUNCTION custom_u_production.intake_live_available_167() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.intake_rpc_166(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='10s' AS $$
DECLARE uid uuid:=auth.uid(); v_test boolean; me jsonb; admin boolean; editor boolean; op text; kind text; ident uuid; a uuid; job uuid;
 req custom_u_production.intake_requests_166%ROWTYPE; d jsonb; fields text[]; k text; vals jsonb; item jsonb;
 options_allowed text[]; reason text; changed boolean:=false; target text; src custom_u_production.intake_requests_166%ROWTYPE; jobrow custom_u_production.jobs_103%ROWTYPE;
BEGIN
 IF uid IS NULL OR NOT custom_u_production.jobs_access_103('{"op":"get"}'::jsonb) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 admin:=coalesce(me->>'role'='admin',false); editor:=admin OR coalesce(custom_u_production.can_102('jobs.edit'),false);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>28000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=p->>'op';
 IF coalesce(p->>'mode','test') NOT IN ('test','live') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 v_test:=coalesce(p->>'mode','test')='test';p:=p-'mode';
 IF NOT v_test AND NOT custom_u_production.intake_live_available_167() THEN RETURN jsonb_build_object('error','LIVE_INTAKE_DISABLED'); END IF;

 IF op NOT IN ('list','get','save','submit','route','needs_info','accept','complete','cancel','link_job','reopen') OR op IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 IF op='list' THEN
  RETURN jsonb_build_object('editor',editor,'live_available',custom_u_production.intake_live_available_167(),'own_create',admin OR custom_u_production.can_102('jobs.create'),
   'graphic_create',admin OR custom_u_production.can_102('jobs.create') OR custom_u_production.can_102('artwork.upload'),
   'staff',CASE WHEN editor THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'label',au.email) ORDER BY au.email),'[]') FROM custom_u_production.staff_members s JOIN auth.users au ON au.id=s.user_id LEFT JOIN custom_u_production.staff_access_102 sa ON s.user_id=sa.user_id WHERE s.active AND (s.role='admin' OR sa.active)) ELSE '[]'::jsonb END,
   'data',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.serial DESC),'[]') FROM
    (SELECT r.id,r.serial,r.kind,r.status,r.requester,r.assignee,r.updated_at,
      r.details->>'title' title,r.details->>'client' client,r.details->>'due_date' due_date,r.details->>'priority' priority
     FROM custom_u_production.intake_requests_166 r
     WHERE r.is_test=v_test AND (admin OR r.requester=uid OR (r.assignee=uid AND r.status<>'draft') OR (editor AND r.status<>'draft')) ORDER BY r.serial DESC LIMIT 100) x));
 END IF;
 IF coalesce(p->>'id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 ident:=(p->>'id')::uuid;
 SELECT * INTO req FROM custom_u_production.intake_requests_166 r WHERE r.id=ident AND r.is_test=v_test FOR UPDATE;
 IF FOUND THEN
  IF NOT (admin OR req.requester=uid OR (req.status<>'draft' AND (editor OR coalesce(req.assignee=uid,false)))) THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 ELSIF op<>'save' THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF op<>'get' THEN
  IF jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR coalesce(p->>'version','')!~'^[0-9]{1,9}$' OR (p->>'version')::int<>coalesce(req.version,0) THEN
   RETURN jsonb_build_object('error','VERSION_CONFLICT');
  END IF;
  IF req.status IN ('completed','cancelled') AND op<>'reopen' THEN RETURN jsonb_build_object('error','REQUEST_CLOSED'); END IF;
 END IF;
 IF op='save' THEN
  IF p-ARRAY['op','id','version','kind','details','source_request_id']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  kind:=p->>'kind';
  IF kind IS NULL OR kind NOT IN ('work_order','graphic_request','event_order') OR (req.id IS NOT NULL AND kind<>req.kind) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF req.id IS NULL AND NOT (admin OR custom_u_production.can_102('jobs.create') OR (kind='graphic_request' AND custom_u_production.can_102('artwork.upload'))) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF req.id IS NOT NULL AND (NOT (admin OR req.requester=uid) OR req.status NOT IN ('draft','needs_info')) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  d:=p->'details';
  fields:=ARRAY['title','client','contact','phone','email','department','priority','due_date','description','purpose','audience','materials','existing_input','provided','services','reviewers','final_approver','notes','file_reference','finish_specs','budget','checklist','event_location','event_date','event_start','event_end','dispatch_lead','breakdown_lead'];
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR d-fields<>'{}'::jsonb OR NOT (d ?& fields) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  FOREACH k IN ARRAY fields LOOP
   IF k IN ('provided','services') THEN CONTINUE; END IF;
   IF jsonb_typeof(d->k) IS DISTINCT FROM 'string' OR length(d->>k)>(CASE WHEN k IN ('description','notes','finish_specs','materials') THEN 3000 WHEN k='checklist' THEN 6000 ELSE 300 END) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  END LOOP;
  IF nullif(trim(d->>'title'),'') IS NULL OR d->>'priority' NOT IN ('normal','high','urgent')
   OR d->>'existing_input' NOT IN ('unknown','yes','no') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF d->>'due_date'<>'' THEN
   IF d->>'due_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   PERFORM (d->>'due_date')::date;
  END IF;
  IF kind<>'event_order' AND (d->>'event_location'<>'' OR d->>'event_date'<>'' OR d->>'event_start'<>'' OR d->>'event_end'<>'' OR d->>'dispatch_lead'<>'' OR d->>'breakdown_lead'<>'') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF d->>'event_date'<>'' THEN
   IF d->>'event_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   PERFORM (d->>'event_date')::date;
  END IF;
  FOREACH k IN ARRAY ARRAY['event_start','event_end'] LOOP
   IF d->>k<>'' AND d->>k !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  END LOOP;
  IF d->>'budget'<>'' AND (kind<>'graphic_request' OR d->>'budget'!~'^[0-9]{1,8}(\.[0-9]{1,2})?$') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  FOREACH k IN ARRAY ARRAY['services','provided'] LOOP
   vals:=d->k;
   options_allowed:=CASE WHEN k='provided' THEN ARRAY['copy','artwork','photography','samples'] WHEN kind='work_order' THEN ARRAY['printing','weeding','lamination','application','installation','dtf','specialty'] WHEN kind='event_order' THEN ARRAY['event_setup','event_branding','event_staffing','event_breakdown','event_delivery'] ELSE ARRAY['writing','design','photography','illustration'] END;
   IF jsonb_typeof(vals) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   IF jsonb_array_length(vals)>cardinality(options_allowed) OR (SELECT count(DISTINCT x) FROM jsonb_array_elements(vals) x)<>jsonb_array_length(vals) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(vals) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'string' OR NOT ((item#>>'{}')=ANY(options_allowed)) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   END LOOP;
  END LOOP;
  IF req.id IS NULL THEN
   IF p ? 'source_request_id' THEN
    SELECT * INTO src FROM custom_u_production.intake_requests_166 x WHERE x.id=(p->>'source_request_id')::uuid AND x.is_test=v_test;
    IF NOT FOUND OR src.kind=kind OR NOT (admin OR src.requester=uid OR (src.status<>'draft' AND (editor OR coalesce(src.assignee=uid,false)))) THEN
     RETURN jsonb_build_object('error','NOT_FOUND');
    END IF;
    IF lower(trim(src.details->>'client')) IS DISTINCT FROM lower(trim(d->>'client')) THEN RETURN jsonb_build_object('error','CLIENT_MISMATCH'); END IF;
   END IF;
   INSERT INTO custom_u_production.intake_requests_166(id,kind,requester,details,source_request_id,job_id,is_test)
   VALUES(ident,kind,uid,d,src.id,src.job_id,v_test) RETURNING * INTO req;
  ELSE
   IF p ? 'source_request_id' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   IF (req.job_id IS NOT NULL OR req.source_request_id IS NOT NULL) AND lower(trim(req.details->>'client')) IS DISTINCT FROM lower(trim(d->>'client')) THEN RETURN jsonb_build_object('error','CLIENT_MISMATCH'); END IF;
   UPDATE custom_u_production.intake_requests_166 SET details=d,version=version+1,updated_at=now() WHERE id=ident RETURNING * INTO req;
  END IF;
  changed:=true;
 ELSIF op='submit' THEN
  IF p-ARRAY['op','id','version']<>'{}'::jsonb OR NOT (admin OR req.requester=uid) OR req.status NOT IN ('draft','needs_info') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF trim(req.details->>'client')='' OR trim(req.details->>'description')='' OR req.details->>'due_date'='' OR jsonb_array_length(req.details->'services')=0 THEN
   RETURN jsonb_build_object('error','INTAKE_INCOMPLETE');
  END IF;
  IF req.kind='event_order' AND (trim(req.details->>'event_location')='' OR req.details->>'event_date'='' OR req.details->>'event_start'='') THEN
   RETURN jsonb_build_object('error','EVENT_DETAILS_REQUIRED');
  END IF;
  target:='submitted';
 ELSIF op='route' THEN
  IF p-ARRAY['op','id','version','assignee']<>'{}'::jsonb OR NOT editor OR req.status NOT IN ('submitted','needs_info','accepted') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  a:=(p->>'assignee')::uuid;
  IF a IS NULL OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members s LEFT JOIN custom_u_production.staff_access_102 sa ON s.user_id=sa.user_id WHERE s.user_id=a AND s.active AND (s.role='admin' OR sa.active)) THEN RETURN jsonb_build_object('error','STAFF_NOT_AVAILABLE'); END IF;
  UPDATE custom_u_production.intake_requests_166 SET assignee=a,version=version+1,updated_at=now() WHERE id=ident RETURNING * INTO req;
  changed:=true;
 ELSIF op='link_job' THEN
  IF p-ARRAY['op','id','version','job_number']<>'{}'::jsonb OR NOT editor OR req.status NOT IN ('submitted','needs_info','accepted') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF req.job_id IS NOT NULL THEN RETURN jsonb_build_object('error','JOB_LINK_LOCKED'); END IF;
  SELECT * INTO jobrow FROM custom_u_production.jobs_103 j WHERE j.is_test=v_test AND upper(j.number)=upper(trim(p->>'job_number'));
  IF NOT FOUND THEN RETURN jsonb_build_object('error',CASE WHEN v_test THEN 'TEST_JOB_REQUIRED' ELSE 'LIVE_JOB_REQUIRED' END); END IF;
  IF NOT v_test AND (
    NOT EXISTS(SELECT 1 FROM custom_u_production.crm_records_093 c WHERE c.id::text=jobrow.source->>'customer_id'
     AND c.kind='customer' AND c.active AND lower(trim(c.data->>'name'))=lower(trim(req.details->>'client')))
    OR (SELECT count(*) FROM custom_u_production.crm_records_093 c WHERE c.kind='customer'
      AND c.active AND lower(trim(c.data->>'name'))=lower(trim(req.details->>'client')))<>1) THEN
   RETURN jsonb_build_object('error','CLIENT_MATCH_UNVERIFIED');
  END IF;
  IF nullif(lower(trim(jobrow.source->>'customer_name')),'') IS DISTINCT FROM nullif(lower(trim(req.details->>'client')),'') THEN RETURN jsonb_build_object('error','CLIENT_MISMATCH'); END IF;
  UPDATE custom_u_production.intake_requests_166 SET job_id=jobrow.id,version=version+1,updated_at=now() WHERE id=ident RETURNING * INTO req;
  reason:=jobrow.number;changed:=true;
 ELSIF op='reopen' THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF req.status<>'completed' OR p-ARRAY['op','id','version','reason']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','INVALID_TRANSITION'); END IF;
  reason:=trim(coalesce(p->>'reason',''));
  IF length(reason)<3 OR length(reason)>500 THEN RETURN jsonb_build_object('error','REASON_REQUIRED'); END IF;
  target:='needs_info';
 ELSIF op IN ('needs_info','accept','complete','cancel') THEN
  IF p-ARRAY['op','id','version','reason']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  reason:=trim(coalesce(p->>'reason',''));
  IF length(reason)>500 OR (op IN ('needs_info','cancel','complete') AND length(reason)<3) THEN RETURN jsonb_build_object('error','REASON_REQUIRED'); END IF;
  IF op='accept' AND req.kind='event_order' AND (trim(req.details->>'dispatch_lead')='' OR trim(req.details->>'breakdown_lead')='' OR trim(req.details->>'checklist')='') THEN
   RETURN jsonb_build_object('error','EVENT_TEAMS_REQUIRED');
  END IF;
  IF op='needs_info' AND req.status IN ('submitted','accepted') AND (editor OR coalesce(req.assignee=uid,false)) THEN target:='needs_info';
  ELSIF op='accept' AND req.status='submitted' AND req.assignee IS NOT NULL AND (editor OR coalesce(req.assignee=uid,false)) THEN target:='accepted';
  ELSIF op='complete' AND req.status='accepted' AND (editor OR coalesce(req.assignee=uid,false)) THEN target:='completed';
  ELSIF op='cancel' AND (admin OR req.requester=uid AND req.status IN ('draft','submitted','needs_info') OR editor AND req.status IN ('submitted','needs_info','accepted')) THEN target:='cancelled';
  ELSE RETURN jsonb_build_object('error','INVALID_TRANSITION'); END IF;
 END IF;
 IF target IS NOT NULL THEN
  UPDATE custom_u_production.intake_requests_166 SET status=target,version=version+1,updated_at=now(),
    completed_at=CASE WHEN target='completed' THEN now() ELSE NULL END WHERE id=ident RETURNING * INTO req;
  changed:=true;
 END IF;
 IF changed THEN INSERT INTO custom_u_production.intake_events_166(request_id,actor_id,action,status,note) VALUES(ident,uid,op,req.status,coalesce(reason,'')); END IF;
 RETURN jsonb_build_object('data',to_jsonb(req),
  'history',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.id),'[]') FROM (SELECT e.at,e.action,e.status,e.note,e.id FROM custom_u_production.intake_events_166 e WHERE e.request_id=ident ORDER BY e.id DESC LIMIT 100) h),
  'job',(SELECT jsonb_build_object('id',j.id,'number',j.number) FROM custom_u_production.jobs_103 j WHERE j.id=req.job_id AND j.is_test=v_test));
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR check_violation OR unique_violation OR numeric_value_out_of_range THEN
 RETURN jsonb_build_object('error','INVALID_REQUEST');
END $$;
CREATE OR REPLACE FUNCTION custom_u_production.intake_attachments_rpc_166(p jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='15s' AS $$
DECLARE uid uuid:=auth.uid(); me jsonb; admin boolean; editor boolean; ident uuid; a uuid; nm text; link_url text; b bytea; op text; ref custom_u_production.intake_requests_166%ROWTYPE; f custom_u_production.intake_attachments_166%ROWTYPE;
BEGIN
 IF uid IS NULL OR NOT custom_u_production.jobs_access_103('{"op":"get"}'::jsonb) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 admin:=coalesce(me->>'role'='admin',false); editor:=admin OR coalesce(custom_u_production.can_102('jobs.edit'),false);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>7000000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=p->>'op'; ident:=(p->>'id')::uuid;
 IF op NOT IN ('list','download','add_file','add_link') OR op IS NULL OR ident IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 SELECT * INTO ref FROM custom_u_production.intake_requests_166 r WHERE r.id=ident AND r.is_test FOR UPDATE;
 IF NOT FOUND OR NOT (admin OR ref.requester=uid OR ref.status<>'draft' AND (editor OR coalesce(ref.assignee=uid,false))) THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF op='list' THEN
  RETURN jsonb_build_object('can_add',ref.status NOT IN ('completed','cancelled'),
    'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'name',x.name,'url',x.url,'size',octet_length(x.contents)) ORDER BY x.created_at,x.id),'[]') FROM custom_u_production.intake_attachments_166 x WHERE x.request_id=ident));
 END IF;
 a:=(p->>'attachment_id')::uuid;
 IF a IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 SELECT * INTO f FROM custom_u_production.intake_attachments_166 x WHERE x.id=a AND x.request_id=ident;
 IF op='download' THEN
  IF NOT FOUND OR f.kind<>'file' THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  RETURN jsonb_build_object('name',f.name,'content',encode(f.contents,'base64'));
 END IF;
 IF ref.status IN ('completed','cancelled') THEN RETURN jsonb_build_object('error','REQUEST_CLOSED'); END IF;
 IF (SELECT count(*) FROM custom_u_production.intake_attachments_166 x WHERE x.request_id=ident)>=12 THEN RETURN jsonb_build_object('error','ATTACHMENT_LIMIT'); END IF;
 nm:=trim(coalesce(p->>'name',''));
 IF length(nm)<1 OR length(nm)>160 OR nm ~ '[[:cntrl:]/\\]' THEN RETURN jsonb_build_object('error','INVALID_ATTACHMENT'); END IF;
 IF op='add_file' THEN
  IF p-ARRAY['op','id','attachment_id','name','content']<>'{}'::jsonb OR nm !~* '\.(pdf|docx?|xlsx?|csv|txt|png|jpe?g|webp|gif|tiff?|mp4|mov|mp3|wav)$' THEN RETURN jsonb_build_object('error','INVALID_ATTACHMENT'); END IF;
  IF jsonb_typeof(p->'content') IS DISTINCT FROM 'string' OR length(p->>'content')>6990508 THEN RETURN jsonb_build_object('error','ATTACHMENT_TOO_LARGE'); END IF;
  b:=decode(p->>'content','base64');
  IF octet_length(b) NOT BETWEEN 1 AND 5242880 THEN RETURN jsonb_build_object('error','ATTACHMENT_TOO_LARGE'); END IF;
 ELSE
  link_url:=trim(coalesce(p->>'url',''));
  IF p-ARRAY['op','id','attachment_id','name','url']<>'{}'::jsonb OR length(link_url)>1000 OR link_url !~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?([/?#][^[:space:][:cntrl:]\\]*)?$' THEN RETURN jsonb_build_object('error','INVALID_ATTACHMENT'); END IF;
 END IF;
 INSERT INTO custom_u_production.intake_attachments_166(id,request_id,uploaded_by,kind,name,url,contents)
 VALUES(a,ident,uid,CASE WHEN op='add_file' THEN 'file' ELSE 'link' END,nm,link_url,b) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','ATTACHMENT_EXISTS'); END IF;
 INSERT INTO custom_u_production.intake_events_166(request_id,actor_id,action,status,note) VALUES(ident,uid,op,ref.status,nm);
 RETURN jsonb_build_object('saved',true);
EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value OR invalid_escape_sequence OR check_violation THEN
 RETURN jsonb_build_object('error','INVALID_ATTACHMENT');
END $$;
-- Dedicated private buckets; the TEST and LIVE object stores do not overlap.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('custom-u-intake-test-167','custom-u-intake-test-167',false,5242880,ARRAY['application/octet-stream']),
       ('custom-u-intake-live-167','custom-u-intake-live-167',false,5242880,ARRAY['application/octet-stream'])
 ON CONFLICT(id) DO NOTHING;
DO $bucket_guard$
BEGIN
 IF (SELECT count(*) FROM storage.buckets b WHERE b.id IN ('custom-u-intake-test-167','custom-u-intake-live-167')
  AND b.public=false AND b.file_size_limit=5242880)<>2 THEN
  RAISE EXCEPTION 'Unexpected intake bucket privacy or limits';
 END IF;
END
$bucket_guard$;
CREATE TABLE IF NOT EXISTS custom_u_production.intake_objects_167 (
 id uuid PRIMARY KEY, request_id uuid NOT NULL REFERENCES custom_u_production.intake_requests_166(id),
 uploaded_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 kind text NOT NULL CHECK(kind IN ('file','link')), name text NOT NULL, url text,
 bucket text, object_path text, size_bytes integer, sha256 text,
 state text NOT NULL CHECK(state IN ('pending','stored')),
 CHECK ((kind='file' AND object_path IS NOT NULL AND bucket IS NOT NULL AND size_bytes BETWEEN 1 AND 5242880 AND sha256~'^[0-9a-f]{64}$' AND url IS NULL)
  OR (kind='link' AND state='stored' AND url IS NOT NULL AND object_path IS NULL AND bucket IS NULL)),
 UNIQUE(bucket,object_path)
);
CREATE INDEX IF NOT EXISTS intake_objects_167_request_idx ON custom_u_production.intake_objects_167(request_id,created_at);
ALTER TABLE custom_u_production.intake_objects_167 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE custom_u_production.intake_objects_167 FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.intake_participant_167(r custom_u_production.intake_requests_166,me jsonb)
 RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(me->>'role'='admin' OR r.requester=auth.uid()
   OR r.status<>'draft' AND (r.assignee=auth.uid() OR custom_u_production.can_102('jobs.edit')),false)
$$;
REVOKE ALL ON FUNCTION custom_u_production.intake_participant_167(custom_u_production.intake_requests_166,jsonb) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.intake_storage_167(b text,path text,writing boolean)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ref custom_u_production.intake_requests_166%ROWTYPE; f custom_u_production.intake_objects_167%ROWTYPE; me jsonb;
BEGIN
 IF auth.uid() IS NULL OR b NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167')
   OR length(path)<>73 OR NOT EXISTS(SELECT 1 FROM storage.buckets x WHERE x.id=b AND x.public=false) THEN RETURN false; END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL OR NOT (me->>'role'='admin' OR coalesce(custom_u_production.can_102('jobs.view'),false)) THEN RETURN false; END IF;
 SELECT * INTO f FROM custom_u_production.intake_objects_167 x WHERE x.bucket=b AND x.object_path=path;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO ref FROM custom_u_production.intake_requests_166 x WHERE x.id=f.request_id;
 IF NOT FOUND OR ref.is_test IS DISTINCT FROM (b='custom-u-intake-test-167')
  OR NOT ref.is_test AND NOT custom_u_production.intake_live_available_167()
  OR NOT custom_u_production.intake_participant_167(ref,me) THEN RETURN false; END IF;
 IF writing THEN RETURN f.state='pending' AND f.uploaded_by=auth.uid() AND ref.status NOT IN ('completed','cancelled'); END IF;
 RETURN f.state='stored' OR f.state='pending' AND f.uploaded_by=auth.uid();
END $$;
REVOKE ALL ON FUNCTION custom_u_production.intake_storage_167(text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.intake_storage_167(text,text,boolean) TO authenticated;
DROP POLICY IF EXISTS intake_167_anon_guard ON storage.objects;
CREATE POLICY intake_167_anon_guard ON storage.objects AS RESTRICTIVE FOR ALL TO anon
 USING (bucket_id NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167'))
 WITH CHECK (bucket_id NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167'));
DROP POLICY IF EXISTS intake_167_select_guard ON storage.objects;
CREATE POLICY intake_167_select_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167') OR custom_u_production.intake_storage_167(bucket_id,name,false));
DROP POLICY IF EXISTS intake_167_select ON storage.objects;
CREATE POLICY intake_167_select ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
 USING (bucket_id IN ('custom-u-intake-test-167','custom-u-intake-live-167') AND custom_u_production.intake_storage_167(bucket_id,name,false));
DROP POLICY IF EXISTS intake_167_insert_guard ON storage.objects;
CREATE POLICY intake_167_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167') OR custom_u_production.intake_storage_167(bucket_id,name,true));
DROP POLICY IF EXISTS intake_167_insert ON storage.objects;
CREATE POLICY intake_167_insert ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id IN ('custom-u-intake-test-167','custom-u-intake-live-167') AND custom_u_production.intake_storage_167(bucket_id,name,true));
DROP POLICY IF EXISTS intake_167_update_guard ON storage.objects;
CREATE POLICY intake_167_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (bucket_id NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167'))
 WITH CHECK (bucket_id NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167'));
DROP POLICY IF EXISTS intake_167_delete_guard ON storage.objects;
CREATE POLICY intake_167_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING (bucket_id NOT IN ('custom-u-intake-test-167','custom-u-intake-live-167'));
CREATE OR REPLACE FUNCTION custom_u_production.intake_acquire_167(p jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='15s' AS $$
DECLARE me jsonb; uid uuid:=auth.uid(); v_test boolean; ident uuid; id2 uuid; ref custom_u_production.intake_requests_166%ROWTYPE; f custom_u_production.intake_objects_167%ROWTYPE; op text; b text; path text; nm text; u text; sz int; h text; exists_file boolean;
BEGIN
 IF uid IS NULL OR NOT coalesce(custom_u_production.jobs_access_103('{"op":"get"}'::jsonb),false) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>5000
  OR coalesce(p->>'mode','test') NOT IN ('test','live') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 v_test:=coalesce(p->>'mode','test')='test';p:=p-'mode';
 IF NOT v_test AND NOT custom_u_production.intake_live_available_167() THEN RETURN jsonb_build_object('error','LIVE_INTAKE_DISABLED'); END IF;
 b:=CASE WHEN v_test THEN 'custom-u-intake-test-167' ELSE 'custom-u-intake-live-167' END;
 IF NOT EXISTS(SELECT 1 FROM storage.buckets x WHERE x.id=b AND x.public=false) THEN RETURN jsonb_build_object('error','PRIVATE_STORAGE_REQUIRED'); END IF;
 ident:=(p->>'id')::uuid;op:=p->>'op';
 SELECT * INTO ref FROM custom_u_production.intake_requests_166 x WHERE x.id=ident AND x.is_test=v_test FOR UPDATE;
 IF NOT FOUND OR NOT custom_u_production.intake_participant_167(ref,me) THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF op='list' AND p-ARRAY['op','id']='{}'::jsonb THEN
  RETURN jsonb_build_object('can_add',ref.status NOT IN ('completed','cancelled'),
    'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'name',x.name,'url',x.url,'size',x.size_bytes)
     ORDER BY x.created_at,x.id),'[]') FROM custom_u_production.intake_objects_167 x WHERE x.request_id=ident AND x.state='stored'));
 END IF;
 id2:=(p->>'attachment_id')::uuid;
 IF id2 IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 path:=ident::text||'/'||id2::text;
 SELECT * INTO f FROM custom_u_production.intake_objects_167 x WHERE x.id=id2 AND x.request_id=ident;
 exists_file:=FOUND;
 IF op='download' AND p-ARRAY['op','id','attachment_id']='{}'::jsonb THEN
  IF NOT exists_file OR f.kind<>'file' OR f.state<>'stored' OR f.bucket<>b OR f.object_path<>path THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  RETURN jsonb_build_object('data',to_jsonb(f)-'uploaded_by');
 END IF;
 IF ref.status IN ('completed','cancelled') THEN RETURN jsonb_build_object('error','REQUEST_CLOSED'); END IF;
 IF op='store' THEN
  IF p-ARRAY['op','id','attachment_id']<>'{}'::jsonb OR NOT exists_file OR f.kind<>'file' OR f.uploaded_by<>uid OR f.bucket<>b OR f.object_path<>path THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  IF f.state='stored' THEN RETURN jsonb_build_object('saved',true); END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.objects x WHERE x.bucket_id=b AND x.name=path AND x.metadata->>'size'=f.size_bytes::text) THEN RETURN jsonb_build_object('error','FILE_INTEGRITY_FAILED'); END IF;
  UPDATE custom_u_production.intake_objects_167 SET state='stored' WHERE id=id2;
  INSERT INTO custom_u_production.intake_events_166(request_id,actor_id,action,status,note) VALUES(ident,uid,'add_file',ref.status,f.name);
  RETURN jsonb_build_object('saved',true);
 END IF;
 nm:=trim(coalesce(p->>'name',''));
 IF length(nm)<1 OR length(nm)>160 OR nm ~ '[[:cntrl:]/\\]' THEN RETURN jsonb_build_object('error','INVALID_ATTACHMENT'); END IF;
 IF op='reserve' THEN
  IF p-ARRAY['op','id','attachment_id','name','size','sha256']<>'{}'::jsonb
   OR nm !~* '\.(pdf|docx|xlsx|csv|txt|png|jpe?g|webp|gif|tiff?|mp4|mov|mp3|wav)$'
   OR coalesce(p->>'size','')!~'^[1-9][0-9]{0,6}$' OR coalesce(p->>'sha256','')!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','INVALID_ATTACHMENT'); END IF;
  sz:=(p->>'size')::int;h:=p->>'sha256';
  IF sz>5242880 THEN RETURN jsonb_build_object('error','ATTACHMENT_TOO_LARGE'); END IF;
  IF exists_file THEN
   IF f.kind<>'file' OR f.uploaded_by<>uid OR f.bucket<>b OR f.object_path<>path OR f.name<>nm OR f.size_bytes<>sz OR f.sha256<>h THEN RETURN jsonb_build_object('error','ATTACHMENT_EXISTS'); END IF;
   RETURN jsonb_build_object('data',to_jsonb(f)-'uploaded_by');
  END IF;
 ELSIF op='add_link' THEN
  u:=trim(coalesce(p->>'url',''));
  IF p-ARRAY['op','id','attachment_id','name','url']<>'{}'::jsonb OR length(u)>1000 OR u !~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?([/?#][^[:space:][:cntrl:]\\]*)?$'
   THEN RETURN jsonb_build_object('error','INVALID_ATTACHMENT'); END IF;
  IF exists_file THEN
   IF f.kind='link' AND f.uploaded_by=uid AND f.name=nm AND f.url=u THEN RETURN jsonb_build_object('saved',true); END IF;
   RETURN jsonb_build_object('error','ATTACHMENT_EXISTS');
  END IF;
 ELSE RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 IF (SELECT count(*) FROM custom_u_production.intake_objects_167 x WHERE x.request_id=ident)>=12 THEN RETURN jsonb_build_object('error','ATTACHMENT_LIMIT'); END IF;
 IF op='add_link' THEN
  INSERT INTO custom_u_production.intake_objects_167(id,request_id,uploaded_by,kind,name,url,state) VALUES(id2,ident,uid,'link',nm,u,'stored');
  INSERT INTO custom_u_production.intake_events_166(request_id,actor_id,action,status,note) VALUES(ident,uid,'add_link',ref.status,nm);
  RETURN jsonb_build_object('saved',true);
 END IF;
 INSERT INTO custom_u_production.intake_objects_167(id,request_id,uploaded_by,kind,name,bucket,object_path,size_bytes,sha256,state)
  VALUES(id2,ident,uid,'file',nm,b,path,sz,h,'pending') RETURNING * INTO f;
 RETURN jsonb_build_object('data',to_jsonb(f)-'uploaded_by');
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR check_violation OR unique_violation THEN RETURN jsonb_build_object('error','INVALID_ATTACHMENT');
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_intake_objects_167(payload jsonb) RETURNS jsonb
 LANGUAGE sql SET search_path='' AS $$ SELECT custom_u_production.intake_acquire_167(payload) $$;
REVOKE ALL ON FUNCTION public.custom_u_intake_objects_167(jsonb),custom_u_production.intake_acquire_167(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_intake_objects_167(jsonb),custom_u_production.intake_acquire_167(jsonb) TO authenticated;
