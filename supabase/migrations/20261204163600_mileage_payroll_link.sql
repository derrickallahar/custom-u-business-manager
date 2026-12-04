-- Keep mileage reimbursement separate, using the existing payroll calculation and audit path.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION custom_u_mileage.payroll_guard_168() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x record; l jsonb;
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM custom_u_mileage.settlement z WHERE z.run=OLD.id) THEN RAISE EXCEPTION 'MILEAGE_LINKED'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.data IS NOT DISTINCT FROM NEW.data AND OLD.status IS NOT DISTINCT FROM NEW.status
    AND OLD.employee_id IS NOT DISTINCT FROM NEW.employee_id AND OLD.period_end IS NOT DISTINCT FROM NEW.period_end
    AND OLD.period_start IS NOT DISTINCT FROM NEW.period_start THEN RETURN NEW; END IF;
 END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(coalesce(NEW.data->'reimbursements','[]')) LOOP
  IF btrim(l->>'name') LIKE 'Mileage Reimbursement [CU-M:%'
  AND NOT EXISTS(SELECT 1 FROM custom_u_mileage.settlement z WHERE z.run=NEW.id AND z.label=btrim(l->>'name'))
  THEN RAISE EXCEPTION 'MILEAGE_LINK_REQUIRED' USING ERRCODE='check_violation'; END IF;
 END LOOP;
 FOR x IN SELECT z.*,c.owner,c.revision,t.amount,t.trip
  FROM custom_u_mileage.settlement z JOIN custom_u_mileage.claims c ON c.id=z.claim
  JOIN custom_u_mileage.trips t ON (t.claim,t.revision)=(c.id,c.revision) WHERE z.run=NEW.id AND NOT c.test
 LOOP
  IF NEW.employee_id<>x.owner OR NEW.period_end<x.trip OR NEW.status='cancelled'
   OR (SELECT count(*) FROM jsonb_array_elements(coalesce(NEW.data->'reimbursements','[]')) el WHERE btrim(el->>'name')=x.label)<>1
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(NEW.data->'reimbursements','[]')) el
    WHERE el->>'name'=x.label AND el->'amount'=to_jsonb(x.amount))
  THEN RAISE EXCEPTION 'MILEAGE_LINE_OR_PERIOD_CHANGED' USING ERRCODE='check_violation'; END IF;
  IF TG_OP='UPDATE' THEN
   IF NEW.period_start IS DISTINCT FROM OLD.period_start OR NEW.period_end IS DISTINCT FROM OLD.period_end
   THEN RAISE EXCEPTION 'MILEAGE_PERIOD_LOCKED' USING ERRCODE='check_violation'; END IF;
   IF NEW.status='paid' AND OLD.status IS DISTINCT FROM 'paid' THEN
    IF x.state<>'pending' OR NEW.payment_date<x.trip OR NEW.history_basis IS NOT NULL
      OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(NEW.statement->'reimbursements','[]')) el
         WHERE el->>'name'=x.label AND el->'amount'=to_jsonb(x.amount))
    THEN RAISE EXCEPTION 'MILEAGE_PAYROLL_RECONCILIATION_REQUIRED' USING ERRCODE='check_violation'; END IF;
    UPDATE custom_u_mileage.settlement SET state='paid',paid_on=NEW.payment_date,payment_ref=NEW.payslip_number WHERE claim=x.claim;
    INSERT INTO custom_u_mileage.audit(claim,actor,revision,action) VALUES(x.claim,auth.uid(),x.revision,'payroll_recorded_paid');
   ELSIF NEW.status='void' AND OLD.status='paid' THEN
    -- Do not reopen the claim for another payout on a void; reconcile by hand to avoid double pay.
    INSERT INTO custom_u_mileage.audit(claim,actor,revision,action,note)
    VALUES(x.claim,auth.uid(),x.revision,'payroll_void_review','Previously recorded reimbursement remains locked for reconciliation.');
   END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION custom_u_mileage.payroll_guard_168() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER mileage_payroll_guard_168 BEFORE INSERT OR DELETE OR UPDATE OF data,status,employee_id,period_start,period_end
 ON custom_u_payroll.runs FOR EACH ROW EXECUTE FUNCTION custom_u_mileage.payroll_guard_168();

