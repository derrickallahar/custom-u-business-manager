-- Reserve internal label numbers without posting zero balances. The ledger
-- receives the reserved ID and barcode only after an explicit opening count.
CREATE TABLE IF NOT EXISTS custom_u_production.stock_plan_188 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 product_id uuid NOT NULL REFERENCES custom_u_production.products_105(id),
 is_test boolean NOT NULL, serial bigint NOT NULL UNIQUE,
 data jsonb NOT NULL, prepared_at timestamptz NOT NULL DEFAULT now(),
 prepared_by uuid REFERENCES auth.users(id),
 opened_at timestamptz, opened_by uuid REFERENCES auth.users(id),
 opening_quantity numeric(15,3), opening_location text,
 CHECK ((opened_at IS NULL AND opened_by IS NULL AND opening_quantity IS NULL AND opening_location IS NULL)
     OR (opened_at IS NOT NULL AND opened_by IS NOT NULL AND opening_quantity IS NOT NULL AND opening_quantity>=0 AND opening_location IS NOT NULL))
);
ALTER TABLE custom_u_production.stock_plan_188
 ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0 CHECK(version>=0),
 ADD COLUMN IF NOT EXISTS updated_at timestamptz;
-- Plans have no ledger item until their first count. Keep edits and archives
-- in a separate audit trail, including the values before the first edit.
CREATE TABLE IF NOT EXISTS custom_u_production.stock_plan_audit_188 (
 item_id uuid NOT NULL REFERENCES custom_u_production.stock_plan_188(id),
 version integer NOT NULL CHECK(version>0),
 actor_id uuid NOT NULL REFERENCES auth.users(id), happened_at timestamptz NOT NULL DEFAULT now(),
 before_record jsonb NOT NULL, after_record jsonb NOT NULL, PRIMARY KEY(item_id,version)
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_variant_188 ON custom_u_production.stock_plan_188
 (is_test,product_id,lower(regexp_replace(btrim(data->>'variant'),'[[:space:]]+',' ','g')));
CREATE TABLE IF NOT EXISTS custom_u_production.stock_alias_188 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),item_id uuid NOT NULL,is_test boolean NOT NULL,
 code text NOT NULL, linked_by uuid NOT NULL REFERENCES auth.users(id),linked_at timestamptz NOT NULL DEFAULT now(),
 removed_at timestamptz,removed_by uuid REFERENCES auth.users(id),
 CHECK (code ~ '^[!-~]{1,120}$' AND upper(code) NOT LIKE 'CU-%')
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_code_188 ON custom_u_production.stock_alias_188(is_test,lower(code)) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS stock_codes_for_item_188 ON custom_u_production.stock_alias_188(item_id) WHERE removed_at IS NULL;
ALTER TABLE custom_u_production.stock_plan_188 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.stock_plan_audit_188 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.stock_alias_188 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.stock_plan_188,custom_u_production.stock_plan_audit_188,
 custom_u_production.stock_alias_188 FROM PUBLIC,anon,authenticated;

-- The manual creation endpoint accepts a client-generated retry ID. Do not
-- allow it to take an ID already reserved for a different label.
CREATE OR REPLACE FUNCTION custom_u_production.guard_stock_id_188() RETURNS trigger
 LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM custom_u_production.stock_plan_188 p WHERE p.id=NEW.id
     AND (p.serial<>NEW.serial OR p.is_test<>NEW.is_test)) THEN
  RAISE EXCEPTION 'STOCK_ID_RESERVED' USING ERRCODE='23505';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION custom_u_production.guard_stock_id_188() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER guard_stock_id_188 BEFORE INSERT ON custom_u_production.inventory_items_122
 FOR EACH ROW EXECUTE FUNCTION custom_u_production.guard_stock_id_188();

