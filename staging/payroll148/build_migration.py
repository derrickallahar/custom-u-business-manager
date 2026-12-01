"""Build the additive 148 migration from the reviewed 147 lifecycle implementation."""
from pathlib import Path
root=Path(__file__).resolve().parents[2]
base=(root/'supabase/migrations/20261201023038_payroll_release_147.sql').read_text()
calc=base[base.index('CREATE FUNCTION custom_u_payroll.calculate'):base.index('CREATE FUNCTION custom_u_payroll.rpc')]
calc=calc.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION',1)
calc=calc.replace("OR d-ARRAY['employee_name'","OR d-ARRAY['commission_amount','nib_basis','employee_name'",1)
calc=calc.replace("gross:=base+ot;", """gross:=base+ot;
 IF d ? 'commission_amount' THEN
  IF custom_u_payroll.amount(d->'commission_amount') IS DISTINCT FROM true OR (d->>'commission_amount')::numeric<>round((d->>'commission_amount')::numeric,2) OR jsonb_array_length(d->'commissions')<>0 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA'); END IF;
  commission:=(d->>'commission_amount')::numeric;
 END IF;
 IF d ? 'nib_basis' AND coalesce(d->>'nib_basis','') NOT IN ('all_gross','reviewed_amount') THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;""")
