-- Use the existing HR ledger, audit and request receipts. No payroll writes,
-- new service, historical backfill, invented clock punches or balance resets.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(115,115);

-- An approved credit from outside the clock is distinct from a shift or leave.
ALTER TABLE custom_u_production.hr_records_115
 DROP CONSTRAINT hr_records_115_kind_check,
 ADD CONSTRAINT hr_records_115_kind_check CHECK
 (kind IN ('shift','early','leave','kpi','policy','ack','manager','device','lieu_credit'));
CREATE UNIQUE INDEX one_manual_credit_173
 ON custom_u_production.hr_records_115(employee_id,(data->>'day'))
 WHERE kind='lieu_credit' AND data->>'status'='approved';

CREATE OR REPLACE FUNCTION custom_u_production.lieu_balance_1152(emp uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH totals AS (SELECT
  coalesce(sum(CASE
   WHEN kind='shift' AND data->'lieu'->>'status'='approved' THEN (data->'lieu'->>'minutes')::bigint
   WHEN kind='lieu_credit' AND data->>'status'='approved' THEN (data->>'lieu_minutes')::bigint
   ELSE 0 END),0) earned,
  coalesce(sum(CASE WHEN kind='leave' AND data->>'leave_type'='Time in lieu' AND data->>'status'='approved'
   THEN (data->>'lieu_minutes')::bigint ELSE 0 END),0) used,
  coalesce(sum(CASE WHEN kind='leave' AND data->>'leave_type'='Time in lieu' AND data->>'status'='pending'
   THEN (data->>'lieu_minutes')::bigint ELSE 0 END),0) pending
  FROM custom_u_production.hr_records_115 WHERE employee_id=emp)
 SELECT jsonb_build_object('employee_id',emp,'approved_minutes',earned,'used_minutes',used,
  'available_minutes',earned-used,'pending_minutes',pending) FROM totals;
$$;
REVOKE ALL ON FUNCTION custom_u_production.lieu_balance_1152(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION custom_u_production.record_lieu_173(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
 actor uuid:=auth.uid(); who jsonb; emp uuid; rid uuid; taken date; mins int;
 reason text; stamp timestamptz; today date; balance jsonb; entry jsonb; result jsonb;
 op text:=payload->>'op'; k text; ident uuid; first_day date; next_month date;
 rec custom_u_production.hr_records_115%ROWTYPE;
 receipt custom_u_production.hr_requests_115%ROWTYPE;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=actor FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=actor FOR SHARE;
 who:=custom_u_production.session_access_102();
 IF actor IS NULL OR who ? 'error' OR who->>'user_id' IS DISTINCT FROM actor::text
    OR who->>'role' IS DISTINCT FROM 'admin' THEN
  RETURN jsonb_build_object('error','ACCESS_DENIED');
 END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>64000
    OR coalesce(op,'') NOT IN ('lieu_month','earn_lieu','use_lieu','cancel_lieu')
    OR coalesce(payload->>'employee_id','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN
  RETURN jsonb_build_object('error','INVALID_HR_DATA');
 END IF;
 emp:=(payload->>'employee_id')::uuid;
 taken:=custom_u_production.hr_date_115(payload->'day');
 IF op='lieu_month' THEN
  IF payload-ARRAY['op','employee_id','day']<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_HR_DATA'; END IF;
  first_day:=date_trunc('month',taken)::date;
  next_month:=first_day+interval '1 month';
  -- One statement keeps the displayed ledger, eligibility and balance consistent.
  SELECT jsonb_build_object('balance',custom_u_production.lieu_balance_1152(emp),
    'entries',coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'version',version,'kind',kind,'day',coalesce(data->>'day',data->>'start_date'),
      'end_date',data->>'end_date','status',CASE WHEN kind='shift' THEN data->'lieu'->>'status' ELSE data->>'status' END,
      'minutes',CASE WHEN kind='shift' THEN data->'lieu'->'minutes' ELSE data->'lieu_minutes' END,
      'eligible',CASE WHEN kind='shift' AND data->>'state'='out' THEN custom_u_production.hr_overtime_minutes_1152(data) END,
      'reason',CASE WHEN kind='shift' THEN data->'lieu'->>'note' ELSE data->>'reason' END,
      'source',data->>'source','cancel_note',data->>'decision_note'
     ) ORDER BY coalesce(data->>'day',data->>'start_date') DESC,updated_at DESC),'[]'::jsonb))
   INTO result FROM custom_u_production.hr_records_115
   WHERE employee_id=emp AND (
    (kind IN ('shift','lieu_credit') AND (data->>'day')::date>=first_day AND (data->>'day')::date<next_month)
    OR (kind='leave' AND data->>'leave_type'='Time in lieu'
        AND (data->>'start_date')::date<next_month AND (data->>'end_date')::date>=first_day));
  RETURN result;
 END IF;
 IF coalesce(payload->>'request_id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    OR (op='cancel_lieu' AND payload-ARRAY['op','employee_id','day','id','version','reason','request_id']<>'{}'::jsonb)
    OR (op<>'cancel_lieu' AND payload-ARRAY['op','employee_id','day','lieu_minutes','reason','request_id']<>'{}'::jsonb) THEN
  RAISE EXCEPTION 'INVALID_HR_DATA';
 END IF;
 rid:=(payload->>'request_id')::uuid;
 reason:=custom_u_production.hr_text_115(payload->'reason',1000,true);
 IF reason!~'[^[:space:]]' THEN RAISE EXCEPTION 'INVALID_HR_DATA'; END IF;
 -- Share both existing interlocks. An HR decision or a payroll approval
 -- must see the whole entry or none of it.
 PERFORM pg_advisory_xact_lock(115,115);
 SELECT * INTO receipt FROM custom_u_production.hr_requests_115 WHERE actor_id=actor AND request_id=rid;
 IF FOUND THEN
  IF receipt.payload=payload THEN RETURN receipt.result; END IF;
  RETURN jsonb_build_object('error','REQUEST_CONFLICT');
 END IF;
 PERFORM pg_advisory_xact_lock(147,147);
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=emp FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=emp FOR SHARE;
 IF NOT EXISTS (
  SELECT 1 FROM custom_u_production.staff_members m
  LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id
  WHERE m.user_id=emp AND m.active AND (m.role='admin' OR s.active)
 ) THEN RETURN jsonb_build_object('error','STAFF_REQUIRED'); END IF;
 stamp:=custom_u_production.hr_now_115();
 today:=(stamp AT TIME ZONE 'America/Nassau')::date;
 IF op<>'cancel_lieu' AND (taken<today-90 OR taken>today) THEN RETURN jsonb_build_object('error','LIEU_DATE_RANGE'); END IF;
 IF EXISTS (
  SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=emp
    AND taken BETWEEN period_start AND period_end AND status IN ('approved','paid')
 ) THEN RETURN jsonb_build_object('error','LIEU_PERIOD_LOCKED'); END IF;
 IF (SELECT count(*) FROM custom_u_production.hr_audit_115)>=100000 THEN
  RETURN jsonb_build_object('error','HR_HISTORY_LIMIT');
 END IF;
 balance:=custom_u_production.lieu_balance_1152(emp);
 IF op='cancel_lieu' THEN
  SELECT * INTO rec FROM custom_u_production.hr_records_115
   WHERE id=(payload->>'id')::uuid AND employee_id=emp AND data->>'source'='admin_lieu_173'
     AND kind IN ('lieu_credit','leave') AND data->>'status'='approved'
     AND coalesce(data->>'day',data->>'start_date')=taken::text FOR UPDATE;
  IF NOT FOUND OR to_jsonb(rec.version) IS DISTINCT FROM payload->'version' THEN
   RETURN jsonb_build_object('error','VERSION_CONFLICT');
  END IF;
  IF rec.kind='lieu_credit' AND (balance->>'available_minutes')::bigint<(rec.data->>'lieu_minutes')::int THEN
   RETURN jsonb_build_object('error','LIEU_ALREADY_USED');
  END IF;
  ident:=rec.id; k:=rec.kind;
  entry:=rec.data||jsonb_build_object('status','cancelled','decision_note',reason,'decided_by',actor,'decided_at',stamp);
 ELSE
  IF jsonb_typeof(payload->'lieu_minutes') IS DISTINCT FROM 'number'
     OR coalesce(payload->>'lieu_minutes','')!~'^[1-9][0-9]{0,2}$' THEN
   RAISE EXCEPTION 'INVALID_HR_DATA';
  END IF;
  mins:=(payload->>'lieu_minutes')::int;
  ident:=gen_random_uuid();
  entry:=jsonb_build_object('lieu_minutes',mins,'status','approved','reason',reason,'decided_by',actor,
                           'decided_at',stamp,'source','admin_lieu_173');
  IF op='earn_lieu' THEN
   -- Existing shifts must use the clock's eligibility and versioned approval.
   IF mins>960 THEN RETURN jsonb_build_object('error','LIEU_EARN_LIMIT'); END IF;
   IF EXISTS (SELECT 1 FROM custom_u_production.hr_records_115 WHERE employee_id=emp AND data->>'day'=taken::text
      AND (kind='shift' OR (kind='lieu_credit' AND data->>'status'='approved'))) THEN
    RETURN jsonb_build_object('error','LIEU_CREDIT_EXISTS');
   END IF;
   k:='lieu_credit'; entry:=entry||jsonb_build_object('day',taken);
  ELSE
   IF extract(isodow FROM taken)>5 OR mins>480 THEN
    RETURN jsonb_build_object('error','LIEU_DURATION_EXCEEDS_DATES');
   END IF;
   IF EXISTS (
    SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=emp AND status='draft'
      AND taken BETWEEN period_start AND period_end AND
      (data ? 'manual_lieu_minutes' OR data#>'{attendance,leave}' @> '[{"category":"lieu"}]'::jsonb)
   ) THEN RETURN jsonb_build_object('error','LIEU_MANUAL_DRAFT'); END IF;
   IF EXISTS (
    SELECT 1 FROM custom_u_production.hr_records_115 WHERE employee_id=emp AND kind='leave'
      AND data->>'status' IN ('approved','pending')
      AND taken BETWEEN (data->>'start_date')::date AND (data->>'end_date')::date
   ) THEN RETURN jsonb_build_object('error','LEAVE_OVERLAP'); END IF;
   IF coalesce((balance->>'available_minutes')::bigint,0)<mins THEN
    RETURN jsonb_build_object('error','INSUFFICIENT_LIEU_BALANCE');
   END IF;
   k:='leave'; entry:=entry||jsonb_build_object('start_date',taken,'end_date',taken,'leave_type','Time in lieu');
  END IF;
 END IF;
 result:=jsonb_build_object('data',custom_u_production.hr_put_115(ident,k,emp,entry,actor,stamp));
 INSERT INTO custom_u_production.hr_requests_115(actor_id,request_id,payload,result,created_at)
 VALUES(actor,rid,payload,result,stamp);
 RETURN result;
EXCEPTION
 WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow
  OR numeric_value_out_of_range OR check_violation OR unique_violation THEN
  RETURN jsonb_build_object('error','INVALID_HR_DATA');
 WHEN raise_exception THEN
  IF SQLERRM='INVALID_HR_DATA' THEN RETURN jsonb_build_object('error','INVALID_HR_DATA'); END IF;
  RAISE;
END $$;

CREATE FUNCTION public.custom_u_record_lieu_173(payload jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.record_lieu_173(payload);
$$;
REVOKE ALL ON FUNCTION custom_u_production.record_lieu_173(jsonb), public.custom_u_record_lieu_173(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.record_lieu_173(jsonb), public.custom_u_record_lieu_173(jsonb) TO authenticated;

-- The older time-clock and time-off routes still work. Guard against giving
-- credit twice if a missed shift is later entered, or reversing settled leave.
CREATE FUNCTION custom_u_production.guard_lieu_173() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.kind='shift' THEN
  IF EXISTS (SELECT 1 FROM custom_u_production.hr_records_115 WHERE employee_id=NEW.employee_id
    AND kind='lieu_credit' AND data->>'day'=NEW.data->>'day' AND data->>'status'='approved') THEN
   RAISE check_violation USING MESSAGE='LIEU_CREDIT_EXISTS';
  END IF;
  RETURN NEW;
 END IF;
 -- Existing cancellation already holds the HR row. Do not wait on payroll while holding it.
 IF (custom_u_production.session_access_102()->>'role') IS DISTINCT FROM 'admin'
    OR NOT pg_try_advisory_xact_lock(147,147) THEN
  RAISE check_violation USING MESSAGE='LIEU_REVIEW_REQUIRED';
 END IF;
 IF EXISTS (SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=OLD.employee_id
  AND (OLD.data->>'start_date')::date BETWEEN period_start AND period_end AND status IN ('approved','paid')) THEN
  RAISE check_violation USING MESSAGE='LIEU_PERIOD_LOCKED';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION custom_u_production.guard_lieu_173() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_lieu_173 BEFORE UPDATE OF data ON custom_u_production.hr_records_115
FOR EACH ROW WHEN ((OLD.kind='leave' AND OLD.data->>'source'='admin_lieu_173' AND OLD.data->>'status'='approved')
 OR (NEW.kind='shift' AND NEW.data->'lieu'->>'status'='approved'))
EXECUTE FUNCTION custom_u_production.guard_lieu_173();

NOTIFY pgrst,'reload schema';
COMMIT;
