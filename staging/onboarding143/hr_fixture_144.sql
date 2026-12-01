-- STAGING FIXTURE ONLY. Never apply to production.
BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM auth.users WHERE email NOT LIKE '%@onboarding.example.invalid') OR to_regclass('custom_u_production.hr_records_115') IS NOT NULL THEN RAISE EXCEPTION 'FICTIONAL_STAGING_REQUIRED';END IF;END $$;
CREATE TABLE custom_u_production.hr_records_115(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text NOT NULL,employee_id uuid,data jsonb NOT NULL);
ALTER TABLE custom_u_production.hr_records_115 ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_private ON custom_u_production.hr_records_115 TO authenticated USING(false) WITH CHECK(false);
REVOKE ALL ON custom_u_production.hr_records_115 FROM PUBLIC,anon,authenticated;
INSERT INTO custom_u_production.hr_records_115(kind,employee_id,data) SELECT 'manager',id,'{"active":true}'::jsonb FROM auth.users WHERE email IN ('manager@onboarding.example.invalid','reviewer@onboarding.example.invalid','other-manager@onboarding.example.invalid');
COMMIT;
