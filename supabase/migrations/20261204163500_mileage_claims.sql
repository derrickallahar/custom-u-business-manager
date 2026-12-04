-- Separate claim records and evidence. Installation alone never opens real claims.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA custom_u_mileage;
REVOKE ALL ON SCHEMA custom_u_mileage FROM PUBLIC,anon,authenticated;
CREATE TABLE custom_u_mileage.control (
 id boolean PRIMARY KEY CHECK(id),
 test_enabled boolean NOT NULL DEFAULT false,
 live_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO custom_u_mileage.control(id) VALUES(true);
CREATE TABLE custom_u_mileage.vehicles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 test boolean NOT NULL,
 employee uuid NOT NULL REFERENCES auth.users(id),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 fuel text NOT NULL CHECK(fuel IN ('gasoline','diesel')),
 mpg numeric(7,4) NOT NULL CHECK(mpg BETWEEN 5 AND 150),
 added_by uuid NOT NULL, added_at timestamptz NOT NULL DEFAULT now(),
 active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX mileage_unique_vehicle ON custom_u_mileage.vehicles(test,employee,lower(name)) WHERE active;
CREATE TABLE custom_u_mileage.prices (
 test boolean NOT NULL,
 fuel text NOT NULL CHECK(fuel IN ('gasoline','diesel')),
 effective date NOT NULL,
 price numeric(7,4) NOT NULL CHECK(price BETWEEN 0.01 AND 30),
 source text NOT NULL CHECK(length(source) BETWEEN 3 AND 200),
 actor uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(test,fuel,effective)
);
CREATE TABLE custom_u_mileage.claims (
 id uuid PRIMARY KEY,
 owner uuid NOT NULL REFERENCES auth.users(id),
 test boolean NOT NULL,
 revision int NOT NULL DEFAULT 1,
 state text NOT NULL CHECK(state IN ('submitted','returned','approved')),
 created_at timestamptz NOT NULL DEFAULT now(),
 reviewer uuid,
 note text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mileage_claims_by_owner ON custom_u_mileage.claims(test,owner,updated_at DESC);
CREATE TABLE custom_u_mileage.trips (
 claim uuid NOT NULL REFERENCES custom_u_mileage.claims(id),
 revision int NOT NULL,
 trip date NOT NULL,
 vehicle uuid NOT NULL REFERENCES custom_u_mileage.vehicles(id),
 vehicle_name text NOT NULL,
 purpose text NOT NULL CHECK(length(purpose) BETWEEN 3 AND 400),
 opening numeric NOT NULL,
 closing numeric NOT NULL,
 excluded numeric NOT NULL,
 unit text NOT NULL CHECK(unit IN ('mi','km')),
 miles numeric NOT NULL CHECK(miles>0),
 fuel text NOT NULL,
 mpg numeric NOT NULL,
 price numeric NOT NULL,
 price_date date NOT NULL,
 price_source text NOT NULL,
 amount numeric NOT NULL CHECK(amount>0),
 PRIMARY KEY(claim,revision)
);
CREATE TABLE custom_u_mileage.evidence (
 claim uuid NOT NULL,
 revision int NOT NULL,
 slot text NOT NULL CHECK(slot IN ('opening','closing')),
 sha text NOT NULL CHECK(sha~'^[a-f0-9]{64}$'),
 image bytea NOT NULL CHECK(octet_length(image) BETWEEN 16 AND 1200000),
 PRIMARY KEY(claim,revision,slot),
 UNIQUE(claim,revision,sha),
 FOREIGN KEY(claim,revision) REFERENCES custom_u_mileage.trips(claim,revision)
);
CREATE TABLE custom_u_mileage.audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 claim uuid NOT NULL REFERENCES custom_u_mileage.claims(id),
 actor uuid NOT NULL,
 revision int NOT NULL,
 action text NOT NULL,
 note text,
 at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE custom_u_mileage.settlement (
 claim uuid PRIMARY KEY REFERENCES custom_u_mileage.claims(id),
 method text NOT NULL CHECK(method IN ('cash','payroll')),
 state text NOT NULL CHECK(state IN ('pending','paid')),
 run uuid,
 label text,
 assigned_by uuid NOT NULL,
 assigned_at timestamptz NOT NULL DEFAULT now(),
 paid_on date,
 payment_ref text,
 CHECK((method='cash' AND run IS NULL AND label IS NULL) OR
       (method='payroll' AND run IS NOT NULL AND label IS NOT NULL)),
 CHECK((state='pending' AND paid_on IS NULL AND payment_ref IS NULL) OR
       (state='paid' AND paid_on IS NOT NULL AND payment_ref IS NOT NULL))
);
ALTER TABLE custom_u_mileage.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_mileage.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_mileage.prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_mileage.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_mileage.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_mileage.evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_mileage.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_mileage.settlement ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA custom_u_mileage FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA custom_u_mileage FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.custom_u_mileage_claims_168(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='15s'
AS $$
DECLARE a uuid:=auth.uid(); who jsonb; admin boolean; ops text:=payload->>'op'; tst boolean;
 mode text:=payload->>'mode'; dev text:=payload->>'device_digest'; proof text;
 p jsonb:=payload-ARRAY['op','mode','device_digest']; c custom_u_mileage.claims%ROWTYPE;
 trip custom_u_mileage.trips%ROWTYPE; v custom_u_mileage.vehicles%ROWTYPE;
 rate custom_u_mileage.prices%ROWTYPE; s custom_u_mileage.settlement%ROWTYPE;
 ident uuid; ver int; ts int; tdate date; nowday date:=(now() AT TIME ZONE 'America/Nassau')::date;
 e1 bytea; e2 bytea; h1 text; h2 text; m1 numeric; m2 numeric; ex numeric; mil numeric; amt numeric;
 reason text; expected text[]; target uuid; v_name text; v_fuel text; v_mpg numeric; ref text;
BEGIN
 IF a IS NULL OR jsonb_typeof(payload) IS DISTINCT FROM 'object'
  OR coalesce(mode,'') NOT IN ('test','live') OR octet_length(payload::text)>3300000
 THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 tst:=mode='test';
 who:=custom_u_production.session_access_102();
 IF who IS NULL OR who->>'user_id' IS DISTINCT FROM a::text OR who ? 'error'
 THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 admin:=coalesce(who->>'role'='admin',false);
 -- Both role types must use the existing server gateway. Staff also need the approved browser.
 proof:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-customu-gateway';
 IF coalesce(proof,'')!~'^[a-f0-9]{64}$' OR NOT EXISTS(
  SELECT 1 FROM custom_u_production.controls_118 WHERE key='policy' AND data->>'gateway_hash'=encode(sha256(convert_to(proof,'UTF8')),'hex')
 ) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF NOT admin AND (coalesce(dev,'') !~ '^[a-f0-9]{64}$' OR NOT EXISTS(
  SELECT 1 FROM custom_u_production.hr_records_115 WHERE kind='device' AND data->>'digest'=dev AND data->'active'='true'::jsonb
 )) THEN RETURN jsonb_build_object('error','APPROVED_COMPUTER_REQUIRED'); END IF;
 IF NOT EXISTS(SELECT 1 FROM custom_u_mileage.control WHERE id AND CASE WHEN tst THEN test_enabled ELSE live_enabled END)
 THEN RETURN jsonb_build_object('error','MILEAGE_DISABLED'); END IF;
 expected:=CASE ops
 WHEN 'available' THEN ARRAY[]::text[]
 WHEN 'home' THEN ARRAY[]::text[]
 WHEN 'list' THEN ARRAY[]::text[]
 WHEN 'vehicle' THEN ARRAY['employee','name','fuel','mpg']
 WHEN 'price' THEN ARRAY['effective','fuel','price','source']
 WHEN 'submit' THEN ARRAY['id','revision','vehicle','trip','purpose','opening','closing','excluded','unit','opening_photo','closing_photo']
 WHEN 'get' THEN ARRAY['id']
 WHEN 'image' THEN ARRAY['id','revision','slot']
 WHEN 'review' THEN ARRAY['id','revision','decision','note','opening_verified','closing_verified']
 WHEN 'cash' THEN ARRAY['id','revision']
 WHEN 'cash_paid' THEN ARRAY['id','revision','signed_receipt_ref','paid_on','receipt_confirmed']
 WHEN 'cancel' THEN ARRAY['id','revision','note']
 ELSE NULL END;
 IF expected IS NULL OR p-expected<>'{}'::jsonb OR NOT p ?& expected
 THEN RETURN jsonb_build_object('error','INVALID_MILEAGE_INPUT'); END IF;
 IF ops='available' THEN RETURN jsonb_build_object('available',true); END IF;
 IF ops IN ('vehicle','price') THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  v_fuel:=p->>'fuel';
  IF coalesce(v_fuel,'') NOT IN ('gasoline','diesel')
  THEN RETURN jsonb_build_object('error','CHOOSE_FUEL_TYPE'); END IF;
  IF ops='vehicle' THEN
   target:=(p->>'employee')::uuid; v_name:=btrim(p->>'name'); v_mpg:=(p->>'mpg')::numeric;
   IF NOT EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=target AND active)
     OR coalesce(length(v_name),0) NOT BETWEEN 1 AND 80 OR v_mpg IS NULL OR NOT v_mpg BETWEEN 5 AND 150
   THEN RETURN jsonb_build_object('error','INVALID_VEHICLE'); END IF;
   INSERT INTO custom_u_mileage.vehicles(test,employee,name,fuel,mpg,added_by)
   VALUES(tst,target,v_name,v_fuel,v_mpg,a) RETURNING id INTO ident;
   RETURN jsonb_build_object('id',ident);
  END IF;
  tdate:=(p->>'effective')::date; amt:=(p->>'price')::numeric;
  ref:=btrim(p->>'source');
  IF tdate IS NULL OR NOT tdate BETWEEN '2020-01-01' AND nowday OR amt IS NULL OR NOT amt BETWEEN .01 AND 30
   OR coalesce(length(ref),0) NOT BETWEEN 3 AND 200
  THEN RETURN jsonb_build_object('error','INVALID_FUEL_RATE'); END IF;
  INSERT INTO custom_u_mileage.prices(test,fuel,effective,price,source,actor) VALUES(tst,v_fuel,tdate,amt,ref,a);
  RETURN jsonb_build_object('saved',true);
 END IF;
 IF ops='home' THEN
  RETURN jsonb_build_object('user_id',a,'admin',admin,'mode',mode,
   'vehicles',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'mpg',x.mpg,'fuel',x.fuel) ORDER BY x.name),'[]')
    FROM custom_u_mileage.vehicles x WHERE x.employee=a AND x.test=tst AND active),
   'staff',CASE WHEN admin THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',z.user_id,'name',coalesce(nullif(custom_u_payroll.employee_name_158(z.user_id),''),u.email)) ORDER BY u.email),'[]')
    FROM custom_u_production.staff_members z JOIN auth.users u ON u.id=z.user_id WHERE z.active) ELSE '[]'::jsonb END);
 END IF;
 IF ops='list' THEN
  RETURN jsonb_build_object('claims',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.updated_at DESC),'[]')
   FROM (SELECT x.id,x.owner,x.state,x.revision,x.updated_at,y.trip,y.miles,y.amount,z.method,z.state AS payment_state
    FROM custom_u_mileage.claims x JOIN custom_u_mileage.trips y ON (y.claim,y.revision)=(x.id,x.revision)
    LEFT JOIN custom_u_mileage.settlement z ON z.claim=x.id
    WHERE x.test=tst AND (x.owner=a OR admin) ORDER BY x.updated_at DESC LIMIT 100) q));
 END IF;
 ident:=(p->>'id')::uuid;
 IF ident IS NULL THEN RETURN jsonb_build_object('error','INVALID_MILEAGE_INPUT'); END IF;
 SELECT * INTO c FROM custom_u_mileage.claims WHERE id=ident AND test=tst AND (owner=a OR admin) FOR UPDATE;
 IF ops='submit' THEN
  ver:=(p->>'revision')::int;
  IF ver IS NULL OR ver<0 OR (c.id IS NULL AND ver<>0) OR
   (c.id IS NOT NULL AND (c.owner<>a OR c.state<>'returned' OR c.revision<>ver))
  THEN RETURN jsonb_build_object('error','SUBMIT_STATE_CHANGED'); END IF;
  tdate:=(p->>'trip')::date;
  reason:=btrim(p->>'purpose');
  SELECT * INTO v FROM custom_u_mileage.vehicles WHERE id=(p->>'vehicle')::uuid AND test=tst AND employee=a AND active;
  IF v.id IS NULL OR tdate IS NULL OR NOT tdate BETWEEN '2020-01-01' AND nowday OR coalesce(length(reason),0) NOT BETWEEN 3 AND 400
   OR coalesce(p->>'unit','') NOT IN ('mi','km')
   OR coalesce(p->>'opening','') !~ '^[0-9]{1,8}(\.[0-9]{1,4})?$'
   OR coalesce(p->>'closing','') !~ '^[0-9]{1,8}(\.[0-9]{1,4})?$'
   OR coalesce(p->>'excluded','') !~ '^[0-9]{1,8}(\.[0-9]{1,4})?$'
  THEN RETURN jsonb_build_object('error','INVALID_TRIP'); END IF;
  m1:=(p->>'opening')::numeric;m2:=(p->>'closing')::numeric;ex:=(p->>'excluded')::numeric;
  IF m2-m1-ex<=0 THEN RETURN jsonb_build_object('error','CHECK_ODOMETER_READINGS'); END IF;
  SELECT * INTO rate FROM custom_u_mileage.prices
   WHERE test=tst AND fuel=v.fuel AND effective BETWEEN tdate-6 AND tdate ORDER BY effective DESC LIMIT 1;
  IF rate.effective IS NULL THEN RETURN jsonb_build_object('error','FUEL_RATE_REQUIRED'); END IF;
  mil:=(m2-m1-ex)/CASE WHEN p->>'unit'='km' THEN 1.609344::numeric ELSE 1 END;
  amt:=round(mil/v.mpg*rate.price,2);
  IF amt<=0 THEN RETURN jsonb_build_object('error','AMOUNT_ROUNDS_TO_ZERO'); END IF;
  IF coalesce(length(p->>'opening_photo'),0) NOT BETWEEN 20 AND 1600000
   OR coalesce(length(p->>'closing_photo'),0) NOT BETWEEN 20 AND 1600000
  THEN RETURN jsonb_build_object('error','PAIRED_PHOTOS_REQUIRED'); END IF;
  e1:=decode(p->>'opening_photo','base64');e2:=decode(p->>'closing_photo','base64');
  h1:=encode(sha256(e1),'hex');h2:=encode(sha256(e2),'hex');
  IF h1=h2 OR left(encode(substring(e1,1,3),'hex'),6)<>'ffd8ff'
   OR left(encode(substring(e2,1,3),'hex'),6)<>'ffd8ff'
  THEN RETURN jsonb_build_object('error','DISTINCT_JPEG_EVIDENCE_REQUIRED'); END IF;
  ver:=ver+1;
  IF c.id IS NULL THEN
   INSERT INTO custom_u_mileage.claims(id,owner,test,state,revision) VALUES(ident,a,tst,'submitted',ver);
  ELSE
   UPDATE custom_u_mileage.claims SET state='submitted',revision=ver,reviewer=NULL,note=NULL,updated_at=now() WHERE id=ident;
  END IF;
  INSERT INTO custom_u_mileage.trips VALUES(ident,ver,tdate,v.id,v.name,reason,m1,m2,ex,p->>'unit',mil,v.fuel,v.mpg,rate.price,rate.effective,rate.source,amt);
  INSERT INTO custom_u_mileage.evidence VALUES(ident,ver,'opening',h1,e1),(ident,ver,'closing',h2,e2);
  INSERT INTO custom_u_mileage.audit(claim,actor,revision,action) VALUES(ident,a,ver,CASE WHEN ver=1 THEN 'submitted' ELSE 'resubmitted' END);
  RETURN jsonb_build_object('id',ident,'revision',ver,'amount',amt,'state','submitted');
 END IF;
 IF c.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO trip FROM custom_u_mileage.trips WHERE claim=c.id AND revision=c.revision;
 SELECT * INTO s FROM custom_u_mileage.settlement WHERE claim=c.id;
 IF ops='get' THEN
  RETURN jsonb_build_object('claim',to_jsonb(c),'trip',to_jsonb(trip),
   'settlement',CASE WHEN s.claim IS NOT NULL THEN to_jsonb(s)-'payment_ref' END,
   'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('action',z.action,'at',z.at,'revision',z.revision) ORDER BY z.id),'[]') FROM custom_u_mileage.audit z WHERE z.claim=c.id));
 END IF;
 ver:=(p->>'revision')::int;
 IF c.revision IS DISTINCT FROM ver THEN RETURN jsonb_build_object('error','CLAIM_VERSION_CONFLICT'); END IF;
 IF ops='image' THEN
  SELECT image INTO e1 FROM custom_u_mileage.evidence WHERE claim=c.id AND revision=ver AND slot=p->>'slot';
  IF e1 IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  RETURN jsonb_build_object('jpeg',encode(e1,'base64'));
 END IF;
 IF NOT admin OR c.owner=a THEN RETURN jsonb_build_object('error','INDEPENDENT_ADMIN_REQUIRED'); END IF;
 IF ops='review' THEN
  reason:=btrim(p->>'note');
  IF c.state<>'submitted' OR coalesce(p->>'decision','') NOT IN ('approved','returned') OR coalesce(length(reason),0)>500
   OR (p->>'decision'='returned' AND coalesce(length(reason),0)<3)
   OR (p->>'decision'='approved' AND (p->'opening_verified' IS DISTINCT FROM 'true'::jsonb OR p->'closing_verified' IS DISTINCT FROM 'true'::jsonb
    OR (SELECT count(*) FROM custom_u_mileage.evidence WHERE claim=c.id AND revision=ver)<>2))
  THEN RETURN jsonb_build_object('error','CONFIRM_BOTH_READINGS_OR_RETURN'); END IF;
  UPDATE custom_u_mileage.claims SET state=p->>'decision',reviewer=a,note=reason,updated_at=now() WHERE id=c.id;
  INSERT INTO custom_u_mileage.audit(claim,actor,revision,action,note) VALUES(c.id,a,ver,p->>'decision',reason);
  RETURN jsonb_build_object('state',p->>'decision');
 END IF;
 IF c.state<>'approved' THEN RETURN jsonb_build_object('error','APPROVED_CLAIM_REQUIRED'); END IF;
 IF ops='cash' THEN
  IF s.method='cash' THEN RETURN jsonb_build_object('state',s.state,'method',s.method); END IF;
  IF s.claim IS NOT NULL THEN RETURN jsonb_build_object('error','SETTLEMENT_METHOD_ALREADY_SELECTED'); END IF;
  INSERT INTO custom_u_mileage.settlement(claim,method,state,assigned_by) VALUES(c.id,'cash','pending',a);
  INSERT INTO custom_u_mileage.audit(claim,actor,revision,action) VALUES(c.id,a,ver,'cash_selected');
  RETURN jsonb_build_object('state','pending','method','cash');
 END IF;
 IF ops='cancel' THEN
  reason:=btrim(p->>'note');
  IF s.state IS DISTINCT FROM 'pending' OR s.method IS DISTINCT FROM 'cash' OR coalesce(length(reason),0) NOT BETWEEN 3 AND 500
  THEN RETURN jsonb_build_object('error','PENDING_CASH_AND_REASON_REQUIRED'); END IF;
  DELETE FROM custom_u_mileage.settlement WHERE claim=c.id;
  INSERT INTO custom_u_mileage.audit(claim,actor,revision,action,note) VALUES(c.id,a,ver,'cash_cancelled',reason);
  RETURN jsonb_build_object('cancelled',true);
 END IF;
 IF ops='cash_paid' THEN
  tdate:=(p->>'paid_on')::date;ref:=btrim(p->>'signed_receipt_ref');
  IF tst THEN RETURN jsonb_build_object('error','TEST_SETTLEMENT_NEVER_RECORDS_REAL_PAYMENT'); END IF;
  IF s.method IS DISTINCT FROM 'cash' OR s.state IS DISTINCT FROM 'pending'
   OR tdate IS NULL OR tdate NOT BETWEEN trip.trip AND nowday
   OR coalesce(length(ref),0) NOT BETWEEN 3 AND 160 OR p->'receipt_confirmed' IS DISTINCT FROM 'true'::jsonb
  THEN RETURN jsonb_build_object('error','SIGNATURE_AND_CASH_HANDOVER_REQUIRED'); END IF;
  UPDATE custom_u_mileage.settlement SET state='paid',paid_on=tdate,payment_ref=ref WHERE claim=c.id;
  INSERT INTO custom_u_mileage.audit(claim,actor,revision,action,note) VALUES(c.id,a,ver,'cash_paid',ref);
  RETURN jsonb_build_object('state','paid','method','cash');
 END IF;
 RETURN jsonb_build_object('error','INVALID_MILEAGE_INPUT');
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('error','MILEAGE_RECORD_ALREADY_EXISTS');
 WHEN invalid_parameter_value OR data_exception OR check_violation OR not_null_violation THEN RETURN jsonb_build_object('error','INVALID_MILEAGE_INPUT');
END $$;
REVOKE ALL ON FUNCTION public.custom_u_mileage_claims_168(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_mileage_claims_168(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
