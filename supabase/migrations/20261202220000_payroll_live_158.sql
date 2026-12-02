-- Business Manager production release 158. Additive to the existing payroll schema.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE custom_u_payroll.hr_pay_profiles(employee_id uuid PRIMARY KEY REFERENCES auth.users(id),staff_id text NOT NULL,version int NOT NULL DEFAULT 1,changed_by uuid NOT NULL,changed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE custom_u_payroll.salary_rates(id uuid PRIMARY KEY,employee_id uuid NOT NULL REFERENCES auth.users(id),effective_from date NOT NULL CHECK(effective_from BETWEEN '2020-01-01' AND '2100-12-31'),effective_to date CHECK(effective_to>=effective_from),monthly_salary numeric(14,2) NOT NULL CHECK(monthly_salary>0),reason text NOT NULL,entered_by uuid NOT NULL,entered_at timestamptz NOT NULL DEFAULT clock_timestamp(),archived_by uuid,archived_at timestamptz,archive_reason text);
CREATE UNIQUE INDEX salary_effective_148 ON custom_u_payroll.salary_rates(employee_id,effective_from) WHERE archived_at IS NULL;
CREATE TABLE custom_u_payroll.period_reviews(employee_id uuid REFERENCES auth.users(id),period_start date,period_end date CHECK(period_end>=period_start),data jsonb NOT NULL,version int NOT NULL DEFAULT 1,approved_by uuid NOT NULL,approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(employee_id,period_start,period_end));
ALTER TABLE custom_u_payroll.runs ADD COLUMN salary_snapshot jsonb,ADD COLUMN commission_entered_by uuid,ADD COLUMN commission_entered_at timestamptz;
ALTER TABLE custom_u_payroll.hr_pay_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_payroll.salary_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_payroll.period_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_payroll.hr_pay_profiles,custom_u_payroll.salary_rates,custom_u_payroll.period_reviews FROM PUBLIC,anon,authenticated;
CREATE FUNCTION custom_u_payroll.salary_for(eid uuid,start_day date,end_day date) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r custom_u_payroll.salary_rates;
BEGIN
 IF start_day IS NULL OR end_day IS NULL OR start_day<>date_trunc('month',start_day)::date OR end_day<>(date_trunc('month',start_day)+interval '1 month - 1 day')::date THEN RETURN jsonb_build_object('valid',false,'monthly_salary',null,'reason','Partial monthly period needs salary review; no automatic proration.');END IF;
 SELECT * INTO r FROM custom_u_payroll.salary_rates WHERE employee_id=eid AND archived_at IS NULL AND effective_from<=start_day ORDER BY effective_from DESC LIMIT 1;
 IF r.id IS NULL OR (r.effective_to IS NOT NULL AND r.effective_to<end_day) THEN RETURN jsonb_build_object('valid',false,'monthly_salary',null,'reason','No valid HR salary rate covers this pay period.');END IF;
 IF EXISTS(SELECT 1 FROM custom_u_payroll.salary_rates WHERE employee_id=eid AND archived_at IS NULL AND effective_from>start_day AND effective_from<=end_day) THEN RETURN jsonb_build_object('valid',false,'monthly_salary',null,'reason','Salary changes during this month; review is required.');END IF;
 RETURN jsonb_build_object('valid',true,'rate_id',r.id,'monthly_salary',r.monthly_salary,'effective_from',r.effective_from,'effective_to',r.effective_to,'source','HR employee pay profile');
END $$;
REVOKE ALL ON FUNCTION custom_u_payroll.salary_for(uuid,date,date) FROM PUBLIC,anon,authenticated;
ALTER TABLE custom_u_payroll.hr_pay_profiles ADD COLUMN employee_name text
 CHECK(employee_name IS NULL OR length(btrim(employee_name)) BETWEEN 1 AND 160);
CREATE FUNCTION custom_u_payroll.employee_name_158(eid uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
  (SELECT nullif(btrim(employee_name),'') FROM custom_u_payroll.hr_pay_profiles WHERE employee_id=eid),
  (SELECT nullif(left(btrim(data->>'full_name'),160),'') FROM custom_u_production.team_records_116 WHERE employee_id=eid AND kind='profile' LIMIT 1),'')
$$;
CREATE TABLE custom_u_payroll.nib_categories_158 (
 employee_id uuid NOT NULL REFERENCES auth.users(id),effective_from date NOT NULL CHECK(extract(day from effective_from)=1),
 category text NOT NULL CHECK(category IN ('ordinary','review')),changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(employee_id,effective_from)
);
CREATE TABLE custom_u_payroll.nib_schedule_158 (
 effective_from date PRIMARY KEY,employee_percent numeric(5,2) NOT NULL,employer_percent numeric(5,2) NOT NULL,
 monthly_ceiling numeric(14,2) NOT NULL,source text NOT NULL
);
ALTER TABLE custom_u_payroll.nib_categories_158 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_payroll.nib_schedule_158 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_payroll.nib_categories_158,custom_u_payroll.nib_schedule_158 FROM PUBLIC,anon,authenticated;
-- NIB published ordinary employed categories and July 2026 ceiling update.
INSERT INTO custom_u_payroll.nib_schedule_158 VALUES
 ('2024-07-01',4.65,6.65,3510,'NIB Contribution Rates Sheet effective July 2024'),
 ('2026-07-01',4.65,6.65,3597,'NIB July 2024 contribution rates and July 2026 monthly ceiling');
CREATE FUNCTION custom_u_payroll.standard_nib_158(eid uuid,start_day date,end_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE category text; n custom_u_payroll.nib_schedule_158;
BEGIN
 IF start_day IS NULL OR end_day IS NULL OR start_day<>date_trunc('month',start_day)::date OR end_day<>(date_trunc('month',start_day)+interval '1 month - 1 day')::date THEN RETURN NULL;END IF;
 SELECT c.category INTO category FROM custom_u_payroll.nib_categories_158 c WHERE c.employee_id=eid AND c.effective_from<=start_day ORDER BY c.effective_from DESC LIMIT 1;
 IF category IS DISTINCT FROM 'ordinary' THEN RETURN NULL;END IF;
 SELECT * INTO n FROM custom_u_payroll.nib_schedule_158 WHERE effective_from<=start_day ORDER BY effective_from DESC LIMIT 1;
 IF n.effective_from IS NULL OR EXISTS(SELECT 1 FROM custom_u_payroll.nib_schedule_158 WHERE effective_from>start_day AND effective_from<=end_day) THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('employee_percent',n.employee_percent,'employer_percent',n.employer_percent,'ceiling',n.monthly_ceiling,'insurable_earnings',null,'category','Ordinary employee','review_reference',n.source);
END $$;

CREATE FUNCTION custom_u_payroll.nib_category_158(eid uuid,start_day date) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT category FROM custom_u_payroll.nib_categories_158 WHERE employee_id=eid AND effective_from<=start_day ORDER BY effective_from DESC LIMIT 1
$$;
CREATE FUNCTION custom_u_payroll.resolve_nib_158(d jsonb,eid uuid,start_day date,end_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE n jsonb; category text;
BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN d;END IF;
 category:=custom_u_payroll.nib_category_158(eid,start_day);
 IF d->>'pay_basis'='salary' AND category='ordinary' THEN
  n:=custom_u_payroll.standard_nib_158(eid,start_day,end_day);
  IF n IS NULL THEN RETURN NULL;END IF;
  RETURN d||jsonb_build_object('nib_basis','salary_commission','nib',n);
 END IF;
 IF d->>'pay_basis'='hourly' AND coalesce(d->>'nib_basis','reviewed_amount') IN ('reviewed_amount','all_gross') THEN RETURN d;END IF;
 IF category='review' AND coalesce(d->>'nib_basis','reviewed_amount')='reviewed_amount' THEN RETURN d;END IF;
 -- No classification means no usable contributions, even if the browser submits rates.
 RETURN d||jsonb_build_object('nib_basis','reviewed_amount','nib',
  jsonb_build_object('employee_percent',null,'employer_percent',null,'ceiling',null,'insurable_earnings',null,'category','','review_reference',''));
END $$;
CREATE FUNCTION custom_u_payroll.lieu_minutes_158(eid uuid,start_day date,end_day date) RETURNS integer
LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT least(10000,coalesce(sum((q.data->>'lieu_minutes')::int),0))::int
 FROM (
  SELECT h.data FROM custom_u_production.hr_records_115 h
  WHERE h.employee_id=eid AND h.kind='leave' AND h.data->>'status'='approved'
    AND h.data->>'leave_type'='Time in lieu'
    AND h.data->>'start_date'>=start_day::text AND h.data->>'end_date'<=end_day::text
    AND h.data->>'start_date'<=h.data->>'end_date' AND h.data->>'lieu_minutes'~'^[1-9][0-9]{0,5}$'
  FOR SHARE
 ) q;
$$;
CREATE FUNCTION custom_u_payroll.calculate_158(d jsonb, approved_lieu_minutes integer) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE monthly_hours constant numeric:=160; hours_per_day constant numeric:=8;
 unpaid_days numeric:=0; worked numeric; regular_worked numeric; applied_lieu integer:=0; manual_lieu integer; credited_source integer;
 lieu_hours numeric:=0; paid_leave_hours numeric:=0; covered_hours numeric; gap numeric; unpaid_hours numeric:=0;
 unpaid_amount numeric:=0; rate_per_hour numeric:=0; base_paid_hours numeric; gap_warning text;
 issues jsonb:='[]'; earnings jsonb:='[]'; commissions jsonb:='[]'; deductions jsonb:='[]'; reimbursements jsonb:='[]';
 n jsonb; line jsonb; field text; label text; base numeric:=0; ot numeric:=0; commission numeric:=0; gross numeric:=0;
 attendance jsonb; leave_line jsonb; amt_days numeric; days_total numeric:=0; paid_days numeric:=0; seen text[]:=ARRAY[]::text[]; enib numeric:=0; ernib numeric:=0; otherded numeric:=0; reimb numeric:=0; amt numeric; profit numeric; cap numeric; eligible numeric; extra_earnings numeric:=0; extra_insurable numeric:=0;
BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR octet_length(d::text)>100000
 OR d-ARRAY['attendance','lieu_minutes','manual_lieu_minutes','commission_amount','nib_extra_insurable','nib_basis','employee_name','staff_id','pay_basis','paid_hours','base_rate','base_pay','overtime_hours','overtime_rate','review_reference','other_earnings','commissions','deductions','reimbursements','nib']<>'{}'
 OR NOT d ?& ARRAY['employee_name','pay_basis','paid_hours','base_rate','base_pay','overtime_hours','overtime_rate','review_reference','other_earnings','commissions','deductions','reimbursements','nib']
 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA'); END IF;
 FOREACH field IN ARRAY ARRAY['employee_name','review_reference'] LOOP
  IF jsonb_typeof(d->field) IS DISTINCT FROM 'string' OR length(d->>field)>160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF field<>'review_reference' AND length(btrim(d->>field))=0 THEN issues:=issues||jsonb_build_array('Enter '||replace(field,'_',' ')||'.');END IF;
 END LOOP;
 IF coalesce(d->>'pay_basis','') NOT IN ('salary','hourly') THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 FOREACH field IN ARRAY ARRAY['paid_hours','base_rate','base_pay','overtime_hours','overtime_rate'] LOOP
  IF d->field<>'null'::jsonb AND custom_u_payroll.amount(d->field) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 END LOOP;
 IF d ? 'manual_lieu_minutes' THEN
  IF jsonb_typeof(d->'manual_lieu_minutes') IS DISTINCT FROM 'number' OR (d->>'manual_lieu_minutes')!~'^[0-9]{1,5}$' OR (d->>'manual_lieu_minutes')::int>9600 THEN RETURN jsonb_build_object('error','INVALID_LIEU_TIME');END IF;
  manual_lieu:=(d->>'manual_lieu_minutes')::int;
  IF d->>'pay_basis'<>'salary' THEN issues:=issues||'["Manual time in lieu is for monthly salary runs."]'::jsonb;END IF;
 END IF;
 credited_source:=coalesce(manual_lieu,approved_lieu_minutes);
 IF d ? 'attendance' THEN
  attendance:=d->'attendance';
  IF jsonb_typeof(attendance) IS DISTINCT FROM 'object' OR NOT (attendance ?& ARRAY['hours_worked','days_absent','leave']) OR attendance-ARRAY['hours_worked','days_absent','leave']<>'{}' OR jsonb_typeof(attendance->'leave') IS DISTINCT FROM 'array' OR jsonb_array_length(attendance->'leave')>8 OR custom_u_payroll.amount(attendance->'days_absent',31) IS DISTINCT FROM true OR (attendance->>'days_absent')::numeric<>round((attendance->>'days_absent')::numeric,2) THEN RETURN jsonb_build_object('error','INVALID_ATTENDANCE');END IF;
  IF attendance->'hours_worked'='null'::jsonb THEN issues:=issues||'["Enter hours worked for this pay period."]'::jsonb;
  ELSIF custom_u_payroll.amount(attendance->'hours_worked',1000) IS DISTINCT FROM true OR (attendance->>'hours_worked')::numeric<>round((attendance->>'hours_worked')::numeric,4) THEN RETURN jsonb_build_object('error','INVALID_ATTENDANCE');END IF;
  FOR leave_line IN SELECT value FROM jsonb_array_elements(attendance->'leave') LOOP
   IF jsonb_typeof(leave_line) IS DISTINCT FROM 'object' OR NOT (leave_line ?& ARRAY['category','days']) OR leave_line-ARRAY['category','days']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_ATTENDANCE');END IF;
   field:=COALESCE(leave_line->>'category','');
   IF field NOT IN ('unpaid_sick','personal','bereavement','vacation','lieu','paid_sick','paid_holiday','other_paid') OR field=ANY(seen) THEN RETURN jsonb_build_object('error','INVALID_ATTENDANCE');END IF;
   seen:=array_append(seen,field);
   IF leave_line->'days'='null'::jsonb THEN issues:=issues||'["Enter the number of days for each selected leave type."]'::jsonb;CONTINUE;END IF;
   IF custom_u_payroll.amount(leave_line->'days',31) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_ATTENDANCE');END IF;
   amt_days:=(leave_line->>'days')::numeric;
   IF amt_days<=0 OR amt_days<>round(amt_days,2) THEN RETURN jsonb_build_object('error','INVALID_ATTENDANCE');END IF;
   days_total:=days_total+amt_days;
   IF field IN ('vacation','lieu','paid_sick','paid_holiday','other_paid') THEN paid_days:=paid_days+amt_days;
   ELSE unpaid_days:=unpaid_days+amt_days;END IF;
  END LOOP;
  IF days_total>(attendance->>'days_absent')::numeric THEN issues:=issues||'["Classified leave days cannot exceed days absent."]'::jsonb;END IF;
  worked:=(attendance->>'hours_worked')::numeric;
 ELSIF d->>'pay_basis'='salary' THEN
  issues:=issues||'["Enter hours actually worked for this month. Use zero only if no hours were worked."]'::jsonb;
 END IF;
 IF worked IS NOT NULL AND (d->>'overtime_hours')::numeric>worked THEN issues:=issues||'["Overtime hours cannot exceed hours worked."]'::jsonb;END IF;
 IF d->'base_rate'='null'::jsonb OR (d->>'base_rate')::numeric<=0 THEN issues:=issues||'["Enter the approved wage rate (per hour or per pay period)."]'::jsonb;END IF;
 IF d->>'pay_basis'='salary' THEN
  IF d->'base_pay'='null'::jsonb OR (d->>'base_pay')::numeric<=0 THEN issues:=issues||'["Enter approved base salary for this pay period."]'::jsonb;END IF;
  base:=round(coalesce((d->>'base_pay')::numeric,0),2);
 ELSE base:=round(coalesce((d->>'paid_hours')::numeric,0)*coalesce((d->>'base_rate')::numeric,0),2);END IF;
 IF d->'overtime_hours'='null'::jsonb OR coalesce((d->>'overtime_hours')::numeric,0)>1000 THEN issues:=issues||'["Enter reviewed overtime hours, including an explicit zero when none."]'::jsonb;END IF;
 IF coalesce((d->>'overtime_hours')::numeric,0)>0 AND (d->'overtime_rate'='null'::jsonb OR (d->>'overtime_rate')::numeric<=0) THEN issues:=issues||'["Enter the approved overtime wage rate."]'::jsonb;END IF;
 IF d->>'pay_basis'='salary' THEN
  rate_per_hour:=base/monthly_hours;
  paid_leave_hours:=paid_days*hours_per_day;
  IF worked IS NOT NULL AND d->>'overtime_hours' IS NOT NULL AND (d->>'overtime_hours')::numeric<=worked THEN
   regular_worked:=worked-(d->>'overtime_hours')::numeric;
   gap:=greatest(0,monthly_hours-regular_worked-paid_leave_hours);
   IF 'lieu'=ANY(seen) THEN
    IF manual_lieu IS NOT NULL OR credited_source>0 THEN
     issues:=issues||'["This draft contains an older time-in-lieu entry in days. Remove it from Paid leave before using this Time in Lieu tab."]'::jsonb;
    END IF;
   ELSE
    -- Only approved and still uncovered regular time qualifies. Partial hours
    -- keep minute precision and do not change actual clocked hours or overtime.
    applied_lieu:=least(credited_source,floor(gap*60+0.00001)::int);
    lieu_hours:=applied_lieu/60.0;
   END IF;
   covered_hours:=regular_worked+paid_leave_hours+lieu_hours;
   base_paid_hours:=least(monthly_hours,covered_hours);
   gap:=monthly_hours-base_paid_hours;
   unpaid_hours:=gap;
   unpaid_amount:=base-round(rate_per_hour*base_paid_hours,2);
   IF gap>0.00001 THEN
    gap_warning:='Base salary is prorated for uncovered hours. Check that any paid leave or approved lieu is included before approving.';
   END IF;
  END IF;
 ELSE
  IF d->'paid_hours'='null'::jsonb OR (d->>'paid_hours')::numeric<=0 OR (d->>'paid_hours')::numeric>1000 THEN
   issues:=issues||'["Enter reviewed base hours paid (greater than zero and up to 1,000)."]'::jsonb;
  END IF;
  base_paid_hours:=(d->>'paid_hours')::numeric;
 END IF;
 ot:=round(coalesce((d->>'overtime_hours')::numeric,0)*coalesce((d->>'overtime_rate')::numeric,0),2);
 earnings:=jsonb_build_array(jsonb_build_object('name',CASE WHEN d->>'pay_basis'='salary' THEN 'Base salary' ELSE 'Base wages' END,'amount',base));
 IF ot>0 THEN earnings:=earnings||jsonb_build_array(jsonb_build_object('name','Overtime','amount',ot));END IF;
 IF unpaid_amount>0 THEN
  earnings:=earnings||jsonb_build_array(jsonb_build_object('name','Uncovered monthly hours ('||trim_scale(round(unpaid_hours,4))||' hours)','amount',-unpaid_amount));
 END IF;
 gross:=base-unpaid_amount+ot;
 IF d ? 'commission_amount' THEN
  IF custom_u_payroll.amount(d->'commission_amount') IS DISTINCT FROM true OR (d->>'commission_amount')::numeric<>round((d->>'commission_amount')::numeric,2) OR jsonb_array_length(d->'commissions')<>0 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA'); END IF;
  commission:=(d->>'commission_amount')::numeric;
 END IF;
 IF d ? 'nib_basis' AND coalesce(d->>'nib_basis','') NOT IN ('all_gross','reviewed_amount','salary_commission') THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 FOREACH field IN ARRAY ARRAY['other_earnings','deductions','reimbursements','commissions'] LOOP
  IF jsonb_typeof(d->field) IS DISTINCT FROM 'array' OR jsonb_array_length(d->field)>100 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(d->field) LOOP
   IF field='commissions' THEN
    IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR line-ARRAY['reference','category','sales','cost','percent','eligible','review_reference']<>'{}' OR NOT line ?& ARRAY['reference','category','sales','cost','percent','eligible','review_reference']
    OR jsonb_typeof(line->'eligible') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
    FOREACH label IN ARRAY ARRAY['reference','category','review_reference'] LOOP
     IF jsonb_typeof(line->label) IS DISTINCT FROM 'string' OR length(btrim(line->>label)) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
    END LOOP;
    IF custom_u_payroll.amount(line->'sales') IS DISTINCT FROM true OR custom_u_payroll.amount(line->'cost') IS DISTINCT FROM true OR custom_u_payroll.amount(line->'percent',100) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
    profit:=greatest(0,(line->>'sales')::numeric-(line->>'cost')::numeric);
    amt:=CASE WHEN (line->>'eligible')::boolean THEN round(profit*(line->>'percent')::numeric/100,2) ELSE 0 END;
    commission:=commission+amt;commissions:=commissions||jsonb_build_array(line||jsonb_build_object('profit',profit,'amount',amt));
   ELSE
    IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR line-ARRAY['name','amount']<>'{}' OR NOT line ?& ARRAY['name','amount'] OR jsonb_typeof(line->'name') IS DISTINCT FROM 'string' OR length(btrim(line->>'name'))>100 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
    label:=btrim(line->>'name');
    IF field='deductions' AND line->'amount'='null'::jsonb THEN
     IF label<>'' THEN issues:=issues||'["Enter the amount for each deduction, or remove the unfinished row."]'::jsonb;END IF;
     CONTINUE;
    END IF;
    IF custom_u_payroll.amount(line->'amount') IS DISTINCT FROM true OR (field<>'deductions' AND label='') THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
    IF field='deductions' AND label='' THEN label:='Other deduction';END IF;
    amt:=round((line->>'amount')::numeric,2);line:=jsonb_build_object('name',label,'amount',amt);
    IF field='other_earnings' THEN gross:=gross+amt;extra_earnings:=extra_earnings+amt;earnings:=earnings||jsonb_build_array(line);
    ELSIF field='deductions' THEN
     IF unpaid_amount>0 AND amt>0 AND (line->>'name')~*'(unpaid[[:space:]-]+(leave|absence)|(leave|absence)[[:space:]-]+unpaid|uncovered[[:space:]-]+monthly[[:space:]-]+hours)' THEN issues:=issues||'["The monthly hours adjustment is already applied. Remove the duplicate manual deduction."]'::jsonb;END IF;
     otherded:=otherded+amt;deductions:=deductions||jsonb_build_array(line);
    ELSE reimb:=reimb+amt;reimbursements:=reimbursements||jsonb_build_array(line);END IF;
   END IF;
  END LOOP;
 END LOOP;
 gross:=gross+commission;
 IF d ? 'commission_amount' OR jsonb_array_length(commissions)>0 THEN earnings:=earnings||jsonb_build_array(jsonb_build_object('name','Commission','amount',commission));END IF;
 n:=d->'nib';
 IF jsonb_typeof(n) IS DISTINCT FROM 'object' OR n-ARRAY['employee_percent','employer_percent','ceiling','insurable_earnings','category','review_reference']<>'{}' OR NOT n ?& ARRAY['employee_percent','employer_percent','ceiling','insurable_earnings','category','review_reference'] THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 FOREACH field IN ARRAY ARRAY['employee_percent','employer_percent','ceiling','insurable_earnings'] LOOP
  IF field='insurable_earnings' AND d->>'nib_basis' IN ('all_gross','salary_commission') THEN CONTINUE; END IF;
  IF n->field='null'::jsonb THEN issues:=issues||jsonb_build_array('Confirm NIB '||replace(field,'_',' ')||'.');
  ELSIF custom_u_payroll.amount(n->field,CASE WHEN field LIKE '%percent' THEN 100 ELSE 10000000 END) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 END LOOP;
 FOREACH field IN ARRAY ARRAY['category','review_reference'] LOOP
  IF jsonb_typeof(n->field) IS DISTINCT FROM 'string' OR length(n->>field)>160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF field='category' AND length(btrim(n->>field))=0 THEN issues:=issues||jsonb_build_array('Confirm the employee’s NIB classification and category.');END IF;
  IF field='review_reference' AND coalesce(d->>'nib_basis','reviewed_amount')='reviewed_amount' AND length(btrim(n->>field))=0 THEN issues:=issues||jsonb_build_array('Enter an NIB review reference.');END IF;
 END LOOP;
 IF d->>'nib_basis'='salary_commission' AND extra_earnings>0 THEN
  IF NOT (d ? 'nib_extra_insurable') OR d->'nib_extra_insurable'='null'::jsonb THEN
   issues:=issues||'["Confirm the NIB-insurable share of additional earnings. Enter zero only if none is insurable."]'::jsonb;
  ELSIF custom_u_payroll.amount(d->'nib_extra_insurable',extra_earnings) IS DISTINCT FROM true THEN
   issues:=issues||'["NIB-insurable additional earnings cannot exceed the additional earnings entered."]'::jsonb;
  ELSE
   extra_insurable:=round((d->>'nib_extra_insurable')::numeric,2);
  END IF;
 END IF;
 cap:=coalesce((n->>'ceiling')::numeric,0);eligible:=CASE WHEN d->>'nib_basis'='all_gross' THEN gross WHEN d->>'nib_basis'='salary_commission' THEN base-unpaid_amount+commission+extra_insurable ELSE coalesce((n->>'insurable_earnings')::numeric,0) END;
 IF cap<=0 THEN issues:=issues||'["Confirm the applicable NIB ceiling for this pay period."]'::jsonb;END IF;
 IF eligible>gross THEN issues:=issues||'["Reviewed NIB insurable earnings exceed gross earnings."]'::jsonb;END IF;
 enib:=round(least(eligible,cap)*coalesce((n->>'employee_percent')::numeric,0)/100,2);
 ernib:=round(least(eligible,cap)*coalesce((n->>'employer_percent')::numeric,0)/100,2);
 deductions:=jsonb_build_array(jsonb_build_object('name','Employee NIB','amount',enib))||deductions;
 IF gross-enib-otherded<0 THEN issues:=issues||'["Deductions exceed gross earnings."]'::jsonb;END IF;
 IF gross>10000000 THEN issues:=issues||'["Gross earnings exceed the supported payroll limit."]'::jsonb;END IF;
 RETURN jsonb_build_object('issues',issues,'earnings',earnings,'commissions',commissions,'deductions',deductions,'reimbursements',reimbursements,
 'insurable_earnings',eligible,'nib_extra_insurable',extra_insurable,'nib_contribution_base',least(eligible,cap),'nib_basis',d->>'nib_basis','base',base,'overtime',ot,'commission',commission,'gross',gross,'employee_nib',enib,'employer_nib',ernib,'total_deductions',enib+otherded,
 'base_paid_hours',round(base_paid_hours,4),'earned_base',CASE WHEN base_paid_hours IS NULL THEN null ELSE base-unpaid_amount END,'other_deductions',otherded,
 'base_after_deductions',round(base-unpaid_amount-otherded,2),
 'time_coverage',CASE WHEN d->>'pay_basis'='salary' THEN jsonb_build_object(
  'monthly_hours',monthly_hours,'regular_worked_hours',regular_worked,'paid_leave_hours',paid_leave_hours,
  'approved_lieu_minutes',approved_lieu_minutes,'applied_lieu_minutes',applied_lieu,
  'source',CASE WHEN manual_lieu IS NOT NULL THEN 'manual_approved' ELSE 'hr_auto' END,'manual_lieu_minutes',manual_lieu,
  'lieu_hours',round(lieu_hours,4),'worked_plus_lieu',round(worked+lieu_hours,4),
  'covered_hours',round(covered_hours,4),'remaining_hours',round(gap,4),'monthly_paid_hours',round(base_paid_hours,4),
  'unused_lieu_minutes',CASE WHEN covered_hours IS NOT NULL THEN greatest(0,credited_source-applied_lieu) ELSE null END,
  'excess_regular_hours',CASE WHEN covered_hours IS NOT NULL THEN round(greatest(0,regular_worked+paid_leave_hours-monthly_hours),4) ELSE null END,
  'unpaid_recorded_hours',unpaid_days*hours_per_day,'unpaid_hours',round(unpaid_hours,4),
  'hourly_salary_rate',rate_per_hour,'unpaid_adjustment',unpaid_amount,'warning',gap_warning) ELSE null END,
 'net',gross-enib-otherded,'reimbursement',reimb,'total_paid',gross-enib-otherded+reimb);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');
END $$;

CREATE FUNCTION custom_u_payroll.rpc_158(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE hr_manager boolean; d jsonb; paid_sick_days numeric; nib_config jsonb; salary jsonb; profile custom_u_payroll.hr_pay_profiles; rate custom_u_payroll.salary_rates; review custom_u_payroll.period_reviews; commission_changed boolean; u uuid:=auth.uid(); me jsonb; admin boolean; payroll boolean; op text:=p->>'op'; ident uuid; eid uuid; rid uuid;
 r custom_u_payroll.runs; original custom_u_payroll.runs; proof text; device text; opening custom_u_payroll.openings; receipt custom_u_payroll.requests;
 c jsonb; result jsonb; old jsonb; fields text[]; start_day date; end_day date; pay_day date; year_no int; reason text; ytd jsonb; number text;
BEGIN
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=u FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=u FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF u IS NULL OR me IS NULL OR me ? 'error' OR me->>'user_id' IS DISTINCT FROM u::text OR coalesce(me->>'role','') NOT IN ('admin','office','sales','production') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>120000 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 PERFORM pg_advisory_xact_lock(147,147);
 admin:=coalesce(me->>'role'='admin',false);
 -- Staff payroll requests must come through the gateway and an approved browser.
 -- The digest is supplied by the app from its HttpOnly cookie, not by the screen.
 device:=p->>'device_digest';p:=p-'device_digest';
 IF NOT admin THEN
  proof:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-customu-gateway';
  IF coalesce(proof,'')!~'^[a-f0-9]{64}$' OR NOT EXISTS(SELECT 1 FROM custom_u_production.controls_118 WHERE key='policy' AND data->>'gateway_hash'=encode(sha256(convert_to(proof,'UTF8')),'hex')) THEN RETURN jsonb_build_object('error','APPROVED_COMPUTER_REQUIRED');END IF;
  IF coalesce(device,'')!~'^[a-f0-9]{64}$' OR NOT EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='device' AND data->>'digest'=device AND data->'active'='true'::jsonb) THEN RETURN jsonb_build_object('error','APPROVED_COMPUTER_REQUIRED');END IF;
 END IF;
 payroll:=admin OR EXISTS(SELECT 1 FROM custom_u_payroll.access WHERE user_id=u AND active);
 PERFORM 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u FOR SHARE;
 hr_manager:=admin OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u AND data->'active'='true'::jsonb);
 IF op='backup' THEN
  IF NOT admin OR p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('format','custom-u-payroll-158','nib_schedule',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.nib_schedule_158 x),'nib_categories',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.nib_categories_158 x),'profiles',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.hr_pay_profiles x),'salary_rates',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.salary_rates x),'period_reviews',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.period_reviews x),'access',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.access x),'openings',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.openings x),'runs',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.runs x),'audit',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_payroll.audit x),'requests',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.requests x));
 END IF;
 IF op='home' THEN
  IF p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  RETURN jsonb_build_object('user_id',u,'admin',admin,'payroll',payroll,'manage_profiles',hr_manager,
   'people',CASE WHEN payroll OR hr_manager THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'name',coalesce(nullif(custom_u_payroll.employee_name_158(s.user_id),''),a.email),'email',a.email) ORDER BY a.email),'[]') FROM custom_u_production.staff_members s JOIN auth.users a ON a.id=s.user_id WHERE s.active) ELSE '[]'::jsonb END,
   'grants',CASE WHEN admin THEN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.access x) ELSE '[]'::jsonb END,
   'openings',CASE WHEN payroll THEN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.openings x) ELSE '[]'::jsonb END,
   'runs',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'employee_id',x.employee_id,'employee_name',x.data->>'employee_name','period_start',x.period_start,'period_end',x.period_end,'status',x.status,'version',x.version,'total_paid',x.calculation->'total_paid','payment_date',x.payment_date,'payslip_number',x.payslip_number,'delivery_status',x.delivery_status) ORDER BY x.period_start DESC,x.created_at DESC),'[]') FROM custom_u_payroll.runs x WHERE payroll OR (x.employee_id=u AND x.status IN ('paid','void'))));
 END IF;
 IF op IN ('run','statement','pdf_opened','pdf_failed') THEN
  IF p-ARRAY['op','id']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO r FROM custom_u_payroll.runs WHERE id=(p->>'id')::uuid FOR UPDATE;
  IF r.id IS NULL OR (NOT payroll AND (r.employee_id<>u OR r.status NOT IN ('paid','void'))) OR (op='run' AND NOT payroll) THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF op='run' THEN RETURN jsonb_build_object('run',to_jsonb(r),'history',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM custom_u_payroll.audit a WHERE a.entity_id=r.id));END IF;
  IF r.status NOT IN ('paid','void') THEN RETURN jsonb_build_object('error','PAYSLIP_NOT_ISSUED');END IF;
  IF op IN ('pdf_opened','pdf_failed') THEN
   UPDATE custom_u_payroll.runs SET delivery_status=CASE WHEN op='pdf_opened' THEN 'opened' ELSE 'needs_attention' END WHERE id=r.id;
   INSERT INTO custom_u_payroll.audit(entity_id,actor_id,action) VALUES(r.id,u,op);
  END IF;
  RETURN jsonb_build_object('statement',r.statement||jsonb_build_object('voided',r.status='void','voided_at',r.voided_at));
 END IF;

 IF op='pay_profile' THEN
  IF NOT (hr_manager OR payroll) OR p-ARRAY['op','employee_id']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  eid:=(p->>'employee_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  RETURN jsonb_build_object('employee_name',custom_u_payroll.employee_name_158(eid),'profile',(SELECT to_jsonb(x)-'staff_id' FROM custom_u_payroll.hr_pay_profiles x WHERE employee_id=eid),'nib_categories',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY effective_from DESC),'[]') FROM custom_u_payroll.nib_categories_158 x WHERE employee_id=eid),'rates',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY effective_from DESC),'[]') FROM custom_u_payroll.salary_rates x WHERE employee_id=eid),'history',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_payroll.audit x WHERE entity_id=eid AND action IN ('pay_profile_save','salary_save','salary_archive','nib_category_save')));
 END IF;
 IF op='prefill' THEN
  IF NOT payroll OR p-ARRAY['op','employee_id','period_start','period_end']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  eid:=(p->>'employee_id')::uuid; start_day:=(p->>'period_start')::date;end_day:=(p->>'period_end')::date;
  IF start_day IS NULL OR end_day IS NULL OR end_day<start_day OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO profile FROM custom_u_payroll.hr_pay_profiles WHERE employee_id=eid;
  SELECT * INTO review FROM custom_u_payroll.period_reviews WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
  salary:=custom_u_payroll.salary_for(eid,start_day,end_day);
  d:=jsonb_build_object('employee_name',custom_u_payroll.employee_name_158(eid),'pay_basis','salary','base_rate',salary->'monthly_salary','base_pay',salary->'monthly_salary','paid_hours',null,'overtime_hours',0,'overtime_rate',null,'review_reference','','commission_amount',0,'commissions','[]'::jsonb,'other_earnings','[]'::jsonb,'deductions','[]'::jsonb,'reimbursements','[]'::jsonb,'nib_basis','reviewed_amount','nib',jsonb_build_object('employee_percent',null,'employer_percent',null,'ceiling',null,'insurable_earnings',null,'category','','review_reference',''));
  d:=(d||coalesce(review.data,'{}'::jsonb))-ARRAY['staff_id','lieu_minutes'];
  nib_config:=custom_u_payroll.standard_nib_158(eid,start_day,end_day);
  IF nib_config IS NOT NULL THEN d:=d||jsonb_build_object('nib_basis','salary_commission','nib',nib_config);
  ELSE d:=d||jsonb_build_object('nib_basis','reviewed_amount','nib',jsonb_build_object('employee_percent',null,'employer_percent',null,'ceiling',null,'insurable_earnings',null,'category','','review_reference',''));END IF;
  RETURN jsonb_build_object('data',d,'salary',salary,'approved_lieu_minutes',custom_u_payroll.lieu_minutes_158(eid,start_day,end_day),'review',CASE WHEN review.employee_id IS NULL THEN null ELSE jsonb_build_object('approved_by',review.approved_by,'approved_at',review.approved_at,'version',review.version) END,'review_required',review.employee_id IS NULL,'nib_classification',custom_u_payroll.nib_category_158(eid,start_day));
 END IF;
 IF NOT payroll AND NOT (hr_manager AND op IN ('pay_profile_save','salary_save','salary_archive','nib_category_save')) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF op='preview' THEN
  IF p-ARRAY['op','data','employee_id','period_start','period_end']<>'{}' OR NOT (p ?& ARRAY['data','employee_id','period_start','period_end']) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  eid:=(p->>'employee_id')::uuid;start_day:=(p->>'period_start')::date;end_day:=(p->>'period_end')::date;
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  d:=CASE WHEN jsonb_typeof(p->'data')='object' THEN ((p->'data')-ARRAY['staff_id','lieu_minutes'])||jsonb_build_object('employee_name',custom_u_payroll.employee_name_158(eid)) ELSE p->'data' END;
  IF d->>'pay_basis'='salary' THEN
   salary:=custom_u_payroll.salary_for(eid,start_day,end_day);
   IF d->'base_pay' IS DISTINCT FROM salary->'monthly_salary' OR d->'base_rate' IS DISTINCT FROM salary->'monthly_salary' THEN RETURN jsonb_build_object('error','SALARY_SOURCE_CHANGED');END IF;
  END IF;
  d:=custom_u_payroll.resolve_nib_158(d,eid,start_day,end_day);
  IF d IS NULL THEN RETURN jsonb_build_object('error','NIB_REVIEW_REQUIRED');END IF;
  c:=custom_u_payroll.calculate_158(d,custom_u_payroll.lieu_minutes_158(eid,start_day,end_day));
  IF c ? 'error' OR NOT (d ? 'attendance') THEN RETURN c;END IF;
  SELECT coalesce(sum((line->>'days')::numeric),0) INTO paid_sick_days
  FROM custom_u_payroll.runs x CROSS JOIN LATERAL jsonb_array_elements(coalesce(x.data#>'{attendance,leave}','[]'::jsonb)) line
  WHERE x.employee_id=eid AND x.status IN ('approved','paid') AND x.period_start<>start_day
    AND extract(year from x.period_start)=extract(year from start_day) AND line->>'category'='paid_sick';
  paid_sick_days:=paid_sick_days+coalesce((SELECT sum((line->>'days')::numeric) FROM jsonb_array_elements(d#>'{attendance,leave}') line WHERE line->>'category'='paid_sick'),0);
  RETURN c||jsonb_build_object('paid_sick_days_recorded_in_year',paid_sick_days,'paid_sick_review',paid_sick_days>5);
 END IF;
 IF op IN ('pay_profile_save','salary_save','salary_archive','nib_category_save') AND NOT hr_manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF op IN ('access_save','void') AND NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 fields:=CASE op WHEN 'pay_profile_save' THEN ARRAY['employee_id','employee_name','version','reason'] WHEN 'salary_save' THEN ARRAY['id','employee_id','effective_from','effective_to','monthly_salary','reason'] WHEN 'salary_archive' THEN ARRAY['id','reason'] WHEN 'nib_category_save' THEN ARRAY['employee_id','effective_from','category','reason'] WHEN 'review_save' THEN ARRAY['employee_id','period_start','period_end','data'] WHEN 'access_save' THEN ARRAY['user_id','active'] WHEN 'opening_save' THEN ARRAY['employee_id','year','through_date','gross','employee_nib','net','reference'] WHEN 'save' THEN ARRAY['id','version','employee_id','period_start','period_end','data','replacement_of'] WHEN 'approve' THEN ARRAY['id','version'] WHEN 'reopen' THEN ARRAY['id','version','reason'] WHEN 'pay' THEN ARRAY['id','version','payment_date','amount','reference'] WHEN 'void' THEN ARRAY['id','version','reason','reconciliation_reference','correction_kind','confirm'] WHEN 'discard' THEN ARRAY['id','version','reason'] END;
 IF fields IS NULL THEN RETURN jsonb_build_object('error','INVALID_OPERATION');END IF;
 IF p-(fields||ARRAY['op','request_id'])<>'{}' OR NOT p ?& (fields||ARRAY['op','request_id']) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 rid:=(p->>'request_id')::uuid;
 IF rid IS NULL THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 SELECT * INTO receipt FROM custom_u_payroll.requests WHERE actor_id=u AND request_id=rid;
 IF FOUND THEN IF receipt.payload=p THEN IF op='pay' AND EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE id=(p->>'id')::uuid AND status='void') THEN RETURN jsonb_build_object('error','PAYMENT_WAS_VOIDED');END IF;RETURN receipt.result;ELSE RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;END IF;
 IF op='access_save' THEN
  eid:=(p->>'user_id')::uuid;
  IF jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean' OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.access x WHERE user_id=eid;
  INSERT INTO custom_u_payroll.access(user_id,active,changed_by) VALUES(eid,(p->>'active')::boolean,u) ON CONFLICT(user_id) DO UPDATE SET active=excluded.active,changed_by=u,changed_at=clock_timestamp();
  result:=jsonb_build_object('user_id',eid,'active',p->'active');ident:=eid;

 ELSIF op='pay_profile_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;reason:=p->>'reason';
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) OR jsonb_typeof(p->'employee_name') IS DISTINCT FROM 'string' OR length(btrim(p->>'employee_name')) NOT BETWEEN 1 AND 160 OR p->>'employee_name' ~ '[[:cntrl:]]' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(reason)>160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO profile FROM custom_u_payroll.hr_pay_profiles WHERE employee_id=eid;
  IF coalesce(profile.version,0) IS DISTINCT FROM (p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  old:=to_jsonb(profile);
  INSERT INTO custom_u_payroll.hr_pay_profiles(employee_id,staff_id,employee_name,changed_by) VALUES(eid,'',btrim(p->>'employee_name'),u)
  ON CONFLICT(employee_id) DO UPDATE SET employee_name=excluded.employee_name,version=hr_pay_profiles.version+1,changed_by=u,changed_at=clock_timestamp();
  SELECT to_jsonb(x)-'staff_id' INTO result FROM custom_u_payroll.hr_pay_profiles x WHERE employee_id=eid;
 ELSIF op='nib_category_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;reason:=p->>'reason';start_day:=(p->>'effective_from')::date;
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) OR coalesce(p->>'category','') NOT IN ('ordinary','review') OR start_day IS NULL OR start_day NOT BETWEEN '2020-01-01' AND '2100-12-31' OR extract(day from start_day)<>1 OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(reason)) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.nib_categories_158 x WHERE employee_id=eid AND effective_from=start_day;
  INSERT INTO custom_u_payroll.nib_categories_158(employee_id,effective_from,category,changed_by) VALUES(eid,start_day,p->>'category',u)
  ON CONFLICT(employee_id,effective_from) DO UPDATE SET category=excluded.category,changed_by=u,changed_at=clock_timestamp()
  RETURNING to_jsonb(nib_categories_158.*) INTO result;
 ELSIF op='salary_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;reason:=p->>'reason';
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) OR custom_u_payroll.amount(p->'monthly_salary') IS DISTINCT FROM true OR (p->>'monthly_salary')::numeric<=0 OR (p->>'monthly_salary')::numeric<>round((p->>'monthly_salary')::numeric,2) OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(reason)) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  INSERT INTO custom_u_payroll.salary_rates(id,employee_id,effective_from,effective_to,monthly_salary,reason,entered_by) VALUES((p->>'id')::uuid,eid,(p->>'effective_from')::date,(p->>'effective_to')::date,(p->>'monthly_salary')::numeric,reason,u) RETURNING to_jsonb(salary_rates.*) INTO result;
 ELSIF op='salary_archive' THEN
  SELECT * INTO rate FROM custom_u_payroll.salary_rates WHERE id=(p->>'id')::uuid;
  IF rate.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  reason:=p->>'reason';IF rate.archived_at IS NOT NULL OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(reason)) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','ARCHIVE_REASON_REQUIRED');END IF;
  ident:=rate.employee_id;old:=to_jsonb(rate);
  UPDATE custom_u_payroll.salary_rates SET archived_at=clock_timestamp(),archived_by=u,archive_reason=p->>'reason' WHERE id=rate.id RETURNING to_jsonb(salary_rates.*) INTO result;
 ELSIF op='review_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;start_day:=(p->>'period_start')::date;end_day:=(p->>'period_end')::date;
  d:=custom_u_payroll.resolve_nib_158(p->'data',eid,start_day,end_day);
  IF d IS NULL THEN RETURN jsonb_build_object('error','NIB_REVIEW_REQUIRED');END IF;
  c:=custom_u_payroll.calculate_158(d,custom_u_payroll.lieu_minutes_158(eid,start_day,end_day));IF c ? 'error' OR jsonb_array_length(c->'issues')>0 THEN RETURN jsonb_build_object('error','REVIEW_REQUIRED','issues',c->'issues');END IF;
  IF start_day IS NULL OR end_day IS NULL OR end_day<start_day OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  d:=d-ARRAY['employee_name','staff_id','pay_basis','base_rate','base_pay','commission_amount','commissions','other_earnings','deductions','reimbursements'];
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.period_reviews x WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
  INSERT INTO custom_u_payroll.period_reviews(employee_id,period_start,period_end,data,approved_by) VALUES(eid,start_day,end_day,d,u) ON CONFLICT(employee_id,period_start,period_end) DO UPDATE SET data=excluded.data,version=period_reviews.version+1,approved_by=u,approved_at=clock_timestamp();
  SELECT to_jsonb(x) INTO result FROM custom_u_payroll.period_reviews x WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
 ELSIF op='opening_save' THEN
  eid:=(p->>'employee_id')::uuid;year_no:=(p->>'year')::int;pay_day:=(p->>'through_date')::date;
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) OR year_no NOT BETWEEN 2020 AND 2100 OR pay_day NOT BETWEEN make_date(year_no,1,1)-1 AND make_date(year_no,12,31) OR (pay_day<make_date(year_no,1,1) AND (coalesce((p->>'gross')::numeric,0)<>0 OR coalesce((p->>'employee_nib')::numeric,0)<>0 OR coalesce((p->>'net')::numeric,0)<>0)) OR jsonb_typeof(p->'reference') IS DISTINCT FROM 'string' OR length(btrim(p->>'reference')) NOT BETWEEN 1 AND 160 OR custom_u_payroll.amount(p->'gross') IS DISTINCT FROM true OR custom_u_payroll.amount(p->'employee_nib') IS DISTINCT FROM true OR custom_u_payroll.amount(p->'net') IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=eid AND status IN ('paid','void') AND extract(year from payment_date)=year_no) THEN RETURN jsonb_build_object('error','OPENING_LOCKED');END IF;
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.openings x WHERE employee_id=eid AND year=year_no;
  INSERT INTO custom_u_payroll.openings(employee_id,year,through_date,gross,employee_nib,net,reference,verified_by)
  VALUES(eid,year_no,pay_day,(p->>'gross')::numeric,(p->>'employee_nib')::numeric,(p->>'net')::numeric,p->>'reference',u)
  ON CONFLICT(employee_id,year) DO UPDATE SET through_date=excluded.through_date,gross=excluded.gross,employee_nib=excluded.employee_nib,net=excluded.net,reference=excluded.reference,verified_by=u,verified_at=clock_timestamp();
  SELECT to_jsonb(x) INTO result FROM custom_u_payroll.openings x WHERE employee_id=eid AND year=year_no;ident:=eid;
 ELSE
  ident:=(p->>'id')::uuid;
  IF ident IS NULL OR jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR p->>'version'!~'^[0-9]{1,8}$' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO r FROM custom_u_payroll.runs WHERE id=ident FOR UPDATE;old:=CASE WHEN r.id IS NOT NULL THEN to_jsonb(r) ELSE NULL END;
  IF op='pay' AND r.status='paid' AND r.version=(p->>'version')::int+1 AND r.payment_date=(p->>'payment_date')::date AND r.actual_paid=(p->>'amount')::numeric AND r.payment_reference=p->>'reference' THEN RETURN jsonb_build_object('data',to_jsonb(r),'already_paid',true);END IF;
  IF coalesce(r.version,0)<>(p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF r.status IN ('void','cancelled') THEN RETURN jsonb_build_object('error','RECORD_CLOSED');END IF;
  IF r.status='paid' AND op<>'void' THEN RETURN jsonb_build_object('error','PAID_RECORD_LOCKED');END IF;
  IF op='save' THEN
   IF r.id IS NOT NULL AND r.status<>'draft' THEN RETURN jsonb_build_object('error','REOPEN_REQUIRED');END IF;
   eid:=(p->>'employee_id')::uuid;start_day:=(p->>'period_start')::date;end_day:=(p->>'period_end')::date;
   IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) OR start_day IS NULL OR end_day IS NULL OR end_day<start_day OR end_day-start_day>366 OR start_day<'2020-01-01' OR end_day>'2100-12-31' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
   IF r.id IS NOT NULL AND r.employee_id<>eid THEN RETURN jsonb_build_object('error','EMPLOYEE_LOCKED');END IF;
   IF EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=eid AND id<>ident AND status NOT IN ('void','cancelled') AND period_start<=end_day AND period_end>=start_day) THEN RETURN jsonb_build_object('error','OVERLAPPING_PAY_PERIOD');END IF;
   IF r.id IS NOT NULL AND r.replacement_of IS DISTINCT FROM (p->>'replacement_of')::uuid THEN RETURN jsonb_build_object('error','REPLACEMENT_LINK_LOCKED');END IF;
   IF p->'replacement_of'<>'null'::jsonb THEN
    SELECT * INTO original FROM custom_u_payroll.runs WHERE id=(p->>'replacement_of')::uuid;
    IF original.id IS NULL OR original.status<>'void' OR original.employee_id<>eid OR original.period_start<>start_day OR original.period_end<>end_day THEN RETURN jsonb_build_object('error','VOIDED_ORIGINAL_REQUIRED');END IF;
   END IF;
   d:=CASE WHEN jsonb_typeof(p->'data')='object' THEN ((p->'data')-ARRAY['staff_id','lieu_minutes'])||jsonb_build_object('employee_name',custom_u_payroll.employee_name_158(eid)) ELSE p->'data' END;salary:=custom_u_payroll.salary_for(eid,start_day,end_day);
   IF d->>'pay_basis'='salary' THEN
    IF d->'base_pay' IS DISTINCT FROM salary->'monthly_salary' OR d->'base_rate' IS DISTINCT FROM salary->'monthly_salary' THEN RETURN jsonb_build_object('error','SALARY_SOURCE_CHANGED');END IF;
   END IF;
   d:=custom_u_payroll.resolve_nib_158(d,eid,start_day,end_day);
   IF d IS NULL THEN RETURN jsonb_build_object('error','NIB_REVIEW_REQUIRED');END IF;
   c:=custom_u_payroll.calculate_158(d,custom_u_payroll.lieu_minutes_158(eid,start_day,end_day));IF c ? 'error' THEN RETURN c;END IF;
   IF d->>'pay_basis'='salary' AND salary->'valid' IS DISTINCT FROM 'true'::jsonb THEN c:=jsonb_set(c,'{issues}',c->'issues'||jsonb_build_array(salary->>'reason'));END IF;
   IF d->'manual_lieu_minutes' IS DISTINCT FROM r.data->'manual_lieu_minutes' THEN
    reason:=CASE WHEN d ? 'manual_lieu_minutes'
      THEN 'Payroll entered '||(d->>'manual_lieu_minutes')||' approved time-in-lieu minutes for this period (replaces automatic HR credit).'
      ELSE 'Payroll restored automatic HR time in lieu.' END;
   END IF;
   commission_changed:=r.id IS NULL OR r.data->'commission_amount' IS DISTINCT FROM d->'commission_amount';
   INSERT INTO custom_u_payroll.runs(id,employee_id,period_start,period_end,data,calculation,created_by,replacement_of) VALUES(ident,eid,start_day,end_day,d,c,u,(p->>'replacement_of')::uuid)
   ON CONFLICT(id) DO UPDATE SET period_start=excluded.period_start,period_end=excluded.period_end,data=excluded.data,calculation=excluded.calculation,version=r.version+1,updated_at=clock_timestamp();
   UPDATE custom_u_payroll.runs SET salary_snapshot=CASE WHEN d->>'pay_basis'='salary' THEN salary ELSE NULL END,commission_entered_by=CASE WHEN commission_changed THEN u ELSE commission_entered_by END,commission_entered_at=CASE WHEN commission_changed THEN clock_timestamp() ELSE commission_entered_at END WHERE id=ident;
  ELSIF r.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');
  ELSIF op='void' THEN
   IF r.status<>'paid' OR p->'confirm' IS DISTINCT FROM 'true'::jsonb OR coalesce(p->>'correction_kind','') NOT IN ('recording_error','payment_reversed') OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(p->>'reason')) NOT BETWEEN 1 AND 500 OR jsonb_typeof(p->'reconciliation_reference') IS DISTINCT FROM 'string' OR length(btrim(p->>'reconciliation_reference')) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','VOID_RECONCILIATION_REQUIRED');END IF;
   IF EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=r.employee_id AND status='paid' AND paid_at>r.paid_at) OR EXISTS(SELECT 1 FROM custom_u_payroll.openings WHERE employee_id=r.employee_id AND through_date>=r.payment_date) THEN RETURN jsonb_build_object('error','LATER_PAYROLL_REVIEW_REQUIRED');END IF;
   reason:=p->>'reason';
   UPDATE custom_u_payroll.runs SET status='void',voided_by=u,voided_at=clock_timestamp(),correction_kind=p->>'correction_kind',correction_reason=reason,reconciliation_reference=p->>'reconciliation_reference',version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='discard' THEN
   IF r.status<>'draft' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(p->>'reason')>500 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
   reason:=p->>'reason';UPDATE custom_u_payroll.runs SET status='cancelled',version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='approve' THEN
   IF r.data->>'pay_basis'='salary' THEN
    salary:=custom_u_payroll.salary_for(r.employee_id,r.period_start,r.period_end);
    IF salary->'valid' IS DISTINCT FROM 'true'::jsonb OR salary IS DISTINCT FROM r.salary_snapshot THEN RETURN jsonb_build_object('error','SALARY_REVIEW_REQUIRED');END IF;
    IF custom_u_payroll.resolve_nib_158(r.data,r.employee_id,r.period_start,r.period_end) IS DISTINCT FROM r.data THEN RETURN jsonb_build_object('error','NIB_REVIEW_REQUIRED');END IF;
   END IF;
   IF r.status<>'draft' THEN RETURN jsonb_build_object('error','DRAFT_REQUIRED');END IF;
   c:=custom_u_payroll.calculate_158(r.data,custom_u_payroll.lieu_minutes_158(r.employee_id,r.period_start,r.period_end));
   IF c ? 'error' OR jsonb_array_length(c->'issues')>0 THEN RETURN jsonb_build_object('error','REVIEW_REQUIRED','issues',c->'issues');END IF;
   UPDATE custom_u_payroll.runs SET status='approved',calculation=c,approved_by=u,approved_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='reopen' THEN
   IF r.status<>'approved' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(p->>'reason')>500 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
   reason:=p->>'reason';UPDATE custom_u_payroll.runs SET status='draft',approved_by=NULL,approved_at=NULL,version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='pay' THEN
   IF r.data->>'pay_basis'='salary' THEN
    salary:=custom_u_payroll.salary_for(r.employee_id,r.period_start,r.period_end);
    IF salary->'valid' IS DISTINCT FROM 'true'::jsonb OR salary IS DISTINCT FROM r.salary_snapshot THEN RETURN jsonb_build_object('error','SALARY_REVIEW_REQUIRED');END IF;
    IF custom_u_payroll.resolve_nib_158(r.data,r.employee_id,r.period_start,r.period_end) IS DISTINCT FROM r.data THEN RETURN jsonb_build_object('error','NIB_REVIEW_REQUIRED');END IF;
   END IF;
   IF r.status<>'approved' THEN RETURN jsonb_build_object('error','APPROVAL_REQUIRED');END IF;
   c:=custom_u_payroll.calculate_158(r.data,custom_u_payroll.lieu_minutes_158(r.employee_id,r.period_start,r.period_end));
   IF c ? 'error' OR jsonb_array_length(c->'issues')>0
    OR (c->>'total_paid')::numeric IS DISTINCT FROM (r.calculation->>'total_paid')::numeric
    OR (c->>'base_paid_hours')::numeric IS DISTINCT FROM coalesce((r.calculation->>'base_paid_hours')::numeric,(r.data->>'paid_hours')::numeric)
    OR COALESCE((c#>>'{time_coverage,lieu_hours}')::numeric,0)<>COALESCE((r.calculation#>>'{time_coverage,lieu_hours}')::numeric,0)
    OR COALESCE((c#>>'{time_coverage,unpaid_adjustment}')::numeric,0)<>COALESCE((r.calculation#>>'{time_coverage,unpaid_adjustment}')::numeric,0)
   THEN RETURN jsonb_build_object('error','ATTENDANCE_REVIEW_REQUIRED','issues',c->'issues');END IF;
   pay_day:=(p->>'payment_date')::date;year_no:=extract(year from pay_day);
   IF pay_day IS NULL OR pay_day>(clock_timestamp() AT TIME ZONE 'America/Nassau')::date OR custom_u_payroll.amount(p->'amount') IS DISTINCT FROM true OR round((p->>'amount')::numeric,2)<>(r.calculation->>'total_paid')::numeric OR (p->>'amount')::numeric<>round((p->>'amount')::numeric,2) OR jsonb_typeof(p->'reference') IS DISTINCT FROM 'string' OR length(btrim(p->>'reference')) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','PAYMENT_DETAILS_MISMATCH');END IF;
   SELECT * INTO opening FROM custom_u_payroll.openings WHERE employee_id=r.employee_id AND year=year_no;
   IF opening.employee_id IS NULL OR pay_day<=opening.through_date THEN RETURN jsonb_build_object('error','VERIFIED_YTD_REQUIRED');END IF;
   IF EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=r.employee_id AND status='paid' AND payment_date>pay_day) THEN RETURN jsonb_build_object('error','BACKDATED_PAYMENT_REVIEW_REQUIRED');END IF;
   SELECT jsonb_build_object('gross',opening.gross+coalesce(sum((calculation->>'gross')::numeric),0)+(r.calculation->>'gross')::numeric,
    'employee_nib',opening.employee_nib+coalesce(sum((calculation->>'employee_nib')::numeric),0)+(r.calculation->>'employee_nib')::numeric,
    'net',opening.net+coalesce(sum((calculation->>'net')::numeric),0)+(r.calculation->>'net')::numeric) INTO ytd
   FROM custom_u_payroll.runs WHERE employee_id=r.employee_id AND status='paid' AND extract(year from payment_date)=year_no;
   number:='CU-PS-'||year_no||'-'||lpad(nextval('custom_u_payroll.payslip_sequence')::text,6,'0');
   -- Explicit allowlist: references, commission costs and internal notes never reach the employee PDF.
   c:=jsonb_build_object('edition','payroll-158','employer','Custom U','slogan','Create Your Vision','employee_name',r.data->>'employee_name','period_start',r.period_start,'period_end',r.period_end,'payment_date',pay_day,'payslip_number',number,
    'pay_basis',r.data->>'pay_basis','paid_hours',coalesce(nullif(r.calculation->'base_paid_hours','null'::jsonb),r.data->'paid_hours'),'base_rate',r.data->'base_rate','overtime_hours',r.data->'overtime_hours','overtime_rate',r.data->'overtime_rate',
    'earnings',r.calculation->'earnings','deductions',r.calculation->'deductions','reimbursements',r.calculation->'reimbursements','gross',r.calculation->'gross','net',r.calculation->'net','employee_nib',r.calculation->'employee_nib','employer_nib',r.calculation->'employer_nib','total_deductions',r.calculation->'total_deductions','reimbursement',r.calculation->'reimbursement','actual_paid',(p->>'amount')::numeric,'ytd',ytd);
   IF r.data ? 'attendance' THEN c:=c||jsonb_build_object('attendance',r.data->'attendance');END IF;
   IF (r.calculation#>>'{time_coverage,lieu_hours}')::numeric>0 THEN
    c:=c||jsonb_build_object('lieu_hours',r.calculation#>'{time_coverage,lieu_hours}','worked_plus_lieu',r.calculation#>'{time_coverage,worked_plus_lieu}');
   END IF;
   UPDATE custom_u_payroll.runs SET status='paid',paid_by=u,paid_at=clock_timestamp(),payment_date=pay_day,payment_reference=p->>'reference',actual_paid=(p->>'amount')::numeric,payslip_number=number,statement=c,delivery_status='available',version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  END IF;
  SELECT to_jsonb(x) INTO result FROM custom_u_payroll.runs x WHERE id=ident;
 END IF;
 INSERT INTO custom_u_payroll.audit(entity_id,actor_id,action,reason,before_record,after_record) VALUES(ident,u,op,coalesce(reason,''),old,result);
 result:=jsonb_build_object('data',result);
 INSERT INTO custom_u_payroll.requests VALUES(u,rid,p,result);
 RETURN result;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range OR not_null_violation OR check_violation THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');
 WHEN unique_violation THEN RETURN jsonb_build_object('error','DUPLICATE_PAYROLL_RECORD');
END $$;
REVOKE ALL ON FUNCTION custom_u_payroll.employee_name_158(uuid),custom_u_payroll.standard_nib_158(uuid,date,date),custom_u_payroll.nib_category_158(uuid,date),custom_u_payroll.resolve_nib_158(jsonb,uuid,date,date),custom_u_payroll.lieu_minutes_158(uuid,date,date),custom_u_payroll.calculate_158(jsonb,integer),custom_u_payroll.rpc_158(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_payroll.rpc_158(jsonb) TO authenticated;
CREATE FUNCTION public.custom_u_payroll_158(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_payroll.rpc_158(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_payroll_158(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.custom_u_payroll_158(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
