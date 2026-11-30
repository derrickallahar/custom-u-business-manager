-- 142: audited customer correction and recoverable administrator deletion.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE custom_u_production.quotes_097 DROP CONSTRAINT IF EXISTS quotes_097_status_check;
ALTER TABLE custom_u_production.quotes_097 ADD CONSTRAINT quotes_097_status_check CHECK(status IN ('draft','issued','deleted'));
ALTER TABLE custom_u_production.invoices_098 DROP CONSTRAINT IF EXISTS invoices_098_status_check;
ALTER TABLE custom_u_production.invoices_098 ADD CONSTRAINT invoices_098_status_check CHECK(status IN ('draft','issued','deleted'));
CREATE TABLE IF NOT EXISTS custom_u_production.document_actions_142 (
 request_id uuid PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('quote','invoice')),document_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('change_customer','delete','restore')),reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 before_version integer NOT NULL,after_version integer NOT NULL CHECK(after_version=before_version+1),
 actor_id uuid NOT NULL REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),payload jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS document_actions_document_142 ON custom_u_production.document_actions_142(kind,document_id,after_version);
CREATE INDEX IF NOT EXISTS document_actions_actor_142 ON custom_u_production.document_actions_142(actor_id);
ALTER TABLE custom_u_production.document_actions_142 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.document_actions_142 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS document_actions_private_142 ON custom_u_production.document_actions_142;
CREATE POLICY document_actions_private_142 ON custom_u_production.document_actions_142 TO authenticated USING(false) WITH CHECK(false);

