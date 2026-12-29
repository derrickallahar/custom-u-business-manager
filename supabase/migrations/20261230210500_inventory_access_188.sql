-- Stock preparation is accessible only via permission-checked procedures.
-- Deny direct access even if table grants are broadened later.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['stock_plan_188','stock_plan_audit_188','stock_alias_188'] LOOP
  IF NOT EXISTS(SELECT FROM pg_policies WHERE schemaname='custom_u_production'
        AND tablename=t AND policyname='stock_procedures_only_188') THEN
   EXECUTE format('CREATE POLICY stock_procedures_only_188 ON custom_u_production.%I
     AS RESTRICTIVE FOR ALL TO anon,authenticated USING (false) WITH CHECK (false)',t);
  END IF;
 END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS stock_alias_linked_by_188 ON custom_u_production.stock_alias_188(linked_by);
CREATE INDEX IF NOT EXISTS stock_alias_removed_by_188 ON custom_u_production.stock_alias_188(removed_by);
CREATE INDEX IF NOT EXISTS stock_plan_product_188 ON custom_u_production.stock_plan_188(product_id);
CREATE INDEX IF NOT EXISTS stock_plan_opened_by_188 ON custom_u_production.stock_plan_188(opened_by);
CREATE INDEX IF NOT EXISTS stock_plan_prepared_by_188 ON custom_u_production.stock_plan_188(prepared_by);
CREATE INDEX IF NOT EXISTS stock_plan_actor_188 ON custom_u_production.stock_plan_audit_188(actor_id);
