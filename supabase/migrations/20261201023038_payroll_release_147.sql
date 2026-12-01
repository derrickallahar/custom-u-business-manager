-- Payroll release 147. Empty ledger; no fixtures, employee assignments or notifications.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA custom_u_payroll;
REVOKE ALL ON SCHEMA custom_u_payroll FROM PUBLIC,anon,authenticated;
CREATE TABLE custom_u_payroll.access (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id), active boolean NOT NULL DEFAULT true,
 changed_by uuid NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE custom_u_payroll.openings (
 employee_id uuid REFERENCES auth.users(id), year int CHECK(year BETWEEN 2020 AND 2100),
 through_date date NOT NULL, gross numeric(14,2) NOT NULL CHECK(gross>=0),
 employee_nib numeric(14,2) NOT NULL CHECK(employee_nib>=0), net numeric(14,2) NOT NULL CHECK(net>=0),
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 160),
 verified_by uuid NOT NULL, verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(employee_id,year), CHECK(through_date BETWEEN make_date(year,1,1)-1 AND make_date(year,12,31)), CHECK(through_date>=make_date(year,1,1) OR (gross=0 AND employee_nib=0 AND net=0))
);
CREATE TABLE custom_u_payroll.runs (
 id uuid PRIMARY KEY, employee_id uuid NOT NULL REFERENCES auth.users(id),
 period_start date NOT NULL, period_end date NOT NULL CHECK(period_end>=period_start),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','paid','void','cancelled')),
 version int NOT NULL DEFAULT 1, data jsonb NOT NULL, calculation jsonb NOT NULL,
 approved_by uuid, approved_at timestamptz, paid_by uuid, paid_at timestamptz,
 payment_date date, payment_reference text, actual_paid numeric(14,2),
 payslip_number text UNIQUE, statement jsonb,
 replacement_of uuid REFERENCES custom_u_payroll.runs(id), voided_by uuid, voided_at timestamptz, correction_kind text, correction_reason text, reconciliation_reference text,
 delivery_status text NOT NULL DEFAULT 'not_issued' CHECK(delivery_status IN ('not_issued','available','needs_attention','opened')),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(period_end-period_start<=366)
);
CREATE UNIQUE INDEX payroll_active_period_147 ON custom_u_payroll.runs(employee_id,period_start,period_end) WHERE status NOT IN ('void','cancelled');
CREATE UNIQUE INDEX payroll_active_replacement_147 ON custom_u_payroll.runs(replacement_of) WHERE replacement_of IS NOT NULL AND status NOT IN ('void','cancelled');
CREATE SEQUENCE custom_u_payroll.payslip_sequence;
CREATE TABLE custom_u_payroll.audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, entity_id uuid, actor_id uuid NOT NULL,
 action text NOT NULL, reason text NOT NULL DEFAULT '', before_record jsonb, after_record jsonb,
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE custom_u_payroll.requests (
 actor_id uuid NOT NULL, request_id uuid NOT NULL, payload jsonb NOT NULL, result jsonb NOT NULL,
 PRIMARY KEY(actor_id,request_id)
);
ALTER TABLE custom_u_payroll.access ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_payroll.openings ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_payroll.runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_payroll.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_payroll.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA custom_u_payroll FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA custom_u_payroll FROM PUBLIC,anon,authenticated;