CREATE OR REPLACE FUNCTION custom_u_production.quotes_rpc_097(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
<<quote_vars>>
DECLARE op text; expected integer; rid uuid; cid uuid; pid uuid; oldjson jsonb; data jsonb; k text; v text; p integer; term text; rows jsonb; n bigint;
 oldq custom_u_production.quotes_097%ROWTYPE; savedq custom_u_production.quotes_097%ROWTYPE;
 oldp custom_u_production.quote_profile_097%ROWTYPE; savedp custom_u_production.quote_profile_097%ROWTYPE;
 customer custom_u_production.crm_records_093%ROWTYPE; contact custom_u_production.crm_records_093%ROWTYPE;
 cs jsonb; ps jsonb; ss jsonb;
BEGIN
 IF NOT custom_u_production.operation_access_102('quotes',payload) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>262144 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=payload->>'op';
 IF op='profile' THEN RETURN jsonb_build_object('data',(SELECT to_jsonb(r) FROM custom_u_production.quote_profile_097 r WHERE id='business')); END IF;
 IF op='save_profile' THEN
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(payload) x WHERE x NOT IN ('op','version','data')) OR jsonb_typeof(payload->'version') IS DISTINCT FROM 'number' OR coalesce(payload->>'version','') !~ '^[0-9]{1,9}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  data:=payload->'data';expected:=(payload->>'version')::integer;
  IF jsonb_typeof(data) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(data))<>11 OR EXISTS(SELECT 1 FROM jsonb_object_keys(data) x WHERE x NOT IN ('name','address','email','phone','tax_id','website','quote_terms','default_vat_rate','default_deposit_percent','validity_days','currency')) THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
  FOREACH k IN ARRAY ARRAY['name','address','email','phone','tax_id','website','quote_terms','currency'] LOOP
   IF NOT custom_u_production.quote_text_097(data->k,CASE WHEN k='quote_terms' THEN 2000 WHEN k='address' THEN 500 ELSE 254 END,k IN ('address','quote_terms')) THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
   data:=jsonb_set(data,ARRAY[k],to_jsonb(btrim(data->>k)));
  END LOOP;
  IF coalesce(length(data->>'name'),0) NOT BETWEEN 1 AND 160 OR length(data->>'address')=0 OR data->>'currency'<>'BSD'
  OR (data->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
  FOREACH k IN ARRAY ARRAY['default_vat_rate','default_deposit_percent'] LOOP
   IF jsonb_typeof(data->k) IS DISTINCT FROM 'string' OR (data->>k) !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
   IF (data->>k)::numeric>100 THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
   data:=jsonb_set(data,ARRAY[k],to_jsonb(to_char((data->>k)::numeric,'FM990.00')));
  END LOOP;
  IF jsonb_typeof(data->'validity_days') IS DISTINCT FROM 'number' OR coalesce(data->>'validity_days','') !~ '^[0-9]{1,3}$' THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
  IF (data->>'validity_days')::integer>366 THEN RETURN jsonb_build_object('error','INVALID_PROFILE'); END IF;
  PERFORM pg_advisory_xact_lock(90009701);
  SELECT * INTO oldp FROM custom_u_production.quote_profile_097 WHERE id='business' FOR UPDATE;
  IF FOUND THEN
   IF oldp.data=data AND oldp.version IN (expected,expected+1) THEN RETURN jsonb_build_object('data',to_jsonb(oldp)); END IF;
   IF oldp.version<>expected THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
   oldjson:=to_jsonb(oldp);
   UPDATE custom_u_production.quote_profile_097 SET data=quote_vars.data,version=version+1,updated_at=now() WHERE id='business' RETURNING * INTO savedp;
  ELSE
   IF expected<>0 THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
   INSERT INTO custom_u_production.quote_profile_097(id,data,version) VALUES('business',data,1) RETURNING * INTO savedp;
  END IF;
  INSERT INTO custom_u_production.quote_audit_097(entity,entity_id,actor_id,before_record,after_record) VALUES('profile','business',auth.uid(),oldjson,to_jsonb(savedp));
  RETURN jsonb_build_object('data',to_jsonb(savedp));
 END IF;
 IF op='list' THEN
  term:=coalesce(payload->>'q','');
  IF length(term)>200 OR coalesce(payload->>'page','1') !~ '^[1-9][0-9]{0,5}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  p:=coalesce(payload->>'page','1')::integer;
  SELECT count(*) INTO n FROM custom_u_production.quotes_097 r WHERE r.status<>'deleted' AND strpos(lower(r.number||' '||(r.customer_snapshot->>'name')||' '||(r.data->>'title')),lower(term))>0;
  SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows FROM (SELECT r.id,r.number,r.status,r.version,r.customer_snapshot->>'name' AS customer,r.data->>'title' AS title,(r.data->>'total_cents')::bigint AS total_cents,r.data->>'valid_until' AS valid_until
   FROM custom_u_production.quotes_097 r WHERE r.status<>'deleted' AND strpos(lower(r.number||' '||(r.customer_snapshot->>'name')||' '||(r.data->>'title')),lower(term))>0 ORDER BY r.serial DESC LIMIT 50 OFFSET (p-1)*50) t;
  RETURN jsonb_build_object('data',rows,'total',n,'page',p);
 END IF;
 IF coalesce(payload->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','INVALID_ID'); END IF;
 rid:=(payload->>'id')::uuid;
 IF op='get' THEN
  SELECT * INTO oldq FROM custom_u_production.quotes_097 WHERE id=rid AND status<>'deleted';
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  RETURN jsonb_build_object('data',to_jsonb(oldq));
 END IF;
 IF coalesce(op,'') NOT IN ('save','issue') OR jsonb_typeof(payload->'version') IS DISTINCT FROM 'number' OR coalesce(payload->>'version','') !~ '^[0-9]{1,9}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 expected:=(payload->>'version')::integer;
 IF op='issue' THEN
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(payload) x WHERE x NOT IN ('op','id','version')) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(rid::text,97));
  SELECT * INTO oldq FROM custom_u_production.quotes_097 WHERE id=rid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  IF oldq.status='issued' AND oldq.version IN (expected,expected+1) THEN RETURN jsonb_build_object('data',to_jsonb(oldq)); END IF;
  IF oldq.version<>expected THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
  IF oldq.status<>'draft' THEN RETURN jsonb_build_object('error','QUOTE_LOCKED'); END IF;
  IF (oldq.data->>'tax_cents')::bigint>0 AND btrim(coalesce(oldq.seller_snapshot->>'tax_id',''))='' THEN RETURN jsonb_build_object('error','TAX_ID_REQUIRED'); END IF;
  UPDATE custom_u_production.quotes_097 SET status='issued',version=version+1,updated_at=now() WHERE id=rid RETURNING * INTO savedq;
 ELSE
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(payload) x WHERE x NOT IN ('op','id','version','customer_id','contact_id','data')) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF coalesce(payload->>'customer_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   OR (payload->>'contact_id' IS NOT NULL AND (payload->>'contact_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') THEN RETURN jsonb_build_object('error','INVALID_CUSTOMER'); END IF;
  cid:=(payload->>'customer_id')::uuid;pid:=(payload->>'contact_id')::uuid;
  data:=custom_u_production.quote_data_097(payload->'data');IF data ? 'error' THEN RETURN data; END IF;
  -- Match CRM's parent-before-contact lock order. A selected active parent is required.
  SELECT * INTO customer FROM custom_u_production.crm_records_093 WHERE id=cid AND crm_records_093.kind='customer' AND active FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','CUSTOMER_INACTIVE'); END IF;
  IF pid IS NOT NULL THEN
   SELECT * INTO contact FROM custom_u_production.crm_records_093 WHERE id=pid AND crm_records_093.kind='contact' AND customer_id=cid AND active FOR SHARE;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','CONTACT_INVALID'); END IF;
  END IF;
  SELECT r.data INTO ss FROM custom_u_production.quote_profile_097 r WHERE id='business' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','BUSINESS_PROFILE_REQUIRED'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(rid::text,97));
  SELECT * INTO oldq FROM custom_u_production.quotes_097 WHERE id=rid FOR UPDATE;
  IF FOUND THEN
   IF oldq.status<>'draft' THEN RETURN jsonb_build_object('error','QUOTE_LOCKED'); END IF;
   IF oldq.data=data AND oldq.customer_id=cid AND oldq.contact_id IS NOT DISTINCT FROM pid AND oldq.version IN (expected,expected+1) THEN RETURN jsonb_build_object('data',to_jsonb(oldq)); END IF;
   IF NOT custom_u_production.can_102('quotes.edit') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
   IF oldq.version<>expected THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
   cs:=CASE WHEN oldq.customer_id=cid THEN oldq.customer_snapshot ELSE customer.data END;
   ps:=CASE WHEN oldq.contact_id IS NOT DISTINCT FROM pid THEN oldq.contact_snapshot ELSE contact.data END;
   UPDATE custom_u_production.quotes_097 SET data=quote_vars.data,customer_id=cid,contact_id=pid,customer_snapshot=cs,contact_snapshot=ps,version=version+1,updated_at=now() WHERE id=rid RETURNING * INTO savedq;
  ELSE
   IF expected<>0 THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
   PERFORM pg_advisory_xact_lock(90009702);
   IF (SELECT count(*) FROM custom_u_production.quotes_097)>=5000 THEN RETURN jsonb_build_object('error','QUOTE_LIMIT_REACHED'); END IF;
   IF NOT custom_u_production.can_102('quotes.create') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
   INSERT INTO custom_u_production.quotes_097(id,status,version,customer_id,contact_id,customer_snapshot,contact_snapshot,seller_snapshot,data)
    VALUES(rid,'draft',1,cid,pid,customer.data,contact.data,ss,data) RETURNING * INTO savedq;
  END IF;
 END IF;
 INSERT INTO custom_u_production.quote_audit_097(entity,entity_id,actor_id,before_record,after_record) VALUES('quote',rid::text,auth.uid(),CASE WHEN oldq.id IS NULL THEN NULL ELSE to_jsonb(oldq) END,to_jsonb(savedq));
 RETURN jsonb_build_object('data',to_jsonb(savedq));
END $function$;

CREATE OR REPLACE FUNCTION custom_u_production.invoices_rpc_098(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE op text;rid uuid;qid uuid;expected integer;mode boolean;fields jsonb;term text;p integer;n bigint;rows jsonb;
 oldrow custom_u_production.invoices_098%ROWTYPE;saved custom_u_production.invoices_098%ROWTYPE;q custom_u_production.quotes_097%ROWTYPE;
BEGIN
 IF NOT custom_u_production.operation_access_102('invoices',payload) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>32768 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=payload->>'op';
 IF op='list' THEN
  term:=coalesce(payload->>'q','');
  IF length(term)>200 OR coalesce(payload->>'page','1') !~ '^[1-9][0-9]{0,5}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  p:=coalesce(payload->>'page','1')::integer;
  SELECT count(*) INTO n FROM custom_u_production.invoices_098 r WHERE r.status<>'deleted' AND strpos(lower(r.number||' '||(r.quote_snapshot->'customer_snapshot'->>'name')||' '||(r.quote_snapshot->'data'->>'title')),lower(term))>0;
  SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows FROM (SELECT r.id,r.number,r.status,r.is_test,r.version,r.quote_snapshot->'customer_snapshot'->>'name' AS customer,r.quote_snapshot->'data'->>'title' AS title,(r.quote_snapshot->'data'->>'total_cents')::bigint AS total_cents,r.details->>'due_date' AS due_date
   FROM custom_u_production.invoices_098 r WHERE r.status<>'deleted' AND strpos(lower(r.number||' '||(r.quote_snapshot->'customer_snapshot'->>'name')||' '||(r.quote_snapshot->'data'->>'title')),lower(term))>0 ORDER BY r.serial DESC LIMIT 50 OFFSET (p-1)*50) t;
  RETURN jsonb_build_object('data',rows,'total',n,'page',p);
 END IF;
 IF coalesce(payload->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','INVALID_ID'); END IF;
 rid:=(payload->>'id')::uuid;
 IF op='get' THEN
  SELECT * INTO oldrow FROM custom_u_production.invoices_098 WHERE id=rid AND status<>'deleted';
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  RETURN jsonb_build_object('data',to_jsonb(oldrow));
 END IF;
 IF op='create' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(payload))<>6 OR EXISTS(SELECT 1 FROM jsonb_object_keys(payload) x WHERE x NOT IN ('op','id','quote_id','quote_version','is_test','details'))
   OR coalesce(payload->>'quote_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   OR jsonb_typeof(payload->'is_test') IS DISTINCT FROM 'boolean' OR jsonb_typeof(payload->'quote_version') IS DISTINCT FROM 'number' OR coalesce(payload->>'quote_version','') !~ '^[1-9][0-9]{0,8}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  qid:=(payload->>'quote_id')::uuid;mode:=(payload->>'is_test')::boolean;
  SELECT * INTO q FROM custom_u_production.quotes_097 WHERE id=qid FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','QUOTE_NOT_FOUND'); END IF;
  IF q.status NOT IN ('draft','issued') THEN RETURN jsonb_build_object('error','QUOTE_NOT_FOUND'); END IF;
  IF q.version<>(payload->>'quote_version')::integer THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
  fields:=custom_u_production.invoice_details_098(payload->'details',q.data);IF fields ? 'error' THEN RETURN fields; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(qid::text||mode::text,98));
  SELECT * INTO oldrow FROM custom_u_production.invoices_098 WHERE quote_id=qid AND is_test=mode FOR UPDATE;
  IF FOUND THEN IF oldrow.status='deleted' THEN RETURN jsonb_build_object('error','SOURCE_INVOICE_DELETED');END IF;RETURN jsonb_build_object('data',to_jsonb(oldrow),'existing',true); END IF;
  IF EXISTS(SELECT 1 FROM custom_u_production.invoices_098 WHERE id=rid) THEN RETURN jsonb_build_object('error','ID_CONFLICT'); END IF;
  PERFORM pg_advisory_xact_lock(90009802);
  IF (SELECT count(*) FROM custom_u_production.invoices_098)>=5000 THEN RETURN jsonb_build_object('error','INVOICE_LIMIT_REACHED'); END IF;
  INSERT INTO custom_u_production.invoices_098(id,is_test,quote_id,quote_version,quote_snapshot,details,status,version)
   VALUES(rid,mode,qid,q.version,to_jsonb(q),fields,'draft',1) RETURNING * INTO saved;
 ELSE
  IF coalesce(op,'') NOT IN ('save','issue') OR jsonb_typeof(payload->'version') IS DISTINCT FROM 'number' OR coalesce(payload->>'version','') !~ '^[1-9][0-9]{0,8}$'
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(payload) x WHERE x NOT IN ('op','id','version',CASE WHEN op='save' THEN 'details' ELSE 'confirm' END)) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  expected:=(payload->>'version')::integer;
  SELECT * INTO oldrow FROM custom_u_production.invoices_098 WHERE id=rid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  IF op='save' AND oldrow.quote_id IS NULL THEN RETURN jsonb_build_object('error','DIRECT_INVOICE_EDITOR_REQUIRED');END IF;
  IF op='issue' THEN
   IF payload->'confirm' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('error','CONFIRM_REQUIRED'); END IF;
   IF oldrow.status='issued' AND oldrow.version IN (expected,expected+1) THEN RETURN jsonb_build_object('data',to_jsonb(oldrow)); END IF;
   IF oldrow.status<>'draft' THEN RETURN jsonb_build_object('error','INVOICE_LOCKED'); END IF;
   IF oldrow.version<>expected THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
   IF btrim(coalesce(oldrow.quote_snapshot->'seller_snapshot'->>'tax_id',''))='' THEN RETURN jsonb_build_object('error','SUPPLIER_TAX_ID_REQUIRED'); END IF;
   IF oldrow.details->>'document_type'='vat_invoice' AND (oldrow.details->>'billing_address'='' OR oldrow.details->>'billing_tax_id'='') THEN RETURN jsonb_build_object('error','RECIPIENT_TAX_DETAILS_REQUIRED'); END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(oldrow.details->'tax_codes') x WHERE x='') THEN RETURN jsonb_build_object('error','TAX_CLASSIFICATION_REQUIRED'); END IF;
   UPDATE custom_u_production.invoices_098 SET status='issued',version=version+1,updated_at=now() WHERE id=rid RETURNING * INTO saved;
  ELSE
   IF oldrow.status<>'draft' THEN RETURN jsonb_build_object('error','INVOICE_LOCKED'); END IF;
   fields:=custom_u_production.invoice_details_098(payload->'details',oldrow.quote_snapshot->'data');IF fields ? 'error' THEN RETURN fields; END IF;
   IF oldrow.details=fields AND oldrow.version IN (expected,expected+1) THEN RETURN jsonb_build_object('data',to_jsonb(oldrow)); END IF;
   IF oldrow.version<>expected THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
   UPDATE custom_u_production.invoices_098 SET details=fields,version=version+1,updated_at=now() WHERE id=rid RETURNING * INTO saved;
  END IF;
 END IF;
 INSERT INTO custom_u_production.invoice_audit_098(invoice_id,actor_id,before_record,after_record)
 VALUES(saved.id,auth.uid(),CASE WHEN oldrow.id IS NULL THEN NULL ELSE to_jsonb(oldrow) END,to_jsonb(saved));
 RETURN jsonb_build_object('data',to_jsonb(saved),'existing',false);
