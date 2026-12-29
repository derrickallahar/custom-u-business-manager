-- An optional sRGB swatch is separate from the stock record and colour name.
-- Retain the initial choices on the receipt so an interrupted save cannot
-- replace a more recent swatch or silently change the original request.
ALTER TABLE custom_u_production.colour_members_190
 ADD COLUMN IF NOT EXISTS hex text CHECK (hex ~ '^#[0-9A-F]{6}$');
ALTER TABLE custom_u_production.colour_batches_190
 ADD COLUMN IF NOT EXISTS shade_choices text[];

CREATE OR REPLACE FUNCTION custom_u_production.colour_summary_190(gid uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('base_variant',g.base_variant,'source_id',g.source_id,'items',
   (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'barcode',i.barcode,'name',i.data->>'name','unit',i.data->>'unit','location',i.data->>'location',
    'hex',m.hex,'variant',i.data->>'variant','active',i.active,'quantity',i.quantity::text,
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

CREATE OR REPLACE FUNCTION custom_u_production.stock_shades_191(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
 uid uuid:=auth.uid(); me jsonb; practice boolean; gid uuid; target uuid;
 original text; chosen text; entry jsonb; res jsonb; clean jsonb:='[]'::jsonb;
 shades text[]:='{}'; receipt custom_u_production.colour_batches_190%ROWTYPE;
BEGIN
 IF uid IS NULL THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p->>'mode','') NOT IN ('live','test')
    OR octet_length(p::text)>32000 THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 practice:=p->>'mode'='test';

 IF p->>'op'='create' THEN
  IF jsonb_typeof(p->'rows') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'rows') NOT BETWEEN 1 AND 24
     THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p->'rows') LOOP
   IF jsonb_typeof(entry)<>'object' OR (entry->>'hex') !~ '^#[0-9a-fA-F]{6}$'
      THEN RETURN '{"error":"INVALID_SHADE"}'; END IF;
   clean:=clean||jsonb_build_array(entry-'hex');
   shades:=array_append(shades,upper(entry->>'hex'));
  END LOOP;
  IF cardinality(array_remove(shades,NULL))=0 THEN shades:=NULL; END IF;
  -- Reuse the existing permission checks, transaction lock, validated stock
  -- creation and exact replay handling. This function runs in that transaction.
  res:=custom_u_production.stock_colours_190(jsonb_set(p,'{rows}',clean));
  IF res?'error' THEN RETURN res; END IF;
  SELECT * INTO STRICT receipt FROM custom_u_production.colour_batches_190
   WHERE request_id=(p->>'request_id')::uuid AND actor_id=uid;
  IF res->>'existing'='true' THEN
   IF receipt.shade_choices IS DISTINCT FROM shades THEN RETURN '{"error":"ID_CONFLICT"}'; END IF;
   RETURN res;
  END IF;
  IF shades IS NULL THEN RETURN res; END IF;
  UPDATE custom_u_production.colour_batches_190 SET shade_choices=shades
   WHERE request_id=receipt.request_id;
  FOR idx IN 1..cardinality(shades) LOOP
   IF shades[idx] IS NOT NULL THEN
    UPDATE custom_u_production.colour_members_190 SET hex=shades[idx]
     WHERE item_id=receipt.created_ids[idx] AND group_id=receipt.group_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'INCOMPLETE_SHADE_SAVE'; END IF;
   END IF;
  END LOOP;
  RETURN jsonb_set(res,'{data}',custom_u_production.colour_summary_190(receipt.group_id));
 END IF;

 IF p->>'op' IS DISTINCT FROM 'shade' OR p-ARRAY['op','mode','id','hex','previous']<>'{}'::jsonb
    OR NOT (p ?& ARRAY['hex','previous']) OR p->>'id' IS NULL
    THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 IF (p->>'hex') !~ '^#[0-9a-fA-F]{6}$' OR (p->>'previous') !~ '^#[0-9a-fA-F]{6}$'
    THEN RETURN '{"error":"INVALID_SHADE"}'; END IF;
 PERFORM 1 FROM custom_u_production.staff_switch_102 WHERE id FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=uid FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=uid FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF me IS NULL OR custom_u_production.can_102('inventory.view') IS NOT TRUE
    OR (coalesce(me->>'role','')<>'admin' AND (custom_u_production.can_102('inventory.receive') IS NOT TRUE
       OR custom_u_production.can_102('inventory.issue') IS NOT TRUE))
    THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;

 target:=(p->>'id')::uuid;
 SELECT m.group_id,m.hex INTO gid,original FROM custom_u_production.colour_members_190 m
 JOIN custom_u_production.colour_groups_190 g ON g.id=m.group_id AND g.is_test=practice
 JOIN custom_u_production.inventory_items_122 i ON i.id=m.item_id AND i.is_test=practice AND i.active
 WHERE m.item_id=target FOR UPDATE OF i,m;
 IF NOT FOUND THEN RETURN '{"error":"NOT_FOUND"}'; END IF;
 chosen:=upper(p->>'hex');
 IF original IS DISTINCT FROM chosen THEN
  IF original IS DISTINCT FROM upper(p->>'previous') THEN RETURN '{"error":"SHADE_CONFLICT"}'; END IF;
  UPDATE custom_u_production.colour_members_190 SET hex=chosen WHERE item_id=target;
 END IF;
 RETURN jsonb_build_object('data',custom_u_production.colour_summary_190(gid));
EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN RETURN '{"error":"INVALID_REQUEST"}';
END $$;

CREATE OR REPLACE FUNCTION public.custom_u_stock_shades_191(payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.stock_shades_191(payload)
$$;
REVOKE ALL ON FUNCTION public.custom_u_stock_shades_191(jsonb),custom_u_production.stock_shades_191(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_stock_shades_191(jsonb),custom_u_production.stock_shades_191(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