-- The stocktake view is private. Existing job pickers still see only saved,
-- counted stock. Supplier codes never replace an issued Custom U label.
CREATE OR REPLACE VIEW custom_u_production.stock_cards_188 WITH (security_invoker=true) AS
 WITH all_items AS (
  SELECT i.id,i.is_test,i.active,i.serial,i.barcode,i.data,i.quantity,i.version,i.created_at,i.updated_at,
    false AS uncounted,p.product_id
  FROM custom_u_production.inventory_items_122 i LEFT JOIN custom_u_production.stock_plan_188 p ON p.id=i.id AND p.is_test=i.is_test
  UNION ALL
  SELECT p.id,p.is_test,p.active,p.serial,'CU-'||(CASE WHEN p.is_test THEN 'T-' ELSE 'S-' END)||
   lpad(p.serial::text,greatest(8,length(p.serial::text)),'0'),p.data,NULL::numeric,p.version,
   p.prepared_at,coalesce(p.updated_at,p.prepared_at),true,p.product_id
  FROM custom_u_production.stock_plan_188 p WHERE p.opened_at IS NULL
 )
 SELECT i.*,ARRAY(SELECT a.code FROM custom_u_production.stock_alias_188 a
   WHERE a.item_id=i.id AND a.is_test=i.is_test AND a.removed_at IS NULL ORDER BY a.linked_at) aliases FROM all_items i;
REVOKE ALL ON custom_u_production.stock_cards_188 FROM PUBLIC,anon,authenticated;

-- Only physical variant hints are exposed. Prices, supplier records, sales
-- quantity bands and decoration options stay out of the stock picker.
CREATE OR REPLACE FUNCTION custom_u_production.stock_axes_188(d jsonb) RETURNS jsonb
 LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE a jsonb; lbl text; v text; values_out text[]; result jsonb:='[]'; z text;
BEGIN
 FOR a IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d#>'{pricing,axes}')='array'
  THEN d#>'{pricing,axes}' ELSE '[]'::jsonb END) LOOP
  lbl:=btrim(a->>'label');
  IF lower(lbl) NOT IN ('size','colour','color','type','material','stock','fabric','capacity','style')
     OR lbl IS NULL OR jsonb_typeof(a->'values') IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
  values_out:=ARRAY[]::text[];
  FOR v IN SELECT btrim(value) FROM jsonb_array_elements_text(a->'values') LOOP
   IF coalesce(v,'')='' OR length(v)>120 OR v ~* '^(price|cost|custom|embroidery|print|engraved|full colou?r( uv)?|n/a)$' THEN CONTINUE;END IF;
   FOREACH z IN ARRAY (CASE upper(v)
    WHEN 'XS-XL' THEN ARRAY['XS','S','M','L','XL'] WHEN 'S-XL' THEN ARRAY['S','M','L','XL']
    WHEN '4XL-5XL' THEN ARRAY['4XL','5XL'] ELSE ARRAY[v] END)
   LOOP
    IF NOT z=ANY(values_out) THEN values_out:=array_append(values_out,z); END IF;
   END LOOP;
  END LOOP;
  IF cardinality(values_out)>0 THEN result:=result||jsonb_build_object('label',lbl,'values',values_out); END IF;
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION custom_u_production.stock_axes_188(jsonb) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE VIEW custom_u_production.stock_products_188 WITH (security_invoker=true) AS
 SELECT s.*,reason='' AS can_prepare,
 EXISTS(SELECT FROM jsonb_array_elements(s.axes) a WHERE jsonb_array_length(a->'values')>1) AS requires_variant
 FROM (
  SELECT id,data->>'name' AS name,data->>'code' AS code,data->>'category' AS category,data->>'unit' AS unit,
   custom_u_production.stock_axes_188(data) AS axes,
   CASE WHEN lower(coalesce(data->>'unit','')) IN ('hr','hour','hours','run','print','service','job')
    OR lower(data->>'category') IN ('labor','labour','artwork','design/creative','shipping','misc. fees')
    OR data->>'name' ~* '(^test[[:space:]]|installation|^apparel application$|^digital flipbook$|^lamination$|^graphic design$)'
    THEN 'Sales option or service. Track the physical material instead.'
    WHEN count(*) OVER (PARTITION BY lower(btrim(data->>'name')))>1 THEN 'Duplicate catalogue name. Review the source products first.'
    ELSE '' END AS reason
  FROM custom_u_production.products_105 WHERE active
 ) s;
