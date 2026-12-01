CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA custom_u_production;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE);
CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY REFERENCES auth.users(id),role text NOT NULL,active boolean NOT NULL DEFAULT true);
CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY REFERENCES auth.users(id),active boolean NOT NULL DEFAULT true);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT jsonb_build_object('user_id',user_id,'role',role) FROM custom_u_production.staff_members WHERE user_id=auth.uid() AND active AND coalesce(current_setting('test.network',true),'yes')='yes' $$;
GRANT USAGE ON SCHEMA custom_u_production TO authenticated;

CREATE TABLE custom_u_production.controls_118(key text,kind text,data jsonb);
INSERT INTO custom_u_production.controls_118 VALUES('policy','policy',jsonb_build_object('gateway_hash',encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')));
CREATE TABLE custom_u_production.hr_records_115(id uuid DEFAULT gen_random_uuid(),kind text,employee_id uuid,data jsonb);
INSERT INTO custom_u_production.hr_records_115(kind,data) VALUES('device',jsonb_build_object('digest',repeat('b',64),'active',true));
