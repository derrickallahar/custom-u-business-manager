-- Separate, opt-in pickup channel; no data backfill and no emails in this migration.
CREATE TABLE IF NOT EXISTS custom_u_production.pickup_reminders_161 (
 job_id uuid PRIMARY KEY REFERENCES custom_u_production.jobs_103(id),
 recipient text NOT NULL, note text NOT NULL DEFAULT '',
 configured_by uuid NOT NULL, configured_at timestamptz NOT NULL DEFAULT now(),
 ready_at timestamptz, collected_at timestamptz, collected_by uuid, cancelled_at timestamptz,
 first_claim uuid UNIQUE, first_claimed_at timestamptz, first_state text CHECK(first_state IN ('attempted','accepted','rejected','uncertain')),
 follow_due date, follow_claim uuid UNIQUE, follow_claimed_at timestamptz, follow_state text CHECK(follow_state IN ('attempted','accepted','rejected','uncertain'))
);
CREATE TABLE IF NOT EXISTS custom_u_production.pickup_closures_161 (closed_date date PRIMARY KEY);
ALTER TABLE custom_u_production.pickup_reminders_161 ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_u_production.pickup_closures_161 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE custom_u_production.pickup_reminders_161,custom_u_production.pickup_closures_161 FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION custom_u_production.pickup_due_161(start_day date) RETURNS date
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE d date:=start_day; n int:=0;
BEGIN
 WHILE n<3 LOOP
  d:=d+1;
  IF extract(isodow FROM d)<=5 AND NOT EXISTS(SELECT 1 FROM custom_u_production.pickup_closures_161 WHERE closed_date=d) THEN n:=n+1;END IF;
 END LOOP;
 RETURN d;
END $$;
CREATE OR REPLACE FUNCTION custom_u_production.pickup_job_stage_161() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='ready' AND OLD.status='in_production' THEN
  UPDATE custom_u_production.pickup_reminders_161 SET ready_at=clock_timestamp() WHERE job_id=NEW.id AND ready_at IS NULL AND cancelled_at IS NULL;
 ELSIF OLD.status='ready' AND NEW.status<>'ready' OR NEW.status='cancelled' THEN
  UPDATE custom_u_production.pickup_reminders_161 SET cancelled_at=clock_timestamp() WHERE job_id=NEW.id AND collected_at IS NULL AND cancelled_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER pickup_job_stage_161 AFTER UPDATE OF status ON custom_u_production.jobs_103
 FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION custom_u_production.pickup_job_stage_161();

