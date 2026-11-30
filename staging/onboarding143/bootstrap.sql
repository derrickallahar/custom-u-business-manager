-- STAGING ONLY: establishes fictional auth/access contracts absent in the old v076 pilot.
-- Never apply to production. Fails before making changes if its schema or accounts exist.
BEGIN;
DO $$ BEGIN
 IF to_regnamespace('custom_u_production') IS NOT NULL OR EXISTS(SELECT 1 FROM auth.users) THEN RAISE EXCEPTION 'EMPTY_STAGING_FIXTURE_REQUIRED';END IF;
END $$;
CREATE SCHEMA custom_u_production;
CREATE TABLE custom_u_production.staff_members(user_id uuid PRIMARY KEY REFERENCES auth.users(id),role text NOT NULL,active boolean NOT NULL DEFAULT true);
CREATE TABLE custom_u_production.staff_access_102(user_id uuid PRIMARY KEY REFERENCES auth.users(id),active boolean NOT NULL DEFAULT true);
ALTER TABLE custom_u_production.staff_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.staff_access_102 ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_private ON custom_u_production.staff_members TO authenticated USING(false) WITH CHECK(false);
CREATE POLICY fixture_private ON custom_u_production.staff_access_102 TO authenticated USING(false) WITH CHECK(false);
REVOKE ALL ON custom_u_production.staff_members,custom_u_production.staff_access_102 FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA custom_u_production TO authenticated;
CREATE FUNCTION custom_u_production.session_access_102() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('user_id',m.user_id,'role',m.role) FROM custom_u_production.staff_members m JOIN auth.users a ON a.id=m.user_id LEFT JOIN custom_u_production.staff_access_102 s ON s.user_id=m.user_id WHERE m.user_id=auth.uid() AND m.active AND (m.role='admin' OR s.active) AND a.email LIKE '%@onboarding.example.invalid' AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<clock_timestamp());
$$;
REVOKE ALL ON FUNCTION custom_u_production.session_access_102() FROM PUBLIC,anon,authenticated;
-- No test password is stored in this file. Seed fictional Auth users separately.
COMMIT;