CREATE FUNCTION public.custom_u_mileage_payroll_168(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='15s'
AS $$
DECLARE u uuid:=auth.uid(); a jsonb; ops text:=payload->>'op'; input jsonb;
 ident uuid; runid uuid; ver int; ref text; reason text; rs jsonb;
 c custom_u_mileage.claims%ROWTYPE; t custom_u_mileage.trips%ROWTYPE; z custom_u_mileage.settlement%ROWTYPE;
 r custom_u_payroll.runs%ROWTYPE; new_data jsonb; expected text[]; err text;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>3000 OR payload->>'mode' IS DISTINCT FROM 'live'
  THEN RETURN jsonb_build_object('error','PAYROLL_MILEAGE_LIVE_ONLY'); END IF;
 a:=public.custom_u_mileage_claims_168(jsonb_build_object('op','home','mode','live','device_digest',payload->'device_digest'));
 IF a ? 'error' THEN RETURN a; END IF;
 IF a->'admin' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 expected:=CASE ops WHEN 'routes' THEN ARRAY['id'] WHEN 'link' THEN ARRAY['id','revision','run','run_version'] WHEN 'unlink' THEN ARRAY['id','revision','run','run_version','reason'] END;
 input:=payload-ARRAY['op','mode','device_digest'];
 IF expected IS NULL OR input-expected<>'{}' OR NOT input?&expected THEN RETURN jsonb_build_object('error','INVALID_MILEAGE_INPUT'); END IF;
 -- Same lock as the native payroll RPC; all changes are a single transaction.
 PERFORM pg_advisory_xact_lock(147,147);
 ident:=(input->>'id')::uuid;
 SELECT * INTO c FROM custom_u_mileage.claims WHERE id=ident AND NOT test AND state='approved' AND owner<>u FOR UPDATE;
 IF c.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO t FROM custom_u_mileage.trips WHERE claim=c.id AND revision=c.revision;
 SELECT * INTO z FROM custom_u_mileage.settlement WHERE claim=c.id;
 IF ops='routes' THEN
  RETURN jsonb_build_object('runs',(SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',d.id,'version',d.version,'start',d.period_start,'end',d.period_end) ORDER BY d.period_start DESC),'[]')
   FROM custom_u_payroll.runs d WHERE d.employee_id=c.owner AND d.status='draft' AND d.period_end>=t.trip));
 END IF;
 ver:=(input->>'revision')::int;runid:=(input->>'run')::uuid;reason:=btrim(input->>'reason');
 IF ops='link' AND z.method='payroll' AND z.run=runid AND c.revision=ver THEN
  RETURN jsonb_build_object('linked',true,'method','payroll','state',z.state);
 END IF;
 IF ver IS DISTINCT FROM c.revision THEN RETURN jsonb_build_object('error','CLAIM_VERSION_CONFLICT'); END IF;
 SELECT * INTO r FROM custom_u_payroll.runs WHERE id=runid AND employee_id=c.owner
  AND status='draft' AND period_end>=t.trip FOR UPDATE;
 IF r.id IS NULL OR r.version IS DISTINCT FROM (input->>'run_version')::int THEN RETURN jsonb_build_object('error','OPEN_DRAFT_PAY_RUN_REQUIRED'); END IF;
 ref:='Mileage Reimbursement [CU-M:'||c.id||']';
 IF ops='link' THEN
  IF z.claim IS NOT NULL THEN RETURN jsonb_build_object('error','SETTLEMENT_METHOD_ALREADY_SELECTED'); END IF;
  INSERT INTO custom_u_mileage.settlement(claim,method,state,run,label,assigned_by) VALUES(c.id,'payroll','pending',runid,ref,u);
  new_data:=jsonb_set(r.data,'{reimbursements}',r.data->'reimbursements'||jsonb_build_array(jsonb_build_object('name',ref,'amount',t.amount)));
 ELSE
  IF z.run IS DISTINCT FROM runid OR z.state IS DISTINCT FROM 'pending' OR coalesce(length(reason),0) NOT BETWEEN 3 AND 500
  THEN RETURN jsonb_build_object('error','PENDING_DRAFT_AND_REASON_REQUIRED'); END IF;
  DELETE FROM custom_u_mileage.settlement WHERE claim=c.id;
  new_data:=jsonb_set(r.data,'{reimbursements}',
   (SELECT coalesce(jsonb_agg(v ORDER BY pos),'[]') FROM jsonb_array_elements(r.data->'reimbursements') WITH ORDINALITY a(v,pos) WHERE v->>'name'<>ref));
 END IF;
 rs:=custom_u_payroll.rpc_158(jsonb_build_object('op','save','request_id',gen_random_uuid(),'id',r.id,'version',r.version,
     'period_start',r.period_start,'period_end',r.period_end,'employee_id',r.employee_id,'replacement_of',r.replacement_of,'data',new_data,
     'device_digest',payload->'device_digest'));
 IF rs ? 'error' OR rs->'data'->>'id' IS DISTINCT FROM r.id::text THEN
  RAISE EXCEPTION 'MILEAGE_REQUEST_ROLLBACK' USING ERRCODE='P0198', DETAIL=coalesce(rs->>'error','PAYROLL_DRAFT_SAVE_FAILED');
 END IF;
 INSERT INTO custom_u_mileage.audit(claim,actor,revision,action,note) VALUES(c.id,u,c.revision,CASE WHEN ops='link' THEN 'linked_to_payroll_draft' ELSE 'unlinked_from_payroll_draft' END,reason);
 RETURN jsonb_build_object('linked',ops='link','method','payroll','state',CASE WHEN ops='link' THEN 'pending' END);
EXCEPTION WHEN SQLSTATE 'P0198' THEN GET STACKED DIAGNOSTICS err=PG_EXCEPTION_DETAIL; RETURN jsonb_build_object('error',err);
 WHEN data_exception OR check_violation OR unique_violation THEN RETURN jsonb_build_object('error','INVALID_MILEAGE_INPUT');
END $$;
REVOKE ALL ON FUNCTION public.custom_u_mileage_payroll_168(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_mileage_payroll_168(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