REVOKE ALL ON custom_u_production.stock_products_188 FROM PUBLIC,anon,authenticated;

-- Caller checks the staff session. A private deployment can also stage a
-- reviewed list without acting as an employee or creating any stock movements.
CREATE OR REPLACE FUNCTION custom_u_production.stock_prepare_188(
 prod uuid,practice boolean,spec text,u text,k text,actor uuid)
 RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d jsonb; product record; target uuid; label_number bigint; already boolean; variant_key text;
BEGIN
 PERFORM pg_advisory_xact_lock(188,CASE WHEN practice THEN 1 ELSE 0 END);
 PERFORM 1 FROM custom_u_production.products_105 WHERE id=prod AND active FOR SHARE;
 SELECT * INTO product FROM custom_u_production.stock_products_188 WHERE id=prod;
 IF NOT FOUND OR NOT product.can_prepare THEN RETURN '{"error":"NOT_STOCKABLE"}'; END IF;
 IF spec IS NULL OR spec ~ '[[:cntrl:]]' THEN RETURN '{"error":"INVALID_ITEM"}'; END IF;
 spec:=regexp_replace(btrim(spec),'[[:space:]]+',' ','g');
 variant_key:=lower(spec);
 IF spec='' AND product.requires_variant THEN RETURN '{"error":"VARIANT_REQUIRED"}'; END IF;
 d:=custom_u_production.inventory_data_122(jsonb_build_object('name',btrim(product.name),'unit',u,
     'variant',spec,'kind',k,'location','','notes','','reorder_level','0'));
 IF d IS NULL THEN RETURN '{"error":"INVALID_ITEM"}'; END IF;
 SELECT i.id INTO target FROM custom_u_production.stock_cards_188 i
  WHERE i.is_test=practice AND (i.product_id=prod OR lower(btrim(i.data->>'name'))=lower(btrim(product.name)))
  AND lower(regexp_replace(btrim(i.data->>'variant'),'[[:space:]]+',' ','g'))=variant_key
  ORDER BY i.active DESC,i.serial LIMIT 1;
 already:=FOUND;
 IF NOT already THEN
  -- A counted item can have a new variant in the ledger. Do not silently
  -- reuse its original product/variant reservation for another label.
  IF EXISTS(SELECT FROM custom_u_production.stock_plan_188 a
    WHERE a.is_test=practice AND a.product_id=prod
      AND lower(regexp_replace(btrim(a.data->>'variant'),'[[:space:]]+',' ','g'))=variant_key)
    THEN RETURN '{"error":"DUPLICATE_VARIANT"}'; END IF;
  label_number:=nextval(pg_get_serial_sequence('custom_u_production.inventory_items_122','serial')::regclass);
  INSERT INTO custom_u_production.stock_plan_188(product_id,is_test,serial,data,prepared_by)
   VALUES(prod,practice,label_number,d,actor) RETURNING id INTO target;
 END IF;
 RETURN (SELECT jsonb_build_object('existing',already,'data',to_jsonb(i)||jsonb_build_object('quantity',i.quantity::text))
    FROM custom_u_production.stock_cards_188 i WHERE i.id=target AND i.is_test=practice);