calc=calc.replace("IF jsonb_array_length(commissions)>0 THEN", "IF d ? 'commission_amount' OR jsonb_array_length(commissions)>0 THEN")
calc=calc.replace("IF n->field='null'::jsonb THEN", "IF field='insurable_earnings' AND d->>'nib_basis'='all_gross' THEN CONTINUE; END IF;\n  IF n->field='null'::jsonb THEN")
calc=calc.replace("eligible:=coalesce((n->>'insurable_earnings')::numeric,0);", "eligible:=CASE WHEN d->>'nib_basis'='all_gross' THEN gross ELSE coalesce((n->>'insurable_earnings')::numeric,0) END;")
calc=calc.replace("'base',base,'overtime'", "'insurable_earnings',eligible,'base',base,'overtime'")
rpc=base[base.index('CREATE FUNCTION custom_u_payroll.rpc'):base.index('REVOKE ALL ON ALL FUNCTIONS')]
rpc=rpc.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION',1)
rpc=rpc.replace('DECLARE u uuid:=auth.uid();', "DECLARE hr_manager boolean; d jsonb; salary jsonb; profile custom_u_payroll.hr_pay_profiles; rate custom_u_payroll.salary_rates; review custom_u_payroll.period_reviews; commission_changed boolean; u uuid:=auth.uid();")
needle="payroll:=admin OR EXISTS(SELECT 1 FROM custom_u_payroll.access WHERE user_id=u AND active);"
rpc=rpc.replace(needle,needle+"\n PERFORM 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u FOR SHARE;\n hr_manager:=admin OR EXISTS(SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='manager' AND employee_id=u AND data->'active'='true'::jsonb);")
rpc=rpc.replace("'format','custom-u-payroll-147'","'format','custom-u-payroll-148','profiles',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.hr_pay_profiles x),'salary_rates',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.salary_rates x),'period_reviews',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.period_reviews x)")
rpc=rpc.replace("'admin',admin,'payroll',payroll", "'admin',admin,'payroll',payroll,'manage_profiles',hr_manager")
rpc=rpc.replace("'people',CASE WHEN payroll THEN", "'people',CASE WHEN payroll OR hr_manager THEN")
read_ops=r"""
 IF op='pay_profile' THEN
  IF NOT (hr_manager OR payroll) OR p-ARRAY['op','employee_id']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  eid:=(p->>'employee_id')::uuid;
  RETURN jsonb_build_object('profile',(SELECT to_jsonb(x) FROM custom_u_payroll.hr_pay_profiles x WHERE employee_id=eid),'rates',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY effective_from DESC),'[]') FROM custom_u_payroll.salary_rates x WHERE employee_id=eid),'history',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_payroll.audit x WHERE entity_id=eid AND action IN ('pay_profile_save','salary_save','salary_archive')));
 END IF;
 IF op='prefill' THEN
  IF NOT payroll OR p-ARRAY['op','employee_id','period_start','period_end']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  eid:=(p->>'employee_id')::uuid; start_day:=(p->>'period_start')::date;end_day:=(p->>'period_end')::date;
  IF start_day IS NULL OR end_day IS NULL OR end_day<start_day OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO profile FROM custom_u_payroll.hr_pay_profiles WHERE employee_id=eid;
  SELECT * INTO review FROM custom_u_payroll.period_reviews WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
  salary:=custom_u_payroll.salary_for(eid,start_day,end_day);
  d:=jsonb_build_object('employee_name',coalesce((SELECT data->>'full_name' FROM custom_u_production.team_records_116 WHERE employee_id=eid AND kind='profile'),''),'staff_id',coalesce(profile.staff_id,''),'pay_basis','salary','base_rate',salary->'monthly_salary','base_pay',salary->'monthly_salary','paid_hours',null,'overtime_hours',null,'overtime_rate',null,'review_reference','','commission_amount',0,'commissions','[]'::jsonb,'other_earnings','[]'::jsonb,'deductions','[]'::jsonb,'reimbursements','[]'::jsonb,'nib_basis','reviewed_amount','nib',jsonb_build_object('employee_percent',null,'employer_percent',null,'ceiling',null,'insurable_earnings',null,'category','','review_reference',''));
  d:=d||coalesce(review.data,'{}'::jsonb);
  RETURN jsonb_build_object('data',d,'salary',salary,'review',CASE WHEN review.employee_id IS NULL THEN null ELSE jsonb_build_object('approved_by',review.approved_by,'approved_at',review.approved_at,'version',review.version) END,'review_required',review.employee_id IS NULL);
 END IF;
"""
rpc=rpc.replace(" IF NOT payroll THEN RETURN", read_ops+" IF NOT payroll AND NOT (hr_manager AND op IN ('pay_profile_save','salary_save','salary_archive')) THEN RETURN",1)
rpc=rpc.replace(" IF op IN ('access_save','void')", " IF op IN ('pay_profile_save','salary_save','salary_archive') AND NOT hr_manager THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;\n IF op IN ('access_save','void')",1)
rpc=rpc.replace("fields:=CASE op", "fields:=CASE op WHEN 'pay_profile_save' THEN ARRAY['employee_id','staff_id','version','reason'] WHEN 'salary_save' THEN ARRAY['id','employee_id','effective_from','effective_to','monthly_salary','reason'] WHEN 'salary_archive' THEN ARRAY['id','reason'] WHEN 'review_save' THEN ARRAY['employee_id','period_start','period_end','data']")
new_ops=r"""
 ELSIF op='pay_profile_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;reason:=p->>'reason';
  IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) OR jsonb_typeof(p->'staff_id') IS DISTINCT FROM 'string' OR length(btrim(p->>'staff_id')) NOT BETWEEN 1 AND 40 OR length(btrim(reason)) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO profile FROM custom_u_payroll.hr_pay_profiles WHERE employee_id=eid;
  IF coalesce(profile.version,0) IS DISTINCT FROM (p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  old:=to_jsonb(profile);
  INSERT INTO custom_u_payroll.hr_pay_profiles(employee_id,staff_id,changed_by) VALUES(eid,p->>'staff_id',u) ON CONFLICT(employee_id) DO UPDATE SET staff_id=excluded.staff_id,version=hr_pay_profiles.version+1,changed_by=u,changed_at=clock_timestamp();
  SELECT to_jsonb(x) INTO result FROM custom_u_payroll.hr_pay_profiles x WHERE employee_id=eid;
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
  c:=custom_u_payroll.calculate(p->'data');IF c ? 'error' OR jsonb_array_length(c->'issues')>0 THEN RETURN jsonb_build_object('error','REVIEW_REQUIRED','issues',c->'issues');END IF;
  IF start_day IS NULL OR end_day IS NULL OR end_day<start_day OR NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid AND active) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  d:=(p->'data')-ARRAY['employee_name','staff_id','pay_basis','base_rate','base_pay','commission_amount','commissions','other_earnings','deductions','reimbursements'];
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.period_reviews x WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
  INSERT INTO custom_u_payroll.period_reviews(employee_id,period_start,period_end,data,approved_by) VALUES(eid,start_day,end_day,d,u) ON CONFLICT(employee_id,period_start,period_end) DO UPDATE SET data=excluded.data,version=period_reviews.version+1,approved_by=u,approved_at=clock_timestamp();
  SELECT to_jsonb(x) INTO result FROM custom_u_payroll.period_reviews x WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
"""
rpc=rpc.replace(" ELSIF op='opening_save' THEN",new_ops+" ELSIF op='opening_save' THEN",1)
# Duplicate requests with different request IDs can return the same issued record,
# but only when all bank-recording details and the pre-payment version agree.
before="  IF coalesce(r.version,0)<>(p->>'version')::int THEN"
rpc=rpc.replace(before,"""  IF op='pay' AND r.status='paid' AND r.version=(p->>'version')::int+1 AND r.payment_date=(p->>'payment_date')::date AND r.actual_paid=(p->>'amount')::numeric AND r.payment_reference=p->>'reference' THEN RETURN jsonb_build_object('data',to_jsonb(r),'already_paid',true);END IF;
"""+before)
old="   c:=custom_u_payroll.calculate(p->'data');IF c ? 'error' THEN RETURN c;END IF;"
new="""   d:=p->'data';salary:=custom_u_payroll.salary_for(eid,start_day,end_day);
   IF d->>'pay_basis'='salary' THEN
    IF d->'base_pay' IS DISTINCT FROM salary->'monthly_salary' OR d->'base_rate' IS DISTINCT FROM salary->'monthly_salary' THEN RETURN jsonb_build_object('error','SALARY_SOURCE_CHANGED');END IF;
   END IF;
   c:=custom_u_payroll.calculate(d);IF c ? 'error' THEN RETURN c;END IF;
   IF d->>'pay_basis'='salary' AND salary->'valid' IS DISTINCT FROM 'true'::jsonb THEN c:=jsonb_set(c,'{issues}',c->'issues'||jsonb_build_array(salary->>'reason'));END IF;
   commission_changed:=r.id IS NULL OR r.data->'commission_amount' IS DISTINCT FROM d->'commission_amount';"""
