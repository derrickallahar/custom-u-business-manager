-- Apply the reviewed cut-off to later imports in both the individual and split
-- payment paths, even when a stale browser submits an earlier ledger date.
CREATE OR REPLACE FUNCTION custom_u_production.legacy_import_date_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cutoff date;
BEGIN
 SELECT (e.data#>>'{supplement,as_of}')::date INTO cutoff
 FROM custom_u_production.legacy_entries_111 e WHERE e.id=NEW.entry_id;
 IF cutoff IS NOT NULL AND ((NEW.data->>'effective_date') IS NULL OR (NEW.data->>'effective_date')::date<cutoff)
 THEN RAISE EXCEPTION 'LEGACY_DATE_OUTSIDE_PERIOD' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION custom_u_production.legacy_import_date_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER legacy_import_date_guard BEFORE INSERT ON custom_u_production.legacy_events_111
FOR EACH ROW EXECUTE FUNCTION custom_u_production.legacy_import_date_guard();
