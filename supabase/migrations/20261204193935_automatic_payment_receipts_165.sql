-- One client receipt for each newly recorded live payment. No existing payments are queued.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE custom_u_production.payment_receipts_165 (
 payment_id uuid PRIMARY KEY REFERENCES custom_u_production.payments_099(id),
 recipient text, balance_cents bigint NOT NULL CHECK(balance_cents>=0),
 state text NOT NULL CHECK(state IN ('queued','missing_email','attempting','accepted','rejected','uncertain','cancelled')),
 provider_id text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 attempted_at timestamptz, updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX payment_receipts_queued_165 ON custom_u_production.payment_receipts_165(created_at,payment_id) WHERE state='queued';
ALTER TABLE custom_u_production.payment_receipts_165 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.payment_receipts_165 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION custom_u_production.receipt_recipient_165(q jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT lower(btrim(coalesce(nullif(btrim(q#>>'{contact_snapshot,email}'),''),q#>>'{customer_snapshot,email}','')))
$$;

CREATE FUNCTION custom_u_production.payment_receipt_rpc_165(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE cfg text; env jsonb; cmd jsonb; expiry numeric; action text; answer jsonb; states jsonb;
 p custom_u_production.payments_099%ROWTYPE; q custom_u_production.payment_receipts_165%ROWTYPE;
 invoice custom_u_production.invoices_098%ROWTYPE; rid uuid; iid uuid; addr text; next_state text; pid text;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>22000 THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');
 END IF;
 IF payload->>'op'='invoice' THEN
  IF auth.uid() IS NULL OR payload-ARRAY['op','invoice_id']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  answer:=custom_u_production.payments_rpc_100(payload);
  IF answer ? 'error' THEN RETURN answer;END IF;
  iid:=(answer#>>'{invoice,id}')::uuid;
  SELECT coalesce(jsonb_object_agg(r.payment_id,CASE
    WHEN r.state='queued' AND p2.status<>'recorded' THEN 'cancelled'
    WHEN r.state='attempting' AND r.attempted_at<clock_timestamp()-interval '2 minutes' THEN 'uncertain'
    ELSE r.state END),'{}'::jsonb) INTO states
   FROM custom_u_production.payment_receipts_165 r JOIN custom_u_production.payments_099 p2 ON p2.id=r.payment_id WHERE p2.invoice_id=iid;
  RETURN answer||jsonb_build_object('receipt_email_states',states);
 END IF;
 IF payload-ARRAY['message','signature']<>'{}'::jsonb OR jsonb_typeof(payload->'message') IS DISTINCT FROM 'string'
 OR coalesce(payload->>'signature','')!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','RECEIPT_AUTH_REQUIRED');END IF;
 SELECT signing_secret INTO cfg FROM custom_u_production.email_config_109 WHERE id;
 IF cfg IS NULL OR custom_u_production.email_hmac_109(E'payment-receipt165\n'||(payload->>'message'),cfg) IS DISTINCT FROM payload->>'signature' THEN
  RETURN jsonb_build_object('error','RECEIPT_AUTH_REQUIRED');
 END IF;
 env:=(payload->>'message')::jsonb;cmd:=env->'command';expiry:=(env->>'expires')::numeric;
 IF expiry IS NULL OR NOT (expiry BETWEEN extract(epoch FROM clock_timestamp()) AND extract(epoch FROM clock_timestamp())+120)
 OR env->'live' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(cmd) IS DISTINCT FROM 'object' THEN
  RETURN jsonb_build_object('error','RECEIPT_AUTH_REQUIRED');
 END IF;
 action:=cmd->>'op';
 IF action='record' THEN
  IF auth.uid() IS NULL OR env->>'actor' IS DISTINCT FROM auth.uid()::text THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  answer:=custom_u_production.payments_rpc_100(cmd);
  IF answer ? 'error' THEN RETURN answer;END IF;
  rid:=(answer#>>'{payment,id}')::uuid;
  IF answer#>'{payment,is_test}' IS DISTINCT FROM 'false'::jsonb THEN
   RETURN answer||jsonb_build_object('receipt_email_state','test');
  END IF;
  IF answer->'existing'='false'::jsonb THEN
   SELECT * INTO invoice FROM custom_u_production.invoices_098 WHERE id=(answer#>>'{payment,invoice_id}')::uuid;
   addr:=custom_u_production.receipt_recipient_165(invoice.quote_snapshot);
   IF length(addr)>254 OR addr !~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' THEN addr:=NULL; END IF;
   INSERT INTO custom_u_production.payment_receipts_165(payment_id,recipient,balance_cents,state)
    VALUES(rid,addr,(answer#>>'{summary,balance_cents}')::bigint,CASE WHEN addr IS NULL THEN 'missing_email' ELSE 'queued' END);
  END IF;
  SELECT state INTO next_state FROM custom_u_production.payment_receipts_165 WHERE payment_id=rid;
  RETURN answer||jsonb_build_object('receipt_email_state',coalesce(next_state,'not_queued'));
 END IF;
 -- These narrowly scoped actions require the server signature, not a browser permission.
 IF env->>'actor' IS NOT NULL OR action IS NULL OR action NOT IN ('claim','check','settle') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 rid:=(cmd->>'id')::uuid;iid:=(cmd->>'invoice_id')::uuid;
 IF action='claim' THEN
  IF cmd-ARRAY['op','id','invoice_id']<>'{}'::jsonb OR (rid IS NOT NULL AND iid IS NOT NULL) THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  SELECT r.* INTO q FROM custom_u_production.payment_receipts_165 r
   JOIN custom_u_production.payments_099 p2 ON p2.id=r.payment_id
   WHERE r.state='queued' AND (rid IS NULL OR rid=r.payment_id) AND (iid IS NULL OR iid=p2.invoice_id)
   ORDER BY r.created_at,r.payment_id LIMIT 1 FOR UPDATE OF r SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('delivery',null);END IF;
  SELECT * INTO p FROM custom_u_production.payments_099 WHERE id=q.payment_id;
  SELECT * INTO invoice FROM custom_u_production.invoices_098 WHERE id=p.invoice_id;
  IF p.is_test OR invoice.is_test OR p.status IS DISTINCT FROM 'recorded' OR invoice.status IS DISTINCT FROM 'issued'
    OR custom_u_production.receipt_recipient_165(invoice.quote_snapshot) IS DISTINCT FROM q.recipient THEN
   UPDATE custom_u_production.payment_receipts_165 SET state='cancelled',updated_at=clock_timestamp() WHERE payment_id=q.payment_id;
   RETURN jsonb_build_object('skipped',true);
  END IF;
  UPDATE custom_u_production.payment_receipts_165 SET state='attempting',attempted_at=clock_timestamp(),updated_at=clock_timestamp() WHERE payment_id=q.payment_id;
  RETURN jsonb_build_object('delivery',jsonb_build_object('id',p.id,'number',p.number,'invoice_number',invoice.number,
    'recipient',q.recipient,'customer',invoice.quote_snapshot#>>'{customer_snapshot,name}',
    'amount_cents',p.details->'amount_cents','balance_cents',q.balance_cents,'payment_date',p.details->>'payment_date','method',p.details->>'method',
    'staff_email',(SELECT u.email FROM auth.users u WHERE u.id=p.created_by AND u.email_confirmed_at IS NOT NULL)));
 END IF;
 IF rid IS NULL THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 SELECT * INTO q FROM custom_u_production.payment_receipts_165 WHERE payment_id=rid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 IF action='check' THEN
  IF cmd-ARRAY['op','id']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
  RETURN jsonb_build_object('allowed',q.state='attempting' AND q.attempted_at>=clock_timestamp()-interval '2 minutes' AND EXISTS(
   SELECT 1 FROM custom_u_production.payments_099 p2 JOIN custom_u_production.invoices_098 i ON i.id=p2.invoice_id
   WHERE p2.id=rid AND p2.status='recorded' AND NOT p2.is_test AND i.status='issued' AND NOT i.is_test
    AND custom_u_production.receipt_recipient_165(i.quote_snapshot)=q.recipient));
 END IF;
 next_state:=cmd->>'state';pid:=cmd->>'provider_id';
 IF cmd-ARRAY['op','id','state','provider_id']<>'{}'::jsonb OR coalesce(next_state,'') NOT IN ('accepted','rejected','uncertain','cancelled')
 OR (next_state='accepted' AND coalesce(pid,'')!~'^[A-Za-z0-9_-]{1,100}$') OR (next_state<>'accepted' AND pid IS NOT NULL) THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');
 END IF;
 IF q.state='attempting' THEN
  UPDATE custom_u_production.payment_receipts_165 SET state=next_state,provider_id=pid,updated_at=clock_timestamp() WHERE payment_id=rid;
  RETURN jsonb_build_object('settled',true);
 END IF;
 RETURN jsonb_build_object('settled',q.state=next_state AND q.provider_id IS NOT DISTINCT FROM pid);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('error','INVALID_REQUEST');
END $$;
REVOKE ALL ON FUNCTION custom_u_production.receipt_recipient_165(jsonb),custom_u_production.payment_receipt_rpc_165(jsonb) FROM PUBLIC,anon,authenticated;
-- The wrapper exposes no tables. The worker path verifies a server signature before every action.
-- Staff paths check the real session and existing payment permissions.
CREATE FUNCTION public.custom_u_payment_receipts_165(payload jsonb) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT custom_u_production.payment_receipt_rpc_165(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_payment_receipts_165(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_payment_receipts_165(jsonb) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
