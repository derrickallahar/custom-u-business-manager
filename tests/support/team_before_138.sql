-- Custom U 116: team messages, bulletin board and restricted employee records.
-- Apply after 115.3. Existing HR, financial and reminder records are untouched.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(900115);
DO $$ BEGIN
 IF to_regprocedure('custom_u_production.hr_overtime_minutes_1152(jsonb)') IS NULL THEN RAISE EXCEPTION 'COMPLETE_HR_115_3_FIRST';END IF;
END $$;
CREATE TABLE IF NOT EXISTS custom_u_production.team_records_116 (
 id uuid PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('profile','intake','document','bulletin')),
 employee_id uuid REFERENCES auth.users(id),data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 version integer NOT NULL CHECK(version>0),created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS team_person_116 ON custom_u_production.team_records_116(kind,employee_id) WHERE kind IN ('profile','intake');
CREATE INDEX IF NOT EXISTS team_person_documents_116 ON custom_u_production.team_records_116(employee_id,kind,created_at DESC);
CREATE TABLE IF NOT EXISTS custom_u_production.team_files_116 (id uuid PRIMARY KEY REFERENCES custom_u_production.team_records_116(id),content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 5242880));
CREATE TABLE IF NOT EXISTS custom_u_production.team_audit_116 (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,record_id uuid NOT NULL,actor_id uuid NOT NULL,happened_at timestamptz NOT NULL,before_record jsonb,after_record jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS custom_u_production.team_messages_116 (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,sender_id uuid NOT NULL REFERENCES auth.users(id),recipient_id uuid NOT NULL REFERENCES auth.users(id),body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),sent_at timestamptz NOT NULL,CHECK(sender_id<>recipient_id));
CREATE INDEX IF NOT EXISTS team_messages_participants_116 ON custom_u_production.team_messages_116(sender_id,recipient_id,id DESC);
CREATE INDEX IF NOT EXISTS team_messages_recipient_116 ON custom_u_production.team_messages_116(recipient_id,id DESC);
CREATE TABLE IF NOT EXISTS custom_u_production.team_reads_116 (reader_id uuid NOT NULL,peer_id uuid NOT NULL,last_message_id bigint NOT NULL,PRIMARY KEY(reader_id,peer_id));
CREATE TABLE IF NOT EXISTS custom_u_production.team_acks_116 (bulletin_id uuid NOT NULL,version integer NOT NULL,user_id uuid NOT NULL,acknowledged_at timestamptz NOT NULL,PRIMARY KEY(bulletin_id,version,user_id));
CREATE TABLE IF NOT EXISTS custom_u_production.team_requests_116 (actor_id uuid NOT NULL,request_id uuid NOT NULL,payload jsonb NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL,PRIMARY KEY(actor_id,request_id));
DO $$ DECLARE tab text;BEGIN
 FOREACH tab IN ARRAY ARRAY['team_records_116','team_files_116','team_audit_116','team_messages_116','team_reads_116','team_acks_116','team_requests_116'] LOOP
  EXECUTE format('ALTER TABLE custom_u_production.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON custom_u_production.%I FROM PUBLIC,anon,authenticated',tab);
 END LOOP;
END $$;
REVOKE ALL ON SEQUENCE custom_u_production.team_audit_116_id_seq,custom_u_production.team_messages_116_id_seq FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.team_put_116(ident uuid,k text,emp uuid,d jsonb,actor uuid,t timestamptz) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE old jsonb;saved jsonb;BEGIN
 SELECT to_jsonb(r) INTO old FROM custom_u_production.team_records_116 r WHERE id=ident FOR UPDATE;
 INSERT INTO custom_u_production.team_records_116 VALUES(ident,k,emp,d,1,t,t)
 ON CONFLICT(id) DO UPDATE SET data=excluded.data,version=custom_u_production.team_records_116.version+1,updated_at=t RETURNING to_jsonb(custom_u_production.team_records_116.*) INTO saved;
 INSERT INTO custom_u_production.team_audit_116(record_id,actor_id,happened_at,before_record,after_record) VALUES(ident,actor,t,old,saved);RETURN saved;
