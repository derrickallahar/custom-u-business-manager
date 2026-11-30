-- Per-employee bulletin visibility, separate from required acknowledgement.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE IF NOT EXISTS custom_u_production.bulletin_seen_139(
 user_id uuid NOT NULL REFERENCES auth.users(id),
 bulletin_id uuid NOT NULL REFERENCES custom_u_production.team_records_116(id),
 version integer NOT NULL CHECK(version>0),
 seen_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,bulletin_id)
);
CREATE INDEX IF NOT EXISTS bulletin_seen_bulletin_139 ON custom_u_production.bulletin_seen_139(bulletin_id);
CREATE INDEX IF NOT EXISTS team_audit_record_event_139 ON custom_u_production.team_audit_116(record_id,id DESC);
ALTER TABLE custom_u_production.bulletin_seen_139 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.bulletin_seen_139 FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS bulletin_seen_rpc_only_139 ON custom_u_production.bulletin_seen_139;
CREATE POLICY bulletin_seen_rpc_only_139 ON custom_u_production.bulletin_seen_139 FOR ALL TO authenticated USING(false) WITH CHECK(false);
CREATE OR REPLACE FUNCTION custom_u_production.team_attention_139(payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid();base jsonb;op text:=payload->>'op';latest bigint;bulletins bigint;event_id bigint;item jsonb;ident uuid;ver integer;
BEGIN
 -- Reuse active-staff, office-network and account checks and the shared HR lock.
 base:=custom_u_production.team_rpc_116(jsonb_build_object('op','status'));
 IF u IS NULL OR base ? 'error' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>12000 THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');END IF;
 IF op='status' THEN
  IF payload-ARRAY['op']<>'{}'::jsonb THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');END IF;
  SELECT coalesce(max(m.id),0) INTO latest FROM custom_u_production.team_messages_116 m
   LEFT JOIN custom_u_production.team_reads_116 r ON r.reader_id=u AND r.peer_id=m.sender_id
   WHERE m.recipient_id=u AND m.id>coalesce(r.last_message_id,0);
  WITH unread AS (
   SELECT b.id,b.version FROM custom_u_production.team_records_116 b
   LEFT JOIN custom_u_production.bulletin_seen_139 s ON s.user_id=u AND s.bulletin_id=b.id
   WHERE b.kind='bulletin' AND b.data->>'state'='published' AND b.version>coalesce(s.version,0)
   AND b.data->>'updated_by' IS DISTINCT FROM u::text
  ) SELECT count(*),coalesce(max((SELECT max(a.id) FROM custom_u_production.team_audit_116 a WHERE a.record_id=b.id AND (a.after_record->>'version')::integer=b.version)),0) INTO bulletins,event_id FROM unread b;
  RETURN base||jsonb_build_object('latest_message_id',latest::text,'unread_bulletins',bulletins,'latest_bulletin_event',event_id::text);
 ELSIF op='board_seen' THEN
  IF payload-ARRAY['op','items']<>'{}'::jsonb OR jsonb_typeof(payload->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(payload->'items')>25 THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(payload->'items') LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item-ARRAY['id','version']<>'{}'::jsonb OR NOT(item ?& ARRAY['id','version']) OR jsonb_typeof(item->'version') IS DISTINCT FROM 'number' OR coalesce(item->>'version','')!~'^[1-9][0-9]{0,8}$' THEN RAISE EXCEPTION 'INVALID_TEAM_DATA';END IF;
   ident:=(item->>'id')::uuid;ver:=(item->>'version')::integer;
   -- A stale view cannot hide a newer edit or acknowledge it on the employee's behalf.
   IF EXISTS(SELECT 1 FROM custom_u_production.team_records_116 WHERE id=ident AND kind='bulletin' AND data->>'state'='published' AND version=ver) THEN
    INSERT INTO custom_u_production.bulletin_seen_139(user_id,bulletin_id,version) VALUES(u,ident,ver)
     ON CONFLICT(user_id,bulletin_id) DO UPDATE SET version=excluded.version,seen_at=now() WHERE bulletin_seen_139.version<excluded.version;
   END IF;
  END LOOP;
  RETURN jsonb_build_object('ok',true);
 END IF;
 RETURN jsonb_build_object('error','INVALID_OPERATION');
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR raise_exception THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');
END;
$$;
REVOKE ALL ON FUNCTION custom_u_production.team_attention_139(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.team_attention_139(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_team_attention_139(payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.team_attention_139(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_team_attention_139(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_team_attention_139(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
