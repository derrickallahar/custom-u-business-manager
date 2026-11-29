-- Digital proofs are versioned review documents, separate from production files and financial documents.
CREATE SEQUENCE IF NOT EXISTS custom_u_production.proof_number_135;
CREATE TABLE IF NOT EXISTS custom_u_production.proofs_135 (
 id uuid PRIMARY KEY,number text NOT NULL UNIQUE DEFAULT ('DP-'||lpad(nextval('custom_u_production.proof_number_135')::text,6,'0')),
 version integer NOT NULL CHECK(version>0),customer_id uuid NOT NULL REFERENCES custom_u_production.crm_records_093(id),customer_snapshot jsonb NOT NULL,data jsonb NOT NULL,
 created_by uuid NOT NULL REFERENCES auth.users(id),updated_by uuid NOT NULL REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS custom_u_production.proof_assets_135 (
 proof_id uuid NOT NULL REFERENCES custom_u_production.proofs_135(id),sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),data jsonb NOT NULL,PRIMARY KEY(proof_id,sha256));
CREATE TABLE IF NOT EXISTS custom_u_production.proof_versions_135 (
 proof_id uuid NOT NULL REFERENCES custom_u_production.proofs_135(id),version integer NOT NULL,record jsonb NOT NULL,PRIMARY KEY(proof_id,version));
CREATE TABLE IF NOT EXISTS custom_u_production.proof_emails_135 (
 id uuid PRIMARY KEY,kind text NOT NULL CHECK(kind='proof'),document_id uuid NOT NULL REFERENCES custom_u_production.proofs_135(id),document_version integer NOT NULL,document_number text NOT NULL,
 recipient text NOT NULL,sender text NOT NULL,reply_to text NOT NULL,subject text NOT NULL,message text NOT NULL,test_delivery boolean NOT NULL,
 pdf_filename text NOT NULL,pdf_sha256 text NOT NULL,pdf_base64 text NOT NULL,state text NOT NULL CHECK(state IN ('attempted','accepted','rejected','uncertain')),
 provider_id text,error_code text,actor_id uuid NOT NULL REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS custom_u_production.proof_responses_135 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),proof_id uuid NOT NULL REFERENCES custom_u_production.proofs_135(id),proof_version integer NOT NULL CHECK(proof_version>0),
 email_id uuid NOT NULL REFERENCES custom_u_production.proof_emails_135(id),sender_id uuid NOT NULL REFERENCES auth.users(id),is_test boolean NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approved','changes_requested','declined')),respondent_name text NOT NULL CHECK(length(respondent_name) BETWEEN 1 AND 160),
 comments text NOT NULL CHECK(length(comments)<=2000),responded_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(proof_id,proof_version,is_test));
CREATE TABLE IF NOT EXISTS custom_u_production.proof_notifications_135 (
 response_id uuid NOT NULL REFERENCES custom_u_production.proof_responses_135(id),user_id uuid NOT NULL REFERENCES auth.users(id),
 read_at timestamptz,PRIMARY KEY(response_id,user_id));