END $$;
CREATE OR REPLACE FUNCTION custom_u_production.team_profile_116(d jsonb,today date) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text;v text;out jsonb:='{}';fields text[]:=ARRAY['full_name','birth_date','nib_number','drivers_license_number','passport_number','phone','personal_email','address','emergency_name','emergency_relationship','emergency_phone','job_title','department','start_date','end_date','notes'];BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR d-fields<>'{}' OR (SELECT count(*) FROM jsonb_object_keys(d))<>array_length(fields,1) THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
 FOREACH k IN ARRAY fields LOOP
  v:=custom_u_production.hr_text_115(d->k,CASE WHEN k IN ('address','notes') THEN 2000 WHEN k IN ('nib_number','drivers_license_number','passport_number') THEN 60 ELSE 254 END);
  IF k IN ('birth_date','start_date','end_date') AND v<>'' THEN
   IF v!~'^(19|20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
   IF k='birth_date' AND v::date>today OR k<>'birth_date' AND v::date>today+3653 THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
   PERFORM v::date;
  END IF;
  out:=out||jsonb_build_object(k,v);
 END LOOP;
 IF out->>'end_date'<>'' AND (out->>'start_date'='' OR (out->>'end_date')::date<(out->>'start_date')::date) THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
 RETURN out;
END $$;
-- Keep the combined encrypted HR snapshot within its existing 80 MiB envelope.
CREATE OR REPLACE FUNCTION custom_u_production.team_budget_116() RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(sum(n),0)::bigint FROM (
 SELECT octet_length(to_jsonb(r)::text) n FROM custom_u_production.hr_records_115 r UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.hr_audit_115 r UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.hr_requests_115 r
 UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.team_records_116 r UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.team_audit_116 r UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.team_requests_116 r UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.team_messages_116 r UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.team_reads_116 r UNION ALL SELECT octet_length(to_jsonb(r)::text) FROM custom_u_production.team_acks_116 r UNION ALL SELECT 200+4*((octet_length(content)+2)/3) FROM custom_u_production.team_files_116) sizes;
$$;
CREATE OR REPLACE FUNCTION custom_u_production.team_rpc_116(payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
END $$;
REVOKE ALL ON FUNCTION custom_u_production.team_put_116(uuid,text,uuid,jsonb,uuid,timestamptz),custom_u_production.team_profile_116(jsonb,date),custom_u_production.team_budget_116(),custom_u_production.team_rpc_116(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.team_rpc_116(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_team_116(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.team_rpc_116(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_team_116(jsonb) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.custom_u_team_116(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.hr_snapshot_115() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN custom_u_production.session_access_102()->>'role' IS DISTINCT FROM 'admin' THEN jsonb_build_object('error','ACCESS_DENIED') ELSE jsonb_build_object(
 'hr_people',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'email',u.email,'role',m.role) ORDER BY m.user_id),'[]') FROM custom_u_production.staff_members m JOIN auth.users u ON u.id=m.user_id),
 'hr_records',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM custom_u_production.hr_records_115 r),
 'hr_audit',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY id),'[]') FROM custom_u_production.hr_audit_115 a),
 'hr_requests',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY actor_id,request_id),'[]') FROM custom_u_production.hr_requests_115 q),
 'team_records',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM custom_u_production.team_records_116 r),
 'team_files',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'content_base64',replace(encode(content,'base64'),E'\n','')) ORDER BY id),'[]') FROM custom_u_production.team_files_116),
 'team_audit',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM custom_u_production.team_audit_116 r),
 'team_messages',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM custom_u_production.team_messages_116 r),
 'team_reads',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY reader_id,peer_id),'[]') FROM custom_u_production.team_reads_116 r),
 'team_acks',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY bulletin_id,version,user_id),'[]') FROM custom_u_production.team_acks_116 r),
 'team_requests',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY actor_id,request_id),'[]') FROM custom_u_production.team_requests_116 r)) END;
$$;
REVOKE ALL ON FUNCTION custom_u_production.hr_snapshot_115() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.hr_snapshot_115() TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_hr_snapshot_115() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.hr_snapshot_115(); $$;
REVOKE ALL ON FUNCTION public.custom_u_hr_snapshot_115() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_hr_snapshot_115() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
