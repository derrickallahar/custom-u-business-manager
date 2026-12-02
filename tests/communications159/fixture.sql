CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA custom_u_production;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz);
CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY,role text,active bool);
CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY,active bool);
CREATE TABLE custom_u_production.staff_switch_102(id bool PRIMARY KEY);
INSERT INTO custom_u_production.staff_switch_102 VALUES(true);
CREATE TABLE custom_u_production.hr_records_115(id uuid PRIMARY KEY,kind text,employee_id uuid,data jsonb);
CREATE TABLE custom_u_production.team_records_116(kind text,employee_id uuid,data jsonb);
CREATE TABLE custom_u_production.training_courses_127(id uuid PRIMARY KEY,data jsonb);
CREATE TABLE custom_u_production.training_attempts_127(id uuid PRIMARY KEY,course_id uuid,employee_id uuid,score int,passed bool,answers jsonb);
CREATE TABLE custom_u_production.quotes_097(id uuid PRIMARY KEY,version integer,number text,status text);
CREATE TABLE custom_u_production.invoices_098(id uuid PRIMARY KEY,version integer,number text,status text,is_test bool);
CREATE TABLE custom_u_production.client_catalogues_108(id uuid PRIMARY KEY,version integer,title text,active bool);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT jsonb_build_object('user_id',user_id,'role',role) FROM custom_u_production.staff_members WHERE user_id=auth.uid() AND active
$$;
CREATE FUNCTION custom_u_production.email_access_109(k text,send_required boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT k IN ('quote','invoice','catalogue') AND EXISTS(SELECT 1 FROM custom_u_production.staff_members WHERE user_id=auth.uid() AND active AND role='admin')
$$;
GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
CREATE TABLE IF NOT EXISTS custom_u_production.email_config_109(id boolean PRIMARY KEY DEFAULT true CHECK(id),signing_secret text NOT NULL CHECK(signing_secret ~ '^[a-f0-9]{64}$'));
INSERT INTO custom_u_production.email_config_109 VALUES(true,repeat('a',64)) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS custom_u_production.email_deliveries_109(
 id uuid PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('quote','invoice','catalogue')),document_id uuid NOT NULL,document_version integer NOT NULL CHECK(document_version>0),document_number text NOT NULL,
 recipient text NOT NULL,sender text NOT NULL,reply_to text NOT NULL,subject text NOT NULL,message text NOT NULL,test_delivery boolean NOT NULL,
 pdf_filename text NOT NULL,pdf_sha256 text NOT NULL CHECK(pdf_sha256 ~ '^[a-f0-9]{64}$'),pdf_base64 text NOT NULL,
 state text NOT NULL DEFAULT 'attempted' CHECK(state IN ('attempted','accepted','rejected','uncertain')),
 provider_id text,error_code text,actor_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((state='accepted')=(provider_id IS NOT NULL)),CHECK((state IN ('rejected','uncertain'))=(error_code IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS email_document_recipient_109 ON custom_u_production.email_deliveries_109(kind,document_id,pdf_sha256,recipient,test_delivery) WHERE state<>'rejected';
CREATE TABLE IF NOT EXISTS custom_u_production.email_events_109(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,email_id uuid NOT NULL REFERENCES custom_u_production.email_deliveries_109(id),actor_id uuid NOT NULL,
 happened_at timestamptz NOT NULL DEFAULT now(),from_state text,to_state text NOT NULL,provider_id text,error_code text,record_snapshot jsonb NOT NULL
);
CREATE OR REPLACE FUNCTION custom_u_production.email_hmac_109(message text,key_hex text) RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE key_bytes bytea:=decode(key_hex,'hex');ip bytea:=decode(repeat('36',64),'hex');op bytea:=decode(repeat('5c',64),'hex');i integer;
BEGIN
 IF octet_length(key_bytes)<>32 THEN RAISE EXCEPTION 'INVALID_SIGNING_KEY'; END IF;
 FOR i IN 0..31 LOOP ip:=set_byte(ip,i,get_byte(ip,i)#get_byte(key_bytes,i));op:=set_byte(op,i,get_byte(op,i)#get_byte(key_bytes,i));END LOOP;
 RETURN encode(sha256(op||sha256(ip||convert_to(message,'UTF8'))),'hex');
END $$;
