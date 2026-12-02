-- Multi-recipient email claims. Preserve reviewed PDFs and existing send history.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE custom_u_production.email_deliveries_109
 ADD COLUMN to_recipients jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(to_recipients)='array'),
 ADD COLUMN cc_recipients jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(cc_recipients)='array'),
 ADD COLUMN audience_key text CHECK(audience_key IS NULL OR audience_key ~ '^[a-f0-9]{32}$');
CREATE UNIQUE INDEX email_document_audience_159 ON custom_u_production.email_deliveries_109
 (kind,document_id,pdf_sha256,(coalesce(audience_key,md5('to:'||recipient||'|cc:'))),test_delivery) WHERE state<>'rejected';
DROP INDEX custom_u_production.email_document_recipient_109;
CREATE FUNCTION custom_u_production.email_rpc_159(payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE op text;k text;ident uuid;docid uuid;p jsonb;envelope jsonb;secret text;r custom_u_production.email_deliveries_109;rows jsonb;v integer;num text;valid boolean;is_test boolean:=false;raw bytea;field text;epoch numeric; audience text; entry text;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_switch_102 WHERE id FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=auth.uid() FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=auth.uid() FOR SHARE;
 IF custom_u_production.session_access_102() IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>2200000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=payload->>'op';
 IF op IN ('list','get') THEN
  IF op='list' THEN
   k:=payload->>'kind';IF NOT custom_u_production.email_access_109(k) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
   IF (SELECT count(*) FROM jsonb_object_keys(payload))<>3 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   BEGIN docid:=(payload->>'document_id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
   IF docid IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
   SELECT coalesce(jsonb_agg(to_jsonb(t)-'pdf_base64' ORDER BY t.created_at DESC,t.id),'[]') INTO rows FROM (SELECT * FROM custom_u_production.email_deliveries_109 WHERE kind=k AND document_id=docid ORDER BY created_at DESC,id LIMIT 100) t;
   RETURN jsonb_build_object('data',rows);
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(payload))<>2 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  BEGIN ident:=(payload->>'id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
  SELECT * INTO r FROM custom_u_production.email_deliveries_109 WHERE id=ident;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  IF NOT custom_u_production.email_access_109(r.kind) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  RETURN jsonb_build_object('data',to_jsonb(r));
 END IF;
 -- Only the server may record an attempt or provider result. A staff JWT alone
 -- cannot forge accepted history, allocate duplicate attempts or sign PDFs.
 IF op IS DISTINCT FROM 'signed' OR (SELECT count(*) FROM jsonb_object_keys(payload))<>3 OR jsonb_typeof(payload->'message') IS DISTINCT FROM 'string' OR coalesce(payload->>'signature','') !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','EMAIL_SERVER_AUTH_REQUIRED');END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF custom_u_production.email_hmac_109(E'rpc109\n'||(payload->>'message'),secret) IS DISTINCT FROM payload->>'signature' THEN RETURN jsonb_build_object('error','EMAIL_SERVER_AUTH_REQUIRED');END IF;
 BEGIN envelope:=(payload->>'message')::jsonb;epoch:=(envelope->>'expires')::numeric;EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END;
 IF jsonb_typeof(envelope) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(envelope))<>3 OR envelope->>'actor_id' IS DISTINCT FROM auth.uid()::text OR epoch IS NULL OR epoch<extract(epoch FROM clock_timestamp()) OR epoch>extract(epoch FROM clock_timestamp())+120 THEN RETURN jsonb_build_object('error','EMAIL_SERVER_AUTH_REQUIRED'); END IF;
 p:=envelope->'payload';IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;op:=p->>'op';
 IF op='health' AND (SELECT count(*) FROM jsonb_object_keys(p))=1 THEN RETURN jsonb_build_object('ready',true); END IF;
 BEGIN ident:=(p->>'id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
 IF ident IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 PERFORM pg_advisory_xact_lock(900109);
 IF op='settle' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p))<>5 OR coalesce(p->>'state','') NOT IN ('accepted','rejected','uncertain') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  SELECT * INTO r FROM custom_u_production.email_deliveries_109 WHERE id=ident FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF NOT custom_u_production.email_access_109(r.kind,true) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF p->>'state'='accepted' THEN
   IF coalesce(p->>'provider_id','') !~ '^[a-zA-Z0-9_-]{1,100}$' OR p->'error_code' IS DISTINCT FROM 'null'::jsonb THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  ELSE
   IF p->'provider_id' IS DISTINCT FROM 'null'::jsonb OR coalesce(p->>'error_code','') !~ '^[A-Z0-9_]{1,80}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  END IF;
  IF r.state<>'attempted' THEN
   IF r.state=p->>'state' AND r.provider_id IS NOT DISTINCT FROM p->>'provider_id' AND r.error_code IS NOT DISTINCT FROM p->>'error_code' THEN RETURN jsonb_build_object('data',to_jsonb(r)-'pdf_base64');END IF;
   RETURN jsonb_build_object('error','EMAIL_RESULT_LOCKED');
  END IF;
  UPDATE custom_u_production.email_deliveries_109 SET state=p->>'state',provider_id=p->>'provider_id',error_code=p->>'error_code',updated_at=now() WHERE id=ident RETURNING * INTO r;
  INSERT INTO custom_u_production.email_events_109(email_id,actor_id,from_state,to_state,provider_id,error_code,record_snapshot) VALUES(ident,auth.uid(),'attempted',r.state,r.provider_id,r.error_code,to_jsonb(r)-'pdf_base64');
  RETURN jsonb_build_object('data',to_jsonb(r)-'pdf_base64');
 END IF;
 IF op IS DISTINCT FROM 'claim' OR (SELECT count(*) FROM jsonb_object_keys(p))<>17 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 k:=p->>'kind';IF NOT custom_u_production.email_access_109(k,true) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(p->'document_version') IS DISTINCT FROM 'number' OR coalesce(p->>'document_version','') !~ '^[1-9][0-9]{0,8}$' OR jsonb_typeof(p->'test_delivery') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 FOREACH field IN ARRAY ARRAY['recipient','sender','reply_to','subject','message','pdf_filename','pdf_sha256','pdf_base64','document_number'] LOOP
  IF jsonb_typeof(p->field) IS DISTINCT FROM 'string' OR (p->>field) ~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 END LOOP;
 IF coalesce(p->>'recipient','') !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' OR length(p->>'recipient')>254
  OR length(p->>'sender') NOT BETWEEN 3 AND 300 OR length(p->>'reply_to') NOT BETWEEN 3 AND 510 OR length(p->>'subject') NOT BETWEEN 1 AND 160 OR (p->>'subject') ~ '[\r\n]' OR (p->>'sender') ~ '[\r\n]' OR (p->>'reply_to') ~ '[\r\n]'
  OR length(p->>'message') NOT BETWEEN 1 AND 4000 OR coalesce(p->>'pdf_filename','') !~ '^CustomU_[A-Za-z0-9_-]{1,100}\.pdf$' OR coalesce(p->>'pdf_sha256','') !~ '^[a-f0-9]{64}$' OR length(p->>'pdf_base64')>2000000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 IF jsonb_typeof(p->'to_recipients') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'cc_recipients') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error','EMAIL_RECIPIENT_INVALID');END IF;
 IF jsonb_array_length(p->'to_recipients')<1 OR jsonb_array_length(p->'to_recipients')+jsonb_array_length(p->'cc_recipients')>10 OR p->'to_recipients'->>0 IS DISTINCT FROM p->>'recipient' THEN RETURN jsonb_build_object('error','EMAIL_RECIPIENT_LIMIT');END IF;
 IF k NOT IN ('quote','invoice','catalogue') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 IF (p->>'test_delivery')::boolean AND (jsonb_array_length(p->'to_recipients')<>1 OR jsonb_array_length(p->'cc_recipients')<>0) THEN RETURN jsonb_build_object('error','EMAIL_TEST_RECIPIENT_ONLY');END IF;
 FOR entry IN SELECT jsonb_array_elements_text((p->'to_recipients')||(p->'cc_recipients')) LOOP
  IF entry IS NULL OR length(entry)>254 OR entry !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' THEN RETURN jsonb_build_object('error','EMAIL_RECIPIENT_INVALID');END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements_text((p->'to_recipients')||(p->'cc_recipients')) x GROUP BY x HAVING count(*)>1) THEN RETURN jsonb_build_object('error','EMAIL_RECIPIENT_DUPLICATE');END IF;
 audience:=md5('to:'||(SELECT string_agg(x,',' ORDER BY x COLLATE "C") FROM jsonb_array_elements_text(p->'to_recipients') x)
  ||'|cc:'||coalesce((SELECT string_agg(x,',' ORDER BY x COLLATE "C") FROM jsonb_array_elements_text(p->'cc_recipients') x),''));
 BEGIN docid:=(p->>'document_id')::uuid;raw:=decode(p->>'pdf_base64','base64');EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
 IF docid IS NULL OR octet_length(raw) NOT BETWEEN 20 AND 1500000 OR substring(raw FROM 1 FOR 5)<>convert_to('%PDF-','UTF8') OR encode(sha256(raw),'hex')<>p->>'pdf_sha256' THEN RETURN jsonb_build_object('error','EMAIL_PDF_INVALID');END IF;
 SELECT * INTO r FROM custom_u_production.email_deliveries_109 WHERE id=ident;
 IF FOUND THEN RETURN jsonb_build_object('data',to_jsonb(r)-'pdf_base64','send_now',false);END IF;
 IF k='quote' THEN SELECT version,number,status='issued' INTO v,num,valid FROM custom_u_production.quotes_097 WHERE id=docid FOR SHARE;
 ELSIF k='invoice' THEN SELECT version,number,status='issued',invoices_098.is_test INTO v,num,valid,is_test FROM custom_u_production.invoices_098 WHERE id=docid FOR SHARE;
 ELSE SELECT version,title,active INTO v,num,valid FROM custom_u_production.client_catalogues_108 WHERE id=docid FOR SHARE;END IF;
 IF v IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 IF v<>(p->>'document_version')::int OR num IS DISTINCT FROM p->>'document_number' THEN RETURN jsonb_build_object('error','EMAIL_DOCUMENT_CHANGED');END IF;
 IF valid IS DISTINCT FROM true OR (is_test AND (p->>'test_delivery')::boolean IS DISTINCT FROM true) THEN RETURN jsonb_build_object('error','EMAIL_DOCUMENT_NOT_READY');END IF;
 SELECT * INTO r FROM custom_u_production.email_deliveries_109 WHERE kind=k AND document_id=docid AND pdf_sha256=p->>'pdf_sha256' AND coalesce(audience_key,md5('to:'||recipient||'|cc:'))=audience AND test_delivery=(p->>'test_delivery')::boolean AND state<>'rejected';
 IF FOUND THEN RETURN jsonb_build_object('data',to_jsonb(r)-'pdf_base64','send_now',false);END IF;
 IF (SELECT count(*) FROM custom_u_production.email_deliveries_109 WHERE created_at>now()-interval '24 hours')>=80 THEN RETURN jsonb_build_object('error','EMAIL_DAILY_LIMIT');END IF;
 IF (SELECT count(*) FROM custom_u_production.email_deliveries_109)>=1000 OR (SELECT coalesce(sum(octet_length(to_jsonb(e)::text)),0) FROM custom_u_production.email_deliveries_109 e)+octet_length(p::text)>20000000 THEN RETURN jsonb_build_object('error','EMAIL_HISTORY_LIMIT');END IF;
 INSERT INTO custom_u_production.email_deliveries_109(id,kind,document_id,document_version,document_number,recipient,sender,reply_to,subject,message,test_delivery,pdf_filename,pdf_sha256,pdf_base64,actor_id,to_recipients,cc_recipients,audience_key)
 VALUES(ident,k,docid,v,num,p->>'recipient',p->>'sender',p->>'reply_to',p->>'subject',p->>'message',(p->>'test_delivery')::boolean,p->>'pdf_filename',p->>'pdf_sha256',p->>'pdf_base64',auth.uid(),p->'to_recipients',p->'cc_recipients',audience) RETURNING * INTO r;
 INSERT INTO custom_u_production.email_events_109(email_id,actor_id,from_state,to_state,record_snapshot) VALUES(ident,auth.uid(),NULL,'attempted',to_jsonb(r)-'pdf_base64');
 RETURN jsonb_build_object('data',to_jsonb(r)-'pdf_base64','send_now',true);
END $$;
REVOKE ALL ON FUNCTION custom_u_production.email_rpc_159(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.email_rpc_159(jsonb) TO authenticated;
CREATE FUNCTION public.custom_u_email_159(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.email_rpc_159(payload);
$$;
REVOKE ALL ON FUNCTION public.custom_u_email_159(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_email_159(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
