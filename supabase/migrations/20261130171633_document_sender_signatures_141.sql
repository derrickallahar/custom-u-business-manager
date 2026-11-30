-- 141: current-user business signature, with administrator-managed names and titles.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION custom_u_production.team_rpc_116(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE u uuid:=auth.uid();who jsonb;op text:=payload->>'op';manager boolean;admin boolean;t timestamptz:=custom_u_production.hr_now_115();target uuid;ident uuid;rid uuid;k text;d jsonb;v text;items jsonb;result jsonb;norm jsonb;old custom_u_production.team_records_116%ROWTYPE;other custom_u_production.team_records_116%ROWTYPE;receipt custom_u_production.team_requests_116%ROWTYPE;raw bytea;digest text;n bigint;cursor_id bigint;page integer;allowed text[];
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=u FOR SHARE;PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=u FOR SHARE;
 who:=custom_u_production.session_access_102();IF u IS NULL OR who IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>7100000 THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
 admin:=who->>'role'='admin';
 -- Share the HR lock so manager changes and sensitive operations cannot race.
 PERFORM pg_advisory_xact_lock(115,115);
 manager:=admin OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u AND data->'active'='true');
 IF op='document_sender' THEN
  IF payload-ARRAY['op']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');END IF;
  SELECT data INTO d FROM custom_u_production.team_records_116 WHERE kind='profile' AND employee_id=u;
  RETURN jsonb_build_object('user_id',u,'name',coalesce(left(btrim(d->>'full_name'),100),''),'title',coalesce(left(btrim(d->>'job_title'),120),''),'email',(SELECT email FROM auth.users WHERE id=u));
 END IF;
 IF op='status' THEN
  RETURN jsonb_build_object('user_id',u,'manager',manager,'admin',admin,'onboarding_required',NOT EXISTS(SELECT 1 FROM custom_u_production.team_records_116 WHERE kind='intake' AND employee_id=u),
   'unread_messages',(SELECT count(*) FROM custom_u_production.team_messages_116 m LEFT JOIN custom_u_production.team_reads_116 r ON r.reader_id=u AND r.peer_id=m.sender_id WHERE m.recipient_id=u AND m.id>coalesce(r.last_message_id,0)),
   'bulletins_due',(SELECT count(*) FROM custom_u_production.team_records_116 b WHERE b.kind='bulletin' AND b.data->>'state'='published' AND b.data->'require_ack'='true' AND NOT EXISTS(SELECT 1 FROM custom_u_production.team_acks_116 a WHERE a.bulletin_id=b.id AND a.version=b.version AND a.user_id=u)));
 END IF;
 IF op='directory' THEN
  RETURN jsonb_build_object('people',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'email',au.email,'active',m.active AND (m.role='admin' OR coalesce(sa.active,false)),
   'unread',(SELECT count(*) FROM custom_u_production.team_messages_116 msg LEFT JOIN custom_u_production.team_reads_116 rr ON rr.reader_id=u AND rr.peer_id=m.user_id WHERE msg.sender_id=m.user_id AND msg.recipient_id=u AND msg.id>coalesce(rr.last_message_id,0))) ORDER BY au.email),'[]') FROM custom_u_production.staff_members m JOIN auth.users au ON au.id=m.user_id LEFT JOIN custom_u_production.staff_access_102 sa ON sa.user_id=m.user_id WHERE manager OR m.active AND (m.role='admin' OR sa.active) OR EXISTS(SELECT 1 FROM custom_u_production.team_messages_116 msg WHERE msg.sender_id=u AND msg.recipient_id=m.user_id OR msg.sender_id=m.user_id AND msg.recipient_id=u)));
 END IF;
 IF op IN ('profile','document','audit') THEN
  IF NOT manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF op='profile' THEN
   target:=(payload->>'employee_id')::uuid;IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=target) THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
   RETURN jsonb_build_object('profile',(SELECT to_jsonb(r) FROM custom_u_production.team_records_116 r WHERE kind='profile' AND employee_id=target),'intake',(SELECT to_jsonb(r) FROM custom_u_production.team_records_116 r WHERE kind='intake' AND employee_id=target),
    'documents',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY created_at DESC,id),'[]') FROM custom_u_production.team_records_116 r WHERE kind='document' AND employee_id=target),'document_bytes',(SELECT coalesce(sum(octet_length(content)),0) FROM custom_u_production.team_files_116));
  END IF;
  ident:=(payload->>'id')::uuid;SELECT * INTO old FROM custom_u_production.team_records_116 WHERE id=ident;
  IF old.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF op='audit' THEN RETURN jsonb_build_object('data',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY id),'[]') FROM custom_u_production.team_audit_116 a WHERE record_id=ident));END IF;
  IF old.kind<>'document' THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  SELECT content INTO raw FROM custom_u_production.team_files_116 WHERE id=ident;
  RETURN jsonb_build_object('data',to_jsonb(old),'content_base64',replace(encode(raw,'base64'),E'\n',''));
 END IF;
 IF op='board' THEN
  page:=coalesce((payload->>'page')::integer,1);IF page<1 OR page>100000 THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  RETURN jsonb_build_object('data',(SELECT coalesce(jsonb_agg(to_jsonb(b)||jsonb_build_object('acknowledged',EXISTS(SELECT 1 FROM custom_u_production.team_acks_116 a WHERE a.bulletin_id=b.id AND a.version=b.version AND a.user_id=u),'acknowledgements',CASE WHEN manager THEN (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.acknowledged_at),'[]') FROM custom_u_production.team_acks_116 a WHERE a.bulletin_id=b.id AND a.version=b.version) ELSE '[]'::jsonb END) ORDER BY (b.data->>'pinned')::boolean DESC,b.updated_at DESC,b.id),'[]') FROM (SELECT * FROM custom_u_production.team_records_116 r WHERE kind='bulletin' AND (data->>'state'='published' OR manager AND payload->>'state'='all') ORDER BY (data->>'pinned')::boolean DESC,updated_at DESC,id OFFSET (page-1)*25 LIMIT 25) b),
   'total',(SELECT count(*) FROM custom_u_production.team_records_116 WHERE kind='bulletin' AND (data->>'state'='published' OR manager AND payload->>'state'='all')),'page',page);
 END IF;
 IF op='messages' THEN
  target:=(payload->>'peer_id')::uuid;cursor_id:=coalesce((payload->>'before')::bigint,9223372036854775807);
  IF target IS NULL OR target=u OR cursor_id<1 THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]') INTO items FROM (SELECT * FROM custom_u_production.team_messages_116 WHERE ((sender_id=u AND recipient_id=target) OR (sender_id=target AND recipient_id=u)) AND id<cursor_id ORDER BY id DESC LIMIT 50) m;
  RETURN jsonb_build_object('data',items,'has_more',EXISTS(SELECT 1 FROM custom_u_production.team_messages_116 WHERE ((sender_id=u AND recipient_id=target) OR (sender_id=target AND recipient_id=u)) AND id<coalesce((items->0->>'id')::bigint,0)));
 END IF;
 IF op NOT IN ('submit_identifiers','profile_save','document_add','document_active','board_save','ack_board','send','read') OR op IS NULL THEN RETURN jsonb_build_object('error','INVALID_OPERATION');END IF;
 IF op IN ('profile_save','document_add','document_active','board_save') AND NOT manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 allowed:=CASE op
 WHEN 'submit_identifiers' THEN ARRAY['op','request_id','nib_number','drivers_license_number','passport_number']
 WHEN 'profile_save' THEN ARRAY['op','request_id','employee_id','version','data']
 WHEN 'document_add' THEN ARRAY['op','request_id','employee_id','filename','category','expiry_date','content_base64']
 WHEN 'document_active' THEN ARRAY['op','request_id','id','version','active']
 WHEN 'board_save' THEN ARRAY['op','request_id','id','version','title','body','state','pinned','require_ack']
 WHEN 'ack_board' THEN ARRAY['op','request_id','id','version']
 WHEN 'send' THEN ARRAY['op','request_id','peer_id','body']
 WHEN 'read' THEN ARRAY['op','request_id','peer_id','last_message_id'] END;
 IF payload-allowed<>'{}' OR coalesce(payload->>'request_id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' OR payload ? 'version' AND (jsonb_typeof(payload->'version') IS DISTINCT FROM 'number' OR payload->>'version'!~'^[0-9]{1,9}$') THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
 rid:=(payload->>'request_id')::uuid;norm:=payload;
 IF op='document_add' THEN
  IF jsonb_typeof(payload->'content_base64') IS DISTINCT FROM 'string' OR length(payload->>'content_base64')>6990508 THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  raw:=decode(payload->>'content_base64','base64');IF octet_length(raw) NOT BETWEEN 1 AND 5242880 THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  digest:=encode(sha256(raw),'hex');norm:=(payload-'content_base64')||jsonb_build_object('sha256',digest);
 END IF;
 SELECT * INTO receipt FROM custom_u_production.team_requests_116 WHERE actor_id=u AND request_id=rid;
 IF FOUND THEN IF receipt.payload=norm THEN RETURN receipt.result;ELSE RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;END IF;
 ident:=gen_random_uuid();
 IF op='submit_identifiers' THEN
  IF EXISTS(SELECT 1 FROM custom_u_production.team_records_116 WHERE kind='intake' AND employee_id=u) THEN RETURN jsonb_build_object('error','IDENTIFIERS_ALREADY_SUBMITTED');END IF;
  d:='{}';FOREACH k IN ARRAY ARRAY['nib_number','drivers_license_number','passport_number'] LOOP d:=d||jsonb_build_object(k,custom_u_production.hr_text_115(payload->k,60));END LOOP;
  IF d->>'nib_number'='' AND d->>'drivers_license_number'='' AND d->>'passport_number'='' THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  PERFORM custom_u_production.team_put_116(ident,'intake',u,d,u,t);
  SELECT * INTO old FROM custom_u_production.team_records_116 WHERE kind='profile' AND employee_id=u;
  IF old.id IS NULL THEN SELECT jsonb_object_agg(key,''::text) INTO items FROM unnest(ARRAY['full_name','birth_date','nib_number','drivers_license_number','passport_number','phone','personal_email','address','emergency_name','emergency_relationship','emergency_phone','job_title','department','start_date','end_date','notes']) AS key; ELSE items:=old.data;END IF;
  FOREACH k IN ARRAY ARRAY['nib_number','drivers_license_number','passport_number'] LOOP IF items->>k='' THEN items:=items||jsonb_build_object(k,d->k);END IF;END LOOP;
  PERFORM custom_u_production.team_put_116(coalesce(old.id,gen_random_uuid()),'profile',u,items,u,t);
  result:=jsonb_build_object('submitted',true);
 ELSIF op='profile_save' THEN
  target:=(payload->>'employee_id')::uuid;IF target IS NULL OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=target) THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
  SELECT * INTO old FROM custom_u_production.team_records_116 WHERE kind='profile' AND employee_id=target;
  IF (payload->>'version')::integer IS DISTINCT FROM coalesce(old.version,0) THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  d:=custom_u_production.team_profile_116(payload->'data',(t AT TIME ZONE 'America/Nassau')::date);
  IF NOT admin AND (coalesce(d->>'job_title','') IS DISTINCT FROM coalesce(old.data->>'job_title','') OR coalesce(d->>'full_name','') IS DISTINCT FROM coalesce(old.data->>'full_name','')) THEN RETURN jsonb_build_object('error','STAFF_TITLE_ADMIN_ONLY');END IF;
  result:=jsonb_build_object('data',custom_u_production.team_put_116(coalesce(old.id,ident),'profile',target,d,u,t));
 ELSIF op='document_add' THEN
  target:=(payload->>'employee_id')::uuid;IF target IS NULL OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=target) THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
  v:=custom_u_production.hr_text_115(payload->'filename',180,true);IF v~'[<>:"|?*/\\\x00-\x1F\x7F]' OR v IN ('.','..') THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  k:=CASE WHEN substring(raw FROM 1 FOR 5)=decode('255044462d','hex') AND lower(v) LIKE '%.pdf' THEN 'application/pdf' WHEN substring(raw FROM 1 FOR 8)=decode('89504e470d0a1a0a','hex') AND lower(v) LIKE '%.png' THEN 'image/png' WHEN substring(raw FROM 1 FOR 3)=decode('ffd8ff','hex') AND (lower(v) LIKE '%.jpg' OR lower(v) LIKE '%.jpeg') THEN 'image/jpeg' ELSE NULL END;
  IF k IS NULL OR coalesce(payload->>'category','') NOT IN ('Police record','Reference','Driver licence','Passport','Employment contract','Other') THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  IF custom_u_production.hr_text_115(payload->'expiry_date',10)<>'' THEN PERFORM custom_u_production.hr_date_115(payload->'expiry_date');END IF;
  IF (SELECT coalesce(sum(octet_length(content)),0) FROM custom_u_production.team_files_116)+octet_length(raw)>31457280 THEN RAISE EXCEPTION 'TEAM_STORAGE_LIMIT';END IF;
  d:=jsonb_build_object('filename',v,'mime',k,'size_bytes',octet_length(raw),'sha256',digest,'category',payload->>'category','expiry_date',payload->>'expiry_date','active',true,'uploaded_by',u);
  result:=jsonb_build_object('data',custom_u_production.team_put_116(ident,'document',target,d,u,t));INSERT INTO custom_u_production.team_files_116 VALUES(ident,raw);
 ELSIF op='document_active' THEN
  SELECT * INTO old FROM custom_u_production.team_records_116 WHERE id=(payload->>'id')::uuid AND kind='document';
  IF old.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF (payload->>'version')::integer IS DISTINCT FROM old.version THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF jsonb_typeof(payload->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  result:=jsonb_build_object('data',custom_u_production.team_put_116(old.id,'document',old.employee_id,old.data||jsonb_build_object('active',payload->'active'),u,t));
 ELSIF op='board_save' THEN
  IF payload ? 'id' THEN SELECT * INTO old FROM custom_u_production.team_records_116 WHERE id=(payload->>'id')::uuid AND kind='bulletin';IF old.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;END IF;
  IF (payload->>'version')::integer IS DISTINCT FROM coalesce(old.version,0) THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF coalesce(payload->>'state','') NOT IN ('draft','published','archived') OR jsonb_typeof(payload->'pinned') IS DISTINCT FROM 'boolean' OR jsonb_typeof(payload->'require_ack') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  d:=jsonb_build_object('title',custom_u_production.hr_text_115(payload->'title',160,true),'body',custom_u_production.hr_text_115(payload->'body',12000,true),'state',payload->>'state','pinned',payload->'pinned','require_ack',payload->'require_ack','author_id',coalesce(old.data->>'author_id',u::text),'updated_by',u);
  result:=jsonb_build_object('data',custom_u_production.team_put_116(coalesce(old.id,ident),'bulletin',NULL,d,u,t));
 ELSIF op='ack_board' THEN
  SELECT * INTO old FROM custom_u_production.team_records_116 WHERE id=(payload->>'id')::uuid AND kind='bulletin' AND data->>'state'='published';
  IF old.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF (payload->>'version')::integer IS DISTINCT FROM old.version THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  INSERT INTO custom_u_production.team_acks_116 VALUES(old.id,old.version,u,t) ON CONFLICT DO NOTHING;result:=jsonb_build_object('acknowledged',true);
 ELSIF op IN ('send','read') THEN
  target:=(payload->>'peer_id')::uuid;IF target IS NULL OR target=u THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
  IF op='send' THEN
   IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members m LEFT JOIN custom_u_production.staff_access_102 a ON a.user_id=m.user_id WHERE m.user_id=target AND m.active AND (m.role='admin' OR a.active)) THEN RETURN jsonb_build_object('error','RECIPIENT_UNAVAILABLE');END IF;
   IF (SELECT count(*) FROM custom_u_production.team_messages_116 WHERE sender_id=u AND sent_at>t-interval '1 minute')>=60 THEN RETURN jsonb_build_object('error','MESSAGE_RATE_LIMIT');END IF;
   v:=custom_u_production.hr_text_115(payload->'body',4000,true);
   INSERT INTO custom_u_production.team_messages_116(sender_id,recipient_id,body,sent_at) VALUES(u,target,v,t) RETURNING to_jsonb(custom_u_production.team_messages_116.*) INTO d;
   result:=jsonb_build_object('data',d);
  ELSE
   IF jsonb_typeof(payload->'last_message_id') IS DISTINCT FROM 'number' OR payload->>'last_message_id'!~'^[0-9]{1,16}$' THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
   SELECT max(id) INTO n FROM custom_u_production.team_messages_116 WHERE sender_id=target AND recipient_id=u AND id<=(payload->>'last_message_id')::bigint;
   IF n IS NOT NULL THEN INSERT INTO custom_u_production.team_reads_116 VALUES(u,target,n) ON CONFLICT(reader_id,peer_id) DO UPDATE SET last_message_id=greatest(custom_u_production.team_reads_116.last_message_id,excluded.last_message_id);END IF;
   RETURN jsonb_build_object('read',true);
  END IF;
 END IF;
 INSERT INTO custom_u_production.team_requests_116 VALUES(u,rid,norm,result,t);
 IF custom_u_production.team_budget_116()>65000000 THEN RAISE EXCEPTION 'TEAM_STORAGE_LIMIT';END IF;
 RETURN result;
EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range OR check_violation OR unique_violation THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');
 WHEN raise_exception THEN IF SQLERRM IN ('INVALID_HR_DATA','INVALID_TEAM_DATA','TEAM_STORAGE_LIMIT') THEN RETURN jsonb_build_object('error',CASE WHEN SQLERRM='TEAM_STORAGE_LIMIT' THEN SQLERRM ELSE 'INVALID_TEAM_DATA' END);ELSE RAISE;END IF;
END $function$

;
-- No profile ID parameter: only the authenticated person's business identity is returned.
CREATE OR REPLACE FUNCTION public.custom_u_document_sender_141() RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT custom_u_production.team_rpc_116('{"op":"document_sender"}'::jsonb) $f$;
REVOKE ALL ON FUNCTION public.custom_u_document_sender_141() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_document_sender_141() TO authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.proof_staff_135(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $f$
DECLARE identity jsonb;me jsonb;op text;q custom_u_production.proofs_135;c custom_u_production.crm_records_093;eid uuid;pid uuid;v integer;rows jsonb;assets jsonb;secret text;payload jsonb;ex numeric;im jsonb;mail custom_u_production.proof_emails_135;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=auth.uid() FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=auth.uid() FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF auth.uid() IS NULL OR me IS NULL OR NOT custom_u_production.can_102('products.view') OR NOT custom_u_production.can_102('customers.view') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>6500000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 op:=p->>'op';
 IF op='signed' THEN
  SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
  IF secret IS NULL OR custom_u_production.email_hmac_109(E'proof-staff135\n'||(p->>'message'),secret) IS DISTINCT FROM p->>'signature' THEN RETURN jsonb_build_object('error','INVALID_SIGNATURE');END IF;
  payload:=(p->>'message')::jsonb;ex:=(payload->>'expires')::numeric;
  IF payload->>'actor_id' IS DISTINCT FROM auth.uid()::text OR ex IS NULL OR ex<extract(epoch FROM clock_timestamp()) OR ex>extract(epoch FROM clock_timestamp())+120 THEN RETURN jsonb_build_object('error','INVALID_SIGNATURE');END IF;
  p:=payload->'payload';op:=p->>'op';
  IF op NOT IN ('save','claim_mail','settle_mail') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 ELSIF op NOT IN ('list','get','notifications','read') THEN RETURN jsonb_build_object('error','INVALID_SIGNATURE');END IF;
 IF op='list' THEN
  SELECT coalesce(jsonb_agg(t ORDER BY t.updated_at DESC),'[]') INTO rows FROM (
   SELECT x.id,x.number,x.version,x.customer_snapshot->>'name' customer,x.data->>'title' title,x.updated_at,
    coalesce((SELECT decision FROM custom_u_production.proof_responses_135 WHERE proof_id=x.id AND proof_version=x.version AND NOT is_test),CASE WHEN EXISTS(SELECT 1 FROM custom_u_production.proof_emails_135 WHERE document_id=x.id AND document_version=x.version AND NOT test_delivery AND state<>'rejected') THEN 'awaiting' ELSE 'draft' END) status
   FROM custom_u_production.proofs_135 x WHERE (x.number||' '||(x.data->>'title')||' '||(x.customer_snapshot->>'name')) ILIKE '%'||left(coalesce(p->>'q',''),100)||'%'
   ORDER BY x.updated_at DESC LIMIT 50 OFFSET greatest(0,least(10000,coalesce((p->>'page')::int,1)-1))*50) t;
  identity:=custom_u_production.team_rpc_116('{"op":"document_sender"}'::jsonb);
  RETURN jsonb_build_object('data',rows,'defaults',jsonb_build_object('prepared_by',identity->>'name','prepared_title',identity->>'title','prepared_email',identity->>'email'));
 ELSIF op='notifications' THEN
  SELECT coalesce(jsonb_agg(t ORDER BY t.responded_at DESC),'[]') INTO rows FROM (
   SELECT r.*,pq.number,n.read_at,a.state email_state FROM custom_u_production.proof_notifications_135 n JOIN custom_u_production.proof_responses_135 r ON r.id=n.response_id JOIN custom_u_production.proofs_135 pq ON pq.id=r.proof_id LEFT JOIN custom_u_production.proof_alert_mail_135 a ON a.response_id=r.id WHERE n.user_id=auth.uid() ORDER BY r.responded_at DESC LIMIT 100) t;
  RETURN jsonb_build_object('data',rows,'unread',(SELECT count(*) FROM custom_u_production.proof_notifications_135 WHERE user_id=auth.uid() AND read_at IS NULL));
 ELSIF op='read' THEN
  UPDATE custom_u_production.proof_notifications_135 SET read_at=coalesce(read_at,now()) WHERE response_id=(p->>'id')::uuid AND user_id=auth.uid();
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;RETURN jsonb_build_object('ok',true);
 END IF;
 pid:=(p->>'id')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended(pid::text,135));
 SELECT * INTO q FROM custom_u_production.proofs_135 WHERE id=pid FOR UPDATE;
 IF op='save' THEN
  IF NOT custom_u_production.can_102('products.edit') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF coalesce(q.version,0)<>(p->>'version')::integer THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF me->>'role'<>'admin' THEN
   IF q.id IS NULL THEN
    identity:=custom_u_production.team_rpc_116('{"op":"document_sender"}'::jsonb);
    IF nullif(btrim(identity->>'name'),'') IS NULL THEN RETURN jsonb_build_object('error','STAFF_SIGNATURE_REQUIRED');END IF;
    identity:=jsonb_build_object('prepared_by',identity->>'name','prepared_title',identity->>'title','prepared_email',identity->>'email');
   ELSE identity:=q.data;END IF;
   IF p->'data'->>'prepared_title' IS DISTINCT FROM identity->>'prepared_title' THEN RETURN jsonb_build_object('error','PROOF_TITLE_ADMIN_ONLY');END IF;
   IF p->'data'->>'prepared_by' IS DISTINCT FROM identity->>'prepared_by' OR p->'data'->>'prepared_email' IS DISTINCT FROM identity->>'prepared_email' THEN RETURN jsonb_build_object('error','PROOF_IDENTITY_ADMIN_ONLY');END IF;
  END IF;
  SELECT * INTO c FROM custom_u_production.crm_records_093 WHERE id=(p->>'customer_id')::uuid AND kind='customer' AND active FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','CUSTOMER_INACTIVE');END IF;
  IF jsonb_typeof(p->'data') IS DISTINCT FROM 'object' OR jsonb_typeof(p->'images') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'images') NOT BETWEEN 1 AND 8 OR jsonb_array_length(p->'data'->'items') NOT BETWEEN 1 AND 8 THEN RETURN jsonb_build_object('error','INVALID_PROOF');END IF;
  INSERT INTO custom_u_production.proofs_135(id,version,customer_id,customer_snapshot,data,created_by,updated_by) VALUES(pid,1,c.id,c.data,p->'data',auth.uid(),auth.uid())
   ON CONFLICT(id) DO UPDATE SET version=proofs_135.version+1,customer_id=c.id,customer_snapshot=c.data,data=excluded.data,updated_by=auth.uid(),updated_at=now() RETURNING * INTO q;
  FOR im IN SELECT * FROM jsonb_array_elements(p->'images') LOOP
   IF octet_length(im::text)>700000 OR im->>'sha256' !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'INVALID_IMAGE';END IF;
   INSERT INTO custom_u_production.proof_assets_135(proof_id,sha256,data) VALUES(pid,im->>'sha256',im) ON CONFLICT DO NOTHING;
  END LOOP;
  INSERT INTO custom_u_production.proof_versions_135 VALUES(pid,q.version,to_jsonb(q));
  RETURN jsonb_build_object('data',to_jsonb(q));
 END IF;
 IF q.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 IF op='get' THEN
  v:=coalesce((p->>'version')::integer,q.version);
  SELECT record INTO rows FROM custom_u_production.proof_versions_135 WHERE proof_id=pid AND version=v;
  IF rows IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  SELECT coalesce(jsonb_agg(a.data ORDER BY a.sha256),'[]') INTO assets FROM custom_u_production.proof_assets_135 a WHERE a.proof_id=pid AND a.sha256 IN (SELECT x->>'image' FROM jsonb_array_elements(rows->'data'->'items') x);
  RETURN jsonb_build_object('data',rows,'images',assets,'current_version',q.version,
   'revisions',(SELECT jsonb_agg(jsonb_build_object('version',version,'updated_at',record->>'updated_at') ORDER BY version DESC) FROM custom_u_production.proof_versions_135 WHERE proof_id=pid),
   'responses',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY responded_at DESC),'[]') FROM custom_u_production.proof_responses_135 r WHERE proof_id=pid),
   'emails',(SELECT coalesce(jsonb_agg(to_jsonb(e)-'pdf_base64'-'message' ORDER BY created_at DESC),'[]') FROM custom_u_production.proof_emails_135 e WHERE document_id=pid));
 END IF;
 IF NOT custom_u_production.can_102('products.send') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 eid:=(p->>'email_id')::uuid;
 IF op='claim_mail' THEN
  IF q.version<>(p->>'version')::integer THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  SELECT * INTO mail FROM custom_u_production.proof_emails_135 WHERE id=eid;
  IF FOUND THEN RETURN jsonb_build_object('error','EMAIL_ALREADY_ATTEMPTED');END IF;
  payload:=p->'packet';
  IF payload->>'document_id' IS DISTINCT FROM pid::text OR payload->>'id' IS DISTINCT FROM eid::text OR (payload->>'document_version')::int<>q.version OR payload->>'document_number' IS DISTINCT FROM q.number OR octet_length(payload->>'pdf_base64')>2000000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  INSERT INTO custom_u_production.proof_emails_135(id,kind,document_id,document_version,document_number,recipient,sender,reply_to,subject,message,test_delivery,pdf_filename,pdf_sha256,pdf_base64,state,actor_id)
   VALUES(eid,'proof',pid,q.version,q.number,payload->>'recipient',payload->>'sender',payload->>'reply_to',payload->>'subject',payload->>'message',(payload->>'test_delivery')::boolean,payload->>'pdf_filename',payload->>'pdf_sha256',payload->>'pdf_base64','attempted',auth.uid()) RETURNING * INTO mail;
  RETURN jsonb_build_object('data',to_jsonb(mail));
 ELSIF op='settle_mail' THEN
  IF p->>'state' NOT IN ('accepted','rejected','uncertain') OR (p->>'state'='accepted' AND coalesce(p->>'provider_id','')!~'^[A-Za-z0-9_-]{1,100}$') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  UPDATE custom_u_production.proof_emails_135 SET state=p->>'state',provider_id=p->>'provider_id',error_code=p->>'error_code',updated_at=now() WHERE id=eid AND document_id=pid AND actor_id=auth.uid() AND state='attempted';
  RETURN jsonb_build_object('ok',FOUND);
 END IF;
 RETURN jsonb_build_object('error','INVALID_REQUEST');
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('error','INVALID_REQUEST');
END $f$;
REVOKE ALL ON FUNCTION custom_u_production.proof_staff_135(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.proof_staff_135(jsonb) TO authenticated;


NOTIFY pgrst, 'reload schema';
COMMIT;
