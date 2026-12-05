-- TEST only. There is no LIVE write path.
CREATE TABLE IF NOT EXISTS custom_u_production.collection_labels_169 (
 mode text NOT NULL CHECK(mode='test'), source text NOT NULL CHECK(source IN ('native','legacy','customer')),
 target uuid NOT NULL, category text NOT NULL CHECK(category IN ('standard','barter','unreachable')), version integer NOT NULL,
 PRIMARY KEY(mode,source,target)
);
CREATE TABLE IF NOT EXISTS custom_u_production.collection_audit_169 (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, happened_at timestamptz NOT NULL DEFAULT now(),
 actor uuid NOT NULL, mode text NOT NULL CHECK(mode='test'), source text NOT NULL, target uuid NOT NULL,
 old_category text NOT NULL, new_category text NOT NULL, version integer NOT NULL, reason text NOT NULL
);
ALTER TABLE custom_u_production.collection_labels_169 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.collection_audit_169 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.collection_labels_169,custom_u_production.collection_audit_169 FROM public,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.collection_held_169(lane text,r jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT lane='test' AND EXISTS(
  SELECT 1 FROM custom_u_production.collection_labels_169 h WHERE h.mode=lane AND h.category<>'standard'
   AND ((h.source=r->>'source' AND h.target::text=r->>'id') OR (h.source='customer' AND h.target::text=r->>'customer_id')))
$$;
CREATE OR REPLACE FUNCTION custom_u_production.collection_save_169(lane text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prev custom_u_production.collection_labels_169; t uuid; s text:=p->>'source'; c text:=p->>'category';
 reason text:=btrim(coalesce(p->>'reason','')); v int;
BEGIN
 IF auth.uid() IS NULL OR (custom_u_production.session_access_102()->>'role') IS DISTINCT FROM 'admin'
  THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF lane IS DISTINCT FROM 'test' THEN RETURN jsonb_build_object('error','TEST_ONLY'); END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p))<>7 OR s IS NULL OR s NOT IN ('native','legacy','customer')
  OR c IS NULL OR c NOT IN ('standard','barter','unreachable') OR length(reason) NOT BETWEEN 3 AND 250 OR reason ~ '[[:cntrl:]]'
  OR jsonb_typeof(p->'expected_version') IS DISTINCT FROM 'number' OR coalesce(p->>'expected_version','') !~ '^[0-9]{1,8}$'
  OR coalesce(p->>'target','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  THEN RETURN jsonb_build_object('error','INVALID_COLLECTION_LABEL'); END IF;
 t:=(p->>'target')::uuid;
 PERFORM pg_advisory_xact_lock(900112);
 -- Restrict accounts to those referenced by an existing TEST invoice.
 IF NOT EXISTS(SELECT 1 FROM custom_u_production.reminder_rows_113('test') r
  WHERE (s='customer' AND r->>'customer_id'=t::text AND r->'customer_active'='true'::jsonb)
     OR (r->>'source'=s AND r->>'id'=t::text))
  THEN RETURN jsonb_build_object('error','TEST_TARGET_NOT_FOUND'); END IF;
 SELECT * INTO prev FROM custom_u_production.collection_labels_169 h WHERE h.mode=lane AND h.source=s AND h.target=t FOR UPDATE;
 IF coalesce(prev.version,0)<>(p->>'expected_version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
 IF coalesce(prev.category,'standard')=c THEN RETURN jsonb_build_object('saved',false,'version',coalesce(prev.version,0)); END IF;
 IF (SELECT count(*) FROM custom_u_production.collection_audit_169)>=10000 THEN RETURN jsonb_build_object('error','COLLECTION_HISTORY_LIMIT'); END IF;
 v:=coalesce(prev.version,0)+1;
 INSERT INTO custom_u_production.collection_labels_169 VALUES(lane,s,t,c,v)
  ON CONFLICT(mode,source,target) DO UPDATE SET category=excluded.category,version=excluded.version;
 INSERT INTO custom_u_production.collection_audit_169(actor,mode,source,target,old_category,new_category,version,reason)
  VALUES(auth.uid(),lane,s,t,coalesce(prev.category,'standard'),c,v,reason);
 RETURN jsonb_build_object('saved',true,'version',v);
END $$;
REVOKE ALL ON FUNCTION custom_u_production.collection_save_169(text,jsonb),custom_u_production.collection_held_169(text,jsonb) FROM public,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.reminder_candidates_113(chosen text, asof date)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE cfg jsonb; r jsonb; age integer; target_stage integer; final_stage integer; repeating integer; reason text;
BEGIN
 SELECT custom_u_production.reminder_proposed_113(data) INTO cfg FROM custom_u_production.reminder_settings_112 WHERE mode=chosen;
 SELECT max(v::int) INTO final_stage FROM jsonb_array_elements_text(cfg->'days') v;repeating:=(cfg->>'repeat_days')::int;
 FOR r IN SELECT * FROM custom_u_production.reminder_rows_113(chosen) LOOP
  age:=asof-(r->>'due_date')::date;
  SELECT max(v::int) INTO target_stage FROM jsonb_array_elements_text(cfg->'days') v WHERE v::int<=age;
  IF repeating>0 AND age>=final_stage+repeating THEN target_stage:=final_stage+((age-final_stage)/repeating)*repeating; END IF;
  IF age IN (-15,0) AND cfg->'credit_reminders'='true'::jsonb AND (r->>'customer_terms_days')::int>0 AND (r->>'invoice_date')::date<=asof AND (r->>'due_date')::date-(r->>'invoice_date')::date=(r->>'customer_terms_days')::int THEN target_stage:=age;END IF;
  reason:=CASE WHEN (r->>'balance_cents')::bigint<=0 THEN 'PAID_OR_CREDITED'
   WHEN r->'customer_active' IS DISTINCT FROM 'true'::jsonb THEN 'INACTIVE_CUSTOMER'
   WHEN cfg->'excluded_customers' ? (r->>'customer_id') THEN 'CUSTOMER_EXCLUDED'
   WHEN cfg->'excluded_invoices' ? ((r->>'source')||':'||(r->>'id')) THEN 'INVOICE_EXCLUDED'
   WHEN custom_u_production.collection_held_169(chosen,r) THEN 'COLLECTIONS_HOLD'
   WHEN length(r->>'recipient') NOT BETWEEN 3 AND 254 OR length(split_part(r->>'recipient','@',1))>64 OR split_part(r->>'recipient','@',1) LIKE '%..%' OR split_part(r->>'recipient','@',1) LIKE '.%' OR split_part(r->>'recipient','@',1) LIKE '%.' OR coalesce(r->>'recipient','') !~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$' THEN 'EMAIL_REQUIRED'
   WHEN target_stage IS NULL THEN 'NOT_DUE'
   WHEN EXISTS(SELECT 1 FROM custom_u_production.reminder_deliveries_112 d WHERE d.mode=chosen AND d.source=r->>'source' AND d.invoice_id=(r->>'id')::uuid AND (d.stage>=target_stage OR d.sent_date=asof)) THEN 'ALREADY_PROCESSED'
   ELSE 'DUE' END;
  RETURN NEXT jsonb_build_object('invoice',r,'stage',target_stage,'days_overdue',age,'reason',reason);
 END LOOP;
END $function$;
CREATE OR REPLACE FUNCTION custom_u_production.reminder_state_113(chosen text, asof date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT jsonb_build_object('collection_labels',CASE WHEN chosen='test' THEN
 (SELECT coalesce(jsonb_agg(jsonb_build_object('source',h.source,'target',h.target,'category',h.category,'version',h.version)),'[]'::jsonb)
 FROM custom_u_production.collection_labels_169 h WHERE h.mode=chosen) ELSE '[]'::jsonb END,'mode',chosen,'as_of',asof,'today',(now() AT TIME ZONE 'America/Nassau')::date,'local_hour',extract(hour FROM now() AT TIME ZONE 'America/Nassau')::int,
 'needs_review',(SELECT NOT (data ? 'messages') FROM custom_u_production.reminder_settings_112 WHERE mode=chosen),
 'settings',(SELECT custom_u_production.reminder_proposed_113(data) FROM custom_u_production.reminder_settings_112 WHERE mode=chosen),
 'candidates',coalesce((SELECT jsonb_agg(c ORDER BY c->'invoice'->>'due_date',c->'invoice'->>'number') FROM custom_u_production.reminder_candidates_113(chosen,asof) c),'[]'),
 'history',coalesce((SELECT jsonb_agg(d.data-'pdf_base64' ORDER BY d.sent_date DESC,d.id) FROM (SELECT * FROM custom_u_production.reminder_deliveries_112 WHERE mode=chosen ORDER BY sent_date DESC,id LIMIT 200) d),'[]'));
$function$;
CREATE OR REPLACE FUNCTION custom_u_production.reminder_admin_113(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
 SET statement_timeout TO '20s'
AS $function$
DECLARE chosen text; cfg jsonb; old jsonb; saved jsonb; asof date; vals int[]; item text; rec jsonb;
BEGIN
 IF (custom_u_production.session_access_102()->>'role') IS DISTINCT FROM 'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>200000 OR payload->>'mode' NOT IN ('test','live') OR payload->>'mode' IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 chosen:=payload->>'mode';
 IF payload->>'op'='collection_save' THEN RETURN custom_u_production.collection_save_169(chosen,payload); END IF;
 IF payload->>'op'='state' AND (SELECT count(*) FROM jsonb_object_keys(payload))=3 THEN
  BEGIN asof:=(payload->>'as_of')::date; EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_DATE'); END;
  IF asof IS NULL OR asof NOT BETWEEN DATE '2000-01-01' AND DATE '2100-12-31' THEN RETURN jsonb_build_object('error','INVALID_DATE'); END IF;
  RETURN custom_u_production.reminder_state_113(chosen,asof);
 END IF;
 IF payload->>'op'='get' AND (SELECT count(*) FROM jsonb_object_keys(payload))=3 THEN
  SELECT data INTO rec FROM custom_u_production.reminder_deliveries_112 WHERE id::text=payload->>'id' AND mode=chosen;
  RETURN CASE WHEN rec IS NULL THEN jsonb_build_object('error','NOT_FOUND') ELSE jsonb_build_object('data',rec) END;
 END IF;
 IF payload->>'op' IS DISTINCT FROM 'save' OR (SELECT count(*) FROM jsonb_object_keys(payload))<>4 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 cfg:=payload->'settings';
 IF jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(cfg))<>8
 OR jsonb_typeof(cfg->'credit_reminders') IS DISTINCT FROM 'boolean'
 OR jsonb_typeof(cfg->'messages') IS DISTINCT FROM 'object'
 OR jsonb_typeof(cfg->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(cfg->'days') IS DISTINCT FROM 'array'
 OR jsonb_typeof(cfg->'excluded_customers') IS DISTINCT FROM 'array' OR jsonb_typeof(cfg->'excluded_invoices') IS DISTINCT FROM 'array'
 OR jsonb_typeof(cfg->'send_hour') IS DISTINCT FROM 'number' OR coalesce(cfg->>'send_hour','') !~ '^([0-9]|1[0-9]|2[0-3])$'
 OR jsonb_typeof(cfg->'repeat_days') IS DISTINCT FROM 'number' OR coalesce(cfg->>'repeat_days','') !~ '^[0-9]{1,3}$' OR (cfg->>'repeat_days')::int>365
 THEN RETURN jsonb_build_object('error','INVALID_SCHEDULE'); END IF;
 IF NOT custom_u_production.reminder_messages_valid_113(cfg->'messages') THEN RETURN jsonb_build_object('error','INVALID_REMINDER_MESSAGES');END IF;
 IF jsonb_array_length(cfg->'days') NOT BETWEEN 1 AND 12 OR jsonb_array_length(cfg->'excluded_customers')>1000 OR jsonb_array_length(cfg->'excluded_invoices')>6000
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(cfg->'days') v WHERE jsonb_typeof(v)<>'number' OR v::text !~ '^[1-9][0-9]{0,2}$' OR (v::text)::int>365) THEN RETURN jsonb_build_object('error','INVALID_SCHEDULE'); END IF;
 SELECT array_agg(v::int ORDER BY v::int) INTO vals FROM jsonb_array_elements_text(cfg->'days') v;
 IF to_jsonb(vals)<>cfg->'days' OR cardinality(vals)<>(SELECT count(DISTINCT v) FROM unnest(vals) v) THEN RETURN jsonb_build_object('error','INVALID_SCHEDULE'); END IF;
 IF jsonb_array_length(cfg->'excluded_customers')<>(SELECT count(DISTINCT v) FROM jsonb_array_elements_text(cfg->'excluded_customers') v) OR jsonb_array_length(cfg->'excluded_invoices')<>(SELECT count(DISTINCT v) FROM jsonb_array_elements_text(cfg->'excluded_invoices') v) THEN RETURN jsonb_build_object('error','INVALID_EXCLUSION');END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(cfg->'excluded_customers') v WHERE NOT EXISTS(SELECT 1 FROM custom_u_production.crm_records_093 c WHERE c.id::text=v AND c.kind='customer'))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(cfg->'excluded_invoices') v WHERE NOT EXISTS(SELECT 1 FROM custom_u_production.reminder_rows_113(chosen) r WHERE (r->>'source')||':'||(r->>'id')=v)) THEN RETURN jsonb_build_object('error','INVALID_EXCLUSION'); END IF;
 PERFORM pg_advisory_xact_lock(900112);
 SELECT data INTO old FROM custom_u_production.reminder_settings_112 WHERE mode=chosen FOR UPDATE;
 IF payload->'expected_version' IS DISTINCT FROM old->'version' THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
 IF ((SELECT count(*) FROM custom_u_production.reminder_audit_112)>=9990 OR custom_u_production.reminder_storage_112()+4*octet_length(cfg::text)+2048>25165824) AND NOT (old->'enabled'='true'::jsonb AND cfg->'enabled'='false'::jsonb) THEN RETURN jsonb_build_object('error','REMINDER_HISTORY_LIMIT');END IF;
 saved:=cfg||jsonb_build_object('mode',chosen,'version',(old->>'version')::int+1,'updated_by',auth.uid(),'updated_at',now());
 UPDATE custom_u_production.reminder_settings_112 SET data=saved WHERE mode=chosen;
 INSERT INTO custom_u_production.reminder_audit_112(record_key,actor_id,happened_at,before_record,after_record) VALUES('settings/'||chosen,auth.uid(),now(),old,saved);
 RETURN jsonb_build_object('data',saved);
END $function$;
CREATE OR REPLACE FUNCTION custom_u_production.reminder_worker_113(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
 SET statement_timeout TO '20s'
AS $function$
DECLARE env jsonb; cmd jsonb; secret text; expiry numeric; chosen text; cfg jsonb; candidate jsonb; packet jsonb; saved jsonb; old jsonb; ident uuid; stage integer; raw bytea;
 today date:=(now() AT TIME ZONE 'America/Nassau')::date; actor uuid; col text;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(payload))<>2 OR octet_length(payload::text)>2400000
 OR jsonb_typeof(payload->'message') IS DISTINCT FROM 'string' OR coalesce(payload->>'signature','') !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','REMINDER_SERVER_AUTH_REQUIRED'); END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF secret IS NULL OR custom_u_production.email_hmac_109(E'reminder113\n'||(payload->>'message'),secret) IS DISTINCT FROM payload->>'signature' THEN RETURN jsonb_build_object('error','REMINDER_SERVER_AUTH_REQUIRED'); END IF;
 BEGIN env:=(payload->>'message')::jsonb;cmd:=env->'command';expiry:=(env->>'expires')::numeric;EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END;
 IF jsonb_typeof(env) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(env))<>7 OR expiry IS NULL OR expiry<extract(epoch FROM clock_timestamp()) OR expiry>extract(epoch FROM clock_timestamp())+120
 OR jsonb_typeof(env->'test_mode') IS DISTINCT FROM 'boolean' OR jsonb_typeof(env->'live_enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(cmd) IS DISTINCT FROM 'object'
 OR coalesce(cmd->>'mode','') NOT IN ('test','live') THEN RETURN jsonb_build_object('error','REMINDER_SERVER_AUTH_REQUIRED'); END IF;
 chosen:=cmd->>'mode';
 IF chosen='live' AND (env->'test_mode' IS DISTINCT FROM 'false'::jsonb OR env->'live_enabled' IS DISTINCT FROM 'true'::jsonb) THEN RETURN jsonb_build_object('error','REMINDER_LIVE_DISABLED'); END IF;
 IF cmd->>'op'='state' AND (SELECT count(*) FROM jsonb_object_keys(cmd))=2 THEN RETURN custom_u_production.reminder_state_113(chosen,today); END IF;
 PERFORM pg_advisory_xact_lock(900112);
 SELECT data INTO cfg FROM custom_u_production.reminder_settings_112 WHERE mode=chosen;
 BEGIN ident:=(cmd->>'id')::uuid;EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
 IF ident IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 SELECT data INTO old FROM custom_u_production.reminder_deliveries_112 WHERE id=ident AND mode=chosen;
 IF cmd->>'op'='dispatch_check' THEN
  IF chosen<>'test' OR (SELECT count(*) FROM jsonb_object_keys(cmd))<>3 OR old IS NULL OR old->>'state'<>'attempted'
   THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  -- A hold committed after the claim and before dispatch can still stop it.
  -- Once dispatch begins, the provider may already have accepted the message.
  SELECT x INTO candidate FROM custom_u_production.reminder_rows_113(chosen) x
   WHERE x->>'source'=old#>>'{invoice,source}' AND x->>'id'=old#>>'{invoice,id}';
  IF cfg->'enabled' IS DISTINCT FROM 'true'::jsonb OR candidate IS DISTINCT FROM old->'invoice'
   OR cfg->'excluded_customers' ? (candidate->>'customer_id')
   OR cfg->'excluded_invoices' ? ((candidate->>'source')||':'||(candidate->>'id'))
   OR custom_u_production.collection_held_169(chosen,candidate) THEN
   saved:=old||jsonb_build_object('state','skipped','error_code','CANCELLED_BEFORE_DISPATCH','updated_at',now());
   UPDATE custom_u_production.reminder_deliveries_112 SET data=saved WHERE id=ident;
   INSERT INTO custom_u_production.reminder_audit_112(record_key,actor_id,happened_at,before_record,after_record)
    VALUES('delivery/'||ident,(old->>'actor_id')::uuid,now(),old-'pdf_base64',saved-'pdf_base64');
   RETURN jsonb_build_object('allowed',false);
  END IF;
  RETURN jsonb_build_object('allowed',true);
 END IF;
 IF cmd->>'op'='settle' THEN
  IF old IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(cmd))<>6 OR coalesce(cmd->>'state','') NOT IN ('accepted','rejected','uncertain')
  OR (cmd->>'state'='accepted')<>(coalesce(cmd->>'provider_id','') ~ '^[A-Za-z0-9_-]{1,100}$')
  OR (cmd->>'state' IN ('rejected','uncertain'))<>(coalesce(cmd->>'error_code','') ~ '^[A-Z0-9_]{1,80}$')
  OR (cmd->>'state'='accepted' AND cmd->'error_code'<>'null'::jsonb) OR (cmd->>'state'<>'accepted' AND cmd->'provider_id'<>'null'::jsonb)
  THEN RETURN jsonb_build_object('error','INVALID_RESULT'); END IF;
  IF old->>'state'<>'attempted' THEN
   IF old->'state'=cmd->'state' AND old->'provider_id'=cmd->'provider_id' AND old->'error_code'=cmd->'error_code' THEN RETURN jsonb_build_object('data',old,'existing',true);END IF;
   RETURN jsonb_build_object('error','RESULT_CONFLICT');
  END IF;
  saved:=old||jsonb_build_object('state',cmd->'state','provider_id',cmd->'provider_id','error_code',cmd->'error_code','updated_at',now());
  UPDATE custom_u_production.reminder_deliveries_112 SET data=saved WHERE id=ident;
  INSERT INTO custom_u_production.reminder_audit_112(record_key,actor_id,happened_at,before_record,after_record) VALUES('delivery/'||ident,(old->>'actor_id')::uuid,now(),old-'pdf_base64',saved-'pdf_base64');
  RETURN jsonb_build_object('data',saved);
 END IF;
 IF cmd->>'op' IS DISTINCT FROM 'claim' OR (SELECT count(*) FROM jsonb_object_keys(cmd))<>6 OR jsonb_typeof(cmd->'manual') IS DISTINCT FROM 'boolean' OR (chosen='live' AND cmd->'manual'='true'::jsonb) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 IF old IS NOT NULL THEN RETURN jsonb_build_object('data',old,'send_now',false); END IF;
 IF NOT (cfg ? 'messages') THEN RETURN jsonb_build_object('error','REMINDER_CONFIGURATION_REVIEW_REQUIRED');END IF;
 IF cfg->'enabled' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('error','REMINDERS_PAUSED'); END IF;
 IF cmd->'settings_version' IS DISTINCT FROM cfg->'version' THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
 actor:=(cfg->>'updated_by')::uuid;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=actor AND active AND role='admin' FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','SCHEDULE_OWNER_INACTIVE'); END IF;
 IF cmd->'manual'='false'::jsonb AND extract(hour FROM now() AT TIME ZONE 'America/Nassau')::int<(cfg->>'send_hour')::int THEN RETURN jsonb_build_object('error','BEFORE_SEND_TIME'); END IF;
 IF (SELECT count(*) FROM custom_u_production.reminder_deliveries_112)>=2000 OR (SELECT count(*) FROM custom_u_production.reminder_audit_112)>=8000 THEN RETURN jsonb_build_object('error','REMINDER_HISTORY_LIMIT');END IF;
 packet:=cmd->'delivery';
 IF jsonb_typeof(packet) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(packet))<>11 OR packet->>'id' IS DISTINCT FROM ident::text OR jsonb_typeof(packet->'invoice') IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('error','INVALID_DELIVERY'); END IF;
 BEGIN stage:=(packet->>'stage')::int;EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_DELIVERY');END;
 -- Latest committed payments, credits, customer address and exclusions are checked at claim.
 PERFORM pg_advisory_xact_lock(900111);
 LOCK TABLE custom_u_production.invoices_098,custom_u_production.payments_099,custom_u_production.credit_notes_100,custom_u_production.refunds_100,custom_u_production.crm_records_093 IN SHARE MODE;
 SELECT c INTO candidate FROM custom_u_production.reminder_candidates_113(chosen,today) c WHERE c->'invoice'->>'id'=packet->'invoice'->>'id' AND c->'invoice'->>'source'=packet->'invoice'->>'source';
 IF candidate IS NULL OR candidate->>'reason'<>'DUE' OR candidate->'invoice' IS DISTINCT FROM packet->'invoice' OR candidate->'stage' IS DISTINCT FROM packet->'stage' THEN RETURN jsonb_build_object('error','REMINDER_NO_LONGER_DUE'); END IF;
 IF packet->>'recipient' IS DISTINCT FROM (CASE WHEN chosen='test' THEN env->>'test_to' ELSE candidate->'invoice'->>'recipient' END)
 OR packet->>'sender' IS DISTINCT FROM env->>'sender' OR packet->>'reply_to' IS DISTINCT FROM env->>'reply_to'
 OR length(coalesce(packet->>'subject','')) NOT BETWEEN 1 AND 160 OR length(coalesce(packet->>'message','')) NOT BETWEEN 1 AND 4000
 OR (chosen='test' AND (packet->>'subject' NOT LIKE 'TEST - %' OR packet->>'message' NOT LIKE 'TEST DELIVERY - %'))
 OR packet->>'pdf_filename' IS DISTINCT FROM 'CustomU_Reminder_'||ident||'.pdf' THEN RETURN jsonb_build_object('error','INVALID_DELIVERY'); END IF;
 BEGIN raw:=decode(packet->>'pdf_base64','base64');EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_PDF');END;
 IF raw IS NULL OR octet_length(raw) NOT BETWEEN 20 AND 1500000 OR substring(raw FROM 1 FOR 5)<>convert_to('%PDF-','UTF8') OR encode(sha256(raw),'hex') IS DISTINCT FROM packet->>'pdf_sha256' THEN RETURN jsonb_build_object('error','INVALID_PDF'); END IF;
 saved:=packet||jsonb_build_object('mode',chosen,'settings_snapshot',cfg,'sent_date',today,'state','attempted','provider_id',NULL,'error_code',NULL,'actor_id',actor,'created_at',now(),'updated_at',now());
 IF custom_u_production.reminder_storage_112()+octet_length(saved::text)+3*octet_length((saved-'pdf_base64')::text)+2048>25165824 THEN RETURN jsonb_build_object('error','REMINDER_HISTORY_LIMIT');END IF;
 INSERT INTO custom_u_production.reminder_deliveries_112 VALUES(ident,chosen,packet->'invoice'->>'source',(packet->'invoice'->>'id')::uuid,stage,today,saved);
 INSERT INTO custom_u_production.reminder_audit_112(record_key,actor_id,happened_at,before_record,after_record) VALUES('delivery/'||ident,actor,now(),NULL,saved-'pdf_base64');
 RETURN jsonb_build_object('data',saved,'send_now',true);
END $function$;
