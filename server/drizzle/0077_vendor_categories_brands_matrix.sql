CREATE TABLE IF NOT EXISTS "vendor_item_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "vendor_id" uuid NOT NULL REFERENCES "vendors"("id") ON DELETE CASCADE,
  "category_id" uuid NOT NULL REFERENCES "item_categories"("id") ON DELETE CASCADE,
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "vendor_item_categories_company_vendor_category_uidx"
  ON "vendor_item_categories" ("company_id", "vendor_id", "category_id");

CREATE INDEX IF NOT EXISTS "vendor_item_categories_company_category_idx"
  ON "vendor_item_categories" ("company_id", "category_id");

CREATE TABLE IF NOT EXISTS "vendor_brands" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "vendor_id" uuid NOT NULL REFERENCES "vendors"("id") ON DELETE CASCADE,
  "brand_id" uuid NOT NULL REFERENCES "brands"("id") ON DELETE CASCADE,
  "is_authorized_dealer" boolean DEFAULT false NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "vendor_brands_company_vendor_brand_uidx"
  ON "vendor_brands" ("company_id", "vendor_id", "brand_id");

CREATE INDEX IF NOT EXISTS "vendor_brands_company_brand_idx"
  ON "vendor_brands" ("company_id", "brand_id");

-- Idempotent backfill of vendor_item_categories from free-text vendors.supplier_categories
WITH token_map(token, category_code) AS (
  VALUES
    ('valve', 'VALVES'),
    ('pump', 'FIRE_PUMP'),
    ('panel', 'PUMP_PANEL'),
    ('pipe', 'GI_PIPE_B'),
    ('pipe', 'MS_PIPE_C'),
    ('cable', 'CABLE'),
    ('extinguisher', 'EXTINGUISHERS'),
    ('hydrant', 'HYDRANT_FITTINGS'),
    ('sprinkler', 'SPRINKLERS'),
    ('alarm', 'ADDRESSABLE_ALARM'),
    ('alarm', 'CONVENTIONAL_ALARM'),
    ('detector', 'ADDRESSABLE_ALARM'),
    ('detector', 'CONVENTIONAL_ALARM'),
    ('signage', 'SIGNAGES'),
    ('paint', 'PAINT'),
    ('hardware', 'HARDWARE'),
    ('fastener', 'HARDWARE'),
    ('flange', 'HARDWARE'),
    ('gasket', 'HARDWARE'),
    ('fire door', 'FIRE_DOOR'),
    ('bellow', 'BELLOWS'),
    ('tool', 'TOOLS'),
    ('safety', 'SAFETY_KIT'),
    ('wrapping', 'ANTICORROSIVE'),
    ('bucket', 'FIRE_BUCKET_STAND'),
    ('bladder', 'BLADDER_TANK')
),
vendor_tokens AS (
  SELECT
    v.company_id,
    v.id AS vendor_id,
    lower(trim(elem.val)) AS raw_token
  FROM "vendors" v
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE
      WHEN jsonb_typeof(v.supplier_categories) = 'array' THEN v.supplier_categories
      ELSE '[]'::jsonb
    END
  ) AS elem(val)
)
INSERT INTO "vendor_item_categories" ("company_id", "vendor_id", "category_id")
SELECT DISTINCT
  vt.company_id,
  vt.vendor_id,
  ic.id
FROM vendor_tokens vt
JOIN token_map tm
  ON vt.raw_token LIKE '%' || tm.token || '%'
JOIN "item_categories" ic
  ON ic.company_id = vt.company_id
  AND upper(ic.code) = tm.category_code
ON CONFLICT ("company_id", "vendor_id", "category_id") DO NOTHING;

-- Idempotent backfill of vendor_brands from historical purchase_order_lines and vendor_offers
INSERT INTO "vendor_brands" ("company_id", "vendor_id", "brand_id")
SELECT DISTINCT
  po.company_id,
  po.vendor_id,
  b.id
FROM "purchase_order_lines" pol
JOIN "purchase_orders" po
  ON po.id = pol.purchase_order_id
LEFT JOIN "item_brand_offerings" ibo
  ON ibo.id = pol.brand_offering_id
JOIN "brands" b
  ON b.company_id = po.company_id
  AND (
    b.id = ibo.brand_id
    OR b.name_normalized = lower(trim(pol.brand_offered))
  )
ON CONFLICT ("company_id", "vendor_id", "brand_id") DO NOTHING;

INSERT INTO "vendor_brands" ("company_id", "vendor_id", "brand_id")
SELECT DISTINCT
  vo.company_id,
  vo.vendor_id,
  b.id
FROM "vendor_offer_lines" vol
JOIN "vendor_offers" vo
  ON vo.id = vol.vendor_offer_id
JOIN "brands" b
  ON b.company_id = vo.company_id
  AND b.name_normalized = lower(trim(vol.brand_offered))
ON CONFLICT ("company_id", "vendor_id", "brand_id") DO NOTHING;
