-- Guarded rollout: installing does not enable LIVE job creation through this workflow.
CREATE TABLE IF NOT EXISTS custom_u_production.workflow_release_162 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 live_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO custom_u_production.workflow_release_162(singleton) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE custom_u_production.workflow_release_162 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.workflow_release_162 FROM PUBLIC,anon,authenticated;
CREATE TABLE IF NOT EXISTS custom_u_production.workflow_managers_162 (user_id uuid PRIMARY KEY);
ALTER TABLE custom_u_production.workflow_managers_162 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.workflow_managers_162 FROM PUBLIC,anon,authenticated;
ALTER TABLE custom_u_production.jobs_103 ALTER COLUMN quote_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS jobs_invoice_162_uniq ON custom_u_production.jobs_103 ((source->>'invoice_id'),is_test) WHERE source ? 'invoice_id';

CREATE OR REPLACE FUNCTION custom_u_production.workflow_status_guard_162() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE phase text:=NEW.source#>>'{workflow_162,phase}';
BEGIN
 IF OLD.source ? 'workflow_162' AND (NEW.is_test IS DISTINCT FROM OLD.is_test OR NOT NEW.source ? 'workflow_162' OR
  (OLD.status IS DISTINCT FROM NEW.status AND (OLD.source#>>'{workflow_162,phase}' IS NOT DISTINCT FROM phase OR
    NEW.status IS DISTINCT FROM (CASE WHEN phase IN ('planning','check_artwork','design','proof','release') THEN 'planning'
     WHEN phase IN ('print','finishing','qc') THEN 'in_production' ELSE phase END)))) THEN
  RAISE EXCEPTION 'WORKFLOW_162_REQUIRED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS workflow_status_guard_162 ON custom_u_production.jobs_103;
CREATE TRIGGER workflow_status_guard_162 BEFORE UPDATE ON custom_u_production.jobs_103
 FOR EACH ROW EXECUTE FUNCTION custom_u_production.workflow_status_guard_162();


-- Append-only admin cost history is kept outside the shared job rows.
CREATE TABLE IF NOT EXISTS custom_u_production.job_costs_162 (
 job_id uuid NOT NULL REFERENCES custom_u_production.jobs_103(id),
 version integer NOT NULL CHECK(version>0), actor uuid NOT NULL,
 materials bigint NOT NULL CHECK(materials>=0), labour bigint NOT NULL CHECK(labour>=0),
 other_cost bigint NOT NULL CHECK(other_cost>=0), note text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(job_id,version)
);
ALTER TABLE custom_u_production.job_costs_162 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.job_costs_162 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.job_costs_162 FROM PUBLIC,anon,authenticated;

