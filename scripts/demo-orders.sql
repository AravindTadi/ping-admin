-- Demo orders for the seeded "Maple Street Grill" tenant.
--
-- Orders normally arrive through WhatsApp; the admin API has no create-order endpoint, so
-- this inserts four of them directly (two new, one accepted, one preparing) for today's
-- business day. Run it from the Pingora API repo, as the owner role:
--
--   docker compose exec -T db psql -U restaurant_owner -d restaurant -v ON_ERROR_STOP=1 \
--     < /path/to/pingora-dashboard/scripts/demo-orders.sql
--
-- Safe to run more than once (each run adds four more orders). Customers use fictional
-- 555-01xx numbers. Note: accepting or readying an order makes the API try to message the
-- customer on WhatsApp; set WHATSAPP_SEND_ENABLED=false in the API's .env to only log it.

DO $demo$
DECLARE
  r         restaurant%ROWTYPE;
  c_id      uuid;
  o_id      uuid;
  n         int;
  bdate     date;
  it        record;
  sub       int;
  tax       int;
  qty       int;
  i         int;
  names     text[] := ARRAY['Dana Whitfield', 'Marcus Lee', 'Priya Nair', 'Tom Alvarez'];
  statuses  text[] := ARRAY['placed', 'placed', 'confirmed', 'preparing'];
  ages      int[]  := ARRAY[1, 4, 9, 16];          -- minutes ago
  notes     text[] := ARRAY[NULL, 'Please include extra napkins', NULL, NULL];
BEGIN
  SELECT * INTO r FROM restaurant WHERE slug = 'maple-street-grill';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant maple-street-grill not found. Run the API seed first.';
  END IF;

  -- Row-level security is forced on these tables, even for the owner role.
  PERFORM set_config('app.tenant_id', r.tenant_id::text, true);

  bdate := (now() AT TIME ZONE r.timezone)::date;
  SELECT coalesce(max(order_number), 0) INTO n
    FROM "order" WHERE restaurant_id = r.id AND business_date = bdate;

  FOR i IN 1..4 LOOP
    INSERT INTO customer (id, tenant_id, phone_e164, wa_id, name, language, marketing_opt_in, notes)
    VALUES (gen_random_uuid(), r.tenant_id, '+1512555010' || i, '1512555010' || i, names[i], 'en', false, '{}')
    ON CONFLICT (tenant_id, phone_e164) DO UPDATE SET name = EXCLUDED.name
    RETURNING id INTO c_id;

    o_id := gen_random_uuid();
    n := n + 1;
    sub := 0;

    INSERT INTO "order" (
      id, tenant_id, restaurant_id, customer_id, order_number, business_date, status,
      fulfillment_type, currency, subtotal_minor, tax_minor, fees_minor, total_minor,
      payment_status, payment_method, pickup_eta, customer_name, notes, idempotency_key,
      version, created_at
    ) VALUES (
      o_id, r.tenant_id, r.id, c_id, n, bdate, statuses[i],
      'pickup', r.currency, 0, 0, 0, 0,
      'unpaid', 'pay_at_pickup',
      CASE WHEN statuses[i] = 'placed' THEN NULL
           ELSE now() - make_interval(mins => ages[i]) + make_interval(mins => r.prep_time_minutes) END,
      names[i], notes[i], 'demo-' || o_id::text,
      0, now() - make_interval(mins => ages[i])
    );

    FOR it IN
      SELECT id, name, price_minor, row_number() OVER () AS rn
        FROM (
          SELECT id, name, price_minor FROM menu_item
           WHERE restaurant_id = r.id AND NOT is_archived AND is_available
           ORDER BY md5(id::text || o_id::text)
           LIMIT 1 + (i % 3)
        ) picked
    LOOP
      qty := 1 + (it.rn % 2)::int;
      INSERT INTO order_item (
        id, tenant_id, order_id, menu_item_id, position, name_snapshot, unit_price_minor,
        quantity, options_snapshot, special_instructions, line_total_minor
      ) VALUES (
        gen_random_uuid(), r.tenant_id, o_id, it.id, it.rn, it.name, it.price_minor,
        qty, '[]', CASE WHEN i = 3 AND it.rn = 1 THEN 'No onions' END, it.price_minor * qty
      );
      sub := sub + it.price_minor * qty;
    END LOOP;

    tax := round(sub * r.tax_rate_bps / 10000.0);
    UPDATE "order" SET subtotal_minor = sub, tax_minor = tax, total_minor = sub + tax WHERE id = o_id;

    INSERT INTO order_status_history (id, tenant_id, order_id, from_status, to_status, actor)
    VALUES (gen_random_uuid(), r.tenant_id, o_id, NULL, 'placed', 'customer');
    IF statuses[i] <> 'placed' THEN
      INSERT INTO order_status_history (id, tenant_id, order_id, from_status, to_status, actor)
      VALUES (gen_random_uuid(), r.tenant_id, o_id, 'placed', 'confirmed', 'staff');
    END IF;
    IF statuses[i] = 'preparing' THEN
      INSERT INTO order_status_history (id, tenant_id, order_id, from_status, to_status, actor)
      VALUES (gen_random_uuid(), r.tenant_id, o_id, 'confirmed', 'preparing', 'staff');
    END IF;
  END LOOP;

  RAISE NOTICE 'Added 4 demo orders for % (business date %).', r.name, bdate;
END $demo$;
