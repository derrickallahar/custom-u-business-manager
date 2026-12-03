-- Former employees can be paid without an Auth account. Existing payroll and account IDs stay intact.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(147,147);
CREATE TABLE custom_u_payroll.employees_163 (
 id uuid PRIMARY KEY,
 account_id uuid UNIQUE REFERENCES auth.users(id),
 former_name text,
 ended_on date,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((account_id IS NOT NULL AND account_id=id AND former_name IS NULL AND ended_on IS NULL AND created_by IS NULL)
    OR (account_id IS NULL AND former_name IS NOT NULL AND length(btrim(former_name)) BETWEEN 1 AND 160
        AND former_name !~ '[[:cntrl:]]' AND created_by IS NOT NULL)),
 CHECK(ended_on IS NULL OR ended_on BETWEEN '1900-01-01' AND '2100-12-31')
);
ALTER TABLE custom_u_payroll.employees_163 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_payroll.employees_163 FROM PUBLIC,anon,authenticated;

-- Preserve every existing payroll subject, including disabled accounts. Do not create Auth or staff accounts.
INSERT INTO custom_u_payroll.employees_163(id,account_id)
SELECT id,id FROM (
 SELECT employee_id AS id FROM custom_u_payroll.runs
 UNION SELECT employee_id FROM custom_u_payroll.openings
 UNION SELECT employee_id FROM custom_u_payroll.hr_pay_profiles
 UNION SELECT employee_id FROM custom_u_payroll.nib_categories_158
 UNION SELECT employee_id FROM custom_u_payroll.salary_rates
 UNION SELECT employee_id FROM custom_u_payroll.period_reviews
) AS existing_payroll;

