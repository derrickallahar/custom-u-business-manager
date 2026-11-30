-- Customer document titles and administrator-entered missed workdays.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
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
  IF NOT admin AND coalesce(d->>'job_title','') IS DISTINCT FROM coalesce(old.data->>'job_title','') THEN RETURN jsonb_build_object('error','STAFF_TITLE_ADMIN_ONLY');END IF;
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
CREATE OR REPLACE FUNCTION custom_u_production.proof_staff_135(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $f$
DECLARE me jsonb;op text;q custom_u_production.proofs_135;c custom_u_production.crm_records_093;eid uuid;pid uuid;v integer;rows jsonb;assets jsonb;secret text;payload jsonb;ex numeric;im jsonb;mail custom_u_production.proof_emails_135;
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
  RETURN jsonb_build_object('data',rows,'defaults',
   coalesce((SELECT jsonb_build_object('prepared_by',data->>'prepared_by','prepared_title',data->>'prepared_title','prepared_email',data->>'prepared_email') FROM custom_u_production.proofs_135 WHERE updated_by=auth.uid() ORDER BY updated_at DESC LIMIT 1),'{}'::jsonb)
   ||coalesce((SELECT jsonb_build_object('prepared_by',data->>'full_name') FROM custom_u_production.team_records_116 WHERE kind='profile' AND employee_id=auth.uid() AND nullif(btrim(data->>'full_name'),'') IS NOT NULL),'{}'::jsonb)
   ||CASE WHEN me->>'role'<>'admin' THEN jsonb_build_object('prepared_title',coalesce((SELECT left(data->>'job_title',120) FROM custom_u_production.team_records_116 WHERE kind='profile' AND employee_id=auth.uid()),'')) ELSE '{}'::jsonb END);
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
    SELECT left(data->>'job_title',120) INTO secret FROM custom_u_production.team_records_116 WHERE kind='profile' AND employee_id=auth.uid();
    IF nullif(btrim(secret),'') IS NULL THEN RETURN jsonb_build_object('error','STAFF_TITLE_REQUIRED');END IF;
   ELSE secret:=q.data->>'prepared_title';END IF;
   IF p->'data'->>'prepared_title' IS DISTINCT FROM secret THEN RETURN jsonb_build_object('error','PROOF_TITLE_ADMIN_ONLY');END IF;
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

CREATE OR REPLACE FUNCTION custom_u_production.hr_rpc_115(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE who jsonb; u uuid:=auth.uid(); op text:=payload->>'op'; admin boolean; manager boolean; t timestamptz:=custom_u_production.hr_now_115(); today date;
 ident uuid; target uuid; rid uuid; previous custom_u_production.hr_records_115%ROWTYPE; rec custom_u_production.hr_records_115%ROWTYPE;
 d jsonb; result jsonb; receipt custom_u_production.hr_requests_115%ROWTYPE; a jsonb; items jsonb; people jsonb; k text;
 allowed text[]; day date; finish date; starttime time; sched timestamptz; started timestamptz; ended timestamptz; intervals jsonb; lastidx integer; why text; minutes integer; max_minutes integer; balance jsonb; banks jsonb;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=u FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=u FOR SHARE;
 who:=custom_u_production.session_access_102();IF u IS NULL OR who IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>64000 THEN RETURN jsonb_build_object('error','INVALID_HR_DATA');END IF;
 admin:=who->>'role'='admin';manager:=admin OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u AND data->'active'='true'::jsonb);
 today:=(t AT TIME ZONE 'America/Nassau')::date;
 IF op='device_check' THEN
  RETURN jsonb_build_object('approved',admin OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='device' AND data->>'digest'=payload->>'digest' AND data->'active'='true'::jsonb));
 END IF;
 IF op='clock_view' THEN
  IF payload-ARRAY['op']<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  SELECT * INTO rec FROM custom_u_production.hr_records_115 WHERE kind='shift' AND employee_id=u
   AND (data->>'state'='in' OR data->>'day'=today::text) ORDER BY (data->>'state'='in') DESC LIMIT 1;
  RETURN jsonb_build_object('user_id',u,'now',t,'shift',CASE WHEN rec.id IS NULL THEN NULL ELSE
   jsonb_build_object('state',rec.data->>'state','day',rec.data->>'day','last_in',coalesce(rec.data->'intervals'->-1->>'in',rec.data->'correction'->>'in'),
    'corrected',rec.data->'correction'<>'null'::jsonb,'early_review_status',custom_u_production.attendance_totals_130(rec.data,t)->>'early_review_status') END);
 END IF;
 IF op='view' THEN
  day:=custom_u_production.hr_date_115(payload->'from');finish:=custom_u_production.hr_date_115(payload->'to');IF finish<day OR finish-day>93 THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(r)||CASE WHEN r.kind='leave' THEN jsonb_build_object('notice',custom_u_production.leave_notice_128(r.data,r.created_at)) ELSE '{}'::jsonb END ORDER BY r.updated_at DESC),'[]') INTO items FROM custom_u_production.hr_records_115 r WHERE
   (r.kind IN ('manager','device') AND admin) OR
   (r.kind='policy' AND (manager OR r.data->>'status'='published')) OR
   (r.kind='ack' AND (manager OR r.employee_id=u)) OR
   (r.kind IN ('shift','early','leave','kpi') AND (manager OR r.employee_id=u) AND (
    (r.kind='shift' AND ((r.data->>'day')::date BETWEEN day AND finish OR r.data->>'state'='in' OR (custom_u_production.attendance_totals_130(r.data,t)->>'needs_review')::boolean)) OR
    (r.kind='early' AND ((r.data->>'day')::date BETWEEN day AND finish OR r.data->>'status'='pending')) OR
    (r.kind='leave' AND ((r.data->>'start_date')::date<=finish AND (r.data->>'end_date')::date>=day OR r.data->>'status'='pending')) OR
    (r.kind='kpi' AND (r.data->>'period')::date BETWEEN date_trunc('month',day)::date AND finish)));
  IF jsonb_array_length(items)>2000 THEN RETURN jsonb_build_object('error','HR_VIEW_LIMIT');END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'email',au.email,'role',m.role,'active',m.active AND (m.role='admin' OR sa.active)) ORDER BY au.email),'[]') INTO people
   FROM custom_u_production.staff_members m JOIN auth.users au ON au.id=m.user_id LEFT JOIN custom_u_production.staff_access_102 sa ON sa.user_id=m.user_id WHERE manager OR m.user_id=u;
  SELECT coalesce(jsonb_agg(custom_u_production.lieu_balance_1152(m.user_id)),'[]') INTO banks FROM custom_u_production.staff_members m WHERE manager OR m.user_id=u;
  RETURN jsonb_build_object('records',items,'people',people,'manager',manager,'admin',admin,'user_id',u,'now',t,'lieu_balances',banks);
 END IF;
 IF op='audit' THEN
  ident:=(payload->>'id')::uuid;SELECT * INTO rec FROM custom_u_production.hr_records_115 WHERE id=ident;
  IF rec.id IS NULL OR NOT (admin OR manager AND rec.kind NOT IN ('manager','device') OR rec.employee_id=u AND rec.kind IN ('shift','early','leave','kpi','ack')) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('data',(SELECT coalesce(jsonb_agg(to_jsonb(audit_row) ORDER BY audit_row.id),'[]') FROM custom_u_production.hr_audit_115 audit_row WHERE audit_row.record_id=ident));
 END IF;
 IF op IS NULL OR op NOT IN ('clock_in','clock_out','early_work_report','early_request','early_decide','leave_request','leave_decide','leave_cancel','shift_add','shift_correct','early_work_review','lieu_decide','kpi_save','kpi_progress','policy_save','policy_publish','policy_ack','manager_save','device_save') THEN RETURN jsonb_build_object('error','INVALID_OPERATION');END IF;
 IF op IN ('early_decide','leave_decide','shift_correct','early_work_review','lieu_decide','kpi_save','policy_save','policy_publish') AND NOT manager OR op IN ('manager_save','device_save','shift_add') AND NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF coalesce(payload->>'request_id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
 allowed:=CASE op
 WHEN 'clock_in' THEN ARRAY['op','request_id'] WHEN 'clock_out' THEN ARRAY['op','request_id']
 WHEN 'early_work_report' THEN ARRAY['op','request_id','id','version','kind','intervals','note']
 WHEN 'early_work_review' THEN ARRAY['op','request_id','id','version','decision','note']
 WHEN 'early_request' THEN ARRAY['op','request_id','day','start','reason']
 WHEN 'early_decide' THEN ARRAY['op','request_id','id','version','decision','note']
 WHEN 'leave_decide' THEN ARRAY['op','request_id','id','version','decision','note']
 WHEN 'leave_request' THEN ARRAY['op','request_id','start_date','end_date','leave_type','reason','lieu_minutes','start_time']
 WHEN 'lieu_decide' THEN ARRAY['op','request_id','id','version','decision','note']
 WHEN 'leave_cancel' THEN ARRAY['op','request_id','id','version','note']
 WHEN 'shift_add' THEN ARRAY['op','request_id','employee_id','start','end','reason']
 WHEN 'shift_correct' THEN ARRAY['op','request_id','id','version','start','end','reason']
 WHEN 'kpi_save' THEN ARRAY['op','request_id','id','version','employee_id','period','title','target','unit','direction','manager_note']
 WHEN 'kpi_progress' THEN ARRAY['op','request_id','id','version','actual','notes']
 WHEN 'policy_save' THEN ARRAY['op','request_id','id','version','title','body','edition']
 WHEN 'policy_publish' THEN ARRAY['op','request_id','id','version']
 WHEN 'policy_ack' THEN ARRAY['op','request_id','policy_id']
 WHEN 'manager_save' THEN ARRAY['op','request_id','employee_id','version','active']
 WHEN 'device_save' THEN ARRAY['op','request_id','digest','name','version','active'] END;
 IF (payload ? 'version' AND (jsonb_typeof(payload->'version') IS DISTINCT FROM 'number' OR coalesce(payload->>'version','')!~'^[0-9]{1,9}$')) OR payload-allowed<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
 rid:=(payload->>'request_id')::uuid;
 -- Small team: serialize transitions, approvals and corrections in one transaction.
 PERFORM pg_advisory_xact_lock(115,115);
 manager:=admin OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u AND data->'active'='true'::jsonb);
 IF op IN ('early_decide','leave_decide','shift_correct','early_work_review','lieu_decide','kpi_save','policy_save','policy_publish') AND NOT manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 SELECT * INTO receipt FROM custom_u_production.hr_requests_115 WHERE actor_id=u AND request_id=rid;
 IF FOUND THEN IF receipt.payload=payload THEN RETURN receipt.result;ELSE RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;END IF;
 IF (SELECT count(*) FROM custom_u_production.hr_audit_115)>=100000 THEN RETURN jsonb_build_object('error','HR_HISTORY_LIMIT');END IF;
 IF payload ? 'id' THEN
  ident:=(payload->>'id')::uuid;SELECT * INTO previous FROM custom_u_production.hr_records_115 WHERE id=ident FOR UPDATE;
  IF previous.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF previous.id IS NOT NULL AND (jsonb_typeof(payload->'version') IS DISTINCT FROM 'number' OR (payload->>'version')::integer<>previous.version) THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
 ELSE ident:=gen_random_uuid();END IF;
 target:=u;
 IF op IN ('clock_in','clock_out') THEN
  SELECT * INTO previous FROM custom_u_production.hr_records_115 WHERE kind='shift' AND employee_id=u AND (data->>'state'='in' OR data->>'day'=today::text) ORDER BY (data->>'state'='in') DESC LIMIT 1;
  IF op='clock_in' THEN
   IF previous.id IS NOT NULL AND previous.data->>'state'='in' THEN RETURN jsonb_build_object('error','ALREADY_CLOCKED_IN');END IF;
   sched:=(today+CASE WHEN extract(isodow FROM today)>5 THEN time '00:00' ELSE time '09:00' END) AT TIME ZONE 'America/Nassau';
   SELECT (today+(data->>'start')::time) AT TIME ZONE 'America/Nassau' INTO started FROM custom_u_production.hr_records_115 WHERE kind='early' AND employee_id=u AND data->>'day'=today::text AND data->>'status'='approved';
   sched:=coalesce(started,sched);
   IF previous.id IS NULL THEN
    d:=jsonb_build_object('day',today,'scheduled_start',sched,'regular_minutes',480,'time_policy','weekends_1153','intervals','[]'::jsonb,'state','out','correction',NULL);
   ELSE
    ident:=previous.id;d:=previous.data;
    IF d->'correction'<>'null'::jsonb THEN RETURN jsonb_build_object('error','SHIFT_CORRECTED');END IF;
   END IF;
   IF jsonb_array_length(d->'intervals')>=100 THEN RETURN jsonb_build_object('error','SHIFT_INTERVAL_LIMIT');END IF;
   intervals:=(d->'intervals')||jsonb_build_array(jsonb_build_object('in',t,'out',NULL));
   d:=d||jsonb_build_object('state','in','intervals',intervals);
  ELSE
   IF previous.id IS NULL OR previous.data->>'state'<>'in' THEN RETURN jsonb_build_object('error','NOT_CLOCKED_IN');END IF;
   ident:=previous.id;d:=previous.data;intervals:=d->'intervals';lastidx:=jsonb_array_length(intervals)-1;
   IF t-(intervals->lastidx->>'in')::timestamptz>interval '24 hours' THEN RETURN jsonb_build_object('error','MISSED_CLOCK_OUT');END IF;
   intervals:=jsonb_set(intervals,ARRAY[lastidx::text,'out'],to_jsonb(t));d:=d||jsonb_build_object('state','out','intervals',intervals);
  END IF;k:='shift';
 ELSIF op='early_request' THEN
  IF previous.id IS NOT NULL THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  day:=custom_u_production.hr_date_115(payload->'day');starttime:=custom_u_production.hr_text_115(payload->'start',5,true)::time;
  IF day<today OR day>today+366 OR extract(isodow FROM day)>5 OR starttime<time '04:00' OR starttime>=time '09:00' OR (day+starttime) AT TIME ZONE 'America/Nassau'<=t THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  IF EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='early' AND employee_id=u AND data->>'day'=day::text AND data->>'status' IN ('pending','approved')) THEN RETURN jsonb_build_object('error','REQUEST_ALREADY_EXISTS');END IF;
  k:='early';d:=jsonb_build_object('day',day,'start',to_char(starttime,'HH24:MI'),'reason',custom_u_production.hr_text_115(payload->'reason',1000,true),'status','pending');
 ELSIF op IN ('early_decide','leave_decide') THEN
  k:=CASE WHEN op='early_decide' THEN 'early' ELSE 'leave' END;
  IF previous.id IS NULL OR previous.kind<>k OR previous.data->>'status'<>'pending' THEN RETURN jsonb_build_object('error','REQUEST_NOT_PENDING');END IF;
  IF previous.employee_id=u AND NOT admin THEN RETURN jsonb_build_object('error','SELF_APPROVAL_NOT_ALLOWED');END IF;
  IF coalesce(payload->>'decision','') NOT IN ('approved','declined') THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  IF k='early' AND payload->>'decision'='approved' AND ((previous.data->>'day')::date+(previous.data->>'start')::time) AT TIME ZONE 'America/Nassau'<=t THEN RETURN jsonb_build_object('error','EARLY_APPROVAL_TOO_LATE');END IF;
  IF k='leave' AND payload->>'decision'='approved' THEN
   a:=custom_u_production.leave_notice_128(previous.data,previous.created_at);
   IF a->'eligible'='false'::jsonb THEN RETURN jsonb_build_object('error',a->>'error');END IF;
  END IF;
  IF k='leave' AND payload->>'decision'='approved' AND EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='leave' AND employee_id=previous.employee_id AND data->>'status'='approved' AND (data->>'start_date')::date<=(previous.data->>'end_date')::date AND (data->>'end_date')::date>=(previous.data->>'start_date')::date) THEN RETURN jsonb_build_object('error','LEAVE_OVERLAP');END IF;
  IF k='leave' AND previous.data->>'leave_type'='Time in lieu' AND payload->>'decision'='approved' THEN
   balance:=custom_u_production.lieu_balance_1152(previous.employee_id);
   IF (balance->>'available_minutes')::bigint<(previous.data->>'lieu_minutes')::int THEN RETURN jsonb_build_object('error','INSUFFICIENT_LIEU_BALANCE');END IF;
  END IF;
  -- Approval before the requested start also updates a clock-in made while approval was pending.
  IF k='early' AND payload->>'decision'='approved' THEN
   SELECT * INTO rec FROM custom_u_production.hr_records_115 WHERE kind='shift' AND employee_id=previous.employee_id AND data->>'day'=previous.data->>'day';
   IF rec.id IS NOT NULL THEN
    sched:=((previous.data->>'day')::date+(previous.data->>'start')::time) AT TIME ZONE 'America/Nassau';
    a:=custom_u_production.hr_put_115(rec.id,'shift',rec.employee_id,rec.data||jsonb_build_object('scheduled_start',sched),u,t);
   END IF;
  END IF;
  target:=previous.employee_id;d:=previous.data||jsonb_build_object('status',payload->>'decision','decision_note',custom_u_production.hr_text_115(payload->'note',1000),'decided_by',u,'decided_at',t);
 ELSIF op='leave_request' THEN
  IF previous.id IS NOT NULL THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  day:=custom_u_production.hr_date_115(payload->'start_date');finish:=custom_u_production.hr_date_115(payload->'end_date');
  IF finish<day OR finish-day>366 OR day<today-90 OR day>today+730 THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  IF coalesce(payload->>'leave_type','') NOT IN ('Vacation','Sick','Emergency','Personal','Unpaid','Other','Time in lieu') THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  IF EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='leave' AND employee_id=u AND data->>'status' IN ('pending','approved') AND (data->>'start_date')::date<=finish AND (data->>'end_date')::date>=day) THEN RETURN jsonb_build_object('error','LEAVE_OVERLAP');END IF;
  k:='leave';d:=jsonb_build_object('start_date',day,'end_date',finish,'leave_type',payload->>'leave_type','reason',custom_u_production.hr_text_115(payload->'reason',1000),'status','pending');
  IF payload->>'leave_type'='Personal' THEN
   IF payload ? 'start_time' AND (jsonb_typeof(payload->'start_time') IS DISTINCT FROM 'string' OR coalesce(payload->>'start_time','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$') THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   d:=d||jsonb_build_object('start_time',coalesce(payload->>'start_time','09:00'));
  ELSIF payload ? 'start_time' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  IF payload->>'leave_type'='Time in lieu' THEN
   IF jsonb_typeof(payload->'lieu_minutes') IS DISTINCT FROM 'number' OR coalesce(payload->>'lieu_minutes','')!~'^[1-9][0-9]{0,5}$' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   minutes:=(payload->>'lieu_minutes')::int;
   SELECT count(*)*480 INTO max_minutes FROM generate_series(day,finish,interval '1 day') days(d) WHERE extract(isodow FROM days.d)<=5;
   IF minutes>max_minutes THEN RETURN jsonb_build_object('error','LIEU_DURATION_EXCEEDS_DATES');END IF;
   d:=d||jsonb_build_object('lieu_minutes',minutes);
  ELSIF payload ? 'lieu_minutes' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;

 ELSIF op='leave_cancel' THEN
  IF previous.kind IS DISTINCT FROM 'leave' OR NOT (previous.employee_id=u OR manager) OR previous.data->>'status' NOT IN ('pending','approved') OR previous.data->>'status'='approved' AND NOT manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  k:='leave';target:=previous.employee_id;d:=previous.data||jsonb_build_object('status','cancelled','decision_note',custom_u_production.hr_text_115(payload->'note',1000,true),'decided_by',u,'decided_at',t);
 ELSIF op='lieu_decide' THEN
  IF previous.kind IS DISTINCT FROM 'shift' OR previous.data->>'state'<>'out' THEN RETURN jsonb_build_object('error','CLOSE_SHIFT_FIRST');END IF;
  IF previous.employee_id=u AND NOT admin THEN RETURN jsonb_build_object('error','SELF_APPROVAL_NOT_ALLOWED');END IF;
  IF coalesce(payload->>'decision','') NOT IN ('approved','declined') THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  minutes:=custom_u_production.hr_overtime_minutes_1152(previous.data);
  IF minutes IS NULL THEN RETURN jsonb_build_object('error','SHIFT_REVIEW_REQUIRED');END IF;
  IF payload->>'decision'='approved' AND minutes=0 THEN RETURN jsonb_build_object('error','NO_ELIGIBLE_OVERTIME');END IF;
  k:='shift';target:=previous.employee_id;
  d:=previous.data||jsonb_build_object('lieu',jsonb_build_object('status',payload->>'decision','minutes',CASE WHEN payload->>'decision'='approved' THEN minutes ELSE 0 END,'decided_by',u,'decided_at',t,'note',custom_u_production.hr_text_115(payload->'note',1000,true)));
 ELSIF op='early_work_report' THEN
  IF previous.kind IS DISTINCT FROM 'shift' OR previous.employee_id<>u THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF previous.data->'correction'<>'null'::jsonb THEN RETURN jsonb_build_object('error','SHIFT_CORRECTED');END IF;
  day:=(previous.data->>'day')::date;sched:=(day+time '09:00') AT TIME ZONE 'America/Nassau';
  IF extract(isodow FROM day)>5 OR previous.data->>'state'='in' AND t<sched THEN RETURN jsonb_build_object('error','EARLY_REPORT_NOT_READY');END IF;
  IF coalesce(payload->>'kind','') NOT IN ('work','arrival') OR jsonb_typeof(payload->'intervals') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  intervals:=payload->'intervals';
  IF jsonb_array_length(intervals)>20 OR payload->>'kind'='work' AND jsonb_array_length(intervals)=0 OR payload->>'kind'='arrival' AND jsonb_array_length(intervals)<>0 THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  ended:=NULL;
  FOR a IN SELECT value FROM jsonb_array_elements(intervals) LOOP
   IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR a-ARRAY['in','out']<>'{}'::jsonb OR NOT (a ?& ARRAY['in','out']) THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   started:=(a->>'in')::timestamptz;
   IF started IS NULL OR a->>'out' IS NULL OR (a->>'out')::timestamptz<=started OR (a->>'out')::timestamptz>least(sched,t) OR (started AT TIME ZONE 'America/Nassau')::date<>day OR ended IS NOT NULL AND started<ended THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   ended:=(a->>'out')::timestamptz;
  END LOOP;
  target:=u;k:='shift';d:=previous.data||jsonb_build_object('work_policy','early_review_130','early_report',jsonb_build_object('kind',payload->>'kind','intervals',intervals,'note',custom_u_production.hr_text_115(payload->'note',1000,true),'by',u,'at',t,'review',NULL));
 ELSIF op='early_work_review' THEN
  IF previous.kind IS DISTINCT FROM 'shift' OR NOT (previous.data ? 'early_report') OR previous.data->'correction'<>'null'::jsonb THEN RETURN jsonb_build_object('error','EARLY_REPORT_REQUIRED');END IF;
  IF previous.employee_id=u AND NOT admin THEN RETURN jsonb_build_object('error','SELF_APPROVAL_NOT_ALLOWED');END IF;
  IF previous.data->>'state'<>'out' THEN RETURN jsonb_build_object('error','CLOSE_SHIFT_FIRST');END IF;
  IF coalesce(payload->>'decision','') NOT IN ('confirmed','clarification') THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  target:=previous.employee_id;k:='shift';d:=previous.data||jsonb_build_object('work_policy','early_review_130','early_report',(previous.data->'early_report')||jsonb_build_object('review',jsonb_build_object('decision',payload->>'decision','note',custom_u_production.hr_text_115(payload->'note',1000,true),'by',u,'at',t)));
 ELSIF op='shift_add' THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  target:=(payload->>'employee_id')::uuid;
  IF target IS NULL OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=target) THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
  started:=(payload->>'start')::timestamptz;ended:=(payload->>'end')::timestamptz;
  IF started IS NULL OR ended IS NULL OR ended<started OR ended-started>interval '16 hours' OR ended>t OR NOT isfinite(started) OR NOT isfinite(ended) THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  day:=(started AT TIME ZONE 'America/Nassau')::date;
  IF EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='shift' AND employee_id=target AND data->>'day'=day::text) THEN RETURN jsonb_build_object('error','SHIFT_ALREADY_EXISTS');END IF;
  IF EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN s.data->'correction'<>'null'::jsonb THEN jsonb_build_array(s.data->'correction') ELSE s.data->'intervals' END) p WHERE s.kind='shift' AND s.employee_id=target AND started<coalesce((p->>'out')::timestamptz,t) AND ended>(p->>'in')::timestamptz) THEN RETURN jsonb_build_object('error','SHIFT_OVERLAP');END IF;
  why:=custom_u_production.hr_text_115(payload->'reason',1000,true);k:='shift';
  sched:=(day+CASE WHEN extract(isodow FROM day)>5 THEN time '00:00' ELSE time '09:00' END) AT TIME ZONE 'America/Nassau';
  d:=jsonb_build_object('day',day,'scheduled_start',sched,'regular_minutes',480,'intervals','[]'::jsonb,'state','out','time_policy','weekends_1153','work_policy','early_review_130',
   'manual_entry',jsonb_build_object('by',u,'at',t,'reason',why),'correction',jsonb_build_object('in',started,'out',ended,'reason',why,'by',u,'at',t));
 ELSIF op='shift_correct' THEN
  IF previous.kind IS DISTINCT FROM 'shift' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  IF previous.employee_id=u AND NOT admin THEN RETURN jsonb_build_object('error','SELF_APPROVAL_NOT_ALLOWED');END IF;
  started:=(payload->>'start')::timestamptz;ended:=(payload->>'end')::timestamptz;
  IF started IS NULL OR ended IS NULL OR ended<started OR ended-started>interval '16 hours' OR ended>t OR (started AT TIME ZONE 'America/Nassau')::date<>(previous.data->>'day')::date THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  k:='shift';target:=previous.employee_id;
  d:=previous.data||jsonb_build_object('state','out','correction',jsonb_build_object('in',started,'out',ended,'reason',custom_u_production.hr_text_115(payload->'reason',1000,true),'by',u,'at',t));
 ELSIF op IN ('kpi_save','kpi_progress') THEN
  k:='kpi';IF op='kpi_save' THEN
   IF previous.id IS NOT NULL AND previous.kind<>'kpi' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   target:=(payload->>'employee_id')::uuid;IF target IS NULL THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;IF previous.id IS NOT NULL AND previous.employee_id<>target THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;day:=custom_u_production.hr_date_115(payload->'period');IF extract(day FROM day)<>1 THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   IF coalesce(payload->>'target','')!~'^[0-9]{1,9}(\.[0-9]{1,2})?$' OR coalesce(payload->>'direction','') NOT IN ('at_least','at_most') THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   d:=jsonb_build_object('title',custom_u_production.hr_text_115(payload->'title',160,true),'period',day,'target',payload->>'target','unit',custom_u_production.hr_text_115(payload->'unit',30,true),'direction',payload->>'direction','actual',coalesce(previous.data->>'actual','0'),'notes',coalesce(previous.data->>'notes',''),'manager_note',custom_u_production.hr_text_115(payload->'manager_note',1000));
  ELSE
   IF previous.kind IS DISTINCT FROM 'kpi' OR NOT (manager OR previous.employee_id=u) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
   IF coalesce(payload->>'actual','')!~'^[0-9]{1,9}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
   target:=previous.employee_id;d:=previous.data||jsonb_build_object('actual',payload->>'actual','notes',custom_u_production.hr_text_115(payload->'notes',1000));
  END IF;
 ELSIF op='policy_save' THEN
  IF previous.id IS NOT NULL AND (previous.kind<>'policy' OR previous.data->>'status'<>'draft') THEN RETURN jsonb_build_object('error','POLICY_LOCKED');END IF;
  k:='policy';target:=NULL;d:=jsonb_build_object('title',custom_u_production.hr_text_115(payload->'title',160,true),'body',custom_u_production.hr_text_115(payload->'body',20000,true),'edition',custom_u_production.hr_text_115(payload->'edition',40,true),'status','draft');
 ELSIF op='policy_publish' THEN
  IF previous.kind IS DISTINCT FROM 'policy' OR previous.data->>'status'<>'draft' THEN RETURN jsonb_build_object('error','POLICY_LOCKED');END IF;
  k:='policy';target:=NULL;d:=previous.data||jsonb_build_object('status','published','published_at',t,'published_by',u);
 ELSIF op='policy_ack' THEN
  SELECT * INTO rec FROM custom_u_production.hr_records_115 WHERE id=(payload->>'policy_id')::uuid AND kind='policy' AND data->>'status'='published';
  IF rec.id IS NULL THEN RETURN jsonb_build_object('error','POLICY_NOT_PUBLISHED');END IF;
  SELECT * INTO previous FROM custom_u_production.hr_records_115 WHERE kind='ack' AND employee_id=u AND data->>'policy_id'=rec.id::text;
  IF previous.id IS NOT NULL THEN RETURN jsonb_build_object('data',to_jsonb(previous));END IF;
  k:='ack';d:=jsonb_build_object('policy_id',rec.id,'edition',rec.data->>'edition','acknowledged_at',t);
 ELSIF op='manager_save' THEN
  target:=(payload->>'employee_id')::uuid;IF target IS NULL THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;IF jsonb_typeof(payload->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  SELECT * INTO previous FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=target;
  IF coalesce((payload->>'version')::integer,0)<>coalesce(previous.version,0) THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF previous.id IS NOT NULL THEN ident:=previous.id;END IF;
  k:='manager';d:=jsonb_build_object('active',payload->'active');
 ELSIF op='device_save' THEN
  IF coalesce(payload->>'digest','')!~'^[a-f0-9]{64}$' OR jsonb_typeof(payload->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_HR_DATA';END IF;
  SELECT * INTO previous FROM custom_u_production.hr_records_115 WHERE kind='device' AND data->>'digest'=payload->>'digest';IF coalesce((payload->>'version')::integer,0)<>coalesce(previous.version,0) THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;IF previous.id IS NOT NULL THEN ident:=previous.id;END IF;
  k:='device';target:=NULL;d:=jsonb_build_object('digest',payload->>'digest','name',custom_u_production.hr_text_115(payload->'name',100,true),'active',payload->'active');
 END IF;
 IF k='shift' AND op IN ('clock_in','clock_out','shift_correct','early_work_report','early_work_review') THEN
  d:=d||jsonb_build_object('work_policy','early_review_130');
  IF op='clock_in' AND d ? 'early_report' THEN d:=jsonb_set(d,'{early_report,review}','null'::jsonb);END IF;
 END IF;
 IF k='shift' AND op IN ('clock_in','clock_out','shift_correct','early_work_report','early_work_review') AND d ? 'lieu' THEN
  d:=d||jsonb_build_object('lieu',(d->'lieu')||jsonb_build_object('status','review_required','decided_by',u,'decided_at',t,'note','Work time changed. Review separate time-off credits again; payroll must be handled independently.'));
 END IF;
 IF target IS NOT NULL AND NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=target) THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
 result:=jsonb_build_object('data',custom_u_production.hr_put_115(ident,k,target,d,u,t));
 INSERT INTO custom_u_production.hr_requests_115(actor_id,request_id,payload,result,created_at) VALUES(u,rid,payload,result,t);
 RETURN result;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range OR check_violation OR unique_violation THEN RETURN jsonb_build_object('error','INVALID_HR_DATA');
 WHEN raise_exception THEN IF SQLERRM='INVALID_HR_DATA' THEN RETURN jsonb_build_object('error','INVALID_HR_DATA');ELSE RAISE;END IF;
END; $function$;

COMMIT;
