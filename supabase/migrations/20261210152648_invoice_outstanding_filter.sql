-- Add a read-only filter to the existing invoice list, with the same permission,
-- search, settlement calculation and ordering as the unfiltered view.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $migration$
DECLARE
 definition text;
 anchor constant text := $anchor$  p:=coalesce(payload->>'page','1')::integer;$anchor$;
 fragment constant text := $filter$
  -- invoice_outstanding_filter
  IF payload ? 'balance' AND (jsonb_typeof(payload->'balance') IS DISTINCT FROM 'string'
     OR payload->>'balance' NOT IN ('all','outstanding')) THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF payload->>'balance'='outstanding' THEN
   WITH eligible AS MATERIALIZED (
    SELECT r.id,r.number,r.serial,r.status,r.is_test,r.version,
      r.quote_snapshot->'customer_snapshot'->>'name' AS customer,
      r.quote_snapshot->'data'->>'title' AS title,
      (r.quote_snapshot->'data'->>'total_cents')::bigint AS total_cents,
      nullif(r.details->>'invoice_date','') AS invoice_date,r.details->>'due_date' AS due_date,
      custom_u_production.settlement_100(r.id) AS settlement
    FROM custom_u_production.invoices_098 r
    WHERE r.status='issued' AND NOT r.is_test
      AND strpos(lower(r.number||' '||(r.quote_snapshot->'customer_snapshot'->>'name')||' '||(r.quote_snapshot->'data'->>'title')),lower(term))>0
   ), owing AS MATERIALIZED (
    SELECT id,number,serial,status,is_test,version,customer,title,total_cents,invoice_date,due_date,
      (settlement->>'balance_cents')::bigint AS balance_cents,settlement->>'payment_state' AS payment_state
    FROM eligible WHERE (settlement->>'balance_cents')::bigint>0
   )
   SELECT
    (SELECT count(*) FROM owing),
    coalesce(jsonb_agg(to_jsonb(l)-'serial'
      ORDER BY CASE WHEN sort_by='date' THEN l.invoice_date END DESC NULLS LAST,l.serial DESC),'[]')
   INTO n,rows
   FROM (
    SELECT * FROM owing
    ORDER BY CASE WHEN sort_by='date' THEN invoice_date END DESC NULLS LAST,serial DESC
    LIMIT 50 OFFSET (p-1)*50
   ) l;
   RETURN jsonb_build_object('data',rows,'total',n,'page',p);
  END IF;
$filter$;
BEGIN
 SELECT pg_get_functiondef('custom_u_production.invoices_rpc_098(jsonb)'::regprocedure) INTO definition;
 IF strpos(definition,'-- invoice_outstanding_filter')>0 THEN RETURN; END IF;
 IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1
  OR strpos(definition,'operation_access_102(')=0 OR strpos(definition,'settlement_100(')=0
  OR strpos(definition,$sort$sort_by NOT IN ('date','number')$sort$)=0
  THEN RAISE EXCEPTION 'INVOICE_LIST_BASELINE_REQUIRED'; END IF;
 EXECUTE replace(definition,anchor,anchor||fragment);
END $migration$;
COMMIT;