assert old in rpc;rpc=rpc.replace(old,new)
needle="version=r.version+1,updated_at=clock_timestamp();\n  ELSIF r.id IS NULL"
rpc=rpc.replace(needle,"""version=r.version+1,updated_at=clock_timestamp();
   UPDATE custom_u_payroll.runs SET salary_snapshot=CASE WHEN d->>'pay_basis'='salary' THEN salary ELSE NULL END,commission_entered_by=CASE WHEN commission_changed THEN u ELSE commission_entered_by END,commission_entered_at=CASE WHEN commission_changed THEN clock_timestamp() ELSE commission_entered_at END WHERE id=ident;
  ELSIF r.id IS NULL""")
for op in ['approve','pay']:
 needle="  ELSIF op='"+op+"' THEN\n"
 rpc=rpc.replace(needle,needle+"""   IF r.data->>'pay_basis'='salary' THEN
    salary:=custom_u_payroll.salary_for(r.employee_id,r.period_start,r.period_end);
    IF salary->'valid' IS DISTINCT FROM 'true'::jsonb OR salary IS DISTINCT FROM r.salary_snapshot THEN RETURN jsonb_build_object('error','SALARY_REVIEW_REQUIRED');END IF;
   END IF;
""")
rpc=rpc.replace("'edition','payroll-147'","'edition','payroll-148'")
ddl=r"""-- STAGING ONLY: no production deployment authorized for release 148.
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
"""
tail="""CREATE FUNCTION public.custom_u_payroll_148(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_payroll.rpc(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_payroll_148(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.custom_u_payroll_148(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
"""
out=root/'staging/payroll148/migrations/20261201050814_payroll_salary_commission_148.sql'
out.write_text(ddl+calc+rpc+tail)
print(out.name)