-- Existing payroll endpoints can continue to write for staff accounts. Unknown UUIDs still fail the FK.
CREATE FUNCTION custom_u_payroll.register_staff_subject_163() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM custom_u_payroll.employees_163 WHERE id=NEW.employee_id) THEN
  INSERT INTO custom_u_payroll.employees_163(id,account_id)
  SELECT user_id,user_id FROM custom_u_production.staff_members WHERE user_id=NEW.employee_id
  ON CONFLICT(id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION custom_u_payroll.register_staff_subject_163() FROM PUBLIC,anon,authenticated;

ALTER TABLE custom_u_payroll.runs
 DROP CONSTRAINT runs_employee_id_fkey,
 ADD CONSTRAINT runs_employee_id_fkey FOREIGN KEY(employee_id) REFERENCES custom_u_payroll.employees_163(id);
CREATE TRIGGER register_staff_subject_163 BEFORE INSERT ON custom_u_payroll.runs
 FOR EACH ROW EXECUTE FUNCTION custom_u_payroll.register_staff_subject_163();
ALTER TABLE custom_u_payroll.openings
 DROP CONSTRAINT openings_employee_id_fkey,
 ADD CONSTRAINT openings_employee_id_fkey FOREIGN KEY(employee_id) REFERENCES custom_u_payroll.employees_163(id);
CREATE TRIGGER register_staff_subject_163 BEFORE INSERT ON custom_u_payroll.openings
 FOR EACH ROW EXECUTE FUNCTION custom_u_payroll.register_staff_subject_163();
ALTER TABLE custom_u_payroll.hr_pay_profiles
 DROP CONSTRAINT hr_pay_profiles_employee_id_fkey,
 ADD CONSTRAINT hr_pay_profiles_employee_id_fkey FOREIGN KEY(employee_id) REFERENCES custom_u_payroll.employees_163(id);
CREATE TRIGGER register_staff_subject_163 BEFORE INSERT ON custom_u_payroll.hr_pay_profiles
 FOR EACH ROW EXECUTE FUNCTION custom_u_payroll.register_staff_subject_163();
ALTER TABLE custom_u_payroll.nib_categories_158
 DROP CONSTRAINT nib_categories_158_employee_id_fkey,
 ADD CONSTRAINT nib_categories_158_employee_id_fkey FOREIGN KEY(employee_id) REFERENCES custom_u_payroll.employees_163(id);
CREATE TRIGGER register_staff_subject_163 BEFORE INSERT ON custom_u_payroll.nib_categories_158
 FOR EACH ROW EXECUTE FUNCTION custom_u_payroll.register_staff_subject_163();
ALTER TABLE custom_u_payroll.salary_rates
 DROP CONSTRAINT salary_rates_employee_id_fkey,
 ADD CONSTRAINT salary_rates_employee_id_fkey FOREIGN KEY(employee_id) REFERENCES custom_u_payroll.employees_163(id);
CREATE TRIGGER register_staff_subject_163 BEFORE INSERT ON custom_u_payroll.salary_rates
 FOR EACH ROW EXECUTE FUNCTION custom_u_payroll.register_staff_subject_163();
ALTER TABLE custom_u_payroll.period_reviews
 DROP CONSTRAINT period_reviews_employee_id_fkey,
 ADD CONSTRAINT period_reviews_employee_id_fkey FOREIGN KEY(employee_id) REFERENCES custom_u_payroll.employees_163(id);
CREATE TRIGGER register_staff_subject_163 BEFORE INSERT ON custom_u_payroll.period_reviews
 FOR EACH ROW EXECUTE FUNCTION custom_u_payroll.register_staff_subject_163();

CREATE OR REPLACE FUNCTION custom_u_payroll.employee_name_158(eid uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
  (SELECT nullif(btrim(employee_name),'') FROM custom_u_payroll.hr_pay_profiles WHERE employee_id=eid),
  (SELECT nullif(left(btrim(data->>'full_name'),160),'') FROM custom_u_production.team_records_116 WHERE employee_id=eid AND kind='profile' LIMIT 1),
  (SELECT former_name FROM custom_u_payroll.employees_163 WHERE id=eid),'')
$$;

CREATE FUNCTION custom_u_payroll.employee_exists_163(eid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=eid)
     OR EXISTS(SELECT 1 FROM custom_u_payroll.employees_163 WHERE id=eid)
$$;

-- Match the Team directory's existing definition of an enabled account. This is a roster, not a grant.
CREATE FUNCTION custom_u_payroll.people_163() RETURNS TABLE(id uuid,name text,email text,employee_status text,ended_on date)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.user_id,coalesce(nullif(custom_u_payroll.employee_name_158(m.user_id),''),a.email,m.user_id::text),a.email,
  CASE WHEN m.active AND (m.role='admin' OR coalesce(sa.active,false)) THEN 'staff' ELSE 'inactive_account' END,NULL::date
 FROM custom_u_production.staff_members m JOIN auth.users a ON a.id=m.user_id
 LEFT JOIN custom_u_production.staff_access_102 sa ON sa.user_id=m.user_id
 UNION ALL
 SELECT x.id,coalesce(nullif(custom_u_payroll.employee_name_158(x.id),''),a.email,x.id::text),a.email,
  CASE WHEN x.account_id IS NULL THEN 'former' ELSE 'inactive_account' END,x.ended_on
 FROM custom_u_payroll.employees_163 x LEFT JOIN auth.users a ON a.id=x.account_id
 WHERE NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members m WHERE m.user_id=x.id)
$$;

CREATE FUNCTION custom_u_payroll.former_period_allowed_163(eid uuid,start_day date) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT 1 FROM custom_u_payroll.employees_163 WHERE id=eid AND account_id IS NULL
  AND start_day>coalesce(ended_on,(created_at AT TIME ZONE 'America/Nassau')::date))
