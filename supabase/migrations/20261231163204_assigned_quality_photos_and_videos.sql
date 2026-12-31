-- Use the existing inspection count for assigned media. The reports RPC
-- selects this rubric for periods starting on or after 2027-01-01 only.
CREATE OR REPLACE FUNCTION custom_u_production.report_definitions_192()
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $rubric$
 WITH base AS (SELECT custom_u_production.report_definitions_184() AS defs),
 coverage AS (
    SELECT lane, jsonb_agg(
      CASE WHEN m->>'key' = 'checks' THEN m || jsonb_build_object(
        'label', (m->>'label') || ' with photos and videos',
        'hint', (m->>'hint') ||
           ' When assigned, take sharp, well-lit photos and steady videos of production and finished products. Capture print installations before, during and after. Use the same angle for before and after shots. Save both with the job. Verify the files before confirming the check. If assigned files are missing or unusable, keep the check in Eligible and leave it out of Successes even if the queue shows a pass.'
      ) ELSE m END ORDER BY n
    ) AS measures
    FROM base CROSS JOIN (VALUES ('weekly'), ('monthly')) AS lanes(lane)
    CROSS JOIN LATERAL jsonb_array_elements(defs->lane->'measures') WITH ORDINALITY AS items(m,n)
    GROUP BY lane
 ), original AS (
    SELECT jsonb_set(jsonb_set(defs,'{weekly,measures}',office.measures),
                     '{monthly,measures}',production.measures) AS defs
    FROM base, coverage office, coverage production
    WHERE office.lane='weekly' AND production.lane='monthly'
 ),
 adjusted AS (
    SELECT jsonb_agg(jsonb_set(m,'{weight}',to_jsonb(round((m->>'weight')::numeric * 0.85,2)))
                     ORDER BY n) AS measures
    FROM original, jsonb_array_elements(defs#>'{weekly,measures}') WITH ORDINALITY AS rows(m,n)
 ), fields AS (
    SELECT jsonb_agg(f ORDER BY n) AS questions FROM (
       SELECT f,n*2 AS n FROM original,
         jsonb_array_elements(defs#>'{weekly,fields}') WITH ORDINALITY AS rows(f,n)
       UNION ALL
       SELECT jsonb_build_object('key','financial_checks','label','Cash, card terminals and weekly reconciliation',
           'hint','List close dates and references, variances, who was notified and the next action. Confirm any days or weeks with no assigned close. Keep card, bank and customer details out of this report.',
           'required',true),7
    ) q
 )
 SELECT jsonb_set(jsonb_set(defs,'{weekly,fields}',fields.questions),'{weekly,measures}',
   adjusted.measures || $controls$[
    {"key":"cash_balance","label":"Daily cash balance","weight":5,"target":100,
     "hint":"Count each assigned closing day. Count a success when you balance counted cash against the float, receipts, refunds and payouts that day. Log and report any difference."},
    {"key":"terminal_settlement","label":"Daily card terminal settlement","weight":5,"target":100,
     "hint":"Count one day when settlement was required. All terminals due must be settled that day, checked against card receipts and supported by settlement slips. Flag mismatches."},
    {"key":"weekly_reconciliation","label":"Weekly invoice and expense reconciliation","weight":5,"target":100,
     "hint":"Count each weekly close due in this period once. Reconcile invoices to receipts and outstanding balances, and expenses to receipts and payment records by the weekly deadline. Report discrepancies."}
   ]$controls$::jsonb)
 FROM original, adjusted, fields
$rubric$;
REVOKE ALL ON FUNCTION custom_u_production.report_definitions_192() FROM PUBLIC,anon,authenticated;
