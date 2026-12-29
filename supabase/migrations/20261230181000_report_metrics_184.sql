-- Private summary for a report period. The reporting RPC checks the caller and
-- assignment. Always apply the subject's own access, including on manager reads.
-- Group titles are stable permission boundaries for redacting stored snapshots.
CREATE OR REPLACE FUNCTION custom_u_production.report_metrics_184(employee uuid, lane text, starts date, ends date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 first_at timestamptz:=starts::timestamp AT TIME ZONE 'America/Nassau';
 until_at timestamptz:=(ends+1)::timestamp AT TIME ZONE 'America/Nassau';
 today_local date:=(now() AT TIME ZONE 'America/Nassau')::date;
 rights jsonb; groups_out jsonb:='[]'; vals jsonb; links_out jsonb;
 names text[]; is_month boolean:=lane='monthly'; editor boolean;
BEGIN
 IF employee IS NULL OR lane IS NULL OR lane NOT IN ('weekly','monthly') OR starts IS NULL OR ends IS NULL
    OR ends-starts NOT BETWEEN 0 AND 30 THEN RETURN '{"groups":[]}'; END IF;
 SELECT a.permissions INTO rights FROM custom_u_production.staff_access_102 a
 JOIN custom_u_production.staff_members m ON m.user_id=a.user_id AND m.active
 JOIN auth.users u ON u.id=m.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 WHERE a.user_id=employee AND a.active AND EXISTS(SELECT FROM custom_u_production.staff_switch_102 WHERE id AND enabled);
 IF rights IS NULL THEN RETURN '{"groups":[]}'; END IF;
 IF rights @> '{"jobs.view":true}' THEN
  editor:=rights @> '{"jobs.edit":true}';
  IF NOT is_month THEN
   -- Separate period throughput from today's queue. A reopened job counts
   -- once for the period even if more than one handoff was recorded.
   WITH completed AS (
    SELECT DISTINCT a.job_id FROM custom_u_production.job_audit_103 a
    JOIN custom_u_production.jobs_103 j ON j.id=a.job_id AND NOT j.is_test
    WHERE a.happened_at>=first_at AND a.happened_at<until_at AND a.after_record->>'status'='completed'
    AND a.before_record->>'status' IS DISTINCT FROM 'completed'
   ), queue AS (
    SELECT id,number,status,nullif(details->>'due_date','') due
    FROM custom_u_production.jobs_103 WHERE NOT is_test AND status NOT IN ('completed','cancelled')
   )
   SELECT jsonb_build_array(
    jsonb_build_object('label','Jobs completed','value',(SELECT count(*)::text FROM completed),'hint','Distinct jobs handed over in the week.'),
    jsonb_build_object('label','Open now','value',count(*)::text),
    jsonb_build_object('label','Planning or on hold','value',(count(*) FILTER(WHERE status IN ('planning','on_hold')))::text),
    jsonb_build_object('label','In production','value',(count(*) FILTER(WHERE status='in_production'))::text),
    jsonb_build_object('label','Ready for handover','value',(count(*) FILTER(WHERE status='ready'))::text),
    jsonb_build_object('label','Overdue now','value',(count(*) FILTER(WHERE due<today_local::text))::text,'hint','Included in open jobs.')),
    coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.number||' · '||x.due,'href','/jobs?mode=live&id='||x.id) ORDER BY x.due,x.id)
     FROM (SELECT * FROM queue WHERE due<today_local::text ORDER BY due,id LIMIT 5) x),'[]')
   INTO vals,links_out FROM queue;
   groups_out:=groups_out||jsonb_build_object('title','Production queue','items',vals,'links',
    jsonb_build_array(jsonb_build_object('label','All live jobs','href','/jobs?mode=live'))||links_out);
  ELSE
   -- Historical jobs store a typed owner, not an account ID. Match only
   -- unambiguous identifiers in the stage snapshot. A click is not ownership.
   WITH aliases AS (
    SELECT u.id,lower(btrim(u.email)) alias FROM auth.users u
    UNION SELECT t.employee_id,lower(btrim(t.data->>'full_name')) FROM custom_u_production.team_records_116 t WHERE t.kind='profile'
   )
   SELECT array_agg(a.alias) INTO names FROM aliases a WHERE a.id=employee AND nullif(a.alias,'') IS NOT NULL
    AND NOT EXISTS(SELECT FROM aliases x WHERE x.id<>employee AND x.alias=a.alias);
   WITH events AS MATERIALIZED (
    SELECT a.job_id,a.happened_at, j.number, a.before_record->>'status' prev,a.after_record->>'status' stage,
      a.before_record#>>'{source,workflow_162,phase}' last_phase, a.after_record#>>'{source,workflow_162,phase}' phase,
      a.after_record#>>'{details,due_date}' due
    FROM custom_u_production.job_audit_103 a JOIN custom_u_production.jobs_103 j ON j.id=a.job_id AND NOT j.is_test
    WHERE a.happened_at<until_at AND a.operation='transition'
      AND lower(btrim(a.after_record#>>'{details,assigned_to}'))=ANY(names)
   ), delivery AS (
    SELECT job_id,max(happened_at) FILTER(WHERE stage='ready' AND prev IS DISTINCT FROM 'ready') ready_at,
       min(happened_at) FILTER(WHERE stage='in_production' AND prev='planning') start_at
    FROM events GROUP BY job_id
   ), jobs_done AS (
    SELECT job_id AS key_id FROM delivery WHERE ready_at>=first_at
    UNION SELECT coalesce(r.job_id,r.id) FROM custom_u_production.intake_requests_166 r
     WHERE r.assignee=employee AND NOT r.is_test AND r.status='completed' AND r.completed_at>=first_at AND r.completed_at<until_at
   ), activity AS (
    SELECT * FROM events WHERE happened_at>=first_at
   )
   SELECT jsonb_build_array(
    jsonb_build_object('label','Distinct work completed','value',(SELECT count(*)::text FROM jobs_done),'hint','Jobs reaching ready plus completed requests. Linked records count once.'),
    jsonb_build_object('label','Production jobs ready','value',(SELECT count(*)::text FROM delivery WHERE ready_at>=first_at)),
    jsonb_build_object('label','Mean time to ready','value',coalesce((SELECT round(avg(extract(epoch FROM (ready_at-start_at))/3600),1)::text||' h'
      FROM delivery WHERE ready_at>=first_at AND start_at<=ready_at),'No matched stages'),'hint','Elapsed from production start, including holds. Excludes collection time.'),
    jsonb_build_object('label','Jobs handed over','value',(count(DISTINCT job_id) FILTER(WHERE stage='completed' AND prev IS DISTINCT FROM stage))::text),
    jsonb_build_object('label','Design to proof','value',(count(DISTINCT job_id) FILTER(WHERE last_phase='design' AND phase='proof'))::text),
    jsonb_build_object('label','QC reprints','value',(count(*) FILTER(WHERE last_phase='qc' AND phase='print'))::text,'hint','Review cause before assigning responsibility.'),
    jsonb_build_object('label','QC refinishing','value',(count(*) FILTER(WHERE last_phase='qc' AND phase='finishing'))::text),
    jsonb_build_object('label','Holds logged','value',(count(*) FILTER(WHERE stage='on_hold' AND prev IS DISTINCT FROM stage))::text),
    jsonb_build_object('label','Open assigned jobs now','value',(SELECT count(*)::text FROM custom_u_production.jobs_103 j
      WHERE NOT j.is_test AND j.status NOT IN ('completed','cancelled') AND lower(btrim(j.details->>'assigned_to'))=ANY(names)),
      'hint','Confirm assignments. Ambiguous names are excluded.')),
    coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.number,'href','/jobs?mode=live&id='||x.job_id) ORDER BY x.at DESC)
     FROM (SELECT job_id,number,max(happened_at) at FROM activity WHERE last_phase='qc' AND phase IN ('print','finishing')
      GROUP BY job_id,number ORDER BY max(happened_at) DESC LIMIT 5) x),'[]')
   INTO vals,links_out FROM activity;
   groups_out:=groups_out||jsonb_build_object('title','Assigned production','items',vals,'links',
    jsonb_build_array(jsonb_build_object('label','My Work','href','/jobs?mode=live&mine=1'))||links_out);
  END IF;

  WITH requests AS (
   SELECT r.id,r.serial,r.kind,r.completed_at,r.status,r.assignee,r.details->>'due_date' due,
    (SELECT max(e.at) FROM custom_u_production.intake_events_166 e WHERE e.request_id=r.id AND e.action='accept' AND e.at<=r.completed_at) accepted_at,
    r.status='completed' AND r.completed_at>=first_at AND r.completed_at<until_at finished
   FROM custom_u_production.intake_requests_166 r
   WHERE NOT r.is_test AND r.status NOT IN ('draft','cancelled')
     AND (r.assignee=employee OR (NOT is_month AND (editor OR r.requester=employee)))
  )
  SELECT jsonb_build_array(
   jsonb_build_object('label','Graphic requests done','value',(count(*) FILTER(WHERE finished AND kind='graphic_request'))::text),
   jsonb_build_object('label','Production or event requests done','value',(count(*) FILTER(WHERE finished AND kind<>'graphic_request'))::text),
   jsonb_build_object('label','Mean graphic turnaround','value',coalesce(round(avg(extract(epoch FROM (completed_at-accepted_at))/3600)
     FILTER(WHERE finished AND kind='graphic_request'),1)::text||' h','No matched stages'),'hint','Elapsed from last acceptance, including holds. Verify working time separately.'),
   jsonb_build_object('label','Requests finished by due date','value',
    (count(*) FILTER(WHERE finished AND (completed_at AT TIME ZONE 'America/Nassau')::date::text<=due))::text||' / '||
    (count(*) FILTER(WHERE finished AND nullif(due,'') IS NOT NULL))::text),
   jsonb_build_object('label','Still open now','value',(count(*) FILTER(WHERE status<>'completed'))::text),
   jsonb_build_object('label','Waiting for details','value',(count(*) FILTER(WHERE status='needs_info'))::text)),
   coalesce((SELECT jsonb_agg(jsonb_build_object('label','Request #'||x.serial,'href','/jobs/requests?mode=live&id='||x.id) ORDER BY x.due,x.serial)
    FROM (SELECT * FROM requests WHERE status<>'completed' ORDER BY due,serial LIMIT 5) x),'[]')
  INTO vals,links_out FROM requests;
  groups_out:=groups_out||jsonb_build_object('title',CASE WHEN is_month THEN 'Assigned requests' WHEN editor THEN 'Team requests' ELSE 'My requests' END,
   'items',vals,'links',jsonb_build_array(jsonb_build_object('label','Request queue','href','/jobs/requests?mode=live'))||links_out);
 END IF;

 IF is_month AND rights @> '{"products.view":true,"customers.view":true}' THEN
  -- Proof feedback is tied to its sender or creator. A revision may be a
  -- customer change. Do not expose names or free-form comments in the report.
  WITH feedback AS (
   SELECT p.id,p.number,r.decision,r.responded_at,r.comments
   FROM custom_u_production.proof_responses_135 r JOIN custom_u_production.proofs_135 p ON p.id=r.proof_id
   WHERE NOT r.is_test AND (p.created_by=employee OR r.sender_id=employee)
     AND r.responded_at>=first_at AND r.responded_at<until_at
  )
  SELECT jsonb_build_array(
   jsonb_build_object('label','Approvals','value',(count(*) FILTER(WHERE decision='approved'))::text),
   jsonb_build_object('label','Changes requested','value',(count(*) FILTER(WHERE decision='changes_requested'))::text),
   jsonb_build_object('label','Declined','value',(count(*) FILTER(WHERE decision='declined'))::text),
   jsonb_build_object('label','Replies with comments','value',(count(*) FILTER(WHERE btrim(comments)<>''))::text,'hint','Per proof version you created or sent. Review the feedback on each proof.')),
   coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.number,'href','/proofs?id='||x.id) ORDER BY x.at DESC)
    FROM (SELECT id,number,max(responded_at) at FROM feedback GROUP BY id,number ORDER BY max(responded_at) DESC LIMIT 5) x),'[]')
  INTO vals,links_out FROM feedback;
  groups_out:=groups_out||jsonb_build_object('title','Proof feedback','items',vals,'links',
   jsonb_build_array(jsonb_build_object('label','Digital proofs','href','/proofs'))||links_out);
 END IF;

 IF NOT is_month AND rights @> '{"quotes.view":true}' THEN
  -- Provider acceptance does not imply receipt. Use the version sent and
  -- count each document once even if several recipients or resends exist.
  WITH mail AS MATERIALIZED (
   SELECT e.document_id,e.document_version,e.created_at,e.state,e.message,e.id,q.number,q.version,q.data
   FROM custom_u_production.email_deliveries_109 e JOIN custom_u_production.quotes_097 q ON q.id=e.document_id
   WHERE e.kind='quote' AND NOT e.test_delivery AND q.status<>'deleted' AND e.created_at>=first_at AND e.created_at<until_at
  ), sent AS (
   SELECT DISTINCT ON(document_id) * FROM mail WHERE state='accepted' ORDER BY document_id,created_at DESC,id
  ), totals AS (
   SELECT s.*,CASE WHEN s.version=s.document_version THEN (s.data->>'total_cents')::bigint
    ELSE (SELECT (a.after_record#>>'{data,total_cents}')::bigint FROM custom_u_production.quote_audit_097 a
     WHERE a.entity='quote' AND a.entity_id=s.document_id::text AND a.after_record->>'version'=s.document_version::text ORDER BY a.id DESC LIMIT 1) END cents
   FROM sent s
  ), replies AS (
   SELECT DISTINCT ON(r.quote_id) r.decision FROM custom_u_production.quote_responses_133 r
   JOIN custom_u_production.quotes_097 q ON r.quote_id=q.id AND q.status<>'deleted'
   WHERE NOT r.is_test AND r.responded_at>=first_at AND r.responded_at<until_at ORDER BY r.quote_id,r.responded_at DESC
  )
  SELECT jsonb_build_array(
   jsonb_build_object('label','Quotes sent','value',count(*)::text,'hint','Unique quotes accepted by email provider this week.'),
   jsonb_build_object('label','Sent quote value','value',CASE WHEN count(*)=count(cents) THEN 'B$'||round(coalesce(sum(cents),0)/100,2) ELSE 'Verify versions' END),
   jsonb_build_object('label','Failed email attempts','value',(SELECT count(*)::text FROM mail WHERE state='rejected')),
   jsonb_build_object('label','Unconfirmed attempts','value',(SELECT count(*)::text FROM mail WHERE state IN ('uncertain','attempted'))),
   jsonb_build_object('label','Approved this week','value',(SELECT count(*)::text FROM replies WHERE decision='approved')),
   jsonb_build_object('label','Changes or declines','value',(SELECT count(*)::text FROM replies WHERE decision IN ('changes_requested','declined'))),
   jsonb_build_object('label','Awaiting online response','value',(count(*) FILTER(WHERE version=document_version
    AND strpos(message,'/quote-review#'||id::text||'.')>0 AND NOT EXISTS(
     SELECT FROM custom_u_production.quote_responses_133 r WHERE r.quote_id=document_id AND r.quote_version=document_version AND NOT r.is_test)))::text,
    'hint','This week’s sent quotes still awaiting a response on the current version.')),
   coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.number,'href','/quotes?id='||x.document_id) ORDER BY x.created_at DESC)
    FROM (SELECT * FROM sent ORDER BY created_at DESC LIMIT 5) x),'[]')
  INTO vals,links_out FROM totals;
  groups_out:=groups_out||jsonb_build_object('title','Quotes','items',vals,'links',
   jsonb_build_array(jsonb_build_object('label','All quotes','href','/quotes'))||links_out);
 END IF;

 IF NOT is_month AND rights @> '{"invoices.view":true}' THEN
  WITH mail AS MATERIALIZED (
   SELECT e.document_id,e.document_version,e.created_at,e.state,e.id,i.number,i.version,i.quote_snapshot
   FROM custom_u_production.email_deliveries_109 e JOIN custom_u_production.invoices_098 i ON i.id=e.document_id
   WHERE e.kind='invoice' AND NOT e.test_delivery AND NOT i.is_test AND i.status<>'deleted' AND e.created_at>=first_at AND e.created_at<until_at
  ), sent AS (
   SELECT DISTINCT ON(document_id) * FROM mail WHERE state='accepted' ORDER BY document_id,created_at DESC,id
  ), totals AS (
   SELECT s.*,CASE WHEN s.version=s.document_version THEN (s.quote_snapshot#>>'{data,total_cents}')::bigint
    ELSE (SELECT (a.after_record#>>'{quote_snapshot,data,total_cents}')::bigint FROM custom_u_production.invoice_audit_098 a
     WHERE a.invoice_id=s.document_id AND a.after_record->>'version'=s.document_version::text ORDER BY a.id DESC LIMIT 1) END cents
   FROM sent s
  )
  SELECT jsonb_build_array(
   jsonb_build_object('label','Invoices issued','value',(SELECT count(DISTINCT a.invoice_id)::text FROM custom_u_production.invoice_audit_098 a
    JOIN custom_u_production.invoices_098 i ON i.id=a.invoice_id AND NOT i.is_test AND i.status<>'deleted'
    WHERE a.happened_at>=first_at AND a.happened_at<until_at AND a.after_record->>'status'='issued'
    AND a.before_record->>'status' IS DISTINCT FROM 'issued')),
   jsonb_build_object('label','Invoices sent','value',count(*)::text,'hint','Unique invoices accepted by email provider this week.'),
   jsonb_build_object('label','Sent invoice value','value',CASE WHEN count(*)=count(cents) THEN 'B$'||round(coalesce(sum(cents),0)/100,2) ELSE 'Verify versions' END),
   jsonb_build_object('label','Failed email attempts','value',(SELECT count(*)::text FROM mail WHERE state='rejected')),
   jsonb_build_object('label','Unconfirmed attempts','value',(SELECT count(*)::text FROM mail WHERE state IN ('uncertain','attempted')))),
   coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.number,'href','/invoices?id='||x.document_id) ORDER BY x.created_at DESC)
    FROM (SELECT * FROM sent ORDER BY created_at DESC LIMIT 5) x),'[]')
  INTO vals,links_out FROM totals;
  groups_out:=groups_out||jsonb_build_object('title','Invoices','items',vals,'links',
   jsonb_build_array(jsonb_build_object('label','All invoices','href','/invoices'))||links_out);
 END IF;

 IF NOT is_month AND rights @> '{"payments.view":true,"invoices.view":true}' THEN
  WITH receipts AS (
   SELECT (p.details->>'amount_cents')::bigint cents FROM custom_u_production.payments_099 p
   JOIN custom_u_production.invoices_098 i ON i.id=p.invoice_id AND NOT i.is_test AND i.status='issued'
   WHERE NOT p.is_test AND p.status='recorded' AND p.details->>'payment_date' BETWEEN starts::text AND ends::text
  ), open_bills AS MATERIALIZED (
   SELECT d.id,d.due,d.balance,d.number FROM custom_u_production.account_lines_181('live',false,NULL) d
   WHERE d.source='native' AND d.balance>0
  )
  SELECT jsonb_build_array(
   jsonb_build_object('label','Receipts this week','value',(SELECT 'B$'||round(coalesce(sum(cents),0)/100,2) FROM receipts),
    'hint','Gross recorded payments by payment date on live Business Manager invoices. Excludes reversals and imported ledgers.'),
   jsonb_build_object('label','Open invoices now','value',count(*)::text),
   jsonb_build_object('label','Outstanding now','value','B$'||round(coalesce(sum(balance),0)/100,2)),
   jsonb_build_object('label','Overdue invoices now','value',(count(*) FILTER(WHERE nullif(due,'')<today_local::text))::text),
   jsonb_build_object('label','Overdue balance now','value','B$'||round(coalesce(sum(balance) FILTER(WHERE nullif(due,'')<today_local::text),0)/100,2))),
   coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.number,'href','/payments?invoice='||x.id) ORDER BY x.due,x.id)
    FROM (SELECT * FROM open_bills WHERE nullif(due,'')<today_local::text ORDER BY due,id LIMIT 5) x),'[]')
  INTO vals,links_out FROM open_bills;
  groups_out:=groups_out||jsonb_build_object('title','Payments and balances','items',vals,'links',
   jsonb_build_array(jsonb_build_object('label','Payments','href','/payments'))||links_out);
 END IF;

 IF NOT is_month AND rights @> '{"inventory.view":true}' THEN
  WITH low AS (
    SELECT i.id,i.barcode FROM custom_u_production.inventory_items_122 i
    WHERE i.active AND NOT i.is_test AND i.quantity<=(i.data->>'reorder_level')::numeric
  )
  SELECT jsonb_build_array(
    jsonb_build_object('label','Receipt movements','value',(count(*) FILTER(WHERE m.kind='receive'))::text),
    jsonb_build_object('label','Issue movements','value',(count(*) FILTER(WHERE m.kind='issue'))::text),
    jsonb_build_object('label','Count corrections','value',(count(*) FILTER(WHERE m.kind='count' AND m.delta<>0))::text,
      'hint','Confirm the total number of physical checks separately.'),
    jsonb_build_object('label','At reorder level or below now','value',(SELECT count(*)::text FROM low))),
    coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.barcode,'href','/inventory/'||x.id||'?mode=live') ORDER BY x.barcode)
      FROM (SELECT * FROM low ORDER BY barcode LIMIT 5) x),'[]')
  INTO vals,links_out FROM custom_u_production.inventory_moves_122 m
    JOIN custom_u_production.inventory_items_122 i ON i.id=m.item_id AND NOT i.is_test
    WHERE m.happened_at>=first_at AND m.happened_at<until_at;
  groups_out:=groups_out||jsonb_build_object('title','Inventory','items',vals,'links',
   jsonb_build_array(jsonb_build_object('label','Stock on hand','href','/inventory?mode=live'))||links_out);
 END IF;
 -- Attendance is supporting evidence only. Partial days, approved hours and
 -- schedule exceptions must be checked against the time record before scoring.
 SELECT jsonb_build_array(
   jsonb_build_object('label','Days with time records','value',count(DISTINCT h.data->>'day')::text),
   jsonb_build_object('label','Unclosed shifts','value',(count(*) FILTER(WHERE h.data->>'state'='in'))::text,
      'hint','Check approved hours, absences and corrections before confirming punctuality.'))
 INTO vals FROM custom_u_production.hr_records_115 h WHERE h.kind='shift' AND h.employee_id=employee
    AND h.data->>'day' BETWEEN starts::text AND ends::text;
 groups_out:=groups_out||jsonb_build_object('title','Time records','items',vals,'links',
   jsonb_build_array(jsonb_build_object('label','Review time records','href','/hr')));
 RETURN jsonb_build_object('groups',groups_out);
END $fn$;
REVOKE ALL ON FUNCTION custom_u_production.report_metrics_184(uuid,text,date,date) FROM PUBLIC,anon,authenticated;
