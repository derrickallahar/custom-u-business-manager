-- Current statement/reminder readers, retained for release 142 regression tests.
CREATE TABLE custom_u_production.legacy_books_111(id uuid,mode text);
CREATE TABLE custom_u_production.legacy_entries_111(id uuid,book_id uuid,data jsonb);
CREATE TABLE custom_u_production.legacy_events_111(entry_id uuid,data jsonb);
CREATE OR REPLACE FUNCTION custom_u_production.statement_rows_101(test_mode boolean)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH chosen AS MATERIALIZED (
  SELECT i.* FROM custom_u_production.invoices_098 i WHERE i.status='issued' AND i.is_test=test_mode
 ), payments AS (
  SELECT p.invoice_id,sum((p.details->>'amount_cents')::bigint)::bigint amount FROM custom_u_production.payments_099 p JOIN chosen i ON i.id=p.invoice_id WHERE p.status='recorded' GROUP BY p.invoice_id
 ), credits AS (
  SELECT c.invoice_id,sum((c.details->>'total_cents')::bigint)::bigint amount FROM custom_u_production.credit_notes_100 c JOIN chosen i ON i.id=c.invoice_id WHERE c.status='issued' GROUP BY c.invoice_id
 ), refunds AS (
  SELECT r.invoice_id,sum((r.details->>'amount_cents')::bigint)::bigint amount FROM custom_u_production.refunds_100 r JOIN chosen i ON i.id=r.invoice_id WHERE r.status='recorded' GROUP BY r.invoice_id
 )
 SELECT jsonb_build_object('id',i.id,'number',i.number,'customer_id',i.quote_snapshot->>'customer_id',
  'customer_name',coalesce(c.data->>'name',i.quote_snapshot->'customer_snapshot'->>'name'),'invoice_customer_name',i.quote_snapshot->'customer_snapshot'->>'name',
  'title',i.quote_snapshot->'data'->>'title','invoice_date',i.details->>'invoice_date','due_date',i.details->>'due_date','is_test',i.is_test,
  'total_cents',(i.quote_snapshot->'data'->>'total_cents')::bigint,'credit_cents',coalesce(cr.amount,0),'payment_cents',coalesce(p.amount,0),'refund_cents',coalesce(r.amount,0))
 FROM chosen i LEFT JOIN custom_u_production.crm_records_093 c ON c.id=(i.quote_snapshot->>'customer_id')::uuid AND c.kind='customer'
 LEFT JOIN payments p ON p.invoice_id=i.id LEFT JOIN credits cr ON cr.invoice_id=i.id LEFT JOIN refunds r ON r.invoice_id=i.id;
$function$
;
CREATE OR REPLACE FUNCTION custom_u_production.reminder_rows_113(chosen text)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH rows AS (
 SELECT 'native' source,i.id,i.number,(i.quote_snapshot->>'customer_id')::uuid customer_id,i.details->>'due_date' due_date,i.details->>'invoice_date' invoice_date,
 (i.quote_snapshot->'data'->>'total_cents')::bigint total_cents,(custom_u_production.settlement_100(i.id)->>'balance_cents')::bigint balance_cents,
 (i.quote_snapshot->>'contact_id')::uuid contact_id
 FROM custom_u_production.invoices_098 i WHERE i.status='issued' AND i.is_test=(chosen='test')
 UNION ALL
 SELECT 'legacy',e.id,'ShopVox '||(e.data->>'number'),(e.data->>'customer_id')::uuid,e.data->>'due_date',e.data->>'invoice_date',(e.data->>'total_cents')::bigint,
 (e.data->>'balance_cents')::bigint-coalesce((SELECT sum(CASE WHEN v.data->>'kind'='reversal' THEN -(v.data->>'amount_cents')::bigint ELSE (v.data->>'amount_cents')::bigint END) FROM custom_u_production.legacy_events_111 v WHERE v.entry_id=e.id),0)::bigint,NULL::uuid
 FROM custom_u_production.legacy_entries_111 e JOIN custom_u_production.legacy_books_111 b ON b.id=e.book_id WHERE b.mode=chosen
 ) SELECT jsonb_build_object('source',r.source,'id',r.id,'number',r.number,'customer_id',r.customer_id,'customer_name',c.data->>'name','due_date',r.due_date,'invoice_date',r.invoice_date,'customer_terms_days',c.data->'payment_terms_days','customer_version',c.version,'total_cents',r.total_cents,'balance_cents',r.balance_cents,'customer_active',coalesce(c.active,false),
 'recipient',lower(btrim(coalesce(nullif(ct.data->>'email',''),c.data->>'email',''))))
 FROM rows r LEFT JOIN custom_u_production.crm_records_093 c ON c.id=r.customer_id AND c.kind='customer'
 LEFT JOIN custom_u_production.crm_records_093 ct ON ct.id=r.contact_id AND ct.kind='contact' AND ct.customer_id=c.id AND ct.active;
$function$
;