CREATE TABLE IF NOT EXISTS custom_u_production.proof_alert_mail_135 (
 response_id uuid PRIMARY KEY REFERENCES custom_u_production.proof_responses_135(id),recipients jsonb NOT NULL CHECK(jsonb_typeof(recipients)='array'),
 state text NOT NULL CHECK(state IN ('pending','attempted','accepted','rejected','uncertain','suppressed')),
 provider_id text,error_code text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS proofs_135_fk0 ON custom_u_production.proofs_135(customer_id);
CREATE INDEX IF NOT EXISTS proofs_135_fk1 ON custom_u_production.proofs_135(created_by);
CREATE INDEX IF NOT EXISTS proofs_135_fk2 ON custom_u_production.proofs_135(updated_by);
CREATE INDEX IF NOT EXISTS proof_emails_135_fk0 ON custom_u_production.proof_emails_135(document_id);
CREATE INDEX IF NOT EXISTS proof_emails_135_fk1 ON custom_u_production.proof_emails_135(actor_id);
CREATE INDEX IF NOT EXISTS proof_responses_135_fk0 ON custom_u_production.proof_responses_135(email_id);
CREATE INDEX IF NOT EXISTS proof_responses_135_fk1 ON custom_u_production.proof_responses_135(sender_id);
CREATE INDEX IF NOT EXISTS proof_notifications_135_fk0 ON custom_u_production.proof_notifications_135(user_id,read_at);
ALTER TABLE custom_u_production.proofs_135 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.proofs_135 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.proofs_135;
CREATE POLICY internal_rpc_only ON custom_u_production.proofs_135 AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false);
ALTER TABLE custom_u_production.proof_assets_135 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.proof_assets_135 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.proof_assets_135;
CREATE POLICY internal_rpc_only ON custom_u_production.proof_assets_135 AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false);
ALTER TABLE custom_u_production.proof_versions_135 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.proof_versions_135 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.proof_versions_135;
CREATE POLICY internal_rpc_only ON custom_u_production.proof_versions_135 AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false);
ALTER TABLE custom_u_production.proof_emails_135 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.proof_emails_135 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.proof_emails_135;
CREATE POLICY internal_rpc_only ON custom_u_production.proof_emails_135 AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false);
ALTER TABLE custom_u_production.proof_responses_135 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.proof_responses_135 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.proof_responses_135;
CREATE POLICY internal_rpc_only ON custom_u_production.proof_responses_135 AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false);
ALTER TABLE custom_u_production.proof_notifications_135 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.proof_notifications_135 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.proof_notifications_135;
CREATE POLICY internal_rpc_only ON custom_u_production.proof_notifications_135 AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false);
ALTER TABLE custom_u_production.proof_alert_mail_135 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.proof_alert_mail_135 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS internal_rpc_only ON custom_u_production.proof_alert_mail_135;
CREATE POLICY internal_rpc_only ON custom_u_production.proof_alert_mail_135 AS RESTRICTIVE FOR ALL TO PUBLIC USING(false) WITH CHECK(false);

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
  RETURN jsonb_build_object('data',rows,'defaults',(SELECT jsonb_build_object('prepared_by',data->>'prepared_by','prepared_title',data->>'prepared_title','prepared_email',data->>'prepared_email') FROM custom_u_production.proofs_135 WHERE updated_by=auth.uid() ORDER BY updated_at DESC LIMIT 1));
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
CREATE OR REPLACE FUNCTION public.custom_u_proof_staff_135(p jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN custom_u_production.proof_staff_135(p);
REVOKE ALL ON FUNCTION public.custom_u_proof_staff_135(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_proof_staff_135(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.proof_customer_135(envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $function$
DECLARE secret text;p jsonb;op text;expires numeric;eid uuid;rid uuid;e custom_u_production.proof_emails_135;q custom_u_production.proofs_135;
 r custom_u_production.proof_responses_135;a custom_u_production.proof_alert_mail_135;recipient_rows jsonb;allowed boolean;reason text;rows jsonb;
BEGIN
 IF jsonb_typeof(envelope) IS DISTINCT FROM 'object' OR octet_length(envelope::text)>16384 OR (SELECT count(*) FROM jsonb_object_keys(envelope))<>2 OR coalesce(envelope->>'signature','') !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF secret IS NULL OR custom_u_production.email_hmac_109(E'proof-rpc135\n'||(envelope->>'message'),secret) IS DISTINCT FROM envelope->>'signature' THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 BEGIN p:=(envelope->>'message')::jsonb;expires:=(p->>'expires')::numeric;EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR expires IS NULL OR expires<extract(epoch FROM clock_timestamp()) OR expires>extract(epoch FROM clock_timestamp())+120 THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 op:=p->>'op';
 IF op IN ('claim_alert','settle_alert') THEN
  BEGIN rid:=(p->>'id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
  SELECT * INTO a FROM custom_u_production.proof_alert_mail_135 WHERE response_id=rid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('data',NULL);END IF;
  IF op='claim_alert' THEN
   IF a.state<>'pending' THEN RETURN jsonb_build_object('data',NULL);END IF;
   SELECT coalesce(jsonb_agg(x),'[]') INTO recipient_rows FROM jsonb_array_elements(a.recipients) x
    JOIN custom_u_production.staff_members m ON m.user_id=(x->>'user_id')::uuid
    LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
    JOIN auth.users u ON u.id=m.user_id WHERE m.active AND u.email_confirmed_at IS NOT NULL AND lower(u.email)=x->>'email' AND (m.role='admin' OR (s.active AND s.permissions->'products.view'='true' AND s.permissions->'customers.view'='true'));
   UPDATE custom_u_production.proof_alert_mail_135 SET recipients=recipient_rows,state=CASE WHEN jsonb_array_length(recipient_rows)=0 THEN 'suppressed' ELSE 'attempted' END,updated_at=now() WHERE response_id=rid;
   IF jsonb_array_length(recipient_rows)=0 THEN RETURN jsonb_build_object('data',NULL);END IF;
   SELECT * INTO r FROM custom_u_production.proof_responses_135 WHERE id=rid;SELECT * INTO q FROM custom_u_production.proofs_135 WHERE id=r.proof_id;
   RETURN jsonb_build_object('data',jsonb_build_object('id',rid,'proof_id',q.id,'number',q.number,'proof_version',r.proof_version,'decision',r.decision,'respondent_name',r.respondent_name,'comments',r.comments,'responded_at',r.responded_at,'recipients',recipient_rows));
  END IF;
  IF coalesce(p->>'state','') NOT IN ('accepted','rejected','uncertain') OR (p->>'state'='accepted' AND coalesce(p->>'provider_id','') !~ '^[A-Za-z0-9_-]{1,100}$') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  IF a.state='attempted' THEN UPDATE custom_u_production.proof_alert_mail_135 SET state=p->>'state',provider_id=p->>'provider_id',error_code=p->>'error_code',updated_at=now() WHERE response_id=rid;END IF;
  RETURN jsonb_build_object('ok',true);
 END IF;
 IF op NOT IN ('view','respond') THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 BEGIN eid:=(p->>'email_id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END;
 SELECT * INTO e FROM custom_u_production.proof_emails_135 WHERE id=eid AND kind='proof' AND state IN ('attempted','accepted','uncertain');
 IF NOT FOUND OR strpos(e.message,'/proof-review#'||e.id::text||'.'||custom_u_production.email_hmac_109(E'proof-link135\n'||e.id::text,secret))=0 THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 IF e.created_at<clock_timestamp()-interval '90 days' THEN RETURN jsonb_build_object('error','REVIEW_EXPIRED');END IF;
 SELECT * INTO q FROM custom_u_production.proofs_135 WHERE id=e.document_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','REVIEW_UNAVAILABLE');END IF;
 allowed:=q.version=e.document_version;
 reason:=CASE WHEN q.version<>e.document_version THEN 'PROOF_REVISED' WHEN NOT allowed THEN 'PROOF_CLOSED' ELSE NULL END;
 SELECT * INTO r FROM custom_u_production.proof_responses_135 WHERE proof_id=q.id AND proof_version=e.document_version AND is_test=e.test_delivery;
 IF op='view' THEN RETURN jsonb_build_object('data',jsonb_build_object('number',e.document_number,'proof_version',e.document_version,'is_test',e.test_delivery,'can_respond',allowed AND r.id IS NULL,'reason',reason,'response',CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('decision',r.decision,'respondent_name',r.respondent_name,'comments',r.comments,'responded_at',r.responded_at) END,'pdf_base64',e.pdf_base64,'pdf_sha256',e.pdf_sha256,'pdf_filename',e.pdf_filename));END IF;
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
 INSERT INTO custom_u_production.proof_responses_135(proof_id,proof_version,email_id,sender_id,is_test,decision,respondent_name,comments)
 VALUES(q.id,q.version,e.id,e.actor_id,e.test_delivery,p->>'decision',btrim(p->>'respondent_name'),btrim(p->>'comments')) RETURNING * INTO r;
 -- Deduplicate administrator, reporting manager and sender. Never notify unrelated managers.
 INSERT INTO custom_u_production.proof_notifications_135(response_id,user_id)
 SELECT r.id,m.user_id FROM custom_u_production.staff_members m LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
 WHERE m.active AND (m.role='admin' OR (s.active AND s.permissions->'products.view'='true' AND s.permissions->'customers.view'='true' AND (m.user_id=e.actor_id OR m.user_id=(SELECT manager_id FROM custom_u_production.quote_managers_133 WHERE employee_id=e.actor_id))));
 SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',u.id,'email',lower(u.email)) ORDER BY u.id),'[]') INTO recipient_rows
 FROM custom_u_production.proof_notifications_135 n JOIN auth.users u ON u.id=n.user_id WHERE n.response_id=r.id AND u.email_confirmed_at IS NOT NULL;
 INSERT INTO custom_u_production.proof_alert_mail_135(response_id,recipients,state) VALUES(r.id,recipient_rows,CASE WHEN e.test_delivery OR jsonb_array_length(recipient_rows)=0 THEN 'suppressed' ELSE 'pending' END);
 RETURN jsonb_build_object('ok',true,'id',r.id,'existing',false);
END $function$;
REVOKE ALL ON FUNCTION custom_u_production.proof_customer_135(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.proof_customer_135(jsonb) TO anon,authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_proof_customer_135(envelope jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN custom_u_production.proof_customer_135(envelope);
REVOKE ALL ON FUNCTION public.custom_u_proof_customer_135(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_proof_customer_135(jsonb) TO anon,authenticated;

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
    WHERE m.active AND (m.role='admin' OR (s.active AND (s.permissions->'quotes.view'='true' OR (s.permissions->'products.view'='true' AND s.permissions->'customers.view'='true'))));
   RETURN jsonb_build_object('data',rows);
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p))<>4 OR jsonb_typeof(p->'version')<>'number' OR coalesce(p->>'version','') !~ '^[0-9]{1,9}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  BEGIN uid:=(p->>'employee_id')::uuid;mid:=(p->>'manager_id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
  IF uid IS NULL OR uid=mid OR (p->'manager_id') IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=uid AND active) THEN RETURN jsonb_build_object('error','EMPLOYEE_UNAVAILABLE');END IF;
  IF mid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members m LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id WHERE m.user_id=mid AND m.active AND (m.role='admin' OR (s.active AND (s.permissions->'quotes.view'='true' OR (s.permissions->'products.view'='true' AND s.permissions->'customers.view'='true'))))) THEN RETURN jsonb_build_object('error','MANAGER_NEEDS_DOCUMENT_ACCESS');END IF;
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

CREATE OR REPLACE FUNCTION custom_u_production.proof_snapshot_135() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE result jsonb;BEGIN
 IF auth.uid() IS NULL OR custom_u_production.session_access_102()->>'role' IS DISTINCT FROM 'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 result:=public.custom_u_workspace_snapshot_133();IF result ? 'error' THEN RETURN result;END IF;
 RETURN result||jsonb_build_object('digital_proofs',jsonb_build_object('proofs',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM custom_u_production.proofs_135 t),'assets',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY proof_id,sha256),'[]') FROM custom_u_production.proof_assets_135 t),'versions',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY proof_id,version),'[]') FROM custom_u_production.proof_versions_135 t),'emails',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM custom_u_production.proof_emails_135 t),'responses',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') FROM custom_u_production.proof_responses_135 t),'notifications',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY response_id,user_id),'[]') FROM custom_u_production.proof_notifications_135 t),'mail',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY response_id),'[]') FROM custom_u_production.proof_alert_mail_135 t)));END $f$;
REVOKE ALL ON FUNCTION custom_u_production.proof_snapshot_135() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.proof_snapshot_135() TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_workspace_snapshot_135() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN custom_u_production.proof_snapshot_135();
REVOKE ALL ON FUNCTION public.custom_u_workspace_snapshot_135() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_workspace_snapshot_135() TO authenticated;
