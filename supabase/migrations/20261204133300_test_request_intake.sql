-- Isolated TEST intake. No writes to production jobs, approvals, contacts, billing or email.
CREATE TABLE IF NOT EXISTS custom_u_production.intake_requests_166 (
 id uuid PRIMARY KEY, serial bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 kind text NOT NULL CHECK(kind IN ('work_order','graphic_request','event_order')),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','needs_info','accepted','completed','cancelled')),
 requester uuid NOT NULL, assignee uuid, source_request_id uuid REFERENCES custom_u_production.intake_requests_166(id), job_id uuid REFERENCES custom_u_production.jobs_103(id),
 details jsonb NOT NULL, version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS intake_requests_166_requester_idx ON custom_u_production.intake_requests_166(requester,serial);
CREATE INDEX IF NOT EXISTS intake_requests_166_assignee_idx ON custom_u_production.intake_requests_166(assignee,serial);
CREATE TABLE IF NOT EXISTS custom_u_production.intake_events_166 (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES custom_u_production.intake_requests_166(id),
 actor_id uuid NOT NULL, at timestamptz NOT NULL DEFAULT now(), action text NOT NULL,
 status text NOT NULL, note text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS intake_events_166_request_idx ON custom_u_production.intake_events_166(request_id,id);
ALTER TABLE custom_u_production.intake_requests_166 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.intake_events_166 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE custom_u_production.intake_requests_166,custom_u_production.intake_events_166 FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.intake_rpc_166(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='10s' AS $$
DECLARE uid uuid:=auth.uid(); me jsonb; admin boolean; editor boolean; op text; kind text; ident uuid; a uuid; job uuid;
 req custom_u_production.intake_requests_166%ROWTYPE; d jsonb; fields text[]; k text; vals jsonb; item jsonb;
 options_allowed text[]; reason text; changed boolean:=false; target text; src custom_u_production.intake_requests_166%ROWTYPE; jobrow custom_u_production.jobs_103%ROWTYPE;
BEGIN
 IF uid IS NULL OR NOT custom_u_production.jobs_access_103('{"op":"get"}'::jsonb) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 admin:=coalesce(me->>'role'='admin',false); editor:=admin OR coalesce(custom_u_production.can_102('jobs.edit'),false);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>28000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=p->>'op';
 IF op NOT IN ('list','get','save','submit','route','needs_info','accept','complete','cancel','link_job','reopen') OR op IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 IF op='list' THEN
  RETURN jsonb_build_object('editor',editor,'own_create',admin OR custom_u_production.can_102('jobs.create'),
   'graphic_create',admin OR custom_u_production.can_102('jobs.create') OR custom_u_production.can_102('artwork.upload'),
   'staff',CASE WHEN editor THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'label',au.email) ORDER BY au.email),'[]') FROM custom_u_production.staff_members s JOIN auth.users au ON au.id=s.user_id LEFT JOIN custom_u_production.staff_access_102 sa ON s.user_id=sa.user_id WHERE s.active AND (s.role='admin' OR sa.active)) ELSE '[]'::jsonb END,
   'data',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.serial DESC),'[]') FROM
    (SELECT r.id,r.serial,r.kind,r.status,r.requester,r.assignee,r.updated_at,
      r.details->>'title' title,r.details->>'client' client,r.details->>'due_date' due_date,r.details->>'priority' priority
     FROM custom_u_production.intake_requests_166 r
     WHERE admin OR r.requester=uid OR (r.assignee=uid AND r.status<>'draft') OR (editor AND r.status<>'draft') ORDER BY r.serial DESC LIMIT 100) x));
 END IF;
 IF coalesce(p->>'id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 ident:=(p->>'id')::uuid;
 SELECT * INTO req FROM custom_u_production.intake_requests_166 r WHERE r.id=ident FOR UPDATE;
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
    SELECT * INTO src FROM custom_u_production.intake_requests_166 x WHERE x.id=(p->>'source_request_id')::uuid;
    IF NOT FOUND OR src.kind=kind OR NOT (admin OR src.requester=uid OR (src.status<>'draft' AND (editor OR coalesce(src.assignee=uid,false)))) THEN
     RETURN jsonb_build_object('error','NOT_FOUND');
    END IF;
    IF lower(trim(src.details->>'client')) IS DISTINCT FROM lower(trim(d->>'client')) THEN RETURN jsonb_build_object('error','CLIENT_MISMATCH'); END IF;
   END IF;
   INSERT INTO custom_u_production.intake_requests_166(id,kind,requester,details,source_request_id,job_id)
   VALUES(ident,kind,uid,d,src.id,src.job_id) RETURNING * INTO req;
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
  SELECT * INTO jobrow FROM custom_u_production.jobs_103 j WHERE j.is_test=true AND upper(j.number)=upper(trim(p->>'job_number'));
  IF NOT FOUND THEN RETURN jsonb_build_object('error','TEST_JOB_REQUIRED'); END IF;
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
  'job',(SELECT jsonb_build_object('id',j.id,'number',j.number) FROM custom_u_production.jobs_103 j WHERE j.id=req.job_id AND j.is_test));
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR check_violation OR unique_violation OR numeric_value_out_of_range THEN
 RETURN jsonb_build_object('error','INVALID_REQUEST');
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_intake_166(payload jsonb) RETURNS jsonb
 LANGUAGE sql SET search_path='' AS $$ SELECT custom_u_production.intake_rpc_166(payload) $$;
REVOKE ALL ON FUNCTION public.custom_u_intake_166(jsonb),custom_u_production.intake_rpc_166(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_intake_166(jsonb),custom_u_production.intake_rpc_166(jsonb) TO authenticated;

-- Private, capped document attachments for synthetic TEST requests only.
CREATE TABLE IF NOT EXISTS custom_u_production.intake_attachments_166 (
 id uuid PRIMARY KEY, request_id uuid NOT NULL REFERENCES custom_u_production.intake_requests_166(id),
 uploaded_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 kind text NOT NULL CHECK(kind IN ('file','link')), name text NOT NULL, url text, contents bytea,
 CHECK ((kind='file' AND contents IS NOT NULL AND url IS NULL) OR (kind='link' AND url IS NOT NULL AND contents IS NULL))
);
CREATE INDEX IF NOT EXISTS intake_attachments_166_request_idx ON custom_u_production.intake_attachments_166(request_id,created_at);
ALTER TABLE custom_u_production.intake_attachments_166 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE custom_u_production.intake_attachments_166 FROM PUBLIC,anon,authenticated;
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
 SELECT * INTO ref FROM custom_u_production.intake_requests_166 r WHERE r.id=ident FOR UPDATE;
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
CREATE OR REPLACE FUNCTION public.custom_u_intake_attachments_166(payload jsonb) RETURNS jsonb
 LANGUAGE sql SET search_path='' AS $$ SELECT custom_u_production.intake_attachments_rpc_166(payload) $$;
REVOKE ALL ON FUNCTION public.custom_u_intake_attachments_166(jsonb),custom_u_production.intake_attachments_rpc_166(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_intake_attachments_166(jsonb),custom_u_production.intake_attachments_rpc_166(jsonb) TO authenticated;