-- Numeric input is validated before a cast. JSON null is allowed only for drafts.
CREATE FUNCTION custom_u_payroll.amount(v jsonb, maximum numeric DEFAULT 10000000) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_typeof(v)='number' AND v::text ~ '^[0-9]+(\.[0-9]{1,4})?$' AND (v::text)::numeric BETWEEN 0 AND maximum;
$$;
CREATE FUNCTION custom_u_payroll.calculate(d jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE issues jsonb:='[]'; earnings jsonb:='[]'; commissions jsonb:='[]'; deductions jsonb:='[]'; reimbursements jsonb:='[]';
 n jsonb; line jsonb; field text; label text; base numeric:=0; ot numeric:=0; commission numeric:=0; gross numeric:=0;
 enib numeric:=0; ernib numeric:=0; otherded numeric:=0; reimb numeric:=0; amt numeric; profit numeric; cap numeric; eligible numeric;
BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR octet_length(d::text)>100000
 OR d-ARRAY['employee_name','staff_id','pay_basis','paid_hours','base_rate','base_pay','overtime_hours','overtime_rate','review_reference','other_earnings','commissions','deductions','reimbursements','nib']<>'{}'
 OR NOT d ?& ARRAY['employee_name','staff_id','pay_basis','paid_hours','base_rate','base_pay','overtime_hours','overtime_rate','review_reference','other_earnings','commissions','deductions','reimbursements','nib']
 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA'); END IF;
 FOREACH field IN ARRAY ARRAY['employee_name','staff_id','review_reference'] LOOP
  IF jsonb_typeof(d->field) IS DISTINCT FROM 'string' OR length(d->>field)>160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF length(btrim(d->>field))=0 THEN issues:=issues||jsonb_build_array('Enter '||replace(field,'_',' ')||'.');END IF;
 END LOOP;
 IF coalesce(d->>'pay_basis','') NOT IN ('salary','hourly') THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 FOREACH field IN ARRAY ARRAY['paid_hours','base_rate','base_pay','overtime_hours','overtime_rate'] LOOP
  IF d->field<>'null'::jsonb AND custom_u_payroll.amount(d->field) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 END LOOP;
 IF d->'paid_hours'='null'::jsonb OR (d->>'paid_hours')::numeric<=0 OR (d->>'paid_hours')::numeric>1000 THEN issues:=issues||'["Enter reviewed base hours paid (greater than zero and at most 1,000)."]'::jsonb;END IF;
 IF d->'base_rate'='null'::jsonb OR (d->>'base_rate')::numeric<=0 THEN issues:=issues||'["Enter the approved wage rate (per hour or per pay period)."]'::jsonb;END IF;
 IF d->>'pay_basis'='salary' THEN
  IF d->'base_pay'='null'::jsonb OR (d->>'base_pay')::numeric<=0 THEN issues:=issues||'["Enter approved base salary for this pay period."]'::jsonb;END IF;
  base:=round(coalesce((d->>'base_pay')::numeric,0),2);
 ELSE base:=round(coalesce((d->>'paid_hours')::numeric,0)*coalesce((d->>'base_rate')::numeric,0),2);END IF;
 IF d->'overtime_hours'='null'::jsonb OR coalesce((d->>'overtime_hours')::numeric,0)>1000 THEN issues:=issues||'["Enter reviewed overtime hours, including an explicit zero when none."]'::jsonb;END IF;
 IF coalesce((d->>'overtime_hours')::numeric,0)>0 AND (d->'overtime_rate'='null'::jsonb OR (d->>'overtime_rate')::numeric<=0) THEN issues:=issues||'["Enter the approved overtime wage rate."]'::jsonb;END IF;
 ot:=round(coalesce((d->>'overtime_hours')::numeric,0)*coalesce((d->>'overtime_rate')::numeric,0),2);
 earnings:=jsonb_build_array(jsonb_build_object('name',CASE WHEN d->>'pay_basis'='salary' THEN 'Base salary' ELSE 'Base wages' END,'amount',base));
 IF ot>0 THEN earnings:=earnings||jsonb_build_array(jsonb_build_object('name','Overtime','amount',ot));END IF;
 gross:=base+ot;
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
    IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR line-ARRAY['name','amount']<>'{}' OR NOT line ?& ARRAY['name','amount'] OR jsonb_typeof(line->'name') IS DISTINCT FROM 'string' OR length(btrim(line->>'name')) NOT BETWEEN 1 AND 100 OR custom_u_payroll.amount(line->'amount') IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
    amt:=round((line->>'amount')::numeric,2);line:=jsonb_build_object('name',line->>'name','amount',amt);
    IF field='other_earnings' THEN gross:=gross+amt;earnings:=earnings||jsonb_build_array(line);
    ELSIF field='deductions' THEN otherded:=otherded+amt;deductions:=deductions||jsonb_build_array(line);
    ELSE reimb:=reimb+amt;reimbursements:=reimbursements||jsonb_build_array(line);END IF;
   END IF;
  END LOOP;
 END LOOP;
 gross:=gross+commission;
 IF jsonb_array_length(commissions)>0 THEN earnings:=earnings||jsonb_build_array(jsonb_build_object('name','Commission','amount',commission));END IF;
 n:=d->'nib';
 IF jsonb_typeof(n) IS DISTINCT FROM 'object' OR n-ARRAY['employee_percent','employer_percent','ceiling','insurable_earnings','category','review_reference']<>'{}' OR NOT n ?& ARRAY['employee_percent','employer_percent','ceiling','insurable_earnings','category','review_reference'] THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 FOREACH field IN ARRAY ARRAY['employee_percent','employer_percent','ceiling','insurable_earnings'] LOOP
  IF n->field='null'::jsonb THEN issues:=issues||jsonb_build_array('Confirm NIB '||replace(field,'_',' ')||'.');
  ELSIF custom_u_payroll.amount(n->field,CASE WHEN field LIKE '%percent' THEN 100 ELSE 10000000 END) IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
 END LOOP;
 FOREACH field IN ARRAY ARRAY['category','review_reference'] LOOP
  IF jsonb_typeof(n->field) IS DISTINCT FROM 'string' OR length(n->>field)>160 THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  IF length(btrim(n->>field))=0 THEN issues:=issues||jsonb_build_array('Confirm NIB '||replace(field,'_',' ')||'.');END IF;
 END LOOP;
 cap:=coalesce((n->>'ceiling')::numeric,0);eligible:=coalesce((n->>'insurable_earnings')::numeric,0);
 IF cap<=0 THEN issues:=issues||'["Confirm the applicable NIB ceiling for this pay period."]'::jsonb;END IF;
 IF eligible>gross THEN issues:=issues||'["Reviewed NIB insurable earnings exceed gross earnings."]'::jsonb;END IF;
 enib:=round(least(eligible,cap)*coalesce((n->>'employee_percent')::numeric,0)/100,2);
 ernib:=round(least(eligible,cap)*coalesce((n->>'employer_percent')::numeric,0)/100,2);
 deductions:=jsonb_build_array(jsonb_build_object('name','Employee NIB','amount',enib))||deductions;
 IF gross-enib-otherded<0 THEN issues:=issues||'["Deductions exceed gross earnings."]'::jsonb;END IF;
 IF gross>10000000 THEN issues:=issues||'["Gross earnings exceed the supported payroll limit."]'::jsonb;END IF;
 RETURN jsonb_build_object('issues',issues,'earnings',earnings,'commissions',commissions,'deductions',deductions,'reimbursements',reimbursements,
 'base',base,'overtime',ot,'commission',commission,'gross',gross,'employee_nib',enib,'employer_nib',ernib,'total_deductions',enib+otherded,
 'net',gross-enib-otherded,'reimbursement',reimb,'total_paid',gross-enib-otherded+reimb);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');
END $$;

CREATE FUNCTION custom_u_payroll.rpc(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE u uuid:=auth.uid(); me jsonb; admin boolean; payroll boolean; op text:=p->>'op'; ident uuid; eid uuid; rid uuid;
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
 IF op='backup' THEN
  IF NOT admin OR p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN jsonb_build_object('format','custom-u-payroll-147','access',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.access x),'openings',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.openings x),'runs',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.runs x),'audit',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id),'[]') FROM custom_u_payroll.audit x),'requests',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM custom_u_payroll.requests x));
 END IF;
 IF op='home' THEN
  IF p-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  RETURN jsonb_build_object('user_id',u,'admin',admin,'payroll',payroll,
   'people',CASE WHEN payroll THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.user_id,'name',a.email) ORDER BY a.email),'[]') FROM custom_u_production.staff_members s JOIN auth.users a ON a.id=s.user_id WHERE s.active) ELSE '[]'::jsonb END,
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
 IF NOT payroll THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF op='preview' THEN
  IF p-ARRAY['op','data']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_PAYROLL_DATA');END IF;
  RETURN custom_u_payroll.calculate(p->'data');
 END IF;
 IF op IN ('access_save','void') AND NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 fields:=CASE op WHEN 'access_save' THEN ARRAY['user_id','active'] WHEN 'opening_save' THEN ARRAY['employee_id','year','through_date','gross','employee_nib','net','reference'] WHEN 'save' THEN ARRAY['id','version','employee_id','period_start','period_end','data','replacement_of'] WHEN 'approve' THEN ARRAY['id','version'] WHEN 'reopen' THEN ARRAY['id','version','reason'] WHEN 'pay' THEN ARRAY['id','version','payment_date','amount','reference'] WHEN 'void' THEN ARRAY['id','version','reason','reconciliation_reference','correction_kind','confirm'] WHEN 'discard' THEN ARRAY['id','version','reason'] END;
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
   c:=custom_u_payroll.calculate(p->'data');IF c ? 'error' THEN RETURN c;END IF;
   INSERT INTO custom_u_payroll.runs(id,employee_id,period_start,period_end,data,calculation,created_by,replacement_of) VALUES(ident,eid,start_day,end_day,p->'data',c,u,(p->>'replacement_of')::uuid)
   ON CONFLICT(id) DO UPDATE SET period_start=excluded.period_start,period_end=excluded.period_end,data=excluded.data,calculation=excluded.calculation,version=r.version+1,updated_at=clock_timestamp();
  ELSIF r.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND');
  ELSIF op='void' THEN
   IF r.status<>'paid' OR p->'confirm' IS DISTINCT FROM 'true'::jsonb OR coalesce(p->>'correction_kind','') NOT IN ('recording_error','payment_reversed') OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(p->>'reason')) NOT BETWEEN 1 AND 500 OR jsonb_typeof(p->'reconciliation_reference') IS DISTINCT FROM 'string' OR length(btrim(p->>'reconciliation_reference')) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('error','VOID_RECONCILIATION_REQUIRED');END IF;
   IF EXISTS(SELECT 1 FROM custom_u_payroll.runs WHERE employee_id=r.employee_id AND status='paid' AND paid_at>r.paid_at) OR EXISTS(SELECT 1 FROM custom_u_payroll.openings WHERE employee_id=r.employee_id AND through_date>=r.payment_date) THEN RETURN jsonb_build_object('error','LATER_PAYROLL_REVIEW_REQUIRED');END IF;
   reason:=p->>'reason';
   UPDATE custom_u_payroll.runs SET status='void',voided_by=u,voided_at=clock_timestamp(),correction_kind=p->>'correction_kind',correction_reason=reason,reconciliation_reference=p->>'reconciliation_reference',version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='discard' THEN
   IF r.status<>'draft' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(p->>'reason')) NOT BETWEEN 1 AND 500 THEN RETURN jsonb_build_object('error','DRAFT_DISCARD_REASON_REQUIRED');END IF;
   reason:=p->>'reason';UPDATE custom_u_payroll.runs SET status='cancelled',version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='approve' THEN
   IF r.status<>'draft' THEN RETURN jsonb_build_object('error','DRAFT_REQUIRED');END IF;
   c:=custom_u_payroll.calculate(r.data);
   IF c ? 'error' OR jsonb_array_length(c->'issues')>0 THEN RETURN jsonb_build_object('error','REVIEW_REQUIRED','issues',c->'issues');END IF;
   UPDATE custom_u_payroll.runs SET status='approved',calculation=c,approved_by=u,approved_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='reopen' THEN
   IF r.status<>'approved' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(p->>'reason')) NOT BETWEEN 1 AND 500 THEN RETURN jsonb_build_object('error','REOPEN_REASON_REQUIRED');END IF;
   reason:=p->>'reason';UPDATE custom_u_payroll.runs SET status='draft',approved_by=NULL,approved_at=NULL,version=version+1,updated_at=clock_timestamp() WHERE id=ident;
  ELSIF op='pay' THEN
   IF r.status<>'approved' THEN RETURN jsonb_build_object('error','APPROVAL_REQUIRED');END IF;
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
   c:=jsonb_build_object('edition','payroll-147','employer','Custom U','slogan','Create Your Vision','employee_name',r.data->>'employee_name','staff_id',r.data->>'staff_id','period_start',r.period_start,'period_end',r.period_end,'payment_date',pay_day,'payslip_number',number,
    'pay_basis',r.data->>'pay_basis','paid_hours',r.data->'paid_hours','base_rate',r.data->'base_rate','overtime_hours',r.data->'overtime_hours','overtime_rate',r.data->'overtime_rate',
    'earnings',r.calculation->'earnings','deductions',r.calculation->'deductions','reimbursements',r.calculation->'reimbursements','gross',r.calculation->'gross','net',r.calculation->'net','employee_nib',r.calculation->'employee_nib','employer_nib',r.calculation->'employer_nib','total_deductions',r.calculation->'total_deductions','reimbursement',r.calculation->'reimbursement','actual_paid',(p->>'amount')::numeric,'ytd',ytd);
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
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA custom_u_payroll FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA custom_u_payroll TO authenticated;
GRANT EXECUTE ON FUNCTION custom_u_payroll.rpc(jsonb) TO authenticated;
CREATE FUNCTION public.custom_u_payroll_147(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_payroll.rpc(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_payroll_147(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.custom_u_payroll_147(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