END $function$;

CREATE OR REPLACE FUNCTION custom_u_production.invoices_rpc_131(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE op text:=payload->>'op';oldi custom_u_production.invoices_098%ROWTYPE;saved custom_u_production.invoices_098%ROWTYPE;
 q custom_u_production.quotes_097%ROWTYPE;d jsonb;fields jsonb;snapshot jsonb;expected integer;days integer;today date;codes jsonb;
BEGIN
 IF op NOT IN ('amend','convert') OR op IS NULL THEN RETURN custom_u_production.invoices_rpc_114(payload);END IF;
 IF NOT custom_u_production.operation_access_102('invoices',payload) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>262144 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 IF op='convert' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(payload))<>5 OR EXISTS(SELECT 1 FROM jsonb_object_keys(payload) k WHERE k NOT IN ('op','quote_id','quote_version','invoice_date','terms')) OR
   coalesce(payload->>'quote_id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR coalesce(payload->>'quote_version','') !~ '^[1-9][0-9]{0,8}$' OR coalesce(payload->>'invoice_date','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  SELECT * INTO q FROM custom_u_production.quotes_097 WHERE id=(payload->>'quote_id')::uuid FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','QUOTE_NOT_FOUND');END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(q.id::text||'false',98));
  SELECT * INTO oldi FROM custom_u_production.invoices_098 WHERE quote_id=q.id AND NOT is_test FOR UPDATE;
  IF FOUND THEN IF oldi.status='deleted' THEN RETURN jsonb_build_object('error','SOURCE_INVOICE_DELETED');END IF;RETURN jsonb_build_object('data',to_jsonb(oldi),'existing',true);END IF;
  IF q.version<>(payload->>'quote_version')::integer THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  BEGIN today:=(payload->>'invoice_date')::date;EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('error','INVALID_DATES');END;
  SELECT coalesce((data->>'payment_terms_days')::integer,0) INTO days FROM custom_u_production.crm_records_093 WHERE id=q.customer_id;
  SELECT jsonb_agg(CASE WHEN (l->>'vat_rate')::numeric>0 THEN 'T' ELSE '' END ORDER BY n) INTO codes FROM jsonb_array_elements(q.data->'lines') WITH ORDINALITY x(l,n);
  fields:=jsonb_build_object('invoice_date',today::text,'due_date',(today+coalesce(days,0))::text,'supply_date','','document_type',CASE WHEN coalesce(q.customer_snapshot->>'tax_id','')<>'' AND coalesce(q.customer_snapshot->>'address','')<>'' THEN 'vat_invoice' ELSE 'vat_sales_receipt' END,
   'billing_address',coalesce(q.customer_snapshot->>'address',''),'billing_tax_id',coalesce(q.customer_snapshot->>'tax_id',''),'notes',q.data->>'notes','terms',payload->>'terms','tax_codes',codes);
  RETURN custom_u_production.invoices_rpc_098(jsonb_build_object('op','create','id',gen_random_uuid(),'quote_id',q.id,'quote_version',q.version,'is_test',false,'details',fields));
 END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(payload))<>5 OR EXISTS(SELECT 1 FROM jsonb_object_keys(payload) k WHERE k NOT IN ('op','id','version','data','details')) OR
 coalesce(payload->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR coalesce(payload->>'version','') !~ '^[1-9][0-9]{0,8}$' OR jsonb_typeof(payload->'data') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(payload->'data'))<>2 OR NOT (payload->'data' ?& ARRAY['title','lines']) THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 expected:=(payload->>'version')::integer;
 SELECT * INTO oldi FROM custom_u_production.invoices_098 WHERE id=(payload->>'id')::uuid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 IF oldi.status<>'issued' THEN RETURN jsonb_build_object('error','FINALISED_DOCUMENT_REQUIRED');END IF;
 d:=custom_u_production.quote_data_097(jsonb_build_object('title',payload->'data'->'title','lines',payload->'data'->'lines','currency','BSD',
 'quote_date',CASE WHEN oldi.quote_id IS NULL THEN payload->'details'->>'invoice_date' ELSE oldi.quote_snapshot->'data'->>'quote_date' END,
 'valid_until',CASE WHEN oldi.quote_id IS NULL THEN payload->'details'->>'due_date' ELSE oldi.quote_snapshot->'data'->>'valid_until' END,
 'deposit_percent',CASE WHEN oldi.quote_id IS NULL THEN '0' ELSE oldi.quote_snapshot->'data'->>'deposit_percent' END,
 'notes',CASE WHEN oldi.quote_id IS NULL THEN payload->'details'->>'notes' ELSE oldi.quote_snapshot->'data'->>'notes' END,
 'terms',CASE WHEN oldi.quote_id IS NULL THEN payload->'details'->>'terms' ELSE oldi.quote_snapshot->'data'->>'terms' END));
 IF d ? 'error' THEN RETURN d;END IF;
 fields:=custom_u_production.invoice_details_098(payload->'details',d);IF fields ? 'error' THEN RETURN fields;END IF;
 IF btrim(coalesce(oldi.quote_snapshot->'seller_snapshot'->>'tax_id',''))='' THEN RETURN jsonb_build_object('error','SUPPLIER_TAX_ID_REQUIRED');END IF;
 IF fields->'tax_codes' @> '[""]'::jsonb THEN RETURN jsonb_build_object('error','TAX_CLASSIFICATION_REQUIRED');END IF;
 IF fields->>'document_type'='vat_invoice' AND (fields->>'billing_address'='' OR fields->>'billing_tax_id'='') THEN RETURN jsonb_build_object('error','RECIPIENT_TAX_DETAILS_REQUIRED');END IF;
 IF oldi.quote_snapshot->'data'=d AND oldi.details=fields AND oldi.version IN (expected,expected+1) THEN RETURN jsonb_build_object('data',to_jsonb(oldi),'existing',true);END IF;
 IF oldi.version<>expected THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
 -- Once a financial transaction exists, use credit/refund corrections for amounts.
 -- Text, billing details and dates can still be revised without rewriting the ledger.
 IF (custom_u_production.invoice_financial_131(d) IS DISTINCT FROM custom_u_production.invoice_financial_131(oldi.quote_snapshot->'data') OR fields->'tax_codes' IS DISTINCT FROM oldi.details->'tax_codes' OR fields->'invoice_date' IS DISTINCT FROM oldi.details->'invoice_date') AND
 (EXISTS(SELECT 1 FROM custom_u_production.payments_099 WHERE invoice_id=oldi.id) OR EXISTS(SELECT 1 FROM custom_u_production.credit_notes_100 WHERE invoice_id=oldi.id) OR EXISTS(SELECT 1 FROM custom_u_production.refunds_100 WHERE invoice_id=oldi.id)) THEN RETURN jsonb_build_object('error','INVOICE_FINANCIAL_HISTORY');END IF;
 snapshot:=oldi.quote_snapshot;
 IF oldi.quote_id IS NOT NULL AND NOT snapshot ? 'original_quote_data' THEN snapshot:=snapshot||jsonb_build_object('original_quote_data',snapshot->'data');END IF;
 snapshot:=jsonb_set(snapshot,'{data}',d);
 UPDATE custom_u_production.invoices_098 SET quote_snapshot=snapshot,details=fields,version=version+1,updated_at=now() WHERE id=oldi.id RETURNING * INTO saved;
 INSERT INTO custom_u_production.invoice_audit_098(invoice_id,actor_id,before_record,after_record) VALUES(oldi.id,auth.uid(),to_jsonb(oldi),to_jsonb(saved));
 RETURN jsonb_build_object('data',to_jsonb(saved));