CREATE OR REPLACE FUNCTION public.custom_u_pickup_161(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op text:=payload->>'op'; jid uuid; j custom_u_production.jobs_103%ROWTYPE; p custom_u_production.pickup_reminders_161%ROWTYPE;
 preview_only boolean; addr text:=lower(btrim(payload->>'recipient')); note_text text:=btrim(coalesce(payload->>'note','')); cap jsonb;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>4000 OR op IS NULL OR op NOT IN ('get','configure','remove','collect') OR coalesce(payload->>'id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 cap:=CASE op WHEN 'collect' THEN jsonb_build_object('op','transition','status','completed') WHEN 'get' THEN jsonb_build_object('op','get') ELSE jsonb_build_object('op','save') END;
 IF auth.uid() IS NULL OR NOT custom_u_production.jobs_access_103(cap) THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 jid:=(payload->>'id')::uuid;
 SELECT * INTO j FROM custom_u_production.jobs_103 WHERE id=jid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 preview_only:=NOT EXISTS(SELECT 1 FROM custom_u_production.pickup_send_control_161 WHERE id AND enabled);
 IF preview_only AND NOT j.is_test AND op<>'get' THEN RETURN jsonb_build_object('error','PICKUP_TEST_ONLY');END IF;
 IF op='configure' THEN
  IF j.status NOT IN ('planning','in_production') OR payload->'confirm' IS DISTINCT FROM 'true'::jsonb
     OR coalesce(addr,'') !~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' OR length(addr)>254
     OR length(note_text)>240 OR note_text ~ '[[:cntrl:]]' THEN
   RETURN jsonb_build_object('error','PICKUP_REVIEW_REQUIRED');
  END IF;
  INSERT INTO custom_u_production.pickup_reminders_161(job_id,recipient,note,configured_by) VALUES(jid,addr,note_text,auth.uid())
  ON CONFLICT(job_id) DO UPDATE SET recipient=excluded.recipient,note=excluded.note,configured_by=excluded.configured_by,configured_at=clock_timestamp()
  WHERE pickup_reminders_161.ready_at IS NULL AND pickup_reminders_161.cancelled_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','PICKUP_LOCKED');END IF;
 ELSIF op='remove' THEN
  IF j.status NOT IN ('planning','in_production') THEN RETURN jsonb_build_object('error','PICKUP_LOCKED');END IF;
  DELETE FROM custom_u_production.pickup_reminders_161 WHERE job_id=jid AND ready_at IS NULL AND cancelled_at IS NULL;
 ELSIF op='collect' THEN
  IF j.status<>'ready' THEN RETURN jsonb_build_object('error','PICKUP_NOT_READY');END IF;
  UPDATE custom_u_production.pickup_reminders_161 SET collected_at=clock_timestamp(),collected_by=auth.uid()
    WHERE job_id=jid AND ready_at IS NOT NULL AND collected_at IS NULL AND cancelled_at IS NULL;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM custom_u_production.pickup_reminders_161 WHERE job_id=jid AND collected_at IS NOT NULL) THEN RETURN jsonb_build_object('error','PICKUP_NOT_READY');END IF;
 END IF;
 SELECT * INTO p FROM custom_u_production.pickup_reminders_161 WHERE job_id=jid;
 IF NOT FOUND THEN RETURN jsonb_build_object('pickup',null,'preview_only',preview_only);END IF;
 RETURN jsonb_build_object('preview_only',preview_only,'pickup',(to_jsonb(p)||jsonb_build_object('preview_follow_due',CASE WHEN p.ready_at IS NOT NULL THEN custom_u_production.pickup_due_161((p.ready_at AT TIME ZONE 'America/Nassau')::date) END))-ARRAY['first_claim','follow_claim','configured_by','collected_by']-
 CASE WHEN custom_u_production.jobs_access_103(jsonb_build_object('op','save')) THEN ARRAY[]::text[] ELSE ARRAY['recipient','note']::text[] END);
END $$;
REVOKE ALL ON FUNCTION custom_u_production.pickup_due_161(date),custom_u_production.pickup_job_stage_161(),public.custom_u_pickup_161(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_pickup_161(jsonb) TO authenticated;

-- This switch and the pickup worker's environment must both be enabled to dispatch.
CREATE TABLE IF NOT EXISTS custom_u_production.pickup_send_control_161 (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO custom_u_production.pickup_send_control_161(id,enabled) VALUES(true,false) ON CONFLICT DO NOTHING;
ALTER TABLE custom_u_production.pickup_send_control_161 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE custom_u_production.pickup_send_control_161 FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.custom_u_pickup_worker_161(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE secret text; env jsonb; cmd jsonb; expiry numeric; p custom_u_production.pickup_reminders_161%ROWTYPE; j custom_u_production.jobs_103%ROWTYPE;
 ident uuid; action text; state text; first boolean; local_day date:=(clock_timestamp() AT TIME ZONE 'America/Nassau')::date;
BEGIN
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR payload-ARRAY['message','signature']<>'{}'::jsonb
 OR octet_length(payload::text)>5000 OR jsonb_typeof(payload->'message') IS DISTINCT FROM 'string'
 OR coalesce(payload->>'signature','')!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','PICKUP_AUTH_REQUIRED'); END IF;
 SELECT signing_secret INTO secret FROM custom_u_production.email_config_109 WHERE id;
 IF secret IS NULL OR custom_u_production.email_hmac_109(E'pickup161\n'||(payload->>'message'),secret) IS DISTINCT FROM payload->>'signature' THEN RETURN jsonb_build_object('error','PICKUP_AUTH_REQUIRED');END IF;
 BEGIN env:=(payload->>'message')::jsonb;cmd:=env->'command';expiry:=(env->>'expires')::numeric;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
 IF expiry IS NULL OR expiry<extract(epoch FROM clock_timestamp()) OR expiry>extract(epoch FROM clock_timestamp())+120
 OR jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR env->'live_enabled' IS DISTINCT FROM 'true'::jsonb OR env->'test_mode' IS DISTINCT FROM 'false'::jsonb THEN
 RETURN jsonb_build_object('error','PICKUP_LIVE_DISABLED');END IF;
 action:=cmd->>'op';
 IF action IN ('claim','check') AND NOT EXISTS(SELECT 1 FROM custom_u_production.pickup_send_control_161 WHERE id AND enabled) THEN
 RETURN jsonb_build_object('error','PICKUP_LIVE_DISABLED');END IF;
 IF action='claim' THEN
  SELECT r.* INTO p FROM custom_u_production.pickup_reminders_161 r
    JOIN custom_u_production.jobs_103 jb ON jb.id=r.job_id
    WHERE NOT jb.is_test AND jb.status='ready' AND r.ready_at IS NOT NULL AND r.collected_at IS NULL AND r.cancelled_at IS NULL
    AND ((r.ready_at>=clock_timestamp()-interval '48 hours' AND r.first_state IS NULL)
      OR (r.first_state='accepted' AND r.follow_state IS NULL AND r.follow_due<=local_day AND r.follow_due>=local_day-4 AND extract(isodow FROM local_day)<=5 AND NOT EXISTS (SELECT 1 FROM custom_u_production.pickup_closures_161 WHERE closed_date=local_day)))
    ORDER BY CASE WHEN r.first_state IS NULL THEN 0 ELSE 1 END,r.ready_at,r.job_id
    LIMIT 1 FOR UPDATE OF r SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('delivery',null);END IF;
  first:=p.first_state IS NULL;ident:=gen_random_uuid();
  IF first THEN UPDATE custom_u_production.pickup_reminders_161 SET first_claim=ident,first_claimed_at=clock_timestamp(),first_state='attempted' WHERE job_id=p.job_id;
  ELSE UPDATE custom_u_production.pickup_reminders_161 SET follow_claim=ident,follow_claimed_at=clock_timestamp(),follow_state='attempted' WHERE job_id=p.job_id;END IF;
  SELECT * INTO j FROM custom_u_production.jobs_103 WHERE id=p.job_id;
  RETURN jsonb_build_object('delivery',jsonb_build_object('claim_id',ident,'job_number',j.number,'recipient',p.recipient,'note',p.note,'first',first));
 END IF;
 IF action IS NULL OR action NOT IN ('check','settle') OR coalesce(cmd->>'id','')!~'^[0-9a-f-]{36}$' THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 BEGIN ident:=(cmd->>'id')::uuid;EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END;
 SELECT * INTO p FROM custom_u_production.pickup_reminders_161 WHERE first_claim=ident OR follow_claim=ident FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND');END IF;
 first:=p.first_claim IS NOT DISTINCT FROM ident;
 state:=CASE WHEN first THEN p.first_state ELSE p.follow_state END;
 IF action='check' THEN
  RETURN jsonb_build_object('allowed',state='attempted' AND p.collected_at IS NULL AND p.cancelled_at IS NULL
    AND (CASE WHEN first THEN p.first_claimed_at ELSE p.follow_claimed_at END)>=clock_timestamp()-interval '120 seconds'
    AND EXISTS(SELECT 1 FROM custom_u_production.jobs_103 WHERE id=p.job_id AND status='ready' AND NOT is_test));
 END IF;
 IF coalesce(cmd->>'state','') NOT IN ('accepted','rejected','uncertain') THEN RETURN jsonb_build_object('error','INVALID_REQUEST');END IF;
 IF state IS DISTINCT FROM 'attempted' THEN RETURN jsonb_build_object('settled',state=cmd->>'state');END IF;
 IF first THEN
  UPDATE custom_u_production.pickup_reminders_161 SET first_state=cmd->>'state',
    follow_due=CASE WHEN cmd->>'state'='accepted' THEN custom_u_production.pickup_due_161(local_day) END WHERE job_id=p.job_id;
 ELSE
  UPDATE custom_u_production.pickup_reminders_161 SET follow_state=cmd->>'state' WHERE job_id=p.job_id;
 END IF;
 RETURN jsonb_build_object('settled',true);
END $$;
REVOKE ALL ON FUNCTION public.custom_u_pickup_worker_161(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_pickup_worker_161(jsonb) TO anon;
