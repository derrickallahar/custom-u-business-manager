-- Adjust submitted time-off requests in place. No backfill or payroll writes.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION custom_u_production.admin_time_off_override(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
 actor uuid:=auth.uid(); who jsonb; rid uuid; ident uuid; note text; first_day date; last_day date;
 submitted custom_u_production.hr_records_115%ROWTYPE;
 receipt custom_u_production.hr_requests_115%ROWTYPE;
 stamp timestamptz; today date; revised jsonb; result jsonb; requested text; outcome text;
 old_used int:=0; new_used int:=0; minutes int; weekdays int; late boolean; emp uuid;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=actor FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=actor FOR SHARE;
 who:=custom_u_production.session_access_102();
 IF actor IS NULL OR who ? 'error' OR who->>'user_id' IS DISTINCT FROM actor::text
    OR who->>'role' IS DISTINCT FROM 'admin' THEN
  RETURN jsonb_build_object('error','ACCESS_DENIED');
 END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>64000
    OR payload->>'op' IS DISTINCT FROM 'leave_override'
    OR payload-ARRAY['op','id','version','request_id','start_date','end_date','leave_type','status',
                      'start_time','lieu_minutes','note','allow_short_notice']<>'{}'::jsonb
    OR coalesce(payload->>'request_id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    OR coalesce(payload->>'id','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR jsonb_typeof(payload->'version') IS DISTINCT FROM 'number'
    OR coalesce(payload->>'version','')!~'^[1-9][0-9]{0,8}$'
    OR jsonb_typeof(payload->'allow_short_notice') IS DISTINCT FROM 'boolean'
    OR coalesce(payload->>'status','') NOT IN ('pending','approved','declined','cancelled')
    OR coalesce(payload->>'leave_type','') NOT IN ('Personal','Vacation','Sick','Emergency','Other','Unpaid','Time in lieu')
 THEN RETURN jsonb_build_object('error','INVALID_HR_DATA'); END IF;
 rid:=(payload->>'request_id')::uuid;
 ident:=(payload->>'id')::uuid;
 requested:=payload->>'leave_type'; outcome:=payload->>'status';
 note:=custom_u_production.hr_text_115(payload->'note',1000,true);
 IF note!~'[^[:space:]]' THEN RAISE EXCEPTION 'INVALID_HR_DATA'; END IF;
 first_day:=custom_u_production.hr_date_115(payload->'start_date');
 last_day:=custom_u_production.hr_date_115(payload->'end_date');

 -- Use the same lock order as HR lieu entries. Lock payroll before the leave row.
 PERFORM pg_advisory_xact_lock(115,115);
 SELECT * INTO receipt FROM custom_u_production.hr_requests_115 WHERE actor_id=actor AND request_id=rid;
 IF FOUND THEN
  IF receipt.payload=payload THEN RETURN receipt.result; END IF;
  RETURN jsonb_build_object('error','REQUEST_CONFLICT');
 END IF;
 PERFORM pg_advisory_xact_lock(147,147);
 SELECT * INTO submitted FROM custom_u_production.hr_records_115
 WHERE id=ident AND kind='leave' AND employee_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF to_jsonb(submitted.version)<>payload->'version' THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
 -- Direct ledger entries have their own cancellation and re-entry rules.
 IF submitted.data ? 'source' THEN RETURN jsonb_build_object('error','USE_LIEU_LEDGER'); END IF;
 emp:=submitted.employee_id;
 stamp:=custom_u_production.hr_now_115();
 today:=(stamp AT TIME ZONE 'America/Nassau')::date;
 IF last_day<first_day OR last_day-first_day>366 OR
    (first_day::text<>submitted.data->>'start_date' AND (first_day<today-90 OR first_day>today+730))
 THEN RETURN jsonb_build_object('error','LEAVE_DATE_RANGE'); END IF;
 IF (SELECT count(*) FROM custom_u_production.hr_audit_115)>=100000 THEN
  RETURN jsonb_build_object('error','HR_HISTORY_LIMIT');
 END IF;

 -- Only the owner and original request note carry over. Old decisions are in the audit.
 revised:=jsonb_build_object('reason',submitted.data->'reason','leave_type',requested,
   'start_date',first_day,'end_date',last_day,'status',outcome);
 IF requested='Personal' THEN
  IF coalesce(payload->>'start_time','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'INVALID_HR_DATA'; END IF;
  revised:=revised||jsonb_build_object('start_time',payload->>'start_time');
 ELSIF payload ? 'start_time' THEN RAISE EXCEPTION 'INVALID_HR_DATA'; END IF;
 IF requested='Time in lieu' THEN
  IF jsonb_typeof(payload->'lieu_minutes') IS DISTINCT FROM 'number'
     OR coalesce(payload->>'lieu_minutes','')!~'^[1-9][0-9]{0,5}$' THEN RAISE EXCEPTION 'INVALID_HR_DATA'; END IF;
  minutes:=(payload->>'lieu_minutes')::int;
  SELECT count(*) INTO weekdays FROM generate_series(0,last_day-first_day) g(n) WHERE extract(isodow FROM first_day+n)<=5;
  IF minutes>480*weekdays THEN RETURN jsonb_build_object('error','LIEU_DURATION_EXCEEDS_DATES'); END IF;
  revised:=revised||jsonb_build_object('lieu_minutes',minutes);
  IF outcome='approved' THEN
   IF to_char(first_day,'YYYY-MM')<>to_char(last_day,'YYYY-MM') THEN
    RETURN jsonb_build_object('error','LIEU_SPLIT_MONTH');
   END IF;
   new_used:=minutes;
  END IF;
 ELSIF payload ? 'lieu_minutes' THEN RAISE EXCEPTION 'INVALID_HR_DATA'; END IF;
 IF submitted.data->>'status'='approved' AND submitted.data->>'leave_type'='Time in lieu' THEN
  old_used:=(submitted.data->>'lieu_minutes')::int;
 END IF;
 IF revised=(submitted.data-ARRAY['decision_note','decided_by','decided_at','admin_override']) THEN
  RETURN jsonb_build_object('error','NO_LEAVE_CHANGE');
 END IF;
 late:=outcome='approved' AND custom_u_production.leave_notice_128(revised,submitted.created_at)->'eligible'='false'::jsonb;
 IF late AND payload->'allow_short_notice'<>'true'::jsonb THEN
  RETURN jsonb_build_object('error','LEAVE_NOTICE_CONFIRM');
 END IF;

 -- Protect both dates when moving an approval, including partially overlapping periods.
 IF EXISTS(SELECT 1 FROM custom_u_payroll.runs r WHERE r.employee_id=emp AND r.status IN ('approved','paid')
    AND ((submitted.data->>'status'='approved' AND r.period_start<=(submitted.data->>'end_date')::date
      AND r.period_end>=(submitted.data->>'start_date')::date)
     OR (outcome IN ('approved','pending') AND r.period_start<=last_day AND r.period_end>=first_day))) THEN
  RETURN jsonb_build_object('error','LEAVE_PERIOD_LOCKED');
 END IF;
 IF outcome IN ('pending','approved') AND EXISTS(
    SELECT 1 FROM custom_u_production.hr_records_115 h WHERE h.employee_id=emp AND h.kind='leave'
    AND h.id<>ident AND h.data->>'status' IN ('approved','pending')
    AND h.data->>'start_date'<=last_day::text AND h.data->>'end_date'>=first_day::text) THEN
  RETURN jsonb_build_object('error','LEAVE_OVERLAP');
 END IF;
 IF (old_used>0 OR new_used>0) AND EXISTS(
    SELECT 1 FROM custom_u_payroll.runs r WHERE r.employee_id=emp AND r.status='draft'
     AND (r.data ? 'manual_lieu_minutes' OR r.data#>'{attendance,leave}' @> '[{"category":"lieu"}]'::jsonb)
     AND ((old_used>0 AND r.period_start<=(submitted.data->>'end_date')::date AND r.period_end>=(submitted.data->>'start_date')::date)
       OR (new_used>0 AND r.period_start<=last_day AND r.period_end>=first_day))) THEN
  RETURN jsonb_build_object('error','LIEU_MANUAL_DRAFT');
 END IF;
 IF new_used>old_used AND new_used-old_used>(custom_u_production.lieu_balance_1152(emp)->>'available_minutes')::bigint THEN
  RETURN jsonb_build_object('error','INSUFFICIENT_LIEU_BALANCE');
 END IF;

 revised:=revised||jsonb_build_object('admin_override',jsonb_build_object(
  'by',actor,'at',stamp,'note',note,'short_notice',late,'version',submitted.version+1));
 IF outcome<>'pending' THEN
  revised:=revised||jsonb_build_object('decided_by',actor,'decided_at',stamp,'decision_note',note);
 END IF;
 result:=jsonb_build_object('data',custom_u_production.hr_put_115(ident,'leave',emp,revised,actor,stamp));
 -- Refresh existing alert dates without sending email, reopening read alerts or copying the note.
 UPDATE custom_u_production.admin_events_159 SET detail=detail||jsonb_build_object('start_date',first_day,'end_date',last_day)
 WHERE kind='time_off' AND source_id=ident AND actor_id=emp
 AND (detail->>'start_date' IS DISTINCT FROM first_day::text OR detail->>'end_date' IS DISTINCT FROM last_day::text);
 INSERT INTO custom_u_production.hr_requests_115(actor_id,request_id,payload,result,created_at)
 VALUES(actor,rid,payload,result,stamp);
 RETURN result;
EXCEPTION
 WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
  RETURN jsonb_build_object('error','INVALID_HR_DATA');
 WHEN lock_not_available THEN RETURN jsonb_build_object('error','LEAVE_BUSY');
 WHEN raise_exception THEN
  IF SQLERRM='INVALID_HR_DATA' THEN RETURN jsonb_build_object('error','INVALID_HR_DATA'); END IF;
  RAISE;
END $$;

CREATE FUNCTION public.custom_u_admin_time_off_override(payload jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.admin_time_off_override(payload);
$$;
REVOKE ALL ON FUNCTION custom_u_production.admin_time_off_override(jsonb),
 public.custom_u_admin_time_off_override(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.admin_time_off_override(jsonb),
 public.custom_u_admin_time_off_override(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
