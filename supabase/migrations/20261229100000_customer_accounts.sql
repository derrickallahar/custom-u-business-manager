-- Combined account view. Only existing, issued, same-customer documents can be settled.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE custom_u_production.transfers_181 (
 id uuid PRIMARY KEY, customer_id uuid NOT NULL, actor_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), mode text NOT NULL CHECK(mode IN ('live','test')),
 reference_key text NOT NULL, command jsonb NOT NULL, receipt jsonb NOT NULL, imported boolean NOT NULL,
 UNIQUE(mode,reference_key)
);
ALTER TABLE custom_u_production.transfers_181 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.transfers_181 FROM PUBLIC,anon,authenticated;

-- Private helper, called only after checking permissions. Credits and refunds use
-- the existing settlement calculation. Never include imported turnover in sales.
CREATE FUNCTION custom_u_production.account_lines_181(lane text, with_imports boolean, customer uuid)
RETURNS TABLE(id uuid, customer_id uuid, source text, number text, title text, due text,
              billed bigint, balance bigint, refund_due bigint, revision bigint, document_version int)
LANGUAGE sql STABLE SET search_path='' AS $fn$
 WITH issued AS MATERIALIZED (
 SELECT i.*,custom_u_production.settlement_100(i.id) s FROM custom_u_production.invoices_098 i
 WHERE i.status='issued' AND i.is_test=(lane='test')
 AND (customer IS NULL OR i.quote_snapshot->>'customer_id'=customer::text))
 SELECT i.id,(i.quote_snapshot->>'customer_id')::uuid,'native',i.number,i.quote_snapshot#>>'{data,title}',
 i.details->>'due_date',(i.s->>'adjusted_total_cents')::bigint,(i.s->>'balance_cents')::bigint,
 (i.s->>'refund_due_cents')::bigint,(i.s->>'payment_version')::bigint,i.version::integer FROM issued i
 UNION ALL
 SELECT e.id,(e.data->>'customer_id')::uuid,'legacy',e.data->>'number','ShopVox',e.data->>'due_date',
 NULL::bigint,(e.data->>'balance_cents')::bigint-s.applied,0::bigint,s.revision,0
 FROM custom_u_production.legacy_entries_111 e JOIN custom_u_production.legacy_books_111 b ON b.id=e.book_id
 CROSS JOIN LATERAL (
 SELECT count(*) revision,coalesce(sum((CASE WHEN v.data->>'kind'='reversal' THEN -1 ELSE 1 END)*
 (v.data->>'amount_cents')::bigint),0)::bigint applied
 FROM custom_u_production.legacy_events_111 v WHERE v.entry_id=e.id) s
 WHERE with_imports AND b.mode=lane AND (customer IS NULL OR e.data->>'customer_id'=customer::text);
$fn$;

