-- Customer responses are separate from issued document status and accounting.
CREATE TABLE IF NOT EXISTS custom_u_production.quote_managers_133 (
 employee_id uuid PRIMARY KEY REFERENCES auth.users(id),manager_id uuid REFERENCES auth.users(id),
 version integer NOT NULL CHECK(version>0),updated_by uuid NOT NULL REFERENCES auth.users(id),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(employee_id IS DISTINCT FROM manager_id));
CREATE TABLE IF NOT EXISTS custom_u_production.quote_manager_audit_133 (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,employee_id uuid NOT NULL REFERENCES auth.users(id),actor_id uuid NOT NULL REFERENCES auth.users(id),
 happened_at timestamptz NOT NULL DEFAULT now(),before_record jsonb,after_record jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS custom_u_production.quote_responses_133 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),quote_id uuid NOT NULL REFERENCES custom_u_production.quotes_097(id),quote_version integer NOT NULL CHECK(quote_version>0),
 email_id uuid NOT NULL REFERENCES custom_u_production.email_deliveries_109(id),sender_id uuid NOT NULL REFERENCES auth.users(id),is_test boolean NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approved','changes_requested','declined')),respondent_name text NOT NULL CHECK(length(respondent_name) BETWEEN 1 AND 160),
 comments text NOT NULL CHECK(length(comments)<=2000),responded_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(quote_id,quote_version,is_test));
CREATE TABLE IF NOT EXISTS custom_u_production.quote_notifications_133 (
 response_id uuid NOT NULL REFERENCES custom_u_production.quote_responses_133(id),user_id uuid NOT NULL REFERENCES auth.users(id),
 read_at timestamptz,PRIMARY KEY(response_id,user_id));
