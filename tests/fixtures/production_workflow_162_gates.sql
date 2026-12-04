CREATE OR REPLACE FUNCTION custom_u_production.job_gate_103(j custom_u_production.jobs_103)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE q custom_u_production.quotes_097;inv custom_u_production.invoices_098;s jsonb;code text;ah custom_u_production.artwork_heads_104;af custom_u_production.artwork_files_104;
BEGIN
 SELECT (jsonb_populate_record(NULL::custom_u_production.quotes_097,a.after_record)).* INTO q
 FROM custom_u_production.quote_audit_097 a WHERE a.entity='quote' AND a.entity_id=j.quote_id::text AND (a.after_record->>'version')::integer=(j.source->>'quote_version')::integer ORDER BY a.id DESC LIMIT 1;
 SELECT * INTO inv FROM custom_u_production.invoices_098 WHERE quote_id=j.quote_id AND is_test=j.is_test;
 SELECT * INTO ah FROM custom_u_production.artwork_heads_104 WHERE job_id=j.id;
 SELECT * INTO af FROM custom_u_production.artwork_files_104 WHERE id=ah.approved_id;
 IF q.status IS DISTINCT FROM 'issued' THEN code:='FINALISED_QUOTE_REQUIRED';
 ELSIF j.details->'customer_approved' IS DISTINCT FROM 'true'::jsonb THEN code:='CUSTOMER_APPROVAL_REQUIRED';
 ELSIF j.details->'artwork_approved' IS DISTINCT FROM 'true'::jsonb THEN code:='ARTWORK_APPROVAL_REQUIRED';
 ELSIF EXISTS(SELECT 1 FROM custom_u_production.artwork_files_104 WHERE job_id=j.id AND status='stored') AND NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='custom-u-artwork-104' AND public=false) THEN code:='ARTWORK_STORAGE_PRIVATE_REQUIRED';
 ELSIF EXISTS(SELECT 1 FROM custom_u_production.artwork_files_104 WHERE job_id=j.id AND status='stored') AND (ah.approved_id IS NULL OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='custom-u-artwork-104' AND name=af.object_path AND (metadata->>'size')::bigint=af.size_bytes)) THEN code:='ARTWORK_VERSION_APPROVAL_REQUIRED';
 ELSE
  IF inv.id IS NOT NULL THEN s:=custom_u_production.settlement_100(inv.id);END IF;
  IF coalesce((s->>'credit_cents')::bigint,0)>0 THEN code:='CREDIT_REVIEW_REQUIRED';
  ELSIF (q.data->>'deposit_cents')::bigint>0 AND (inv.id IS NULL OR inv.status<>'issued') THEN code:='FINALISED_INVOICE_REQUIRED';
  ELSIF (q.data->>'deposit_cents')::bigint>coalesce((s->>'paid_cents')::bigint,0) THEN code:='DEPOSIT_REQUIRED';
  ELSE code:='READY';END IF;
 END IF;
 RETURN jsonb_build_object('ready',code='READY','code',code,'invoice_id',inv.id)||CASE WHEN ah.approved_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('artwork_file_id',ah.approved_id,'artwork_revision',ah.revision) END;
END $function$
;

CREATE OR REPLACE FUNCTION custom_u_production.job_source_103(q custom_u_production.quotes_097)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 SELECT jsonb_build_object('quote_number',q.number,'quote_version',q.version,'customer_id',q.customer_id,'customer_name',q.customer_snapshot->>'name',
 'contact_name',coalesce(q.contact_snapshot->>'name',''),'title',q.data->>'title','lines',(SELECT jsonb_agg(jsonb_build_object('description',x->>'description','quantity',x->>'quantity','unit',x->>'unit','finish',x->>'finish','placement',x->>'placement') ORDER BY n) FROM jsonb_array_elements(q.data->'lines') WITH ORDINALITY e(x,n)));
$function$
;
