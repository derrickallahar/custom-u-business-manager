-- Colour groups only organise items. Stock, audit, history, aliases, product
-- links and labels still belong to the individual inventory records.
CREATE TABLE IF NOT EXISTS custom_u_production.colour_groups_190 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 is_test boolean NOT NULL, source_id uuid UNIQUE, base_variant text NOT NULL,
 item_name text NOT NULL, stock_unit text NOT NULL,
 product_id uuid REFERENCES custom_u_production.products_105(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_colour_base_190 ON custom_u_production.colour_groups_190
 (is_test,lower(regexp_replace(btrim(item_name),'[[:space:]]+',' ','g')),lower(base_variant));
CREATE INDEX IF NOT EXISTS colour_product_190 ON custom_u_production.colour_groups_190(product_id);
CREATE TABLE IF NOT EXISTS custom_u_production.colour_batches_190 (
 request_id uuid PRIMARY KEY, group_id uuid NOT NULL REFERENCES custom_u_production.colour_groups_190(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now(),
 payload jsonb NOT NULL, created_ids uuid[] NOT NULL
);
CREATE INDEX IF NOT EXISTS colour_batch_group_190 ON custom_u_production.colour_batches_190(group_id);
CREATE INDEX IF NOT EXISTS colour_batch_actor_190 ON custom_u_production.colour_batches_190(actor_id);
CREATE TABLE IF NOT EXISTS custom_u_production.colour_members_190 (
 item_id uuid PRIMARY KEY REFERENCES custom_u_production.inventory_items_122(id),
 group_id uuid NOT NULL REFERENCES custom_u_production.colour_groups_190(id),
 colour text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS colour_group_member_190 ON custom_u_production.colour_members_190(group_id,lower(colour));
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['colour_groups_190','colour_batches_190','colour_members_190'] LOOP
  EXECUTE format('ALTER TABLE custom_u_production.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON custom_u_production.%I FROM PUBLIC,anon,authenticated',t);
  IF NOT EXISTS(SELECT FROM pg_policies WHERE schemaname='custom_u_production' AND tablename=t
    AND policyname='colour_procedures_only_190') THEN
   EXECUTE format('CREATE POLICY colour_procedures_only_190 ON custom_u_production.%I
      AS RESTRICTIVE FOR ALL TO anon,authenticated USING (false) WITH CHECK (false)',t);
  END IF;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION custom_u_production.colour_summary_190(gid uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('base_variant',g.base_variant,'source_id',g.source_id,'items',
   (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'barcode',i.barcode,'name',i.data->>'name','unit',i.data->>'unit','location',i.data->>'location',
    'variant',i.data->>'variant','active',i.active,'quantity',i.quantity::text,
    'colour',CASE WHEN g.base_variant<>'' AND starts_with(i.data->>'variant',g.base_variant||' - ')
        THEN substr(i.data->>'variant',length(g.base_variant)+4)
        ELSE coalesce(nullif(i.data->>'variant',''),m.colour) END)
     ORDER BY i.active DESC, lower(i.data->>'variant'),i.id),'[]'::jsonb)
    FROM custom_u_production.colour_members_190 m
    JOIN custom_u_production.inventory_items_122 i ON i.id=m.item_id AND i.is_test=g.is_test
    WHERE m.group_id=g.id))
 FROM custom_u_production.colour_groups_190 g WHERE g.id=gid
$$;
REVOKE ALL ON FUNCTION custom_u_production.colour_summary_190(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.stock_colours_190(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='25s' AS $$
DECLARE
 uid uuid:=auth.uid(); action text:=p->>'op'; practice boolean; me jsonb;
 src uuid; rid uuid; target uuid; base text; col text; spec text; loc text; qty text; prod uuid;
 template_data jsonb; d jsonb; entry jsonb; res jsonb; detail jsonb; info jsonb;
 seen text[]:='{}'; ids uuid[]:='{}'; normal_name text; original text;
 g custom_u_production.colour_groups_190%ROWTYPE;
 batch custom_u_production.colour_batches_190%ROWTYPE;
 current_card custom_u_production.stock_cards_188%ROWTYPE;
BEGIN
 IF uid IS NULL THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 PERFORM 1 FROM custom_u_production.staff_switch_102 WHERE id FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=uid FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=uid FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF me IS NULL OR custom_u_production.can_102('inventory.view') IS NOT TRUE THEN
   RETURN '{"error":"ACCESS_DENIED"}';
 END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p->>'mode','') NOT IN ('live','test')
    OR octet_length(p::text)>32000 THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 practice:=p->>'mode'='test';
 IF action IN ('get','detail') THEN
  IF p-ARRAY['id','op','mode','page']<>'{}'::jsonb OR p->>'id' IS NULL THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  src:=(p->>'id')::uuid;
  detail:=custom_u_production.stocktake_188(p||'{"op":"get"}'::jsonb);
  IF detail?'error' THEN RETURN detail; END IF;
  SELECT a.* INTO g FROM custom_u_production.colour_groups_190 a WHERE a.is_test=practice AND
   (a.source_id=src OR a.id=(SELECT m.group_id FROM custom_u_production.colour_members_190 m WHERE m.item_id=src));
  IF FOUND THEN info:=custom_u_production.colour_summary_190(g.id); END IF;
  IF action='detail' THEN RETURN detail||jsonb_build_object('colours',info); END IF;
  RETURN jsonb_build_object('data',info);
 END IF;
 IF action IS DISTINCT FROM 'create' OR
    p-ARRAY['op','mode','request_id','source_id','version','base_variant','template','rows','confirm']<>'{}'::jsonb
    OR NOT (p ?& ARRAY['source_id','version','template']) OR p->'confirm' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_typeof(p->'rows') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'rows') NOT BETWEEN 1 AND 24
    OR jsonb_typeof(p->'base_variant') IS DISTINCT FROM 'string' OR p->>'request_id' IS NULL
    OR lower(p->>'request_id') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 IF coalesce(me->>'role','')<>'admin' AND
    (custom_u_production.can_102('inventory.receive') IS NOT TRUE OR custom_u_production.can_102('inventory.issue') IS NOT TRUE)
    THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 rid:=(p->>'request_id')::uuid;
 src:=(p->>'source_id')::uuid;
 PERFORM pg_advisory_xact_lock(188,CASE WHEN practice THEN 1 ELSE 0 END);
 SELECT b.* INTO batch FROM custom_u_production.colour_batches_190 b WHERE b.request_id=rid;
 IF FOUND THEN
  IF batch.actor_id<>uid OR batch.payload<>p THEN RETURN '{"error":"ID_CONFLICT"}'; END IF;
  RETURN jsonb_build_object('data',custom_u_production.colour_summary_190(batch.group_id),
                             'created_ids',batch.created_ids,'existing',true);
 END IF;
 IF p->>'base_variant' ~ '[[:cntrl:]]' THEN RETURN '{"error":"INVALID_ITEM"}'; END IF;
 base:=regexp_replace(btrim(p->>'base_variant'),'[[:space:]]+',' ','g');
 IF src IS NULL THEN
  IF p->'version'<>'null'::jsonb THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  template_data:=custom_u_production.inventory_data_122(p->'template');
  IF template_data IS NULL OR regexp_replace(template_data->>'variant','[[:space:]]+',' ','g')<>base
   THEN RETURN '{"error":"INVALID_ITEM"}'; END IF;
 ELSE
  IF p->'template'<>'null'::jsonb OR jsonb_typeof(p->'version') IS DISTINCT FROM 'number'
    OR p->>'version' !~ '^(0|[1-9][0-9]{0,8})$' THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  PERFORM 1 FROM custom_u_production.inventory_items_122 i WHERE i.id=src AND i.is_test=practice FOR UPDATE;
  SELECT c.* INTO current_card FROM custom_u_production.stock_cards_188 c WHERE c.id=src AND c.is_test=practice;
  IF NOT FOUND THEN RETURN '{"error":"NOT_FOUND"}'; END IF;
  IF NOT current_card.active THEN RETURN '{"error":"ITEM_INACTIVE"}'; END IF;
  IF current_card.version<>(p->>'version')::integer THEN RETURN '{"error":"VERSION_CONFLICT"}'; END IF;
  template_data:=current_card.data; prod:=current_card.product_id;
  SELECT a.* INTO g FROM custom_u_production.colour_groups_190 a WHERE a.is_test=practice AND
    (a.source_id=src OR a.id=(SELECT m.group_id FROM custom_u_production.colour_members_190 m WHERE m.item_id=src));
  IF FOUND THEN
   IF g.base_variant<>base OR g.stock_unit<>template_data->>'unit' OR g.item_name<>template_data->>'name'
    OR g.product_id IS DISTINCT FROM prod THEN RETURN '{"error":"GROUP_CHANGED"}'; END IF;
  ELSE
   original:=regexp_replace(btrim(template_data->>'variant'),'[[:space:]]+',' ','g');
   IF original<>'' AND base<>original AND NOT starts_with(base,original||' - ') THEN RETURN '{"error":"INVALID_ITEM"}'; END IF;
  END IF;
 END IF;
 normal_name:=lower(regexp_replace(btrim(template_data->>'name'),'[[:space:]]+',' ','g'));
 IF prod IS NOT NULL THEN
  PERFORM 1 FROM custom_u_production.products_105 WHERE id=prod AND active FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"NOT_STOCKABLE"}'; END IF;
 END IF;

 -- Validate the whole sheet before reserving any label numbers.
 FOR entry IN SELECT value FROM jsonb_array_elements(p->'rows') LOOP
  IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR entry-ARRAY['colour','quantity','location']<>'{}'::jsonb
    OR jsonb_typeof(entry->'colour') IS DISTINCT FROM 'string' OR jsonb_typeof(entry->'quantity') IS DISTINCT FROM 'string'
    OR jsonb_typeof(entry->'location') IS DISTINCT FROM 'string' OR (entry->>'colour')~'[[:cntrl:]]' OR (entry->>'location')~'[[:cntrl:]]'
     THEN RETURN '{"error":"INVALID_COLOUR"}'; END IF;
  col:=regexp_replace(btrim(entry->>'colour'),'[[:space:]]+',' ','g');
  qty:=entry->>'quantity'; loc:=btrim(entry->>'location');
  spec:=concat_ws(' - ',nullif(base,''),col);
  IF col='' OR length(col)>60 OR length(spec)>120 OR length(loc)>120 THEN RETURN '{"error":"INVALID_COLOUR"}'; END IF;
  IF lower(col)=ANY(seen) THEN RETURN '{"error":"DUPLICATE_COLOUR"}'; END IF;
  seen:=array_append(seen,lower(col));
  IF qty !~ '^(0|[1-9][0-9]{0,8})([.][0-9]{1,3})?$' THEN RETURN '{"error":"INVALID_OPENING"}'; END IF;
  IF template_data->>'unit' IN ('each','sheet','box','pack','roll') AND qty::numeric<>trunc(qty::numeric)
   THEN RETURN '{"error":"WHOLE_UNITS_REQUIRED"}'; END IF;
  IF EXISTS(SELECT FROM custom_u_production.stock_cards_188 i WHERE i.is_test=practice AND
    (i.product_id=prod OR lower(regexp_replace(btrim(i.data->>'name'),'[[:space:]]+',' ','g'))=normal_name)
    AND lower(regexp_replace(btrim(i.data->>'variant'),'[[:space:]]+',' ','g'))=lower(spec))
    OR EXISTS(SELECT FROM custom_u_production.colour_members_190 m WHERE m.group_id=g.id AND lower(m.colour)=lower(col))
    THEN RETURN jsonb_build_object('error','DUPLICATE_COLOUR','colour',col); END IF;
 END LOOP;
 IF g.id IS NULL THEN
  IF EXISTS(SELECT FROM custom_u_production.colour_groups_190 a WHERE a.is_test=practice AND
     lower(regexp_replace(btrim(a.item_name),'[[:space:]]+',' ','g'))=normal_name AND lower(a.base_variant)=lower(base))
     THEN RETURN '{"error":"GROUP_EXISTS"}'; END IF;
  INSERT INTO custom_u_production.colour_groups_190(is_test,source_id,base_variant,item_name,stock_unit,product_id)
   VALUES(practice,src,base,template_data->>'name',template_data->>'unit',prod) RETURNING * INTO g;
 END IF;

 -- Each colour is an ordinary stock item. A nested failure raises to the
 -- exception handler so neither a partial set nor a partial receipt survives.
 FOR entry IN SELECT value FROM jsonb_array_elements(p->'rows') LOOP
  col:=regexp_replace(btrim(entry->>'colour'),'[[:space:]]+',' ','g');
  qty:=entry->>'quantity';loc:=btrim(entry->>'location');spec:=concat_ws(' - ',nullif(base,''),col);
  d:=custom_u_production.inventory_data_122(template_data||jsonb_build_object('variant',spec,'location',loc));
  IF d IS NULL THEN res:='{"error":"INVALID_ITEM"}'; RAISE EXCEPTION USING ERRCODE='CU190'; END IF;
  IF prod IS NOT NULL THEN
   res:=custom_u_production.stock_prepare_188(prod,practice,spec,d->>'unit',d->>'kind',uid);
   IF res?'error' THEN RAISE EXCEPTION USING ERRCODE='CU190'; END IF;
   IF res->>'existing' IS DISTINCT FROM 'false' THEN
    res:='{"error":"DUPLICATE_COLOUR"}'; RAISE EXCEPTION USING ERRCODE='CU190';
   END IF;
   target:=(res#>>'{data,id}')::uuid;
   UPDATE custom_u_production.stock_plan_188 SET data=d WHERE id=target AND opened_at IS NULL;
   res:=custom_u_production.stocktake_188(jsonb_build_object('op','opening','mode',p->>'mode','id',target,
      'version',0,'location',loc,'quantity',qty,'confirm',true));
  ELSE
   target:=gen_random_uuid();
   res:=public.custom_u_inventory_opening(jsonb_build_object('op','create','id',target,'is_test',practice,
       'active',true,'data',d,'opening_quantity',qty));
  END IF;
  IF res?'error' THEN RAISE EXCEPTION USING ERRCODE='CU190'; END IF;
  IF res#>>'{data,id}' IS DISTINCT FROM target::text OR (res#>>'{data,quantity}')::numeric IS DISTINCT FROM qty::numeric
   OR res#>>'{data,barcode}' IS NULL THEN RAISE EXCEPTION 'INCOMPLETE_COLOUR_SAVE'; END IF;
  INSERT INTO custom_u_production.colour_members_190(item_id,group_id,colour) VALUES(target,g.id,col);
  ids:=array_append(ids,target);
 END LOOP;
 INSERT INTO custom_u_production.colour_batches_190(request_id,group_id,actor_id,payload,created_ids)
  VALUES(rid,g.id,uid,p,ids);
 RETURN jsonb_build_object('data',custom_u_production.colour_summary_190(g.id),'created_ids',ids,'existing',false);
EXCEPTION WHEN SQLSTATE 'CU190' THEN RETURN jsonb_build_object('error',coalesce(res->>'error','INVALID_ITEM'));
 WHEN invalid_text_representation OR invalid_parameter_value OR numeric_value_out_of_range THEN RETURN '{"error":"INVALID_REQUEST"}';
 WHEN unique_violation THEN RETURN '{"error":"ID_CONFLICT"}';
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_stock_colours_190(payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.stock_colours_190(payload)
$$;
REVOKE ALL ON FUNCTION public.custom_u_stock_colours_190(jsonb),custom_u_production.stock_colours_190(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_stock_colours_190(jsonb),custom_u_production.stock_colours_190(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