END $function$;

CREATE OR REPLACE FUNCTION custom_u_production.invoice_document_132(iid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE inv custom_u_production.invoices_098%ROWTYPE;s jsonb;payments jsonb;
BEGIN
 -- Check and lock staff access before the invoice, matching the write paths.
 IF NOT custom_u_production.operation_access_102('invoices','{"op":"get"}'::jsonb)
 THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 SELECT * INTO inv FROM custom_u_production.invoices_098 WHERE id=iid AND status<>'deleted' FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 -- Payment, reversal, credit and refund writes take this same invoice FOR UPDATE.
 s:=custom_u_production.settlement_100(iid);
 SELECT coalesce(jsonb_agg(jsonb_build_object('number',p.number,'date',p.details->>'payment_date',
  'amount_cents',(p.details->>'amount_cents')::bigint) ORDER BY p.details->>'payment_date',p.number),'[]'::jsonb)
 INTO payments FROM custom_u_production.payments_099 p WHERE p.invoice_id=iid AND p.status='recorded';
 RETURN jsonb_build_object('data',to_jsonb(inv),'payment_summary',jsonb_build_object(
  'invoice_id',inv.id,'invoice_version',inv.version,'ledger_version',s->'payment_version',
  'total_cents',s->'invoice_total_cents','paid_cents',s->'gross_paid_cents',
  'credit_cents',s->'credit_cents','refund_cents',s->'refund_cents',
  'balance_cents',s->'balance_cents','refund_due_cents',s->'refund_due_cents','payments',payments));
END $function$;

CREATE OR REPLACE FUNCTION custom_u_production.document_action_142(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $f$
DECLARE me jsonb;op text;kind text;area text;ident uuid;expected int;req uuid;reason text;
 old jsonb;saved jsonb;party jsonb;snapshot jsonb;fields jsonb;rows jsonb;prior text;allowed boolean;financial boolean:=false;
 customer custom_u_production.crm_records_093;contact custom_u_production.crm_records_093;receipt custom_u_production.document_actions_142;term text;page_no int;
BEGIN
 IF auth.uid() IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>16000 THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 op:=p->>'op';kind:=p->>'kind';area:=CASE kind WHEN 'quote' THEN 'quotes' WHEN 'invoice' THEN 'invoices' END;
 IF area IS NULL OR NOT custom_u_production.operation_access_102(area,'{"op":"get"}'::jsonb) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 me:=custom_u_production.session_access_102();
 IF op IN ('delete','restore','trash') AND me->>'role'<>'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF op='trash' THEN
  IF p-ARRAY['op','kind','q','page']<>'{}' OR length(coalesce(p->>'q',''))>100 OR coalesce(p->>'page','1') !~ '^[1-9][0-9]{0,4}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  term:=coalesce(p->>'q','');page_no:=coalesce((p->>'page')::int,1);
  IF kind='quote' THEN
   SELECT coalesce(jsonb_agg(t),'[]') INTO rows FROM (SELECT id,number,version,customer_snapshot->>'name' customer,data->>'title' title,updated_at FROM custom_u_production.quotes_097 WHERE status='deleted' AND strpos(lower(number||' '||(customer_snapshot->>'name')||' '||(data->>'title')),lower(term))>0 ORDER BY updated_at DESC,id LIMIT 50 OFFSET (page_no-1)*50)t;
  ELSE
   SELECT coalesce(jsonb_agg(t),'[]') INTO rows FROM (SELECT id,number,version,quote_snapshot->'customer_snapshot'->>'name' customer,quote_snapshot->'data'->>'title' title,updated_at FROM custom_u_production.invoices_098 WHERE status='deleted' AND strpos(lower(number||' '||(quote_snapshot->'customer_snapshot'->>'name')||' '||(quote_snapshot->'data'->>'title')),lower(term))>0 ORDER BY updated_at DESC,id LIMIT 50 OFFSET (page_no-1)*50)t;
  END IF;
  RETURN jsonb_build_object('data',rows,'page',page_no);
 END IF;
 IF op IS NULL OR op NOT IN ('inspect','customers','customer','change_customer','delete','restore') OR coalesce(p->>'id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 ident:=(p->>'id')::uuid;
 -- Document row locks serialize corrections/deletion with payments and revisions.
 IF kind='quote' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(ident::text,97));
  SELECT to_jsonb(q) INTO old FROM custom_u_production.quotes_097 q WHERE id=ident FOR UPDATE;
 ELSE
  SELECT to_jsonb(i) INTO old FROM custom_u_production.invoices_098 i WHERE id=ident FOR UPDATE;
  financial:=EXISTS(SELECT 1 FROM custom_u_production.payments_099 WHERE invoice_id=ident) OR EXISTS(SELECT 1 FROM custom_u_production.credit_notes_100 WHERE invoice_id=ident) OR EXISTS(SELECT 1 FROM custom_u_production.refunds_100 WHERE invoice_id=ident);
 END IF;
 IF old IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 allowed:=(me->>'role'='admin' OR custom_u_production.can_102(area||CASE WHEN old->>'status'='draft' THEN '.edit' ELSE '.amend' END));
 IF op='inspect' THEN
  IF p-ARRAY['op','kind','id']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  IF old->>'status'='deleted' THEN RETURN jsonb_build_object('error','DOCUMENT_DELETED');END IF;
  RETURN jsonb_build_object('number',old->>'number','version',old->'version','financial_history',financial,'can_change',allowed AND NOT financial,
   'linked_invoices',CASE WHEN kind='quote' THEN (SELECT count(*) FROM custom_u_production.invoices_098 WHERE quote_id=ident AND status<>'deleted') ELSE 0 END,
   'linked_jobs',CASE WHEN kind='quote' THEN (SELECT count(*) FROM custom_u_production.jobs_103 WHERE quote_id=ident) ELSE 0 END);
 END IF;
 IF op IN ('customers','customer','change_customer') AND NOT allowed THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF op IN ('customers','customer') THEN
  IF old->>'status'='deleted' THEN RETURN jsonb_build_object('error','DOCUMENT_DELETED');END IF;
  IF op='customers' THEN
   IF p-ARRAY['op','kind','id','q']<>'{}' OR length(coalesce(p->>'q',''))>100 THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
   SELECT coalesce(jsonb_agg(t),'[]') INTO rows FROM (SELECT id,data->>'name' name FROM custom_u_production.crm_records_093 WHERE crm_records_093.kind='customer' AND active AND strpos(lower(data->>'name'),lower(coalesce(p->>'q','')))>0 ORDER BY lower(data->>'name'),id LIMIT 50)t;
   RETURN jsonb_build_object('data',rows);
  END IF;
  IF p-ARRAY['op','kind','id','customer_id']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  SELECT * INTO customer FROM custom_u_production.crm_records_093 WHERE id=(p->>'customer_id')::uuid AND crm_records_093.kind='customer' AND active FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','CUSTOMER_INACTIVE');END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',data->>'name','email',data->>'email') ORDER BY data->>'name'),'[]') INTO rows FROM custom_u_production.crm_records_093 WHERE crm_records_093.kind='contact' AND customer_id=customer.id AND active;
  RETURN jsonb_build_object('data',jsonb_build_object('id',customer.id,'name',customer.data->>'name','address',customer.data->>'address','tax_id',customer.data->>'tax_id','email',customer.data->>'email'),'contacts',rows);
 END IF;
 IF p-ARRAY['op','kind','id','version','request_id','confirm','reason','customer_id','contact_id','document_type']<>'{}' OR p->'confirm' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR coalesce(p->>'version','') !~ '^[1-9][0-9]{0,8}$' OR coalesce(p->>'request_id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 reason:=btrim(p->>'reason');IF length(reason) NOT BETWEEN 1 AND 500 OR reason ~ '[\x00-\x08\x0b\x0c\x0e-\x1f]' THEN RETURN jsonb_build_object('error','REASON_REQUIRED');END IF;
 expected:=(p->>'version')::int;req:=(p->>'request_id')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended(req::text,142));
 SELECT * INTO receipt FROM custom_u_production.document_actions_142 WHERE request_id=req;
 IF FOUND THEN IF receipt.actor_id=auth.uid() AND receipt.payload=p THEN RETURN jsonb_build_object('data',old,'existing',true);ELSE RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;END IF;
 IF (old->>'version')::int<>expected THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
 IF op<>'restore' AND old->>'status'='deleted' THEN RETURN jsonb_build_object('error','DOCUMENT_DELETED');END IF;
 IF op IN ('delete','change_customer') AND financial THEN RETURN jsonb_build_object('error','DOCUMENT_FINANCIAL_HISTORY');END IF;
 IF op='change_customer' THEN
  IF NOT (p ?& ARRAY['customer_id','contact_id']) THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  SELECT * INTO customer FROM custom_u_production.crm_records_093 WHERE id=(p->>'customer_id')::uuid AND crm_records_093.kind='customer' AND active FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','CUSTOMER_INACTIVE');END IF;
  IF p->>'contact_id' IS NOT NULL THEN
   SELECT * INTO contact FROM custom_u_production.crm_records_093 WHERE id=(p->>'contact_id')::uuid AND crm_records_093.kind='contact' AND customer_id=customer.id AND active FOR SHARE;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','CONTACT_INVALID');END IF;
  END IF;
  IF kind='quote' THEN
   UPDATE custom_u_production.quotes_097 SET customer_id=customer.id,contact_id=contact.id,customer_snapshot=customer.data,contact_snapshot=contact.data,version=version+1,updated_at=clock_timestamp() WHERE id=ident RETURNING to_jsonb(quotes_097) INTO saved;
  ELSE
   IF coalesce(p->>'document_type','') NOT IN ('vat_invoice','vat_sales_receipt') THEN RETURN jsonb_build_object('error','DOCUMENT_TYPE_REQUIRED');END IF;
   snapshot:=old->'quote_snapshot';
   IF old->>'quote_id' IS NOT NULL AND NOT snapshot ? 'original_quote_party' THEN snapshot:=snapshot||jsonb_build_object('original_quote_party',jsonb_build_object('customer_id',snapshot->'customer_id','contact_id',snapshot->'contact_id','customer_snapshot',snapshot->'customer_snapshot','contact_snapshot',snapshot->'contact_snapshot'));END IF;
   snapshot:=snapshot||jsonb_build_object('customer_id',customer.id,'customer_snapshot',customer.data,'customer_version',customer.version,'contact_id',contact.id,'contact_snapshot',contact.data,'contact_version',contact.version);
   fields:=(old->'details')||jsonb_build_object('billing_address',coalesce(customer.data->>'address',''),'billing_tax_id',coalesce(customer.data->>'tax_id',''),'document_type',p->>'document_type');
   fields:=custom_u_production.invoice_details_098(fields,snapshot->'data');IF fields ? 'error' THEN RETURN fields;END IF;
   IF old->>'status'='issued' AND fields->>'document_type'='vat_invoice' AND (fields->>'billing_address'='' OR fields->>'billing_tax_id'='') THEN RETURN jsonb_build_object('error','RECIPIENT_TAX_DETAILS_REQUIRED');END IF;
   UPDATE custom_u_production.invoices_098 SET quote_snapshot=snapshot,details=fields,version=version+1,updated_at=clock_timestamp() WHERE id=ident RETURNING to_jsonb(invoices_098) INTO saved;
  END IF;
 ELSE
  IF p ?| ARRAY['customer_id','contact_id','document_type'] THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  IF op='delete' THEN
   IF kind='quote' AND (EXISTS(SELECT 1 FROM custom_u_production.invoices_098 WHERE quote_id=ident AND status<>'deleted') OR EXISTS(SELECT 1 FROM custom_u_production.jobs_103 WHERE quote_id=ident)) THEN RETURN jsonb_build_object('error','DOCUMENT_LINKED_RECORDS');END IF;
   prior:='deleted';
  ELSE
   IF old->>'status'<>'deleted' THEN RETURN jsonb_build_object('error','DOCUMENT_NOT_DELETED');END IF;
   IF kind='invoice' AND old->>'quote_id' IS NOT NULL THEN
    PERFORM 1 FROM custom_u_production.quotes_097 WHERE id=(old->>'quote_id')::uuid AND status<>'deleted' FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','SOURCE_QUOTE_DELETED');END IF;
   END IF;
   IF kind='quote' THEN SELECT before_record->>'status' INTO prior FROM custom_u_production.quote_audit_097 WHERE entity='quote' AND entity_id=ident::text AND (after_record->>'version')::int=expected;
   ELSE SELECT before_record->>'status' INTO prior FROM custom_u_production.invoice_audit_098 WHERE invoice_id=ident AND (after_record->>'version')::int=expected;END IF;
   IF prior IS NULL OR prior NOT IN ('draft','issued') THEN RETURN jsonb_build_object('error','RESTORE_HISTORY_REQUIRED');END IF;
  END IF;
  IF kind='quote' THEN UPDATE custom_u_production.quotes_097 SET status=prior,version=version+1,updated_at=clock_timestamp() WHERE id=ident RETURNING to_jsonb(quotes_097) INTO saved;
  ELSE UPDATE custom_u_production.invoices_098 SET status=prior,version=version+1,updated_at=clock_timestamp() WHERE id=ident RETURNING to_jsonb(invoices_098) INTO saved;END IF;
 END IF;
 IF kind='quote' THEN INSERT INTO custom_u_production.quote_audit_097(entity,entity_id,actor_id,before_record,after_record) VALUES('quote',ident::text,auth.uid(),old,saved);
 ELSE INSERT INTO custom_u_production.invoice_audit_098(invoice_id,actor_id,before_record,after_record) VALUES(ident,auth.uid(),old,saved);END IF;
 INSERT INTO custom_u_production.document_actions_142(request_id,kind,document_id,action,reason,before_version,after_version,actor_id,payload) VALUES(req,kind,ident,op,reason,expected,expected+1,auth.uid(),p);
 RETURN jsonb_build_object('data',saved,'existing',false);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('error','INVALID_REQUEST');
 WHEN check_violation THEN IF SQLERRM IN ('ADMIN_DISCOUNT_REQUIRED','ACCESS_DENIED','DOCUMENT_NUMBER_LOCKED') THEN RETURN jsonb_build_object('error',SQLERRM);ELSE RAISE;END IF;
END $f$;
REVOKE ALL ON FUNCTION custom_u_production.document_action_142(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.document_action_142(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_document_action_142(p jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT custom_u_production.document_action_142(p) $f$;
REVOKE ALL ON FUNCTION public.custom_u_document_action_142(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_document_action_142(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.document_snapshot_142() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE snapshot jsonb;BEGIN
 snapshot:=custom_u_production.proof_snapshot_135();IF snapshot ? 'error' THEN RETURN snapshot;END IF;
 IF auth.uid() IS NULL OR custom_u_production.session_access_102()->>'role' IS DISTINCT FROM 'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 RETURN snapshot||jsonb_build_object('document_actions_142',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY created_at,request_id),'[]') FROM custom_u_production.document_actions_142 r));
END $f$;
REVOKE ALL ON FUNCTION custom_u_production.document_snapshot_142() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.document_snapshot_142() TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_workspace_snapshot_142() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT custom_u_production.document_snapshot_142() $f$;
REVOKE ALL ON FUNCTION public.custom_u_workspace_snapshot_142() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_workspace_snapshot_142() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