-- The combined receipt is printable on demand and checks for later reversals.
CREATE FUNCTION custom_u_production.transfer_receipt_181(saved jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $fn$
 SELECT saved||jsonb_build_object('corrected',EXISTS(
 SELECT 1 FROM jsonb_array_elements(saved->'lines') l
 WHERE CASE WHEN l->>'source'='native' THEN NOT EXISTS (
 SELECT 1 FROM custom_u_production.payments_099 p WHERE p.id=(l->>'payment_id')::uuid AND p.status='recorded')
 ELSE NOT EXISTS(SELECT 1 FROM custom_u_production.legacy_events_111 v WHERE v.id=(l->>'payment_id')::uuid
 AND NOT EXISTS(SELECT 1 FROM custom_u_production.legacy_events_111 r WHERE r.reverses_id=v.id)) END))
$fn$;

CREATE FUNCTION custom_u_production.record_transfer_181(env jsonb, cfg text, administrator boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET lock_timeout='5s' AS $fn$
DECLARE
 cmd jsonb:=env->'command'; tid uuid:=(cmd->>'id')::uuid; cid uuid:=(cmd->>'customer_id')::uuid;
 lane text:=cmd->>'mode'; ref text:=btrim(cmd->>'reference'); day date:=(cmd->>'date')::date;
 requested bigint:=(cmd->>'total')::bigint; allocated bigint:=0;
 prior custom_u_production.transfers_181%ROWTYPE; line jsonb; doc record; ident uuid; pid uuid;
 amount bigint; note text; answer jsonb; entries jsonb:='[]'; message text; client text;
 receipt jsonb; mixed boolean:=false;
BEGIN
 IF custom_u_production.operation_access_102('payments','{"op":"record"}') IS NOT TRUE
 OR env->>'actor' IS DISTINCT FROM auth.uid()::text OR (env->>'expires')::numeric IS NULL
 OR (env->>'expires')::numeric NOT BETWEEN extract(epoch FROM clock_timestamp()) AND extract(epoch FROM clock_timestamp())+120
 THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF tid IS NULL OR cid IS NULL OR lane IS NULL OR lane NOT IN ('test','live') OR cmd->'confirmed' IS DISTINCT FROM 'true'::jsonb
 OR day IS NULL OR day<'2000-01-01' OR day>(now() AT TIME ZONE 'America/Nassau')::date
 OR ref IS NULL OR length(ref) NOT BETWEEN 1 AND 120 OR ref ~ '[[:cntrl:]]'
 OR coalesce(cmd->>'total','') !~ '^[1-9][0-9]{0,11}$' OR jsonb_typeof(cmd->'lines') IS DISTINCT FROM 'array'
 OR jsonb_array_length(cmd->'lines') NOT BETWEEN 2 AND 30
 OR (SELECT count(DISTINCT (x->>'id')::uuid) FROM jsonb_array_elements(cmd->'lines') x)<>jsonb_array_length(cmd->'lines')
 THEN RETURN jsonb_build_object('error','INVALID_TRANSFER');END IF;
 -- Serialise split requests before the underlying ledger locks. Exact retries
 -- return the first receipt, including a correction warning if later reversed.
 PERFORM pg_advisory_xact_lock(90018101);
 SELECT * INTO prior FROM custom_u_production.transfers_181 WHERE id=tid;
 IF FOUND THEN
  IF prior.actor_id IS DISTINCT FROM auth.uid() OR prior.command IS DISTINCT FROM cmd OR (prior.imported AND NOT administrator)
  THEN RETURN jsonb_build_object('error','ID_CONFLICT');END IF;
  RETURN jsonb_build_object('existing',true,'receipt',custom_u_production.transfer_receipt_181(prior.receipt));
 END IF;
 SELECT c.data->>'name' INTO client FROM custom_u_production.crm_records_093 c WHERE c.kind='customer' AND c.id=cid FOR SHARE;
 IF client IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(cmd->'lines') l WHERE l->>'source'='legacy') THEN
  IF NOT administrator THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  PERFORM pg_advisory_xact_lock(900111);
 END IF;
 IF EXISTS(SELECT 1 FROM custom_u_production.transfers_181 t WHERE t.mode=lane AND t.reference_key=lower(ref))
 OR EXISTS(SELECT 1 FROM custom_u_production.payments_099 p WHERE p.is_test=(lane='test') AND p.status='recorded'
  AND lower(btrim(p.details->>'reference'))=lower(ref))
 OR EXISTS(SELECT 1 FROM custom_u_production.legacy_events_111 v JOIN custom_u_production.legacy_entries_111 e ON e.id=v.entry_id
  JOIN custom_u_production.legacy_books_111 b ON b.id=e.book_id WHERE b.mode=lane AND v.data->>'kind'='payment'
  AND lower(btrim(v.data->>'reference'))=lower(ref) AND NOT EXISTS(SELECT 1 FROM custom_u_production.legacy_events_111 x WHERE x.reverses_id=v.id))
 THEN RETURN jsonb_build_object('error','DUPLICATE_REFERENCE');END IF;
 note:='Combined transfer '||tid::text;
 -- Lock all targets in a stable order before calling either ledger.
 FOR line IN SELECT value FROM jsonb_array_elements(cmd->'lines') ORDER BY value->>'id' LOOP
  ident:=(line->>'id')::uuid;
  IF line->>'source'='native' THEN
   PERFORM 1 FROM custom_u_production.invoices_098 i WHERE i.id=ident AND i.status='issued'
    AND i.is_test=(lane='test') AND i.quote_snapshot->>'customer_id'=cid::text FOR UPDATE;
  ELSIF line->>'source'='legacy' AND administrator THEN
   mixed:=true;
   PERFORM 1 FROM custom_u_production.legacy_entries_111 e JOIN custom_u_production.legacy_books_111 b ON b.id=e.book_id
    WHERE e.id=ident AND e.data->>'customer_id'=cid::text AND b.mode=lane FOR UPDATE OF e;
  ELSE RAISE EXCEPTION 'ACCESS_DENIED';END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'BALANCE_CHANGED';END IF;
  IF coalesce(line->>'amount','') !~ '^[1-9][0-9]{0,10}$' THEN RAISE EXCEPTION 'INVALID_TRANSFER';END IF;
  allocated:=allocated+(line->>'amount')::bigint;
 END LOOP;
 IF allocated<>requested THEN RAISE EXCEPTION 'TOTAL_MISMATCH';END IF;
 -- Every ledger rejection must unwind earlier writes, including their audits.
 FOR doc IN SELECT d.*,x.value allocation FROM custom_u_production.account_lines_181(lane,administrator,cid) d
  JOIN jsonb_array_elements(cmd->'lines') x ON (x.value->>'id')::uuid=d.id AND x.value->>'source'=d.source ORDER BY d.id LOOP
  line:=doc.allocation;amount:=(line->>'amount')::bigint;pid:=gen_random_uuid();
  IF doc.balance IS DISTINCT FROM (line->>'balance')::bigint OR doc.revision IS DISTINCT FROM (line->>'revision')::bigint
  OR doc.document_version IS DISTINCT FROM (line->>'document_version')::int OR amount>doc.balance THEN RAISE EXCEPTION 'BALANCE_CHANGED';END IF;
  IF doc.source='native' THEN
   answer:=custom_u_production.payments_rpc_100(jsonb_build_object('op','record','id',pid,'invoice_id',doc.id,
    'balance_cents',doc.balance,'payment_version',doc.revision,'confirm',true,'details',jsonb_build_object(
    'payment_date',day,'amount',(amount/100)::text||'.'||lpad((amount%100)::text,2,'0'),
    'method','bank_transfer','reference',ref,'note',note)));
   IF answer->'existing' IS DISTINCT FROM 'false'::jsonb OR answer#>>'{payment,id}' IS DISTINCT FROM pid::text THEN
    RAISE EXCEPTION 'PAYMENT_REJECTED';END IF;
  ELSE
   message:=jsonb_build_object('actor_id',auth.uid(),'expires',floor(extract(epoch FROM clock_timestamp()))+60,
    'live_import_allowed',false,'command',jsonb_build_object('op','payment','id',pid,'mode',lane,'confirmed',true,
    'entry_id',doc.id,'amount_cents',amount,'expected_version',doc.revision,'effective_date',day,
    'reference',ref,'reason',note,'reverses_id',NULL))::text;
   answer:=custom_u_production.legacy_rpc_111(jsonb_build_object('op','signed','message',message,
    'signature',custom_u_production.email_hmac_109(E'legacy111\n'||message,cfg)));
   IF answer->>'error'='LEGACY_DATE_OUTSIDE_PERIOD' THEN RAISE EXCEPTION 'LEGACY_DATE_OUTSIDE_PERIOD';END IF;
   IF answer->'existing' IS DISTINCT FROM 'false'::jsonb OR NOT EXISTS(SELECT 1 FROM custom_u_production.legacy_events_111 v WHERE v.id=pid AND v.entry_id=doc.id)
   THEN RAISE EXCEPTION 'PAYMENT_REJECTED';END IF;
  END IF;
  entries:=entries||jsonb_build_array(jsonb_build_object('source',doc.source,'number',doc.number,
   'payment_id',pid,'amount',amount,'after',doc.balance-amount));
 END LOOP;
 IF jsonb_array_length(entries)<>jsonb_array_length(cmd->'lines') THEN RAISE EXCEPTION 'BALANCE_CHANGED';END IF;
 receipt:=jsonb_build_object('id',tid,'customer',client,'date',day,'total',requested,'mode',lane,'lines',entries);
 INSERT INTO custom_u_production.transfers_181(id,customer_id,actor_id,mode,reference_key,command,receipt,imported)
 VALUES(tid,cid,auth.uid(),lane,lower(ref),cmd,receipt,mixed);
 RETURN jsonb_build_object('existing',false,'receipt',receipt||'{"corrected":false}'::jsonb);
EXCEPTION WHEN raise_exception THEN
 IF SQLERRM IN ('ACCESS_DENIED','PAYMENT_REJECTED','BALANCE_CHANGED','INVALID_TRANSFER','TOTAL_MISMATCH','LEGACY_DATE_OUTSIDE_PERIOD')
 THEN RETURN jsonb_build_object('error',SQLERRM);END IF;RAISE;
END
$fn$;

CREATE FUNCTION custom_u_production.accounts_181(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $fn$
DECLARE
 lane text:=p->>'mode'; op text:=p->>'op'; admin boolean; rec jsonb; cfg text; client uuid;
 items jsonb; bills jsonb; transfers jsonb; quotes jsonb; jobs jsonb; history jsonb;
 dashboard jsonb; alerts jsonb; moment text:=(current_timestamp AT TIME ZONE 'America/Nassau')::date::text;
 term text:=lower(coalesce(p->>'q','')); page_num int:=coalesce((p->>'page')::int,1);
BEGIN
 IF auth.uid() IS NULL OR custom_u_production.operation_access_102('customers','{"op":"list"}') IS NOT TRUE
 OR custom_u_production.operation_access_102('payments','{"op":"list"}') IS NOT TRUE
 OR custom_u_production.operation_access_102('invoices','{"op":"list"}') IS NOT TRUE
 THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 admin:=coalesce(custom_u_production.session_access_102()->>'role'='admin',false);
 IF octet_length(p::text)>30000 OR length(term)>130 OR page_num NOT BETWEEN 1 AND 10000 THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 IF op='transfer' THEN
  SELECT signing_secret INTO cfg FROM custom_u_production.email_config_109 WHERE id;
  IF cfg IS NULL OR p->>'message' IS NULL OR custom_u_production.email_hmac_109(E'accounts181\n'||(p->>'message'),cfg)
   IS DISTINCT FROM p->>'signature' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN custom_u_production.record_transfer_181((p->>'message')::jsonb,cfg,admin);
 ELSIF op='receipt' THEN
  SELECT custom_u_production.transfer_receipt_181(t.receipt) INTO rec FROM custom_u_production.transfers_181 t
  WHERE t.id=(p->>'id')::uuid AND (admin OR NOT t.imported);
  IF rec IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  RETURN jsonb_build_object('receipt',rec);
 END IF;
 IF lane IS NULL OR lane NOT IN ('test','live') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 IF op='list' THEN
  WITH docs AS MATERIALIZED (SELECT * FROM custom_u_production.account_lines_181(lane,admin,NULL)),
  accounts AS MATERIALIZED (
   SELECT c.id,c.data->>'name' name,c.active,count(d.id) FILTER (WHERE d.balance>0) open_count,
    coalesce(sum(d.balance),0) balance,coalesce(sum(d.balance) FILTER(WHERE d.due<moment),0) overdue
   FROM custom_u_production.crm_records_093 c LEFT JOIN docs d ON d.customer_id=c.id
   WHERE c.kind='customer' GROUP BY c.id,c.data->>'name',c.active
   HAVING strpos(lower(c.data->>'name'),term)>0 OR bool_or(strpos(lower(d.number||' '||coalesce(d.title,'')),term)>0)
  ), shown AS (SELECT * FROM accounts ORDER BY balance DESC,name,id LIMIT 40 OFFSET (page_num-1)*40)
  SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(shown ORDER BY balance DESC,name,id) FROM shown),'[]'),
   'count',(SELECT count(*) FROM accounts)),
   CASE WHEN admin THEN (SELECT jsonb_build_object('billed',coalesce(sum(billed),0),
    'balance',coalesce(sum(balance),0),'imported',coalesce(sum(balance) FILTER(WHERE source='legacy'),0),
    'overdue',coalesce(sum(balance) FILTER(WHERE due<moment),0),'refund_due',coalesce(sum(refund_due),0)) FROM docs) END
  INTO items,dashboard;
  IF admin THEN
   SELECT coalesce(jsonb_agg(j),'[]') INTO alerts FROM (
    SELECT id,number,details->>'due_date' due,status,details->>'assigned_to' owner
    FROM custom_u_production.jobs_103
    WHERE is_test=(lane='test') AND status NOT IN ('completed','cancelled')
    AND (nullif(details->>'due_date','')<moment OR status='on_hold')
    ORDER BY details->>'due_date',number LIMIT 12) j;
  END IF;
  RETURN items||jsonb_build_object('dashboard',dashboard,'attention',alerts,'mode',lane,'today',moment);
 ELSIF op='get' THEN
  client:=(p->>'customer_id')::uuid;
  SELECT jsonb_build_object('id',c.id,'name',c.data->>'name','active',c.active,'email',c.data->>'email','phone',c.data->>'phone')
   INTO rec FROM custom_u_production.crm_records_093 c WHERE c.kind='customer' AND c.id=client;
  IF rec IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  SELECT coalesce(jsonb_agg(d ORDER BY d.balance>0 DESC,d.due,d.number),'[]') INTO bills
   FROM custom_u_production.account_lines_181(lane,admin,client) d;
  SELECT coalesce(jsonb_agg(t ORDER BY t.recorded_at DESC),'[]') INTO transfers FROM (
   SELECT id,recorded_at,command->>'date' AS day,command->>'reference' AS reference,command->'total' amount
   FROM custom_u_production.transfers_181 WHERE customer_id=client AND mode=lane AND (admin OR NOT imported)) t;
  SELECT coalesce(jsonb_agg(a ORDER BY a.day DESC,a.number),'[]') INTO history FROM (
   SELECT i.number,p.details->>'payment_date' AS day,p.details->'amount_cents' amount,p.status,
     p.details->>'reference' AS reference,'native' source,p.id
   FROM custom_u_production.payments_099 p JOIN custom_u_production.invoices_098 i ON p.invoice_id=i.id
   WHERE i.quote_snapshot->>'customer_id'=client::text AND i.is_test=(lane='test') AND i.status='issued'
   UNION ALL SELECT e.data->>'number',v.data->>'effective_date',v.data->'amount_cents',v.data->>'kind',v.data->>'reference','legacy',e.id
   FROM custom_u_production.legacy_entries_111 e JOIN custom_u_production.legacy_books_111 b ON b.id=e.book_id
   JOIN custom_u_production.legacy_events_111 v ON v.entry_id=e.id
   WHERE admin AND e.data->>'customer_id'=client::text AND b.mode=lane) a;
  IF custom_u_production.can_102('quotes.view') AND lane='live' THEN
   SELECT coalesce(jsonb_agg(q ORDER BY q.updated_at DESC),'[]') INTO quotes FROM (
    SELECT id,number,status,data->>'title' title,data->'total_cents' total,updated_at FROM custom_u_production.quotes_097
    WHERE customer_id=client AND status IN ('issued','draft')) q;
  END IF;
  IF custom_u_production.can_102('jobs.view') THEN
   SELECT coalesce(jsonb_agg(j ORDER BY j.due DESC),'[]') INTO jobs FROM (
    SELECT w.id,w.number,w.status,w.details->>'due_date' due,
      CASE WHEN custom_u_production.can_102('artwork.view') THEN EXISTS(
       SELECT 1 FROM custom_u_production.artwork_heads_104 h WHERE h.job_id=w.id AND h.approved_id IS NOT NULL) END approved
    FROM custom_u_production.jobs_103 w WHERE w.source->>'customer_id'=client::text AND w.is_test=(lane='test')) j;
  END IF;
  RETURN jsonb_build_object('mode',lane,'today',moment,'customer',rec,'invoices',bills,'transfers',transfers,
   'payments',history,'quotes',quotes,'jobs',jobs,'admin',admin,
   'record',custom_u_production.operation_access_102('payments','{"op":"record"}'));
 END IF;
 RETURN jsonb_build_object('error','INVALID_REQUEST');
EXCEPTION WHEN data_exception THEN RETURN jsonb_build_object('error','INVALID_REQUEST');
END
$fn$;
REVOKE ALL ON FUNCTION custom_u_production.account_lines_181(text,boolean,uuid),
 custom_u_production.transfer_receipt_181(jsonb),custom_u_production.record_transfer_181(jsonb,text,boolean),
 custom_u_production.accounts_181(jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.custom_u_accounts_181(payload jsonb) RETURNS jsonb LANGUAGE sql
 SECURITY DEFINER SET search_path='' AS $$SELECT custom_u_production.accounts_181(payload)$$;
REVOKE ALL ON FUNCTION public.custom_u_accounts_181(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_accounts_181(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