-- Fixed search path, private implementation. Always validate the active session and permissions.
CREATE OR REPLACE FUNCTION custom_u_production.job_finance_162(j custom_u_production.jobs_103)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('costs',to_jsonb(c), 'invoice',i.number, 'revenue',
  (i.quote_snapshot#>>'{data,subtotal_cents}')::bigint - (i.quote_snapshot#>>'{data,discount_cents}')::bigint
   - coalesce((SELECT sum((cr.details->>'net_cents')::bigint) FROM custom_u_production.credit_notes_100 cr
                 WHERE cr.invoice_id=i.id AND cr.status='issued'),0))
 FROM (VALUES(1)) t(x)
 LEFT JOIN custom_u_production.invoices_098 i ON i.is_test=j.is_test AND i.status='issued' AND
   (CASE WHEN j.source ? 'invoice_id' THEN i.id=(j.source->>'invoice_id')::uuid ELSE i.quote_id=j.quote_id END)
 LEFT JOIN LATERAL (SELECT * FROM custom_u_production.job_costs_162 c WHERE c.job_id=j.id ORDER BY version DESC LIMIT 1) c ON true
$$;
REVOKE ALL ON FUNCTION custom_u_production.job_finance_162(custom_u_production.jobs_103) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.job_payment_check_162(j custom_u_production.jobs_103)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE inv custom_u_production.invoices_098; totals jsonb; deposit bigint;
BEGIN
 IF j.source ? 'invoice_id' THEN
  SELECT * INTO inv FROM custom_u_production.invoices_098 WHERE id=(j.source->>'invoice_id')::uuid AND is_test=j.is_test AND status='issued' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"ready":false,"code":"FINALISED_INVOICE_REQUIRED"}'; END IF;
  IF j.source->>'invoice_version' IS DISTINCT FROM inv.version::text THEN
    RETURN '{"ready":false,"code":"INVOICE_CHANGED"}'; END IF;
  totals:=custom_u_production.settlement_100(inv.id);
  IF coalesce((totals->>'credit_cents')::bigint,0)>0 THEN RETURN '{"ready":false,"code":"CREDIT_REVIEW_REQUIRED"}'; END IF;
  deposit:=coalesce((inv.quote_snapshot#>>'{original_quote_data,deposit_cents}')::bigint,(inv.quote_snapshot#>>'{data,deposit_cents}')::bigint);
  IF deposit IS NULL OR deposit>coalesce((totals->>'paid_cents')::bigint,0) THEN RETURN '{"ready":false,"code":"DEPOSIT_REQUIRED"}'; END IF;
 ELSIF j.quote_id IS NOT NULL THEN
  PERFORM 1 FROM custom_u_production.invoices_098 WHERE quote_id=j.quote_id AND is_test=j.is_test FOR UPDATE;
  RETURN custom_u_production.job_gate_103(j);
 END IF;
 RETURN '{"ready":true,"code":"READY"}';
END $$;
REVOKE ALL ON FUNCTION custom_u_production.job_payment_check_162(custom_u_production.jobs_103) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.production_workflow_162(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='15s' AS $$
DECLARE j custom_u_production.jobs_103; saved custom_u_production.jobs_103; q custom_u_production.quotes_097;
 inv custom_u_production.invoices_098; c custom_u_production.crm_records_093;
 op text:=p->>'op'; source_kind text:=p->>'kind'; act text:=p->>'action'; rid uuid; sid uuid; phase text; next_phase text; next_status text; proof_scope text;
 reason text:=btrim(coalesce(p->>'reason','')); cust text; s jsonb; w jsonb; d jsonb; g jsonb; h jsonb; head jsonb;
 n bigint; records jsonb; pg integer; term text; admin boolean; manager boolean; lane boolean; release_on boolean; prior custom_u_production.jobs_103; cost_revision integer; category text;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>8000 OR op IS NULL THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');
 END IF;
 IF auth.uid() IS NULL OR NOT custom_u_production.jobs_access_103('{"op":"get"}') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 admin:=coalesce(custom_u_production.session_access_102()->>'role'='admin',false);
 manager:=admin OR EXISTS(SELECT 1 FROM custom_u_production.workflow_managers_162 a WHERE a.user_id=auth.uid());
 SELECT coalesce((SELECT x.live_enabled FROM custom_u_production.workflow_release_162 x WHERE singleton),false) INTO release_on;
 IF op='capabilities' THEN RETURN jsonb_build_object('live_enabled',release_on,'can_approve_start',manager); END IF;

 IF op='cost_archive' THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF jsonb_typeof(p->'is_test') IS DISTINCT FROM 'boolean' OR coalesce(p->>'page','1') !~ '^[1-9][0-9]{0,5}$' THEN
   RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  SELECT coalesce(jsonb_agg(t),'[]') INTO records FROM (
   SELECT x.number,x.is_test,cst.* FROM custom_u_production.job_costs_162 cst JOIN custom_u_production.jobs_103 x ON x.id=cst.job_id
    WHERE x.is_test=(p->>'is_test')::boolean ORDER BY cst.recorded_at,cst.job_id,cst.version LIMIT 250 OFFSET 250*(coalesce(p->>'page','1')::integer-1)
  ) t;
  RETURN jsonb_build_object('data',records);
 END IF;
 IF op IN ('mine','profit') THEN
  IF op='profit' AND NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF jsonb_typeof(p->'is_test') IS DISTINCT FROM 'boolean' OR length(coalesce(p->>'q',''))>200 OR
      coalesce(p->>'page','1') !~ '^[1-9][0-9]{0,3}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  lane:=(p->>'is_test')::boolean; pg:=coalesce(p->>'page','1')::integer;
  term:=lower(btrim(coalesce(p->>'q','')));
  WITH filtered AS (
   SELECT j2.* FROM custom_u_production.jobs_103 j2 WHERE j2.is_test=lane
    AND strpos(lower(j2.number||' '||j2.source::text||' '||(j2.details->>'assigned_to')),term)>0
    AND (op='profit' OR (j2.status NOT IN ('completed','cancelled') AND
     nullif(lower(btrim(j2.details->>'assigned_to')),'') IN (
       (SELECT lower(email) FROM auth.users WHERE id=auth.uid()),
       (SELECT lower(btrim(data->>'full_name')) FROM custom_u_production.team_records_116 WHERE employee_id=auth.uid() AND kind='profile' LIMIT 1)
     )))
  ), page_rows AS (
   SELECT f.* FROM filtered f WHERE coalesce(p->>'status','') IN ('',f.status)
   ORDER BY (f.details->>'priority'='urgent') DESC,nullif(f.details->>'due_date','') NULLS LAST,f.serial DESC LIMIT 50 OFFSET (pg-1)*50
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered f WHERE coalesce(p->>'status','') IN ('',f.status)),
   'counts',coalesce((SELECT jsonb_object_agg(z.status,z.ct) FROM (SELECT f.status,count(*) ct FROM filtered f GROUP BY f.status) z),'{}'),
   'data',coalesce((SELECT jsonb_agg(to_jsonb(f)||CASE WHEN op='profit'
     THEN custom_u_production.job_finance_162(f::custom_u_production.jobs_103)
     ELSE jsonb_build_object('gate',custom_u_production.job_gate_103(f::custom_u_production.jobs_103)) END) FROM page_rows f),'[]')) INTO records;
  RETURN records;
 END IF;
 IF (op='create' AND NOT custom_u_production.can_102('jobs.create')) OR (op='sources' AND NOT (custom_u_production.can_102('jobs.create') OR custom_u_production.can_102('jobs.edit'))) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF op IN ('sources','create','attach','refresh_invoice') THEN
  IF source_kind IS NULL OR source_kind NOT IN ('quote','invoice','none','customer') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF (source_kind='quote' AND NOT custom_u_production.can_102('quotes.view')) OR
     (source_kind='invoice' AND NOT custom_u_production.can_102('invoices.view')) OR
     (source_kind='customer' AND NOT custom_u_production.can_102('customers.view')) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 END IF;
 IF op IN ('sources','create') THEN
  IF jsonb_typeof(p->'is_test') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  lane:=(p->>'is_test')::boolean;
  IF NOT lane AND NOT release_on AND op='create' THEN RETURN jsonb_build_object('error','LIVE_WORKFLOW_DISABLED'); END IF;
 END IF;
 IF op='sources' THEN
  term:=lower(btrim(coalesce(p->>'q','')));
  IF length(term)>200 OR coalesce(p->>'page','1') !~ '^[1-9][0-9]{0,3}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  pg:=coalesce(p->>'page','1')::integer;
  WITH choices AS (
   SELECT x.id,x.number,coalesce(x.data->>'title','') title,coalesce(x.customer_snapshot->>'name','') customer,x.serial,
    (SELECT j2.id FROM custom_u_production.jobs_103 j2 WHERE j2.quote_id=x.id AND j2.is_test=lane) job_id
    FROM custom_u_production.quotes_097 x WHERE source_kind='quote' AND x.status='issued'
   UNION ALL
   SELECT x.id,x.number,coalesce(x.quote_snapshot#>>'{data,title}',x.quote_snapshot#>>'{original_quote_data,title}',''),coalesce(x.quote_snapshot#>>'{customer_snapshot,name}',''),x.serial,
    (SELECT j2.id FROM custom_u_production.jobs_103 j2 WHERE j2.is_test=lane AND (j2.source->>'invoice_id'=x.id::text OR j2.quote_id=x.quote_id) LIMIT 1)
    FROM custom_u_production.invoices_098 x WHERE source_kind='invoice' AND (coalesce(p->>'invoice','')='' OR x.id::text=p->>'invoice') AND x.is_test=lane AND x.status='issued'
   UNION ALL
   SELECT x.id,''::text,coalesce(x.data->>'name',''),''::text,0::bigint,NULL::uuid
    FROM custom_u_production.crm_records_093 x WHERE source_kind='customer' AND x.kind='customer' AND x.active
  ), matched AS (SELECT * FROM choices WHERE strpos(lower(coalesce(number,'')||' '||title||' '||customer),term)>0)
  SELECT (SELECT count(*) FROM matched),coalesce((SELECT jsonb_agg(to_jsonb(m)-'serial') FROM (
    SELECT * FROM matched ORDER BY serial DESC,title,id LIMIT 25 OFFSET (pg-1)*25) m),'[]') INTO n,records;
  RETURN jsonb_build_object('data',records,'total',n,'page',pg);
 END IF;
 IF coalesce(p->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','INVALID_ID'); END IF;
 rid:=(p->>'id')::uuid;
 IF op IN ('create','attach','refresh_invoice') THEN PERFORM pg_advisory_xact_lock(90010301); END IF;
 SELECT * INTO j FROM custom_u_production.jobs_103 WHERE id=rid FOR UPDATE;

 IF op IN ('costs','save_costs','material','materials') THEN
  IF j.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  IF op IN ('costs','save_costs') THEN
   IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
   IF op='save_costs' THEN
    SELECT coalesce(max(version),0) INTO cost_revision FROM custom_u_production.job_costs_162 WHERE job_id=j.id;
    IF p->>'cost_version' IS DISTINCT FROM cost_revision::text THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
    IF p->'confirm' IS DISTINCT FROM 'true'::jsonb OR length(reason) NOT BETWEEN 3 AND 300 OR reason ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('error','REASON_REQUIRED'); END IF;
    FOREACH category IN ARRAY ARRAY['materials','labour','other_cost'] LOOP
      IF coalesce(p->>category,'') !~ '^[0-9]{1,8}([.][0-9]{1,2})?$' THEN RETURN jsonb_build_object('error','INVALID_COST'); END IF;
    END LOOP;
    INSERT INTO custom_u_production.job_costs_162(job_id,version,actor,materials,labour,other_cost,note)
     VALUES(j.id,cost_revision+1,auth.uid(),(p->>'materials')::numeric*100,(p->>'labour')::numeric*100,(p->>'other_cost')::numeric*100,reason);
   END IF;
   RETURN custom_u_production.job_finance_162(j);
  END IF;
  IF NOT custom_u_production.can_102('inventory.view') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF op='materials' THEN
   SELECT coalesce(jsonb_agg(z),'[]') INTO records FROM (
    SELECT i.barcode,i.data->>'name' AS name,i.data->>'unit' AS unit,m.quantity,m.happened_at
    FROM custom_u_production.inventory_moves_122 m JOIN custom_u_production.inventory_items_122 i ON i.id=m.item_id
    WHERE i.is_test=j.is_test AND m.kind='issue' AND m.reference=j.number ORDER BY m.serial DESC LIMIT 50
   ) z;
   RETURN jsonb_build_object('data',records);
  END IF;
  IF NOT custom_u_production.can_102('inventory.issue') OR NOT custom_u_production.can_102('jobs.progress') THEN
    RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF j.status IN ('completed','cancelled','on_hold') THEN RETURN jsonb_build_object('error','JOB_LOCKED'); END IF;
  IF p->>'version' IS DISTINCT FROM j.version::text THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.inventory_items_122 i WHERE i.id::text=p->>'item_id' AND i.is_test=j.is_test)
   THEN RETURN jsonb_build_object('error','WRONG_STOCK_MODE'); END IF;
  RETURN custom_u_production.inventory_rpc_122(jsonb_build_object('op','move','kind','issue','id',p->'item_id',
    'request_id',p->'request_id','version',p->'item_version','quantity',p->'quantity','reason',reason,
    'reference',j.number,'confirm',p->'confirm'));
 END IF;
 IF op='create' THEN
  IF p->'confirm' IS DISTINCT FROM 'true'::jsonb OR source_kind NOT IN ('quote','invoice','none') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  IF j.id IS NOT NULL THEN RETURN jsonb_build_object('error','ID_CONFLICT'); END IF;
  IF (SELECT count(*) FROM custom_u_production.jobs_103)>=10000 THEN RETURN jsonb_build_object('error','JOB_LIMIT'); END IF;
  w:=jsonb_build_object('phase','planning','origin',source_kind);
  IF p ? 'repeat_id' THEN
   IF source_kind<>'none' OR coalesce(p->>'repeat_id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
   SELECT * INTO prior FROM custom_u_production.jobs_103 WHERE id=(p->>'repeat_id')::uuid AND is_test=lane AND status='completed' FOR SHARE;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','COMPLETED_JOB_REQUIRED'); END IF;
   IF EXISTS (SELECT 1 FROM custom_u_production.jobs_103 x WHERE x.source->>'repeat_id'=prior.id::text AND x.status NOT IN ('completed','cancelled'))
    THEN RETURN jsonb_build_object('error','REPEAT_OPEN'); END IF;
  END IF;
 ELSIF op IN ('attach','refresh_invoice','advance','approve_start','approve_early','reopen') THEN
  IF NOT custom_u_production.can_102(CASE WHEN op='attach' THEN 'jobs.edit' ELSE 'jobs.progress' END) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF j.id IS NULL OR NOT j.source ? 'workflow_162' THEN RETURN jsonb_build_object('error','WORKFLOW_NOT_AVAILABLE'); END IF;
  lane:=j.is_test;
  IF jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR p->>'version' IS DISTINCT FROM j.version::text THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
  IF p->'confirm' IS DISTINCT FROM 'true'::jsonb OR length(reason) NOT BETWEEN 3 AND 450 OR reason ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('error','REASON_REQUIRED'); END IF;
  IF j.status IN ('completed','cancelled') AND op NOT IN ('attach','reopen') THEN RETURN jsonb_build_object('error','JOB_LOCKED'); END IF;
  s:=j.source; w:=s->'workflow_162'; phase:=w->>'phase'; next_phase:=phase;
  proof_scope:=CASE WHEN w->'internal'='true'::jsonb THEN 'internal' ELSE 'customer' END;
  IF op='refresh_invoice' AND (NOT admin OR source_kind<>'invoice' OR NOT s ? 'invoice_id' OR s->>'invoice_id' IS DISTINCT FROM p->>'source_id') THEN
   RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF op IN ('attach','refresh_invoice') AND phase NOT IN ('planning','check_artwork','design','proof') THEN RETURN jsonb_build_object('error','ATTACH_BEFORE_APPROVAL'); END IF;
  IF op='attach' AND (source_kind NOT IN ('quote','invoice') OR j.quote_id IS NOT NULL OR s ? 'invoice_id') THEN RETURN jsonb_build_object('error','ALREADY_LINKED'); END IF;
 ELSE RETURN jsonb_build_object('error','INVALID_OPERATION');
 END IF;
 IF op IN ('create','attach','refresh_invoice') AND source_kind IN ('quote','invoice') THEN
  IF coalesce(p->>'source_id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','INVALID_ID'); END IF;
  sid:=(p->>'source_id')::uuid;
  IF source_kind='invoice' THEN
   SELECT * INTO inv FROM custom_u_production.invoices_098 WHERE id=sid AND is_test=lane AND status='issued' FOR SHARE;
   IF inv.id IS NULL THEN RETURN jsonb_build_object('error','FINALISED_INVOICE_REQUIRED'); END IF;
   IF inv.quote_id IS NOT NULL THEN
    SELECT (jsonb_populate_record(NULL::custom_u_production.quotes_097,a.after_record)).* INTO q
    FROM custom_u_production.quote_audit_097 a WHERE a.entity='quote' AND a.entity_id=inv.quote_id::text AND (a.after_record->>'version')::integer=inv.quote_version ORDER BY a.id DESC LIMIT 1;
    IF q.id IS DISTINCT FROM inv.quote_id THEN RETURN jsonb_build_object('error','FINALISED_QUOTE_REQUIRED'); END IF;
   END IF;
  ELSE
   SELECT * INTO q FROM custom_u_production.quotes_097 WHERE id=sid AND status='issued' FOR SHARE;
   IF q.id IS NULL THEN RETURN jsonb_build_object('error','FINALISED_QUOTE_REQUIRED'); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM custom_u_production.jobs_103 x WHERE x.is_test=lane AND x.id<>rid AND (x.quote_id=q.id OR x.source->>'invoice_id'=inv.id::text)) THEN
   RETURN jsonb_build_object('error','DOCUMENT_ALREADY_LINKED');
  END IF;
  h:=CASE WHEN inv.id IS NULL THEN custom_u_production.job_source_103(q) ELSE jsonb_build_object('customer_id',inv.quote_snapshot->>'customer_id',
   'customer_name',inv.quote_snapshot#>>'{customer_snapshot,name}','contact_name',coalesce(inv.quote_snapshot#>>'{contact_snapshot,name}',''),
   'title',coalesce(inv.quote_snapshot#>>'{data,title}','Invoice job'),
   'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('description',x->>'description','quantity',x->>'quantity','unit',x->>'unit','finish',x->>'finish','placement',x->>'placement') ORDER BY ord)
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(inv.quote_snapshot#>'{data,lines}')='array' THEN inv.quote_snapshot#>'{data,lines}' ELSE '[]'::jsonb END) WITH ORDINALITY AS z(x,ord)),'[]'::jsonb)) END;
  IF q.id IS NOT NULL AND inv.id IS NOT NULL THEN h:=h||jsonb_build_object('quote_number',q.number,'quote_version',q.version); END IF;
  IF coalesce(h->>'customer_id','')='' THEN RETURN jsonb_build_object('error','CUSTOMER_REQUIRED'); END IF;
  IF op IN ('attach','refresh_invoice') THEN
   cust:=s->>'customer_id';
   IF (cust IS NULL AND NOT admin) OR (cust IS NOT NULL AND cust IS DISTINCT FROM h->>'customer_id') THEN RETURN jsonb_build_object('error','CUSTOMER_MISMATCH'); END IF;
   IF op='attach' THEN h:=h||jsonb_build_object('original_job_source',s-'workflow_162');
   ELSIF s ? 'original_job_source' THEN h:=h||jsonb_build_object('original_job_source',s->'original_job_source'); END IF;
   w:=w-ARRAY['early_start','proof','proof_scope','proof_signoff','start_approval'];
   IF s ? 'repeat_id' THEN h:=h||jsonb_build_object('repeat_id',s->'repeat_id','repeat_number',s->'repeat_number'); END IF;
   w:=w||jsonb_build_object('attached_reason',reason,'attached_at',now(),'attached_by',auth.uid());
   IF j.status IN ('planning','on_hold','in_production') THEN w:=w||'{"internal":false}'::jsonb; END IF;
  END IF;
  s:=h||CASE WHEN inv.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('invoice_id',inv.id,'invoice_number',inv.number,'invoice_version',inv.version) END;
 ELSIF prior.id IS NOT NULL THEN
  w:=w||jsonb_build_object('internal',prior.source->>'customer_id' IS NULL);
  s:=jsonb_build_object('title',prior.source->>'title','customer_id',prior.source->'customer_id','customer_name',prior.source->>'customer_name',
       'lines',prior.source->'lines','repeat_id',prior.id,'repeat_number',prior.number);
 ELSIF op='create' THEN
  IF length(btrim(coalesce(p->>'title',''))) NOT BETWEEN 3 AND 180 OR p->>'title' ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('error','TITLE_REQUIRED'); END IF;
  IF coalesce(p->>'customer_id','')<>'' THEN
   IF NOT custom_u_production.can_102('customers.view') OR p->>'customer_id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
   SELECT * INTO c FROM custom_u_production.crm_records_093 WHERE id=(p->>'customer_id')::uuid AND crm_records_093.kind='customer' AND active;
   IF c.id IS NULL THEN RETURN jsonb_build_object('error','CUSTOMER_REQUIRED'); END IF;
  ELSIF p->'internal' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('error','CUSTOMER_REQUIRED'); END IF;
  w:=w||jsonb_build_object('internal',c.id IS NULL);
  s:=jsonb_build_object('title',btrim(p->>'title'),'customer_id',c.id,'customer_name',coalesce(c.data->>'name','Internal'), 'lines','[]'::jsonb);
 END IF;
 IF op='create' THEN
  n:=nextval('custom_u_production.jobs_103_serial_seq');
  d:=jsonb_build_object('due_date','','assigned_to','','priority','normal','instructions','','customer_approved',false,'customer_reference','','artwork_approved',false,'artwork_reference','');
  IF prior.id IS NOT NULL THEN d:=d||jsonb_build_object('instructions',prior.details->>'instructions'); END IF;
  INSERT INTO custom_u_production.jobs_103(id,serial,number,is_test,quote_id,source,details,created_by)
  VALUES(rid,n,(CASE WHEN lane THEN 'CU-TEST-J-' ELSE 'CU-J-' END)||lpad(n::text,8,'0'),lane,q.id,s||jsonb_build_object('workflow_162',w),d,auth.uid()) RETURNING * INTO saved;
 ELSIF op IN ('attach','refresh_invoice') THEN
  UPDATE custom_u_production.jobs_103 SET quote_id=q.id,details=details||'{"artwork_approved":false,"artwork_reference":"","customer_approved":false,"customer_reference":""}'::jsonb,source=s||jsonb_build_object('workflow_162',w),
     version=version+1,updated_at=now(),last_reason=reason WHERE id=rid RETURNING * INTO saved;
 ELSE
  IF op='advance' AND ((phase='qc' AND act IN ('pass','reprint','refinish')) OR (phase='print' AND act='print_done') OR (phase='finishing' AND act='finish_done') OR (phase='ready' AND act='handover_completed') OR (phase='on_hold' AND act='resume' AND w->>'previous_phase' IN ('print','finishing','qc','ready'))) THEN
   SELECT jsonb_build_object('id',h2.approved_id,'revision',h2.revision) INTO head
    FROM custom_u_production.artwork_heads_104 h2 JOIN custom_u_production.artwork_files_104 f ON f.id=h2.approved_id AND f.job_id=j.id AND f.status='stored'
     JOIN storage.buckets b ON b.id='custom-u-artwork-104' AND NOT b.public
     JOIN storage.objects o ON o.bucket_id=b.id AND o.name=f.object_path AND o.metadata->>'size'=f.size_bytes::text WHERE h2.job_id=j.id FOR SHARE OF h2,f;
   IF head IS NULL OR head IS DISTINCT FROM w->'proof' OR w->>'proof_scope' IS DISTINCT FROM proof_scope OR (proof_scope='customer' AND j.details->'customer_approved' IS DISTINCT FROM 'true'::jsonb) OR j.details->'artwork_approved' IS DISTINCT FROM 'true'::jsonb
    THEN RETURN jsonb_build_object('error','CURRENT_PROOF_NOT_APPROVED'); END IF;
   IF phase IN ('qc','ready') THEN
    g:=custom_u_production.job_payment_check_162(j);
    IF g->'ready' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('error',g->>'code'); END IF;
   END IF;
  END IF;
  IF op='reopen' THEN
   IF NOT admin OR j.status NOT IN ('completed','cancelled') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
   w:=w-ARRAY['artwork','proof','proof_scope','proof_signoff','early_start','start_approval','previous_phase','handover','finishing'];
   next_phase:='planning';
  ELSIF op='approve_start' THEN
   IF NOT manager OR w->>'origin'<>'none' OR j.status<>'planning' THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
   w:=w||jsonb_build_object('start_approval',jsonb_build_object('actor',auth.uid(),'at',now(),'reason',reason));
  ELSIF op='approve_early' THEN
   IF NOT admin OR j.quote_id IS NULL OR phase<>'release' THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
   g:=custom_u_production.job_payment_check_162(j);
   IF g->>'code' NOT IN ('FINALISED_INVOICE_REQUIRED','DEPOSIT_REQUIRED') THEN RETURN jsonb_build_object('error','NO_DEPOSIT_EXCEPTION_APPLICABLE'); END IF;
   w:=w||jsonb_build_object('early_start',jsonb_build_object('actor',auth.uid(),'at',now(),'reason',reason,'proof',w->'proof'));
  ELSE
   IF act IS NULL THEN RETURN jsonb_build_object('error','INVALID_TRANSITION'); END IF;
   IF act='cancel' THEN
    IF NOT custom_u_production.can_102('jobs.edit') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
    next_phase:='cancelled';
   ELSIF act='hold' AND phase NOT IN ('on_hold','completed') THEN
    w:=w||jsonb_build_object('previous_phase',phase); next_phase:='on_hold';
   ELSIF phase='on_hold' AND act='revise' AND w ? 'artwork' THEN
    next_phase:=CASE WHEN w->>'artwork'='customer' THEN 'check_artwork' ELSE 'design' END;
    w:=w-ARRAY['proof','proof_scope','proof_signoff','early_start','previous_phase','handover'];
   ELSIF phase='on_hold' AND act='resume' THEN
    next_phase:=CASE WHEN w->>'previous_phase'='ready' THEN 'qc' ELSE w->>'previous_phase' END;
   ELSIF phase='planning' AND act='intake' THEN
    IF p->>'value'='customer' THEN next_phase:='check_artwork';
    ELSIF p->>'value'='custom_u' THEN next_phase:='design';
    ELSE RETURN jsonb_build_object('error','ARTWORK_SOURCE_REQUIRED'); END IF;
    w:=w||jsonb_build_object('artwork',p->>'value');
   ELSIF phase IN ('check_artwork','design') AND act='proof' THEN next_phase:='proof';
   ELSIF phase IN ('proof','release','print','finishing','qc','ready') AND act='revise' THEN
    next_phase:=CASE WHEN w->>'artwork'='customer' THEN 'check_artwork' ELSE 'design' END;
    w:=w-ARRAY['proof','proof_scope','proof_signoff','early_start'];
   ELSIF (phase='proof' AND act='approved') OR (phase='release' AND act='start') THEN
    SELECT jsonb_build_object('id',h2.approved_id,'revision',h2.revision) INTO head
    FROM custom_u_production.artwork_heads_104 h2 JOIN custom_u_production.artwork_files_104 f ON f.id=h2.approved_id AND f.job_id=j.id AND f.status='stored'
    JOIN storage.buckets b ON b.id='custom-u-artwork-104' AND NOT b.public
    JOIN storage.objects o ON o.bucket_id=b.id AND o.name=f.object_path AND o.metadata->>'size'=f.size_bytes::text
    WHERE h2.job_id=j.id FOR SHARE OF h2,f;
    IF head IS NULL OR (proof_scope='customer' AND j.details->'customer_approved' IS DISTINCT FROM 'true'::jsonb) OR j.details->'artwork_approved' IS DISTINCT FROM 'true'::jsonb
      THEN RETURN jsonb_build_object('error','CURRENT_PROOF_NOT_APPROVED'); END IF;
    IF act='approved' THEN
     IF s ? 'repeat_id' AND j.quote_id IS NULL AND NOT s ? 'invoice_id' AND proof_scope='customer'
       THEN RETURN jsonb_build_object('error','REPEAT_DOCUMENT_REQUIRED'); END IF;
     IF proof_scope='internal' AND NOT custom_u_production.can_102('artwork.approve') THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
     next_phase:='release';
     w:=w||jsonb_build_object('proof',head,'proof_scope',proof_scope,'proof_signoff',jsonb_build_object('actor',auth.uid(),'at',now(),'reference',reason));
    ELSE
     IF head IS DISTINCT FROM w->'proof' OR w->>'proof_scope' IS DISTINCT FROM proof_scope THEN RETURN jsonb_build_object('error','CURRENT_PROOF_NOT_APPROVED'); END IF;
     IF w->>'origin'='none' AND NOT admin AND NOT w ? 'start_approval' THEN RETURN jsonb_build_object('error','MANAGER_START_APPROVAL_REQUIRED'); END IF;
     g:=custom_u_production.job_payment_check_162(j);
     IF g->'ready' IS DISTINCT FROM 'true'::jsonb AND NOT (
        g->>'code' IN ('FINALISED_INVOICE_REQUIRED','DEPOSIT_REQUIRED') AND w#>'{early_start,proof}' IS NOT DISTINCT FROM head
      ) THEN RETURN jsonb_build_object('error',g->>'code'); END IF;
     IF admin AND w->>'origin'='none' AND NOT w ? 'start_approval' THEN
      w:=w||jsonb_build_object('start_approval',jsonb_build_object('actor',auth.uid(),'at',now(),'reason',reason));
     END IF;
     next_phase:='print';
    END IF;
   ELSIF phase='print' AND act='print_done' AND p->>'value' IN ('required','not_required') THEN
    next_phase:=CASE WHEN p->>'value'='required' THEN 'finishing' ELSE 'qc' END;
    w:=w||jsonb_build_object('finishing',p->>'value');
   ELSIF phase='finishing' AND act='finish_done' THEN next_phase:='qc';
   ELSIF phase='qc' AND act IN ('reprint','refinish') THEN next_phase:=CASE act WHEN 'reprint' THEN 'print' ELSE 'finishing' END;
   ELSIF phase='qc' AND act='pass' AND p->>'value' IN ('pickup','delivery','installation','internal') THEN
    IF (p->>'value'='internal') IS DISTINCT FROM coalesce((w->>'internal')::boolean,false) THEN RETURN jsonb_build_object('error','INVALID_HANDOVER'); END IF;
    IF p->>'value'<>'pickup' AND EXISTS(SELECT 1 FROM custom_u_production.pickup_reminders_161 x WHERE x.job_id=rid AND x.cancelled_at IS NULL)
     THEN RETURN jsonb_build_object('error','REMOVE_PICKUP_BEFORE_READY'); END IF;
    w:=w||jsonb_build_object('handover',p->>'value'); next_phase:='ready';
   ELSIF phase='ready' AND act='handover_completed' THEN
    IF w->>'handover'='pickup' AND EXISTS(SELECT 1 FROM custom_u_production.pickup_reminders_161 x WHERE x.job_id=rid AND x.cancelled_at IS NULL AND x.collected_at IS NULL)
     THEN RETURN jsonb_build_object('error','MARK_PICKUP_COLLECTED'); END IF;
    next_phase:='completed';
   ELSE RETURN jsonb_build_object('error','INVALID_TRANSITION');
   END IF;
  END IF;
  w:=w||jsonb_build_object('phase',next_phase);
  next_status:=CASE WHEN next_phase IN ('planning','check_artwork','design','proof','release') THEN 'planning'
    WHEN next_phase IN ('print','finishing','qc') THEN 'in_production' ELSE next_phase END;
  UPDATE custom_u_production.jobs_103 SET source=s||jsonb_build_object('workflow_162',w),status=next_status,
    version=version+1,updated_at=now(),last_reason=replace(op||CASE WHEN op='advance' THEN ': '||act||' → '||next_phase ELSE '' END,'_',' ')||' — '||reason,release_check=CASE WHEN op='reopen' OR act='revise' THEN NULL WHEN act='start' THEN jsonb_build_object('checked_at',now(),'actor_id',auth.uid(),'code',coalesce(g->>'code','READY')) ELSE release_check END
   WHERE id=rid RETURNING * INTO saved;
 END IF;
 INSERT INTO custom_u_production.job_audit_103(job_id,actor_id,operation,before_record,after_record)
 VALUES(rid,auth.uid(),CASE WHEN op='create' THEN 'create' WHEN op='reopen' THEN 'reopen' WHEN op='advance' THEN 'transition' ELSE 'save' END,CASE WHEN op='create' THEN NULL ELSE to_jsonb(j) END,to_jsonb(saved));
 RETURN jsonb_build_object('data',to_jsonb(saved));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('error','DOCUMENT_ALREADY_LINKED');
END $$;

CREATE OR REPLACE FUNCTION public.custom_u_production_workflow_162(p jsonb) RETURNS jsonb
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.production_workflow_162(p) $$;
REVOKE ALL ON FUNCTION custom_u_production.production_workflow_162(jsonb),custom_u_production.workflow_status_guard_162(),public.custom_u_production_workflow_162(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.production_workflow_162(jsonb),public.custom_u_production_workflow_162(jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';
