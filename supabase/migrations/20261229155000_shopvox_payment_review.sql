-- Read-only source evidence. Never used to calculate current balances.
CREATE TABLE custom_u_production.shopvox_review_182 (
  source_date date NOT NULL, source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
  number text NOT NULL CHECK (length(number) between 1 and 60),
  customer text NOT NULL CHECK (length(customer) between 1 and 200),
  invoice_date date NOT NULL, closed date, total bigint NOT NULL, paid bigint NOT NULL,
  credit bigint NOT NULL, balance bigint NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_date,number), CHECK(balance=total-paid-credit)
);
ALTER TABLE custom_u_production.shopvox_review_182 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON custom_u_production.shopvox_review_182 FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.custom_u_shopvox_review_182() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE day_selected date;
BEGIN
 IF auth.uid() IS NULL OR (custom_u_production.session_access_102()->>'role') IS DISTINCT FROM 'admin'
 THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 SELECT max(source_date) INTO day_selected FROM custom_u_production.shopvox_review_182;
 RETURN jsonb_build_object('date',day_selected,'items',coalesce((
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.balance<0 DESC,r.balance>0 DESC,r.invoice_date DESC,r.number)
    FROM (SELECT number,customer,invoice_date,closed,total,paid,credit,balance FROM
      custom_u_production.shopvox_review_182 WHERE source_date=day_selected) r),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.custom_u_shopvox_review_182() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_shopvox_review_182() TO authenticated;
NOTIFY pgrst,'reload schema';
