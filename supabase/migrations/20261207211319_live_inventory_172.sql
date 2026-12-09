-- Live Inventory 172: reuse the tested 122 stock ledger, with no seed records.
-- Retain the current document/backup chain and append only inventory permissions.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(900122);
DO $$ DECLARE t text; BEGIN
 IF obj_description(to_regnamespace('custom_u_production'),'pg_namespace') IS DISTINCT FROM 'Custom U production identity foundation 090'
 OR to_regprocedure('public.custom_u_workspace_snapshot_142()') IS NULL THEN RAISE EXCEPTION 'CURRENT_WORKSPACE_SNAPSHOT_REQUIRED'; END IF;
 FOREACH t IN ARRAY ARRAY['inventory_items_122','inventory_moves_122','inventory_audit_122'] LOOP
  IF to_regclass('custom_u_production.'||t) IS NOT NULL AND obj_description(to_regclass('custom_u_production.'||t),'pg_class') IS DISTINCT FROM 'Custom U inventory 122' THEN RAISE EXCEPTION 'INVENTORY_TABLE_REVIEW_REQUIRED'; END IF;
 END LOOP;
END $$;
CREATE TABLE IF NOT EXISTS custom_u_production.inventory_items_122 (
 id uuid PRIMARY KEY, serial bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 barcode text NOT NULL UNIQUE, is_test boolean NOT NULL,
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'), active boolean NOT NULL DEFAULT true,
 quantity numeric(15,3) NOT NULL DEFAULT 0 CHECK(quantity BETWEEN 0 AND 999999999.999),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS custom_u_production.inventory_moves_122 (
 id uuid PRIMARY KEY, serial bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 item_id uuid NOT NULL REFERENCES custom_u_production.inventory_items_122(id),
 kind text NOT NULL CHECK(kind IN ('receive','issue','count')),
 quantity numeric(15,3) NOT NULL CHECK(quantity>=0), delta numeric(15,3) NOT NULL,
 before_quantity numeric(15,3) NOT NULL CHECK(before_quantity>=0),
 after_quantity numeric(15,3) NOT NULL CHECK(after_quantity>=0),
 reference text NOT NULL, reason text NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id), actor_label text NOT NULL, happened_at timestamptz NOT NULL DEFAULT now(),
 request jsonb NOT NULL, item_version integer NOT NULL,
 CHECK(after_quantity=before_quantity+delta), UNIQUE(item_id,item_version)
);
CREATE TABLE IF NOT EXISTS custom_u_production.inventory_audit_122 (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,item_id uuid NOT NULL REFERENCES custom_u_production.inventory_items_122(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),happened_at timestamptz NOT NULL DEFAULT now(),
 operation text NOT NULL CHECK(operation IN ('create','edit','move')),
 movement_id uuid REFERENCES custom_u_production.inventory_moves_122(id),before_record jsonb,after_record jsonb NOT NULL
);
COMMENT ON TABLE custom_u_production.inventory_items_122 IS 'Custom U inventory 122';
COMMENT ON TABLE custom_u_production.inventory_moves_122 IS 'Custom U inventory 122';
COMMENT ON TABLE custom_u_production.inventory_audit_122 IS 'Custom U inventory 122';
CREATE INDEX IF NOT EXISTS inventory_mode_122 ON custom_u_production.inventory_items_122(is_test,active);
CREATE INDEX IF NOT EXISTS inventory_history_122 ON custom_u_production.inventory_moves_122(item_id,serial DESC);
ALTER TABLE custom_u_production.inventory_items_122 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.inventory_items_122 FORCE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.inventory_moves_122 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.inventory_moves_122 FORCE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.inventory_audit_122 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.inventory_audit_122 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.inventory_items_122,custom_u_production.inventory_moves_122,custom_u_production.inventory_audit_122 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE custom_u_production.inventory_items_122_serial_seq,custom_u_production.inventory_moves_122_serial_seq,custom_u_production.inventory_audit_122_id_seq FROM PUBLIC,anon,authenticated;
-- Preserve the installed permission catalogue while appending explicit inventory grants.
DO $$ DECLARE def text; BEGIN
 IF to_regprocedure('custom_u_production.permission_keys_before_122()') IS NULL THEN
  def:=pg_get_functiondef('custom_u_production.permission_keys_102()'::regprocedure);
  EXECUTE replace(def,'FUNCTION custom_u_production.permission_keys_102(','FUNCTION custom_u_production.permission_keys_before_122(');
 END IF;