CREATE TABLE IF NOT EXISTS custom_u_production.quote_alert_mail_133 (
 response_id uuid PRIMARY KEY REFERENCES custom_u_production.quote_responses_133(id),recipients jsonb NOT NULL CHECK(jsonb_typeof(recipients)='array'),
 state text NOT NULL CHECK(state IN ('pending','attempted','accepted','rejected','uncertain','suppressed')),
 provider_id text,error_code text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS quote_managers_133_manager ON custom_u_production.quote_managers_133(manager_id);
CREATE INDEX IF NOT EXISTS quote_managers_133_actor ON custom_u_production.quote_managers_133(updated_by);
CREATE INDEX IF NOT EXISTS quote_manager_audit_133_employee ON custom_u_production.quote_manager_audit_133(employee_id);
CREATE INDEX IF NOT EXISTS quote_manager_audit_133_actor ON custom_u_production.quote_manager_audit_133(actor_id);
CREATE INDEX IF NOT EXISTS quote_responses_133_email ON custom_u_production.quote_responses_133(email_id);
CREATE INDEX IF NOT EXISTS quote_responses_133_sender ON custom_u_production.quote_responses_133(sender_id);
CREATE INDEX IF NOT EXISTS quote_notifications_133_user ON custom_u_production.quote_notifications_133(user_id,read_at);
DO $block$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['quote_managers_133','quote_manager_audit_133','quote_responses_133','quote_notifications_133','quote_alert_mail_133'] LOOP
  EXECUTE format('ALTER TABLE custom_u_production.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON custom_u_production.%I FROM PUBLIC,anon,authenticated',t);
  EXECUTE format('DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.%I',t);
  EXECUTE format('CREATE POLICY internal_rpc_only ON custom_u_production.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false)',t);
 END LOOP;
END $block$;

CREATE OR REPLACE FUNCTION custom_u_production.quote_staff_133(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $function$
DECLARE op text:=p->>'op';me jsonb;rows jsonb;uid uuid;mid uuid;oldrow custom_u_production.quote_managers_133;newrow custom_u_production.quote_managers_133;rid uuid;q custom_u_production.quotes_097;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=auth.uid() FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=auth.uid() FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF auth.uid() IS NULL OR me IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>8192 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 IF op IN ('managers','manager_save') THEN
  IF me->>'role'<>'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  IF op='managers' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',m.user_id,'email',u.email,'role',m.role,'manager_id',a.manager_id,'version',coalesce(a.version,0)) ORDER BY u.email),'[]') INTO rows
    FROM custom_u_production.staff_members m JOIN auth.users u ON u.id=m.user_id
    LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id LEFT JOIN custom_u_production.quote_managers_133 a ON a.employee_id=m.user_id
    WHERE m.active AND (m.role='admin' OR (s.active AND s.permissions->'quotes.view'='true'));
   RETURN jsonb_build_object('data',rows);
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p))<>4 OR jsonb_typeof(p->'version')<>'number' OR coalesce(p->>'version','') !~ '^[0-9]{1,9}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  BEGIN uid:=(p->>'employee_id')::uuid;mid:=(p->>'manager_id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
  IF uid IS NULL OR uid=mid OR (p->'manager_id') IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=uid AND active) THEN RETURN jsonb_build_object('error','EMPLOYEE_UNAVAILABLE');END IF;
  IF mid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members m LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id WHERE m.user_id=mid AND m.active AND (m.role='admin' OR (s.active AND s.permissions->'quotes.view'='true'))) THEN RETURN jsonb_build_object('error','MANAGER_NEEDS_QUOTE_ACCESS');END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(uid::text,133));
  SELECT * INTO oldrow FROM custom_u_production.quote_managers_133 WHERE employee_id=uid FOR UPDATE;
  IF coalesce(oldrow.version,0)<>(p->>'version')::integer THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  INSERT INTO custom_u_production.quote_managers_133(employee_id,manager_id,version,updated_by) VALUES(uid,mid,1,auth.uid())
   ON CONFLICT(employee_id) DO UPDATE SET manager_id=excluded.manager_id,version=quote_managers_133.version+1,updated_by=auth.uid(),updated_at=now() RETURNING * INTO newrow;
  INSERT INTO custom_u_production.quote_manager_audit_133(employee_id,actor_id,before_record,after_record) VALUES(uid,auth.uid(),CASE WHEN oldrow.employee_id IS NULL THEN NULL ELSE to_jsonb(oldrow) END,to_jsonb(newrow));
  RETURN jsonb_build_object('data',to_jsonb(newrow));
 END IF;
 IF NOT custom_u_production.can_102('quotes.view') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF op='notifications' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.responded_at DESC),'[]') INTO rows FROM (
   SELECT r.*,qq.number,n.read_at,a.state email_state FROM custom_u_production.quote_notifications_133 n
   JOIN custom_u_production.quote_responses_133 r ON r.id=n.response_id JOIN custom_u_production.quotes_097 qq ON qq.id=r.quote_id
   LEFT JOIN custom_u_production.quote_alert_mail_133 a ON a.response_id=r.id WHERE n.user_id=auth.uid() ORDER BY r.responded_at DESC LIMIT 100) t;
  RETURN jsonb_build_object('data',rows,'unread',(SELECT count(*) FROM custom_u_production.quote_notifications_133 WHERE user_id=auth.uid() AND read_at IS NULL));
 ELSIF op='read' THEN
  BEGIN rid:=(p->>'id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
  UPDATE custom_u_production.quote_notifications_133 SET read_at=coalesce(read_at,now()) WHERE response_id=rid AND user_id=auth.uid();
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;RETURN jsonb_build_object('ok',true);
 ELSIF op='statuses' THEN
  IF jsonb_typeof(p->'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'ids')>50 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  SELECT coalesce(jsonb_object_agg(qq.id,coalesce((SELECT r.decision FROM custom_u_production.quote_responses_133 r WHERE r.quote_id=qq.id AND r.quote_version=qq.version AND NOT r.is_test),CASE WHEN EXISTS(SELECT 1 FROM custom_u_production.email_deliveries_109 e WHERE e.kind='quote' AND e.document_id=qq.id AND e.document_version=qq.version AND NOT e.test_delivery AND e.state<>'rejected' AND strpos(e.message,'/quote-review#'||e.id::text||'.')>0) THEN 'awaiting' ELSE 'not_requested' END)),'{}') INTO rows FROM custom_u_production.quotes_097 qq WHERE qq.id::text IN (SELECT jsonb_array_elements_text(p->'ids'));
  RETURN jsonb_build_object('data',rows);
 ELSIF op='status' THEN
  BEGIN rid:=(p->>'id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
  SELECT * INTO q FROM custom_u_production.quotes_097 WHERE id=rid;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY responded_at DESC),'[]') INTO rows FROM custom_u_production.quote_responses_133 r WHERE quote_id=rid;
  RETURN jsonb_build_object('data',rows,'quote_version',q.version,'awaiting',EXISTS(SELECT 1 FROM custom_u_production.email_deliveries_109 e WHERE e.kind='quote' AND e.document_id=rid AND e.document_version=q.version AND NOT e.test_delivery AND e.state<>'rejected' AND strpos(e.message,'/quote-review#'||e.id::text||'.')>0));
 END IF;
 RETURN jsonb_build_object('error','INVALID_REQUEST');
END $function$;
REVOKE ALL ON FUNCTION custom_u_production.quote_staff_133(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.quote_staff_133(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_quote_staff_133(p jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN custom_u_production.quote_staff_133(p);
REVOKE ALL ON FUNCTION public.custom_u_quote_staff_133(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_quote_staff_133(jsonb) TO authenticated;

-- Public customer requests require a short-lived server signature as well as a valid emailed link.
CREATE OR REPLACE FUNCTION custom_u_production.quote_customer_133(envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $function$
DECLARE secret text;p jsonb;op text;expires numeric;eid uuid;rid uuid;e custom_u_production.email_deliveries_109;q custom_u_production.quotes_097;
 r custom_u_production.quote_responses_133;a custom_u_production.quote_alert_mail_133;recipient_rows jsonb;allowed boolean;reason text;rows jsonb;
BEGIN
 IF jsonb_typeof(envelope) IS DISTINCT FROM 'object' OR octet_length(envelope::text)>16384 OR (SELECT count(*) FROM jsonb_object_keys(envelope))<>2 OR coalesce(envelope->>'signature','') !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF secret IS NULL OR custom_u_production.email_hmac_109(E'quote-rpc133\n'||(envelope->>'message'),secret) IS DISTINCT FROM envelope->>'signature' THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 BEGIN p:=(envelope->>'message')::jsonb;expires:=(p->>'expires')::numeric;EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR expires IS NULL OR expires<extract(epoch FROM clock_timestamp()) OR expires>extract(epoch FROM clock_timestamp())+120 THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 op:=p->>'op';
 IF op IN ('claim_alert','settle_alert') THEN
  BEGIN rid:=(p->>'id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
  SELECT * INTO a FROM custom_u_production.quote_alert_mail_133 WHERE response_id=rid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('data',NULL);END IF;
  IF op='claim_alert' THEN
   IF a.state<>'pending' THEN RETURN jsonb_build_object('data',NULL);END IF;
   SELECT coalesce(jsonb_agg(x),'[]') INTO recipient_rows FROM jsonb_array_elements(a.recipients) x
    JOIN custom_u_production.staff_members m ON m.user_id=(x->>'user_id')::uuid
    LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
    JOIN auth.users u ON u.id=m.user_id WHERE m.active AND u.email_confirmed_at IS NOT NULL AND lower(u.email)=x->>'email' AND (m.role='admin' OR (s.active AND s.permissions->'quotes.view'='true'));
   UPDATE custom_u_production.quote_alert_mail_133 SET recipients=recipient_rows,state=CASE WHEN jsonb_array_length(recipient_rows)=0 THEN 'suppressed' ELSE 'attempted' END,updated_at=now() WHERE response_id=rid;
   IF jsonb_array_length(recipient_rows)=0 THEN RETURN jsonb_build_object('data',NULL);END IF;
   SELECT * INTO r FROM custom_u_production.quote_responses_133 WHERE id=rid;SELECT * INTO q FROM custom_u_production.quotes_097 WHERE id=r.quote_id;
   RETURN jsonb_build_object('data',jsonb_build_object('id',rid,'quote_id',q.id,'number',q.number,'quote_version',r.quote_version,'decision',r.decision,'respondent_name',r.respondent_name,'comments',r.comments,'responded_at',r.responded_at,'recipients',recipient_rows));
  END IF;
  IF coalesce(p->>'state','') NOT IN ('accepted','rejected','uncertain') OR (p->>'state'='accepted' AND coalesce(p->>'provider_id','') !~ '^[A-Za-z0-9_-]{1,100}$') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  IF a.state='attempted' THEN UPDATE custom_u_production.quote_alert_mail_133 SET state=p->>'state',provider_id=p->>'provider_id',error_code=p->>'error_code',updated_at=now() WHERE response_id=rid;END IF;
  RETURN jsonb_build_object('ok',true);
 END IF;
 IF op NOT IN ('view','respond') THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 BEGIN eid:=(p->>'email_id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END;
 SELECT * INTO e FROM custom_u_production.email_deliveries_109 WHERE id=eid AND kind='quote' AND state IN ('attempted','accepted','uncertain');
 IF NOT FOUND OR strpos(e.message,'/quote-review#'||e.id::text||'.'||custom_u_production.email_hmac_109(E'quote-link133\n'||e.id::text,secret))=0 THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 IF e.created_at<clock_timestamp()-interval '90 days' THEN RETURN jsonb_build_object('error','REVIEW_EXPIRED');END IF;
 SELECT * INTO q FROM custom_u_production.quotes_097 WHERE id=e.document_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 allowed:=q.version=e.document_version AND q.status='issued' AND (q.data->>'valid_until')::date>=(clock_timestamp() AT TIME ZONE 'America/Nassau')::date;
 reason:=CASE WHEN q.version<>e.document_version THEN 'QUOTE_REVISED' WHEN NOT allowed THEN 'QUOTE_EXPIRED' ELSE NULL END;
 SELECT * INTO r FROM custom_u_production.quote_responses_133 WHERE quote_id=q.id AND quote_version=e.document_version AND is_test=e.test_delivery;
 IF op='view' THEN RETURN jsonb_build_object('data',jsonb_build_object('number',e.document_number,'quote_version',e.document_version,'is_test',e.test_delivery,'can_respond',allowed AND r.id IS NULL,'reason',reason,'response',CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('decision',r.decision,'respondent_name',r.respondent_name,'comments',r.comments,'responded_at',r.responded_at) END,'pdf_base64',e.pdf_base64,'pdf_sha256',e.pdf_sha256,'pdf_filename',e.pdf_filename));END IF;
 IF coalesce(p->>'decision','') NOT IN ('approved','changes_requested','declined') OR p->'confirm' IS DISTINCT FROM 'true'::jsonb
 OR jsonb_typeof(p->'respondent_name') IS DISTINCT FROM 'string' OR length(btrim(p->>'respondent_name')) NOT BETWEEN 1 AND 160
 OR jsonb_typeof(p->'comments') IS DISTINCT FROM 'string' OR length(p->>'comments')>2000
 OR ((p->>'respondent_name')||(p->>'comments')) ~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
 OR (p->>'decision'='changes_requested' AND btrim(p->>'comments')='') THEN RETURN jsonb_build_object('error','INVALID_RESPONSE');END IF;
 IF r.id IS NOT NULL THEN
  IF r.decision=p->>'decision' AND r.respondent_name=btrim(p->>'respondent_name') AND r.comments=btrim(p->>'comments') THEN RETURN jsonb_build_object('ok',true,'id',r.id,'existing',true);END IF;
  RETURN jsonb_build_object('error','ALREADY_RESPONDED');
 END IF;
 IF NOT allowed THEN RETURN jsonb_build_object('error',reason);END IF;
 INSERT INTO custom_u_production.quote_responses_133(quote_id,quote_version,email_id,sender_id,is_test,decision,respondent_name,comments)
 VALUES(q.id,q.version,e.id,e.actor_id,e.test_delivery,p->>'decision',btrim(p->>'respondent_name'),btrim(p->>'comments')) RETURNING * INTO r;
 -- Deduplicate administrator, reporting manager and sender. Never notify unrelated managers.
 INSERT INTO custom_u_production.quote_notifications_133(response_id,user_id)
 SELECT r.id,m.user_id FROM custom_u_production.staff_members m LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
 WHERE m.active AND (m.role='admin' OR (s.active AND s.permissions->'quotes.view'='true' AND (m.user_id=e.actor_id OR m.user_id=(SELECT manager_id FROM custom_u_production.quote_managers_133 WHERE employee_id=e.actor_id))));
 SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',u.id,'email',lower(u.email)) ORDER BY u.id),'[]') INTO recipient_rows
 FROM custom_u_production.quote_notifications_133 n JOIN auth.users u ON u.id=n.user_id WHERE n.response_id=r.id AND u.email_confirmed_at IS NOT NULL;
 INSERT INTO custom_u_production.quote_alert_mail_133(response_id,recipients,state) VALUES(r.id,recipient_rows,CASE WHEN e.test_delivery OR jsonb_array_length(recipient_rows)=0 THEN 'suppressed' ELSE 'pending' END);
 RETURN jsonb_build_object('ok',true,'id',r.id,'existing',false);
END $function$;
REVOKE ALL ON FUNCTION custom_u_production.quote_customer_133(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.quote_customer_133(jsonb) TO anon,authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_quote_customer_133(envelope jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN custom_u_production.quote_customer_133(envelope);
REVOKE ALL ON FUNCTION public.custom_u_quote_customer_133(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_quote_customer_133(jsonb) TO anon,authenticated;

-- Include the new audit trail in the existing encrypted backup, without changing old records.
CREATE OR REPLACE FUNCTION custom_u_production.quote_snapshot_133() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE result jsonb;BEGIN
 IF auth.uid() IS NULL OR custom_u_production.session_access_102()->>'role' IS DISTINCT FROM 'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 result:=public.custom_u_workspace_snapshot_118();IF result ? 'error' THEN RETURN result;END IF;
 RETURN result||jsonb_build_object('quote_responses',jsonb_build_object('managers',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY employee_id),'[]') FROM custom_u_production.quote_managers_133 t),'manager_audit',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM custom_u_production.quote_manager_audit_133 t),'responses',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY responded_at,id),'[]') FROM custom_u_production.quote_responses_133 t),'notifications',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY response_id,user_id),'[]') FROM custom_u_production.quote_notifications_133 t),'mail',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY response_id),'[]') FROM custom_u_production.quote_alert_mail_133 t)));
END $function$;
REVOKE ALL ON FUNCTION custom_u_production.quote_snapshot_133() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.quote_snapshot_133() TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_workspace_snapshot_133() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN custom_u_production.quote_snapshot_133();
REVOKE ALL ON FUNCTION public.custom_u_workspace_snapshot_133() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_workspace_snapshot_133() TO authenticated;