$$;
REVOKE ALL ON FUNCTION custom_u_payroll.employee_exists_163(uuid),custom_u_payroll.people_163(),custom_u_payroll.former_period_allowed_163(uuid,date) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_payroll.rpc_158(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE hr_manager boolean; d jsonb; paid_sick_days numeric; nib_config jsonb; salary jsonb; profile custom_u_payroll.hr_pay_profiles; rate custom_u_payroll.salary_rates; review custom_u_payroll.period_reviews; commission_changed boolean; u uuid:=auth.uid(); me jsonb; admin boolean; payroll boolean; op text:=p->>'op'; ident uuid; eid uuid; rid uuid;
 r custom_u_payroll.runs; original custom_u_payroll.runs; proof text; device text; opening custom_u_payroll.openings; receipt custom_u_payroll.requests;
 c jsonb; result jsonb; old jsonb; fields text[]; start_day date; end_day date; pay_day date; year_no int; reason text; ytd jsonb; number text; hist_basis text; verified_opening_use jsonb; f text;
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
  RETURN jsonb_build_object('format','custom-u-payroll-158','employees',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.employees_163 x),'nib_schedule',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.nib_schedule_158 x),'nib_categories',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.nib_categories_158 x),'profiles',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.hr_pay_profiles x),'salary_rates',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.salary_rates x),'period_reviews',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.period_reviews x),'access',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.access x),'openings',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.openings x),'runs',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.runs x),'audit',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_payroll.audit x),'requests',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.requests x));
 END IF;
 IF op='former_list' THEN
  IF NOT admin OR p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('people',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name,x.id),'[]')
    FROM custom_u_payroll.people_163() x WHERE x.employee_status<>'staff'));
 END IF;
 IF op='home' THEN
  IF p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  RETURN jsonb_build_object('user_id',u,'admin',admin,'payroll',payroll,'manage_profiles',hr_manager,
   'people',CASE WHEN payroll OR hr_manager THEN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.employee_status<>'staff',x.name,x.id),'[]') FROM custom_u_payroll.people_163() x) ELSE '[]'::jsonb END,
   'grants',CASE WHEN admin THEN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.access x) ELSE '[]'::jsonb END,
   'openings',CASE WHEN payroll THEN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.openings x) ELSE '[]'::jsonb END,
   'runs',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'employee_id',x.employee_id,'employee_name',x.data->>'employee_name','period_start',x.period_start,'period_end',x.period_end,'status',x.status,'version',x.version,'total_paid',x.calculation->'total_paid','payment_date',x.payment_date,'payslip_number',x.payslip_number,'delivery_status',x.delivery_status,'history_basis',x.history_basis) ORDER BY x.period_start DESC,x.created_at DESC),'[]') FROM custom_u_payroll.runs x WHERE payroll OR (x.employee_id=u AND x.status IN ('paid','void') AND EXISTS(SELECT 1 FROM custom_u_payroll.employees_163 es WHERE es.id=x.employee_id AND es.account_id=u))));
 END IF;
 IF op IN ('run','statement','pdf_opened','pdf_failed') THEN
  IF p-ARRAY['op','id']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO r FROM custom_u_payroll.runs WHERE id=(p->>'id')::uuid FOR UPDATE;
  IF r.id IS NULL OR (NOT payroll AND (r.employee_id<>u OR r.status NOT IN ('paid','void') OR NOT EXISTS(SELECT 1 FROM custom_u_payroll.employees_163 es WHERE es.id=r.employee_id AND es.account_id=u))) OR (op='run' AND NOT payroll) THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  IF op='run' THEN RETURN jsonb_build_object('run',to_jsonb(r),'later_entry_affects_ytd',(
   r.status='paid' AND r.history_basis IS NULL AND EXISTS(SELECT 1 FROM custom_u_payroll.runs h
    WHERE h.employee_id=r.employee_id AND h.status='paid' AND h.history_basis='add_to_ytd'
    AND h.payment_date<=r.payment_date AND extract(year from h.payment_date)=extract(year from r.payment_date)
    AND h.paid_at>r.paid_at)
  ),'history',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM custom_u_payroll.audit a WHERE a.entity_id=r.id));END IF;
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
  IF NOT custom_u_payroll.employee_exists_163(eid) THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
  RETURN jsonb_build_object('employee_name',custom_u_payroll.employee_name_158(eid),'profile',(SELECT to_jsonb(x)-'staff_id' FROM custom_u_payroll.hr_pay_profiles x WHERE employee_id=eid),'nib_categories',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY effective_from DESC),'[]') FROM custom_u_payroll.nib_categories_158 x WHERE employee_id=eid),'rates',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY effective_from DESC),'[]') FROM custom_u_payroll.salary_rates x WHERE employee_id=eid),'history',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_payroll.audit x WHERE entity_id=eid AND action IN ('pay_profile_save','salary_save','salary_archive','nib_category_save','former_save')));
 END IF;
 IF op='prefill' THEN
  IF NOT payroll OR p-ARRAY['op','employee_id','period_start','period_end']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  eid:=(p->>'employee_id')::uuid; start_day:=(p->>'period_start')::date;end_day:=(p->>'period_end')::date;
  IF start_day IS NULL OR end_day IS NULL OR end_day<start_day OR NOT custom_u_payroll.employee_exists_163(eid) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF NOT custom_u_payroll.former_period_allowed_163(eid,start_day) THEN RETURN jsonb_build_object('error','FORMER_PERIOD_AFTER_END');END IF;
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
  IF NOT custom_u_payroll.employee_exists_163(eid) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF NOT custom_u_payroll.former_period_allowed_163(eid,start_day) THEN RETURN jsonb_build_object('error','FORMER_PERIOD_AFTER_END');END IF;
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
 IF op IN ('access_save','void','pay_history','former_save') AND NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 fields:=CASE op WHEN 'former_save' THEN ARRAY['employee_name','ended_on'] WHEN 'pay_profile_save' THEN ARRAY['employee_id','employee_name','version','reason'] WHEN 'salary_save' THEN ARRAY['id','employee_id','effective_from','effective_to','monthly_salary','reason'] WHEN 'salary_archive' THEN ARRAY['id','reason'] WHEN 'nib_category_save' THEN ARRAY['employee_id','effective_from','category','reason'] WHEN 'review_save' THEN ARRAY['employee_id','period_start','period_end','data'] WHEN 'access_save' THEN ARRAY['user_id','active'] WHEN 'opening_save' THEN ARRAY['employee_id','year','through_date','gross','employee_nib','net','reference'] WHEN 'save' THEN ARRAY['id','version','employee_id','period_start','period_end','data','replacement_of'] WHEN 'approve' THEN ARRAY['id','version'] WHEN 'reopen' THEN ARRAY['id','version','reason'] WHEN 'pay' THEN ARRAY['id','version','payment_date','amount','reference'] WHEN 'pay_history' THEN ARRAY['id','version','payment_date','amount','reference','history_basis','verified_ytd','confirm'] WHEN 'void' THEN ARRAY['id','version','reason','reconciliation_reference','correction_kind','confirm'] WHEN 'discard' THEN ARRAY['id','version','reason'] END;
 IF fields IS NULL THEN RETURN jsonb_build_object('error','INVALID_OPERATION');END IF;
 IF p-(fields||ARRAY['op','request_id'])<>'{}' OR NOT p ?& (fields||ARRAY['op','request_id']) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 rid:=(p->>'request_id')::uuid;
 IF rid IS NULL THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 SELECT * INTO receipt FROM custom_u_payroll.requests WHERE actor_id=u AND request_id=rid;
 IF FOUND THEN IF receipt.payload=p THEN IF op IN ('pay','pay_history') AND EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE id=(p->>'id')::uuid AND status='void') THEN RETURN jsonb_build_object('error','PAYMENT_WAS_VOIDED');END IF;RETURN receipt.result;ELSE RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;END IF;
 IF op='former_save' THEN
  IF jsonb_typeof(p->'employee_name') IS DISTINCT FROM 'string'
    OR length(btrim(p->>'employee_name')) NOT BETWEEN 1 AND 160 OR p->>'employee_name' ~ '[[:cntrl:]]'
    OR jsonb_typeof(p->'ended_on') NOT IN ('string','null')
    OR (jsonb_typeof(p->'ended_on')='string' AND coalesce(p->>'ended_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    THEN RETURN jsonb_build_object('error','INVALID_FORMER_EMPLOYEE');END IF;
  end_day:=(p->>'ended_on')::date;
  IF end_day IS NOT NULL AND end_day NOT BETWEEN '1900-01-01' AND (clock_timestamp() AT TIME ZONE 'America/Nassau')::date
    THEN RETURN jsonb_build_object('error','INVALID_FORMER_EMPLOYEE');END IF;
  ident:=gen_random_uuid();
  IF EXISTS(SELECT 1 FROM auth.users WHERE id=ident) THEN RETURN jsonb_build_object('error','REQUEST_CONFLICT');END IF;
  INSERT INTO custom_u_payroll.employees_163(id,former_name,ended_on,created_by)
    VALUES(ident,btrim(p->>'employee_name'),end_day,u);
  SELECT to_jsonb(x) INTO result FROM custom_u_payroll.people_163() x WHERE x.id=ident;
  reason:='Payroll-only former employee added without a user account';
 ELSIF op='access_save' THEN
  eid:=(p->>'user_id')::uuid;
  IF jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean' OR NOT EXISTS(SELECT 1 FROM custom_u_payroll.people_163() x WHERE x.id=eid AND x.employee_status='staff') THEN RETURN jsonb_build_object('error','STAFF_REQUIRED');END IF;
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.access x WHERE user_id=eid;
  INSERT INTO custom_u_payroll.access(user_id,active,changed_by) VALUES(eid,(p->>'active')::boolean,u) ON CONFLICT(user_id) DO UPDATE SET active=excluded.active,changed_by=u,changed_at=clock_timestamp();
  result:=jsonb_build_object('user_id',eid,'active',p->'active');ident:=eid;

 ELSIF op='pay_profile_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;reason:=p->>'reason';
  IF NOT custom_u_payroll.employee_exists_163(eid) OR jsonb_typeof(p->'employee_name') IS DISTINCT FROM 'string' OR length(btrim(p->>'employee_name')) NOT BETWEEN 1 AND 160 OR p->>'employee_name' ~ '[[:cntrl:]]' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(reason)>160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT * INTO profile FROM custom_u_payroll.hr_pay_profiles WHERE employee_id=eid;
  IF coalesce(profile.version,0) IS DISTINCT FROM (p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  old:=to_jsonb(profile);
  INSERT INTO custom_u_payroll.hr_pay_profiles(employee_id,staff_id,employee_name,changed_by) VALUES(eid,'',btrim(p->>'employee_name'),u)
  ON CONFLICT(employee_id) DO UPDATE SET employee_name=excluded.employee_name,version=hr_pay_profiles.version+1,changed_by=u,changed_at=clock_timestamp();
  SELECT to_jsonb(x)-'staff_id' INTO result FROM custom_u_payroll.hr_pay_profiles x WHERE employee_id=eid;
 ELSIF op='nib_category_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;reason:=p->>'reason';start_day:=(p->>'effective_from')::date;
  IF NOT custom_u_payroll.employee_exists_163(eid) OR coalesce(p->>'category','') NOT IN ('ordinary','review') OR start_day IS NULL OR start_day NOT BETWEEN '2020-01-01' AND '2100-12-31' OR extract(day from start_day)<>1 OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(reason)) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.nib_categories_158 x WHERE employee_id=eid AND effective_from=start_day;
  INSERT INTO custom_u_payroll.nib_categories_158(employee_id,effective_from,category,changed_by) VALUES(eid,start_day,p->>'category',u)
  ON CONFLICT(employee_id,effective_from) DO UPDATE SET category=excluded.category,changed_by=u,changed_at=clock_timestamp()
  RETURNING to_jsonb(nib_categories_158.*) INTO result;
 ELSIF op='salary_save' THEN
  eid:=(p->>'employee_id')::uuid;ident:=eid;reason:=p->>'reason';
  IF NOT custom_u_payroll.employee_exists_163(eid) OR custom_u_payroll.amount(p->'monthly_salary') IS DISTINCT FROM true OR (p->>'monthly_salary')::numeric<=0 OR (p->>'monthly_salary')::numeric<>round((p->>'monthly_salary')::numeric,2) OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(reason)) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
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
  IF start_day IS NULL OR end_day IS NULL OR end_day<start_day OR NOT custom_u_payroll.employee_exists_163(eid) THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF NOT custom_u_payroll.former_period_allowed_163(eid,start_day) THEN RETURN jsonb_build_object('error','FORMER_PERIOD_AFTER_END');END IF;
  d:=d-ARRAY['employee_name','staff_id','pay_basis','base_rate','base_pay','commission_amount','commissions','other_earnings','deductions','reimbursements'];
  SELECT to_jsonb(x) INTO old FROM custom_u_payroll.period_reviews x WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
  INSERT INTO custom_u_payroll.period_reviews(employee_id,period_start,period_end,data,approved_by) VALUES(eid,start_day,end_day,d,u) ON CONFLICT(employee_id,period_start,period_end) DO UPDATE SET data=excluded.data,version=period_reviews.version+1,approved_by=u,approved_at=clock_timestamp();
  SELECT to_jsonb(x) INTO result FROM custom_u_payroll.period_reviews x WHERE employee_id=eid AND period_start=start_day AND period_end=end_day;
 ELSIF op='opening_save' THEN
  eid:=(p->>'employee_id')::uuid;year_no:=(p->>'year')::int;pay_day:=(p->>'through_date')::date;
  IF NOT custom_u_payroll.employee_exists_163(eid) OR year_no NOT BETWEEN 2020 AND 2100 OR pay_day NOT BETWEEN make_date(year_no,1,1)-1 AND make_date(year_no,12,31) OR (pay_day<make_date(year_no,1,1) AND (coalesce((p->>'gross')::numeric,0)<>0 OR coalesce((p->>'employee_nib')::numeric,0)<>0 OR coalesce((p->>'net')::numeric,0)<>0)) OR jsonb_typeof(p->'reference') IS DISTINCT FROM 'string' OR length(btrim(p->>'reference')) NOT BETWEEN 1 AND 160 OR custom_u_payroll.amount(p->'gross') IS DISTINCT FROM true OR custom_u_payroll.amount(p->'employee_nib') IS DISTINCT FROM true OR custom_u_payroll.amount(p->'net') IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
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
  IF op='pay_history' AND r.status='paid' AND r.version=(p->>'version')::int+1 AND r.payment_date=(p->>'payment_date')::date
   AND r.actual_paid=(p->>'amount')::numeric AND r.payment_reference=p->>'reference'
   AND r.history_basis=p->>'history_basis' AND r.statement->'ytd'=p->'verified_ytd'
   THEN RETURN jsonb_build_object('data',to_jsonb(r),'already_paid',true);END IF;
  IF coalesce(r.version,0)<>(p->>'version')::int THEN RETURN jsonb_build_object('error','VERSION_CONFLICT');END IF;
  IF r.status IN ('void','cancelled') THEN RETURN jsonb_build_object('error','RECORD_CLOSED');END IF;
  IF r.status='paid' AND op<>'void' THEN RETURN jsonb_build_object('error','PAID_RECORD_LOCKED');END IF;
  IF op='save' THEN
   IF r.id IS NOT NULL AND r.status<>'draft' THEN RETURN jsonb_build_object('error','REOPEN_REQUIRED');END IF;
   eid:=(p->>'employee_id')::uuid;start_day:=(p->>'period_start')::date;end_day:=(p->>'period_end')::date;
   IF NOT custom_u_payroll.employee_exists_163(eid) OR start_day IS NULL OR end_day IS NULL OR end_day<start_day OR end_day-start_day>366 OR start_day<'2020-01-01' OR end_day>'2100-12-31' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
   IF NOT custom_u_payroll.former_period_allowed_163(eid,start_day) THEN RETURN jsonb_build_object('error','FORMER_PERIOD_AFTER_END');END IF;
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
  ELSIF op IN ('pay','pay_history') THEN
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
   IF opening.employee_id IS NULL THEN RETURN jsonb_build_object('error','VERIFIED_YTD_REQUIRED');END IF;
   IF op='pay_history' THEN
    hist_basis:=p->>'history_basis';
    ytd:=p->'verified_ytd';
    IF coalesce(hist_basis,'') NOT IN ('in_opening','add_to_ytd') OR p->'confirm' IS DISTINCT FROM 'true'::jsonb
     OR jsonb_typeof(ytd) IS DISTINCT FROM 'object' OR NOT ytd ?& ARRAY['gross','employee_nib','net']
     OR ytd-ARRAY['gross','employee_nib','net']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','HISTORICAL_VERIFICATION_REQUIRED');END IF;
    FOREACH f IN ARRAY ARRAY['gross','employee_nib','net'] LOOP
     IF custom_u_payroll.amount(ytd->f,100000000) IS DISTINCT FROM true OR (ytd->>f)::numeric<>round((ytd->>f)::numeric,2)
      OR (ytd->>f)::numeric<(r.calculation->>f)::numeric THEN RETURN jsonb_build_object('error','HISTORICAL_YTD_INVALID');END IF;
    END LOOP;
    IF (ytd->>'net')::numeric+(ytd->>'employee_nib')::numeric>(ytd->>'gross')::numeric THEN RETURN jsonb_build_object('error','HISTORICAL_YTD_INVALID');END IF;
    IF hist_basis='in_opening' THEN
     IF pay_day>opening.through_date OR (ytd->>'gross')::numeric>opening.gross OR (ytd->>'net')::numeric>opening.net
      OR (ytd->>'employee_nib')::numeric>opening.employee_nib THEN RETURN jsonb_build_object('error','HISTORICAL_OPENING_MISMATCH');END IF;
     SELECT jsonb_build_object('gross',coalesce(sum((calculation->>'gross')::numeric),0),'employee_nib',coalesce(sum((calculation->>'employee_nib')::numeric),0),'net',coalesce(sum((calculation->>'net')::numeric),0))
      INTO verified_opening_use FROM custom_u_payroll.runs
      WHERE employee_id=r.employee_id AND status='paid' AND history_basis='in_opening' AND extract(year from payment_date)=year_no;
     IF (verified_opening_use->>'gross')::numeric+(r.calculation->>'gross')::numeric>opening.gross
      OR (verified_opening_use->>'employee_nib')::numeric+(r.calculation->>'employee_nib')::numeric>opening.employee_nib
      OR (verified_opening_use->>'net')::numeric+(r.calculation->>'net')::numeric>opening.net
      THEN RETURN jsonb_build_object('error','HISTORICAL_OPENING_MISMATCH');END IF;
    END IF;
    reason:=CASE WHEN hist_basis='in_opening' THEN 'Historic payment verified as included in opening totals' ELSE 'Historic payment verified as additional to opening totals' END;
   ELSE
    IF pay_day<=opening.through_date THEN RETURN jsonb_build_object('error','BACKDATED_PAYMENT_REVIEW_REQUIRED');END IF;
    IF EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=r.employee_id AND status='paid' AND payment_date>pay_day) THEN RETURN jsonb_build_object('error','BACKDATED_PAYMENT_REVIEW_REQUIRED');END IF;
    SELECT jsonb_build_object('gross',opening.gross+coalesce(sum((calculation->>'gross')::numeric),0)+(r.calculation->>'gross')::numeric,
     'employee_nib',opening.employee_nib+coalesce(sum((calculation->>'employee_nib')::numeric),0)+(r.calculation->>'employee_nib')::numeric,
     'net',opening.net+coalesce(sum((calculation->>'net')::numeric),0)+(r.calculation->>'net')::numeric) INTO ytd
    FROM custom_u_payroll.runs WHERE employee_id=r.employee_id AND status='paid' AND extract(year from payment_date)=year_no AND history_basis IS DISTINCT FROM 'in_opening';
   END IF;
   number:='CU-PS-'||year_no||'-'||lpad(nextval('custom_u_payroll.payslip_sequence')::text,6,'0');
   -- Explicit allowlist: references, commission costs and internal notes never reach the employee PDF.
   c:=jsonb_build_object('edition','payroll-158','employer','Custom U','slogan','Create Your Vision','employee_name',r.data->>'employee_name','period_start',r.period_start,'period_end',r.period_end,'payment_date',pay_day,'payslip_number',number,
    'pay_basis',r.data->>'pay_basis','paid_hours',coalesce(nullif(r.calculation->'base_paid_hours','null'::jsonb),r.data->'paid_hours'),'base_rate',r.data->'base_rate','overtime_hours',r.data->'overtime_hours','overtime_rate',r.data->'overtime_rate',
    'earnings',r.calculation->'earnings','deductions',r.calculation->'deductions','reimbursements',r.calculation->'reimbursements','gross',r.calculation->'gross','net',r.calculation->'net','employee_nib',r.calculation->'employee_nib','employer_nib',r.calculation->'employer_nib','total_deductions',r.calculation->'total_deductions','reimbursement',r.calculation->'reimbursement','actual_paid',(p->>'amount')::numeric,'ytd',ytd);
   IF op='pay_history' THEN c:=c||jsonb_build_object('historical',true);END IF;
   IF r.data ? 'attendance' THEN c:=c||jsonb_build_object('attendance',r.data->'attendance');END IF;
   IF (r.calculation#>>'{time_coverage,lieu_hours}')::numeric>0 THEN
    c:=c||jsonb_build_object('lieu_hours',r.calculation#>'{time_coverage,lieu_hours}','worked_plus_lieu',r.calculation#>'{time_coverage,worked_plus_lieu}');
   END IF;
   UPDATE custom_u_payroll.runs SET status='paid',paid_by=u,paid_at=clock_timestamp(),payment_date=pay_day,payment_reference=p->>'reference',actual_paid=(p->>'amount')::numeric,payslip_number=number,statement=c,history_basis=hist_basis,delivery_status='available',version=version+1,updated_at=clock_timestamp() WHERE id=ident;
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
NOTIFY pgrst,'reload schema';
COMMIT;