END $$;
CREATE OR REPLACE FUNCTION custom_u_production.permission_keys_102() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ARRAY(SELECT DISTINCT k FROM unnest(custom_u_production.permission_keys_before_122()||ARRAY['inventory.view','inventory.receive','inventory.issue']) k ORDER BY k);
$$;
CREATE OR REPLACE FUNCTION custom_u_production.inventory_item_json_122(r custom_u_production.inventory_items_122) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT to_jsonb(r)||jsonb_build_object('quantity',r.quantity::text);
$$;
CREATE OR REPLACE FUNCTION custom_u_production.inventory_move_json_122(r custom_u_production.inventory_moves_122) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT to_jsonb(r)||jsonb_build_object('quantity',r.quantity::text,'delta',r.delta::text,'before_quantity',r.before_quantity::text,'after_quantity',r.after_quantity::text);
$$;
CREATE OR REPLACE FUNCTION custom_u_production.inventory_data_122(d jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text;v text; BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR NOT(d ?& ARRAY['name','variant','kind','unit','location','reorder_level','notes']) OR (SELECT count(*) FROM jsonb_object_keys(d))<>7 THEN RETURN NULL; END IF;
 FOREACH k IN ARRAY ARRAY['name','variant','kind','unit','location','reorder_level','notes'] LOOP
  IF jsonb_typeof(d->k) IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
  v:=d->>k;
  IF v<>btrim(v) OR length(v)>(CASE k WHEN 'notes' THEN 1000 WHEN 'name' THEN 160 ELSE 120 END) OR v ~ '[[:cntrl:]]' THEN RETURN NULL; END IF;
 END LOOP;
 IF length(d->>'name')<1 OR d->>'kind' NOT IN ('item','material') OR d->>'unit' NOT IN ('each','sheet','box','pack','roll','ft','m','sqft','sqm','ml','l','kg') OR d->>'reorder_level' !~ '^(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?$' THEN RETURN NULL; END IF;
 IF d->>'unit' IN ('each','sheet','box','pack','roll') AND (d->>'reorder_level')::numeric<>trunc((d->>'reorder_level')::numeric) THEN RETURN NULL; END IF;
 RETURN d||jsonb_build_object('reorder_level',((d->>'reorder_level')::numeric(15,3))::text);
END $$;
CREATE OR REPLACE FUNCTION custom_u_production.inventory_rpc_122(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE op text;mode_test boolean;admin boolean;ident uuid;mid uuid;r custom_u_production.inventory_items_122;oldrow custom_u_production.inventory_items_122;m custom_u_production.inventory_moves_122;
 d jsonb;rows jsonb;history jsonb;total_count bigint;q text;state text;pg integer;qty numeric;change numeric;requested integer;kind text;original jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 PERFORM 1 FROM custom_u_production.staff_switch_102 WHERE id FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=auth.uid() FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=auth.uid() FOR SHARE;
 IF custom_u_production.can_102('inventory.view') IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 admin:=custom_u_production.session_access_102()->>'role' IS NOT DISTINCT FROM 'admin';
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>8000 THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 op:=p->>'op';
 IF op='list' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p))<>5 OR NOT(p ?& ARRAY['op','mode','q','state','page']) OR jsonb_typeof(p->'mode') IS DISTINCT FROM 'string' OR p->>'mode' NOT IN ('test','live') OR jsonb_typeof(p->'q') IS DISTINCT FROM 'string' OR length(p->>'q')>160 OR jsonb_typeof(p->'state') IS DISTINCT FROM 'string' OR p->>'state' NOT IN ('active','inactive','all','low') OR coalesce(p->>'page','') !~ '^[1-9][0-9]{0,4}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  mode_test:=p->>'mode'='test';q:=lower(btrim(p->>'q'));state:=p->>'state';pg:=(p->>'page')::integer;
  SELECT count(*) INTO total_count FROM custom_u_production.inventory_items_122 i WHERE i.is_test=mode_test AND (state='all' OR (state='inactive' AND NOT i.active) OR (state IN ('active','low') AND i.active)) AND (state<>'low' OR i.quantity<=(i.data->>'reorder_level')::numeric) AND strpos(lower(concat_ws(' ',i.barcode,i.data->>'name',i.data->>'variant',i.data->>'location')),q)>0;
  SELECT coalesce(jsonb_agg(custom_u_production.inventory_item_json_122(x) ORDER BY lower(x.data->>'name'),x.id),'[]') INTO rows FROM (SELECT i.* FROM custom_u_production.inventory_items_122 i WHERE i.is_test=mode_test AND (state='all' OR (state='inactive' AND NOT i.active) OR (state IN ('active','low') AND i.active)) AND (state<>'low' OR i.quantity<=(i.data->>'reorder_level')::numeric) AND strpos(lower(concat_ws(' ',i.barcode,i.data->>'name',i.data->>'variant',i.data->>'location')),q)>0 ORDER BY lower(i.data->>'name'),i.id LIMIT 50 OFFSET (pg-1)*50) x;
  RETURN jsonb_build_object('data',rows,'total',total_count,'page',pg,'checked_at',now());
 END IF;
 IF op='movement' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p))<>2 OR coalesce(p->>'id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  SELECT * INTO m FROM custom_u_production.inventory_moves_122 WHERE id=(p->>'id')::uuid;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  SELECT * INTO r FROM custom_u_production.inventory_items_122 WHERE id=m.item_id;
  RETURN jsonb_build_object('movement',custom_u_production.inventory_move_json_122(m),'data',custom_u_production.inventory_item_json_122(r));
 END IF;
 IF coalesce(p->>'id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 ident:=(p->>'id')::uuid;
 IF op='get' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(p))<>3 OR coalesce(p->>'page','') !~ '^[1-9][0-9]{0,5}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  SELECT * INTO r FROM custom_u_production.inventory_items_122 WHERE id=ident;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  pg:=(p->>'page')::integer;
  SELECT count(*) INTO total_count FROM custom_u_production.inventory_moves_122 WHERE item_id=ident;
  SELECT coalesce(jsonb_agg(custom_u_production.inventory_move_json_122(x) ORDER BY x.serial DESC),'[]') INTO history FROM (SELECT * FROM custom_u_production.inventory_moves_122 WHERE item_id=ident ORDER BY serial DESC LIMIT 50 OFFSET (pg-1)*50) x;
  RETURN jsonb_build_object('data',custom_u_production.inventory_item_json_122(r),'history',history,'total',total_count,'page',pg,'checked_at',now());
 END IF;
 IF op='save' THEN
  IF NOT admin THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p))<>6 OR NOT(p ?& ARRAY['op','id','version','is_test','active','data']) OR jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR coalesce(p->>'version','') !~ '^(0|[1-9][0-9]{0,8})$' OR jsonb_typeof(p->'is_test') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
  d:=custom_u_production.inventory_data_122(p->'data');IF d IS NULL THEN RETURN jsonb_build_object('error','INVALID_ITEM'); END IF;
  requested:=(p->>'version')::integer;
  PERFORM pg_advisory_xact_lock(hashtextextended('inventory-item-122:'||ident::text,0));
  SELECT * INTO oldrow FROM custom_u_production.inventory_items_122 WHERE id=ident FOR UPDATE;
  IF requested=0 THEN
   IF FOUND THEN
    SELECT after_record INTO original FROM custom_u_production.inventory_audit_122 WHERE item_id=ident AND operation='create';
    IF original->'data'=d AND original->'is_test'=p->'is_test' AND original->'active'=p->'active' THEN RETURN jsonb_build_object('data',custom_u_production.inventory_item_json_122(oldrow),'existing',true); END IF;
    RETURN jsonb_build_object('error','ID_CONFLICT');
   END IF;
   INSERT INTO custom_u_production.inventory_items_122(id,barcode,is_test,data,active) VALUES(ident,'PENDING-'||ident::text,(p->>'is_test')::boolean,d,(p->>'active')::boolean) RETURNING * INTO r;
   UPDATE custom_u_production.inventory_items_122 SET barcode='CU-'||(CASE WHEN is_test THEN 'T-' ELSE 'S-' END)||lpad(serial::text,greatest(8,length(serial::text)),'0') WHERE id=ident RETURNING * INTO r;
   INSERT INTO custom_u_production.inventory_audit_122(item_id,actor_id,operation,after_record) VALUES(ident,auth.uid(),'create',custom_u_production.inventory_item_json_122(r));
  ELSE
   IF oldrow.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
   IF oldrow.is_test<>(p->>'is_test')::boolean THEN RETURN jsonb_build_object('error','MODE_LOCKED'); END IF;
   IF oldrow.version<>requested THEN
    IF oldrow.version=requested+1 AND oldrow.data=d AND oldrow.active=(p->>'active')::boolean THEN RETURN jsonb_build_object('data',custom_u_production.inventory_item_json_122(oldrow),'existing',true); END IF;
    RETURN jsonb_build_object('error','VERSION_CONFLICT');
   END IF;
   IF NOT (p->>'active')::boolean AND oldrow.quantity<>0 THEN RETURN jsonb_build_object('error','STOCK_REMAINS'); END IF;
   IF oldrow.data->>'unit'<>d->>'unit' AND EXISTS(SELECT 1 FROM custom_u_production.inventory_moves_122 WHERE item_id=ident) THEN RETURN jsonb_build_object('error','UNIT_LOCKED'); END IF;
   UPDATE custom_u_production.inventory_items_122 SET data=d,active=(p->>'active')::boolean,version=version+1,updated_at=now() WHERE id=ident RETURNING * INTO r;
   INSERT INTO custom_u_production.inventory_audit_122(item_id,actor_id,operation,before_record,after_record) VALUES(ident,auth.uid(),'edit',custom_u_production.inventory_item_json_122(oldrow),custom_u_production.inventory_item_json_122(r));
  END IF;
  RETURN jsonb_build_object('data',custom_u_production.inventory_item_json_122(r),'existing',false);
 END IF;
 IF op<>'move' THEN RETURN jsonb_build_object('error','INVALID_OPERATION'); END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p))<>9 OR NOT(p ?& ARRAY['op','id','request_id','version','kind','quantity','reference','reason','confirm']) OR p->'confirm' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p->'version') IS DISTINCT FROM 'number' OR coalesce(p->>'version','') !~ '^[1-9][0-9]{0,8}$' OR coalesce(p->>'request_id','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR jsonb_typeof(p->'quantity') IS DISTINCT FROM 'string' OR coalesce(p->>'quantity','') !~ '^(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?$' OR jsonb_typeof(p->'kind') IS DISTINCT FROM 'string' OR p->>'kind' NOT IN ('receive','issue','count') THEN RETURN jsonb_build_object('error','INVALID_REQUEST'); END IF;
 kind:=p->>'kind';
 IF (kind='count' AND NOT admin) OR (kind<>'count' AND custom_u_production.can_102('inventory.'||kind) IS DISTINCT FROM true) THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 IF jsonb_typeof(p->'reference') IS DISTINCT FROM 'string' OR length(p->>'reference')>160 OR p->>'reference' ~ '[[:cntrl:]]' OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(p->>'reason')) NOT BETWEEN 3 AND 500 OR p->>'reason' ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('error','REASON_REQUIRED'); END IF;
 qty:=(p->>'quantity')::numeric;IF kind<>'count' AND qty=0 THEN RETURN jsonb_build_object('error','INVALID_QUANTITY'); END IF;
 mid:=(p->>'request_id')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-move-122:'||mid::text,0));
 SELECT * INTO m FROM custom_u_production.inventory_moves_122 WHERE id=mid;
 IF FOUND THEN
  IF m.request<>p OR m.actor_id<>auth.uid() THEN RETURN jsonb_build_object('error','ID_CONFLICT'); END IF;
  SELECT * INTO r FROM custom_u_production.inventory_items_122 WHERE id=m.item_id;
  RETURN jsonb_build_object('data',custom_u_production.inventory_item_json_122(r),'movement',custom_u_production.inventory_move_json_122(m),'existing',true);
 END IF;
 SELECT * INTO oldrow FROM custom_u_production.inventory_items_122 WHERE id=ident FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT oldrow.active THEN RETURN jsonb_build_object('error','ITEM_INACTIVE'); END IF;
 IF oldrow.version<>(p->>'version')::integer THEN RETURN jsonb_build_object('error','VERSION_CONFLICT'); END IF;
 IF oldrow.data->>'unit' IN ('each','sheet','box','pack','roll') AND qty<>trunc(qty) THEN RETURN jsonb_build_object('error','WHOLE_UNITS_REQUIRED'); END IF;
 change:=CASE kind WHEN 'receive' THEN qty WHEN 'issue' THEN -qty ELSE qty-oldrow.quantity END;
 IF oldrow.quantity+change<0 THEN RETURN jsonb_build_object('error','INSUFFICIENT_STOCK'); END IF;
 IF oldrow.quantity+change>999999999.999 THEN RETURN jsonb_build_object('error','QUANTITY_LIMIT'); END IF;
 IF change=0 THEN RETURN jsonb_build_object('error','NO_CHANGE'); END IF;
 UPDATE custom_u_production.inventory_items_122 SET quantity=quantity+change,version=version+1,updated_at=now() WHERE id=ident RETURNING * INTO r;
 INSERT INTO custom_u_production.inventory_moves_122(id,item_id,kind,quantity,delta,before_quantity,after_quantity,reference,reason,actor_id,actor_label,request,item_version)
 VALUES(mid,ident,kind,qty,change,oldrow.quantity,r.quantity,btrim(p->>'reference'),btrim(p->>'reason'),auth.uid(),(SELECT email FROM auth.users WHERE id=auth.uid()),p,r.version) RETURNING * INTO m;
 INSERT INTO custom_u_production.inventory_audit_122(item_id,actor_id,operation,movement_id,before_record,after_record) VALUES(ident,auth.uid(),'move',mid,custom_u_production.inventory_item_json_122(oldrow),custom_u_production.inventory_item_json_122(r));
 RETURN jsonb_build_object('data',custom_u_production.inventory_item_json_122(r),'movement',custom_u_production.inventory_move_json_122(m),'existing',false);
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_inventory_122(payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$SELECT custom_u_production.inventory_rpc_122(payload);$$;
CREATE OR REPLACE FUNCTION custom_u_production.inventory_snapshot_172() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE result jsonb; BEGIN
 IF auth.uid() IS NULL OR custom_u_production.session_access_102()->>'role' IS DISTINCT FROM 'admin' THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 result:=public.custom_u_workspace_snapshot_142();IF result ? 'error' THEN RETURN result; END IF;
 LOCK TABLE custom_u_production.inventory_items_122,custom_u_production.inventory_moves_122,custom_u_production.inventory_audit_122 IN SHARE MODE;
 RETURN result||jsonb_build_object('inventory',jsonb_build_object('items',(SELECT coalesce(jsonb_agg(custom_u_production.inventory_item_json_122(i) ORDER BY i.serial),'[]') FROM custom_u_production.inventory_items_122 i),'movements',(SELECT coalesce(jsonb_agg(custom_u_production.inventory_move_json_122(m) ORDER BY m.serial),'[]') FROM custom_u_production.inventory_moves_122 m),'audit',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM custom_u_production.inventory_audit_122 a)));
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_workspace_snapshot_172() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$SELECT custom_u_production.inventory_snapshot_172();$$;
REVOKE ALL ON FUNCTION custom_u_production.permission_keys_before_122(),custom_u_production.inventory_item_json_122(custom_u_production.inventory_items_122),custom_u_production.inventory_move_json_122(custom_u_production.inventory_moves_122),custom_u_production.inventory_data_122(jsonb),custom_u_production.inventory_rpc_122(jsonb),public.custom_u_inventory_122(jsonb),custom_u_production.inventory_snapshot_172(),public.custom_u_workspace_snapshot_172() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.inventory_rpc_122(jsonb),public.custom_u_inventory_122(jsonb),custom_u_production.inventory_snapshot_172(),public.custom_u_workspace_snapshot_172() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
