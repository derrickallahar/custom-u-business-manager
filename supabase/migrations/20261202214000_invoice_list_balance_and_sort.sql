-- Invoice list only; reuses the existing invoice permission and settlement calculation.
CREATE OR REPLACE FUNCTION custom_u_production.invoices_rpc_098(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE op text;rid uuid;qid uuid;expected integer;mode boolean;fields jsonb;term text;sort_by text;p integer;n bigint;rows jsonb;
 oldrow custom_u_production.invoices_098%ROWTYPE;saved custom_u_production.invoices_098%ROWTYPE;q custom_u_production.quotes_097%ROWTYPE;
BEGIN
 IF NOT custom_u_production.operation_access_102('invoices',payload) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>32768 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=payload->>'op';
 IF op='list' THEN
  term:=coalesce(payload->>'q','');
  sort_by:=coalesce(payload->>'sort','number');
  IF sort_by NOT IN ('date','number') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF length(term)>200 OR coalesce(payload->>'page','1') !~ '^[1-9][0-9]{0,5}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  p:=coalesce(payload->>'page','1')::integer;
  SELECT count(*) INTO n FROM custom_u_production.invoices_098 r WHERE r.status<>'deleted' AND strpos(lower(r.number||' '||(r.quote_snapshot->'customer_snapshot'->>'name')||' '||(r.quote_snapshot->'data'->>'title')),lower(term))>0;
  SELECT coalesce(jsonb_agg((to_jsonb(l)-'serial')||jsonb_build_object(
      'balance_cents',settlement.data->'balance_cents',
      'payment_state',settlement.data->'payment_state')
      ORDER BY CASE WHEN sort_by='date' THEN l.invoice_date END DESC NULLS LAST, l.serial DESC),'[]') INTO rows
  FROM (
    SELECT r.id,r.number,r.serial,r.status,r.is_test,r.version,
      r.quote_snapshot->'customer_snapshot'->>'name' AS customer,r.quote_snapshot->'data'->>'title' AS title,
      (r.quote_snapshot->'data'->>'total_cents')::bigint AS total_cents,
      nullif(r.details->>'invoice_date','') AS invoice_date,r.details->>'due_date' AS due_date
    FROM custom_u_production.invoices_098 r
    WHERE r.status<>'deleted' AND strpos(lower(r.number||' '||(r.quote_snapshot->'customer_snapshot'->>'name')||' '||(r.quote_snapshot->'data'->>'title')),lower(term))>0
    ORDER BY CASE WHEN sort_by='date' THEN nullif(r.details->>'invoice_date','') END DESC NULLS LAST,r.serial DESC
    LIMIT 50 OFFSET (p-1)*50
  ) l
  LEFT JOIN LATERAL (
    SELECT CASE WHEN l.status='issued' THEN custom_u_production.settlement_100(l.id) END AS data
  ) settlement ON true;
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