END $$;
REVOKE ALL ON FUNCTION custom_u_production.stock_prepare_188(uuid,boolean,text,text,text,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION custom_u_production.stocktake_188(p jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' SET statement_timeout='15s' AS $$
DECLARE
 uid uuid:=auth.uid(); op text:=p->>'op'; practice boolean; mgr boolean; full_access boolean;
 me jsonb; pg int; q text; state text; item uuid; code_in text; loc text; qty numeric; d jsonb;
 pending custom_u_production.stock_plan_188%ROWTYPE; card custom_u_production.stock_cards_188%ROWTYPE;
 saved custom_u_production.inventory_items_122%ROWTYPE; docs jsonb; result jsonb; ids uuid[]; ref uuid;
 edited custom_u_production.stock_plan_188%ROWTYPE; variant_key text;
BEGIN
 IF uid IS NULL THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 PERFORM 1 FROM custom_u_production.staff_switch_102 WHERE id FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=uid FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=uid FOR SHARE;
 me:=custom_u_production.session_access_102();
 IF me IS NULL OR custom_u_production.can_102('inventory.view') IS NOT TRUE THEN RETURN '{"error":"ACCESS_DENIED"}'; END IF;
 mgr:=coalesce(me->>'role'='admin',false);
 full_access:=mgr OR (custom_u_production.can_102('inventory.receive') IS TRUE AND custom_u_production.can_102('inventory.issue') IS TRUE);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>12000
    OR coalesce(p->>'mode','') NOT IN ('live','test') OR op IS NULL THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 practice:=p->>'mode'='test';
 IF op IN ('catalogue','prepare') AND (NOT full_access OR NOT mgr AND custom_u_production.can_102('products.view') IS NOT TRUE)
   OR op IN ('link','opening') AND NOT full_access OR op IN ('unlink','edit') AND NOT mgr THEN
  RETURN '{"error":"ACCESS_DENIED"}';
 END IF;
 IF op='catalogue' THEN
  IF p-ARRAY['op','mode']<>'{}'::jsonb THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  RETURN (
   WITH stock AS MATERIALIZED (SELECT * FROM custom_u_production.stock_cards_188 WHERE is_test=practice)
   SELECT jsonb_build_object('data',coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('items',(
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'variant',i.data->>'variant','barcode',i.barcode,
     'active',i.active,'uncounted',i.uncounted) ORDER BY i.data->>'variant',i.id),'[]') FROM stock i
     WHERE i.product_id=x.id OR (i.product_id IS NULL AND lower(btrim(i.data->>'name'))=lower(btrim(x.name)))))
    ORDER BY lower(x.name),x.id),'[]')) FROM custom_u_production.stock_products_188 x);
 END IF;
 IF op='list' THEN
  state:=coalesce(p->>'state','active'); q:=lower(btrim(coalesce(p->>'q','')));
  IF p-ARRAY['op','mode','q','state','page']<>'{}'::jsonb OR length(q)>160
   OR state NOT IN ('all','active','inactive','low','uncounted') OR coalesce(p->>'page','1')!~'^[1-9][0-9]{0,4}$'
   THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  pg:=coalesce((p->>'page')::int,1);
  RETURN (
   WITH stock AS MATERIALIZED (SELECT i.* FROM custom_u_production.stock_cards_188 i WHERE i.is_test=practice),
    filtered AS (
     SELECT i.*, (lower(i.barcode)=q OR EXISTS(SELECT FROM unnest(i.aliases) ac WHERE lower(ac)=q)) exact
     FROM stock i WHERE (state='all' OR state='active' AND i.active OR state='inactive' AND NOT i.active
       OR state='uncounted' AND i.active AND i.uncounted OR state='low' AND i.active AND NOT i.uncounted AND i.quantity<=(i.data->>'reorder_level')::numeric)
       AND (q='' OR strpos(lower(concat_ws(' ',i.barcode,i.data->>'name',i.data->>'variant',i.data->>'location')),q)>0
         OR EXISTS(SELECT FROM unnest(i.aliases) ac WHERE lower(ac)=q))
    ), page_items AS (
     SELECT * FROM filtered ORDER BY exact DESC,lower(data->>'name'),lower(data->>'variant'),id LIMIT 50 OFFSET (pg-1)*50
    )
    SELECT jsonb_build_object('data',coalesce(jsonb_agg((to_jsonb(i)-'exact')||jsonb_build_object('quantity',i.quantity::text)
     ORDER BY exact DESC,lower(i.data->>'name'),lower(i.data->>'variant'),i.id),'[]'),
     'total',(SELECT count(*) FROM filtered),'uncounted',(SELECT count(*) FROM stock WHERE active AND uncounted),'page',pg,'checked_at',now()) FROM page_items i);
 END IF;
 IF op='labels' THEN
  IF p-ARRAY['op','mode','ids']<>'{}'::jsonb OR jsonb_typeof(p->'ids') IS DISTINCT FROM 'array'
   OR jsonb_array_length(p->'ids') NOT BETWEEN 1 AND 100 THEN RETURN '{"error":"INVALID_LABEL_REQUEST"}'; END IF;
  ids:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p->'ids'));
  IF (SELECT count(DISTINCT v) FROM unnest(ids) v)<>cardinality(ids) THEN RETURN '{"error":"INVALID_LABEL_REQUEST"}'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',i.id,'data',i.data,'barcode',i.barcode,'is_test',i.is_test) ORDER BY array_position(ids,i.id))
   INTO docs FROM custom_u_production.stock_cards_188 i WHERE i.id=ANY(ids) AND i.is_test=practice AND i.active;
  IF jsonb_array_length(docs) IS DISTINCT FROM cardinality(ids) THEN RETURN '{"error":"NOT_FOUND"}'; END IF;
  RETURN jsonb_build_object('data',docs);
 END IF;
 IF op='prepare' THEN
  IF p-ARRAY['op','mode','product_id','variant','unit','kind','confirm']<>'{}'::jsonb
    OR p->'confirm' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p->'variant') IS DISTINCT FROM 'string'
    THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  RETURN custom_u_production.stock_prepare_188((p->>'product_id')::uuid,practice,p->>'variant',p->>'unit',p->>'kind',uid);
 END IF;
 IF op NOT IN ('get','link','unlink','opening','edit') OR p->>'id' IS NULL THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
 item:=(p->>'id')::uuid;
 IF op<>'get' THEN
  IF p->'confirm' IS DISTINCT FROM 'true'::jsonb THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  PERFORM pg_advisory_xact_lock(188,CASE WHEN practice THEN 1 ELSE 0 END);
  PERFORM 1 FROM custom_u_production.inventory_items_122 i WHERE i.id=item AND i.is_test=practice FOR UPDATE;
 END IF;
 SELECT i.* INTO card FROM custom_u_production.stock_cards_188 i WHERE i.id=item AND i.is_test=practice;
 IF NOT FOUND THEN RETURN '{"error":"NOT_FOUND"}'; END IF;
 IF op='get' THEN
  IF p-ARRAY['op','mode','id','page']<>'{}'::jsonb OR coalesce(p->>'page','1')!~'^[1-9][0-9]{0,4}$' THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  IF card.uncounted THEN
   RETURN jsonb_build_object('data',to_jsonb(card),'history','[]'::jsonb,'total',0,'page',1,'checked_at',now());
  END IF;
  result:=custom_u_production.inventory_rpc_122(jsonb_build_object('op','get','id',item,'page',coalesce(p->>'page','1')));
  IF result ? 'error' THEN RETURN result; END IF;
  RETURN jsonb_set(result,'{data}',(result->'data')||jsonb_build_object('uncounted',false,'aliases',card.aliases));
 END IF;
 IF op IN ('edit','opening') THEN
  IF (op='edit' OR p ? 'version') AND (jsonb_typeof(p->'version') IS DISTINCT FROM 'number'
     OR p->>'version' !~ '^(0|[1-9][0-9]{0,8})$') THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  SELECT * INTO pending FROM custom_u_production.stock_plan_188 a WHERE a.id=item AND a.is_test=practice FOR UPDATE;
  IF NOT FOUND OR (op='edit' AND pending.opened_at IS NOT NULL) THEN RETURN '{"error":"ALREADY_COUNTED"}'; END IF;
  -- Even after conversion, a retry must match the last plan version. Ledger
  -- versions start at one and advance separately with movements and edits.
  IF op='opening' AND coalesce((p->>'version')::integer,0)<>pending.version THEN RETURN '{"error":"VERSION_CONFLICT"}'; END IF;
 END IF;
 IF op='edit' THEN
  IF p-ARRAY['op','mode','id','version','active','data','confirm']<>'{}'::jsonb
    OR jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean' THEN RETURN '{"error":"INVALID_REQUEST"}'; END IF;
  d:=custom_u_production.inventory_data_122(p->'data');
  IF d IS NULL THEN RETURN '{"error":"INVALID_ITEM"}'; END IF;
  IF (p->>'version')::int<>pending.version THEN
   IF (p->>'version')::int+1=pending.version AND d=pending.data AND (p->>'active')::boolean=pending.active
      AND EXISTS(SELECT FROM custom_u_production.stock_plan_audit_188 a
        WHERE a.item_id=item AND a.version=pending.version AND a.actor_id=uid) THEN
    RETURN jsonb_build_object('data',to_jsonb(card),'existing',true);
   END IF;
   RETURN '{"error":"VERSION_CONFLICT"}';
  END IF;
  variant_key:=lower(regexp_replace(btrim(d->>'variant'),'[[:space:]]+',' ','g'));
  IF variant_key='' AND EXISTS(SELECT FROM custom_u_production.stock_products_188 s
     WHERE s.id=pending.product_id AND s.requires_variant) THEN RETURN '{"error":"VARIANT_REQUIRED"}'; END IF;
  -- Check current ledger names as well as product links, including entries
  -- renamed since their first count and variants reserved by archived plans.
  IF EXISTS(SELECT FROM custom_u_production.stock_cards_188 i
     WHERE i.id<>item AND i.is_test=practice
       AND (i.product_id=pending.product_id OR lower(btrim(i.data->>'name'))=lower(btrim(d->>'name')))
       AND lower(regexp_replace(btrim(i.data->>'variant'),'[[:space:]]+',' ','g'))=variant_key)
    OR EXISTS(SELECT FROM custom_u_production.stock_plan_188 a
     WHERE a.id<>item AND a.is_test=practice AND a.product_id=pending.product_id
       AND lower(regexp_replace(btrim(a.data->>'variant'),'[[:space:]]+',' ','g'))=variant_key)
    THEN RETURN '{"error":"DUPLICATE_VARIANT"}'; END IF;
  UPDATE custom_u_production.stock_plan_188 SET data=d,active=(p->>'active')::boolean,
    version=version+1,updated_at=now() WHERE id=item RETURNING * INTO edited;
  INSERT INTO custom_u_production.stock_plan_audit_188(item_id,version,actor_id,before_record,after_record)
    VALUES(item,edited.version,uid,to_jsonb(pending),to_jsonb(edited));
  RETURN (SELECT jsonb_build_object('data',to_jsonb(i)) FROM custom_u_production.stock_cards_188 i WHERE i.id=item AND i.is_test=practice);
 END IF;
 IF NOT card.active THEN RETURN '{"error":"ITEM_INACTIVE"}'; END IF;
 IF op IN ('link','unlink') THEN
  code_in:=btrim(p->>'code');
  IF p-ARRAY['op','mode','id','confirm','code']<>'{}'::jsonb OR jsonb_typeof(p->'code') IS DISTINCT FROM 'string'
    OR code_in!~'^[!-~]{1,120}$' OR upper(code_in) LIKE 'CU-%' THEN RETURN '{"error":"INVALID_CODE"}'; END IF;
  SELECT a.item_id INTO ref FROM custom_u_production.stock_alias_188 a
    WHERE a.is_test=practice AND lower(a.code)=lower(code_in) AND a.removed_at IS NULL;
  IF op='link' THEN
   IF ref IS NOT NULL AND ref<>item THEN RETURN '{"error":"CODE_IN_USE"}'; END IF;
   IF ref IS NULL THEN
    IF cardinality(card.aliases)>=20 THEN RETURN '{"error":"ALIAS_LIMIT"}'; END IF;
    INSERT INTO custom_u_production.stock_alias_188(item_id,is_test,code,linked_by) VALUES(item,practice,code_in,uid);
   END IF;
  ELSE
   IF ref IS DISTINCT FROM item THEN RETURN '{"error":"NOT_FOUND"}'; END IF;
   UPDATE custom_u_production.stock_alias_188 SET removed_by=uid,removed_at=now()
    WHERE item_id=item AND is_test=practice AND lower(code)=lower(code_in) AND removed_at IS NULL;
  END IF;
  RETURN jsonb_build_object('ok',true,'existing',ref IS NOT NULL);
 END IF;

 -- First physical count only. Uncounted is a distinct state, including when
 -- the verified amount is zero. Never add the amount again on a network retry.
 loc:=coalesce(nullif(btrim(p->>'location'),''),pending.data->>'location');
 IF p-ARRAY['op','mode','id','confirm','quantity','location','version']<>'{}'::jsonb
  OR (p ? 'location' AND jsonb_typeof(p->'location') IS DISTINCT FROM 'string')
  OR length(loc)>120 OR loc ~ '[[:cntrl:]]' OR jsonb_typeof(p->'quantity') IS DISTINCT FROM 'string'
  OR p->>'quantity'!~'^(0|[1-9][0-9]{0,8})([.][0-9]{1,3})?$' THEN RETURN '{"error":"INVALID_OPENING"}'; END IF;
 qty:=(p->>'quantity')::numeric;
 IF NOT card.uncounted THEN
  IF pending.opened_by=uid AND pending.opening_quantity=qty AND pending.opening_location=loc THEN
   RETURN jsonb_build_object('existing',true,'data',to_jsonb(card)||jsonb_build_object('quantity',card.quantity::text));
  END IF;
  RETURN '{"error":"ALREADY_COUNTED"}';
 END IF;
 IF EXISTS(SELECT FROM custom_u_production.inventory_items_122 i WHERE i.is_test=practice AND i.active
    AND lower(btrim(i.data->>'name'))=lower(btrim(card.data->>'name'))
    AND lower(regexp_replace(btrim(i.data->>'variant'),'[[:space:]]+',' ','g'))=
        lower(regexp_replace(btrim(card.data->>'variant'),'[[:space:]]+',' ','g'))) THEN
  RETURN '{"error":"DUPLICATE_VARIANT"}';
 END IF;
 IF card.data->>'unit' IN ('each','sheet','box','pack','roll') AND qty<>trunc(qty) THEN RETURN '{"error":"WHOLE_UNITS_REQUIRED"}'; END IF;
 d:=custom_u_production.inventory_data_122(card.data||jsonb_build_object('location',loc));
 IF d IS NULL THEN RETURN '{"error":"INVALID_ITEM"}'; END IF;
 INSERT INTO custom_u_production.inventory_items_122(id,serial,barcode,is_test,data,active)
  OVERRIDING SYSTEM VALUE VALUES(item,card.serial,card.barcode,practice,d,true) RETURNING * INTO saved;
 INSERT INTO custom_u_production.inventory_audit_122(item_id,actor_id,operation,after_record)
  VALUES(item,uid,'create',custom_u_production.inventory_item_json_122(saved));
 UPDATE custom_u_production.stock_plan_188 SET opened_at=now(),opened_by=uid,opening_quantity=qty,opening_location=loc WHERE id=item;
 IF qty>0 THEN
  result:=custom_u_production.inventory_rpc_122(jsonb_build_object('op','move','id',item,'request_id',item,'version',1,
     'kind','receive','quantity',p->>'quantity','reference','Initial stocktake','reason','Opening stock from catalogue','confirm',true));
  IF result ? 'error' OR result->'movement'->>'item_id' IS DISTINCT FROM item::text THEN RAISE EXCEPTION 'OPENING_FAILED'; END IF;
 ELSE
  result:=jsonb_build_object('data',custom_u_production.inventory_item_json_122(saved),'existing',false);
 END IF;
 RETURN jsonb_set(result,'{data}',(result->'data')||jsonb_build_object('uncounted',false,'aliases',card.aliases));
EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value OR numeric_value_out_of_range THEN RETURN '{"error":"INVALID_REQUEST"}';
 WHEN unique_violation THEN RETURN '{"error":"ID_CONFLICT"}';
END $$;
CREATE OR REPLACE FUNCTION public.custom_u_stocktake_188(payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.stocktake_188(payload)
$$;
REVOKE ALL ON FUNCTION public.custom_u_stocktake_188(jsonb),custom_u_production.stocktake_188(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_stocktake_188(jsonb),custom_u_production.stocktake_188(jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
