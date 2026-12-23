ALTER TABLE "item_families"
  ADD COLUMN IF NOT EXISTS "allow_inline_variant_config" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "variant_code_prefix" text,
  ADD COLUMN IF NOT EXISTS "variant_name_template" text,
  ADD COLUMN IF NOT EXISTS "variant_label_template" text;

ALTER TABLE "item_family_specifications"
  ADD COLUMN IF NOT EXISTS "unit_options_jsonb" jsonb;

ALTER TABLE "items"
  ADD COLUMN IF NOT EXISTS "variant_spec_key" text,
  ADD COLUMN IF NOT EXISTS "created_via" text DEFAULT 'manual' NOT NULL;

ALTER TABLE "items"
  DROP CONSTRAINT IF EXISTS "items_created_via_valid";
ALTER TABLE "items"
  ADD CONSTRAINT "items_created_via_valid"
  CHECK ("created_via" IN ('manual', 'inline_variant'));

CREATE UNIQUE INDEX IF NOT EXISTS "items_company_family_variant_spec_uidx"
  ON "items" USING btree ("company_id", "family_id", "variant_spec_key")
  WHERE ("family_id" IS NOT NULL AND "variant_spec_key" IS NOT NULL);

-- Configure existing pump families (production & demo) if present in DB
UPDATE "item_families"
SET
  "allow_inline_variant_config" = true,
  "variant_code_prefix" = COALESCE("variant_code_prefix", 'PMP-ELCX'),
  "variant_name_template" = COALESCE("variant_name_template", 'ELECTRIC DRIVEN MAIN PUMP {flow} {head}M HEAD {power} HP'),
  "variant_label_template" = COALESCE("variant_label_template", '{flow} · {head}m · {power} HP'),
  "updated_at" = now()
WHERE "code" IN ('ELECTRIC_PUMP', 'DEMO-REF-ELECTRIC-PUMP')
   OR lower(trim("name")) IN ('main electric fire pump', 'electric fire pump (boq demo)');

UPDATE "item_families"
SET
  "allow_inline_variant_config" = true,
  "variant_code_prefix" = COALESCE("variant_code_prefix", 'PMP-DSL'),
  "variant_name_template" = COALESCE("variant_name_template", 'DIESEL ENGINE DRIVEN FIRE PUMP {flow} {head}M HEAD {power} HP'),
  "variant_label_template" = COALESCE("variant_label_template", '{flow} · {head}m · {power} HP'),
  "updated_at" = now()
WHERE "code" IN ('DIESEL_PUMP', 'DEMO-REF-DIESEL-PUMP')
   OR lower(trim("name")) IN ('diesel engine driven fire pump', 'diesel engine fire pump', 'diesel fire pump set (boq demo)');

UPDATE "item_families"
SET
  "allow_inline_variant_config" = true,
  "variant_code_prefix" = COALESCE("variant_code_prefix", 'PMP-JCK'),
  "variant_name_template" = COALESCE("variant_name_template", 'JOCKEY FIRE PUMP {flow} {head}M HEAD {power} HP'),
  "variant_label_template" = COALESCE("variant_label_template", '{flow} · {head}m · {power} HP'),
  "updated_at" = now()
WHERE "code" IN ('JOCKEY_PUMP', 'DEMO-REF-JOCKEY-PUMP')
   OR lower(trim("name")) IN ('jockey fire pump', 'jockey fire pump (boq demo)');

-- Migrate legacy 'discharge' specification key to 'flow' on inline-variant pump families when 'flow' does not exist
DELETE FROM "item_family_specifications" s
WHERE s."key" = 'discharge'
  AND EXISTS (
    SELECT 1
    FROM "item_families" f
    WHERE f."id" = s."family_id"
      AND f."allow_inline_variant_config" = true
  )
  AND EXISTS (
    SELECT 1
    FROM "item_family_specifications" s2
    WHERE s2."family_id" = s."family_id"
      AND s2."key" = 'flow'
  );

UPDATE "item_family_specifications" s
SET "key" = 'flow', "label" = 'Flow', "value_type" = 'number', "unit_label" = 'LPM'
WHERE s."key" = 'discharge'
  AND EXISTS (
    SELECT 1
    FROM "item_families" f
    WHERE f."id" = s."family_id"
      AND f."allow_inline_variant_config" = true
  );

-- Ensure canonical flow / head / power specs exist on configurable pump families
UPDATE "item_family_specifications" s
SET "sort_order" = s."sort_order" + 1000
WHERE EXISTS (
  SELECT 1 FROM "item_families" f
  WHERE f."id" = s."family_id" AND f."allow_inline_variant_config" = true
);

INSERT INTO "item_family_specifications" ("company_id", "family_id", "key", "label", "value_type", "unit_label", "unit_options_jsonb", "is_required", "sort_order")
SELECT f."company_id", f."id", 'flow', 'Flow', 'number', 'LPM', '[{"unit":"LPM","toBaseFactor":1},{"unit":"m3/hr","toBaseFactor":16.666667}]'::jsonb, true, 1
FROM "item_families" f
WHERE f."allow_inline_variant_config" = true
ON CONFLICT ("family_id", "key") DO UPDATE
SET "label" = 'Flow',
    "value_type" = 'number',
    "unit_label" = 'LPM',
    "unit_options_jsonb" = '[{"unit":"LPM","toBaseFactor":1},{"unit":"m3/hr","toBaseFactor":16.666667}]'::jsonb,
    "is_required" = true,
    "sort_order" = 1;

INSERT INTO "item_family_specifications" ("company_id", "family_id", "key", "label", "value_type", "unit_label", "unit_options_jsonb", "is_required", "sort_order")
SELECT f."company_id", f."id", 'head', 'Head', 'number', 'm', '[{"unit":"m","toBaseFactor":1}]'::jsonb, true, 2
FROM "item_families" f
WHERE f."allow_inline_variant_config" = true
ON CONFLICT ("family_id", "key") DO UPDATE
SET "label" = 'Head',
    "value_type" = 'number',
    "unit_label" = 'm',
    "unit_options_jsonb" = '[{"unit":"m","toBaseFactor":1}]'::jsonb,
    "is_required" = true,
    "sort_order" = 2;

INSERT INTO "item_family_specifications" ("company_id", "family_id", "key", "label", "value_type", "unit_label", "unit_options_jsonb", "is_required", "sort_order")
SELECT f."company_id", f."id", 'power', 'Power', 'number', 'HP', '[{"unit":"HP","toBaseFactor":1}]'::jsonb, true, 3
FROM "item_families" f
WHERE f."allow_inline_variant_config" = true
ON CONFLICT ("family_id", "key") DO UPDATE
SET "label" = 'Power',
    "value_type" = 'number',
    "unit_label" = 'HP',
    "unit_options_jsonb" = '[{"unit":"HP","toBaseFactor":1}]'::jsonb,
    "is_required" = true,
    "sort_order" = 3;

WITH extra AS (
  SELECT "id", row_number() OVER (PARTITION BY "family_id" ORDER BY "sort_order", "key") AS rn
  FROM "item_family_specifications"
  WHERE "sort_order" > 1000
)
UPDATE "item_family_specifications" s
SET "sort_order" = 3 + extra.rn
FROM extra
WHERE s."id" = extra."id";

-- Convert any existing 'discharge' key inside pump items.specification_values to 'flow'
UPDATE "items" i
SET "specification_values" = (i."specification_values" - 'discharge') || jsonb_build_object('flow', i."specification_values"->'discharge'),
    "updated_at" = now()
FROM "item_families" f
WHERE f."id" = i."family_id"
  AND f."allow_inline_variant_config" = true
  AND i."specification_values" ? 'discharge'
  AND NOT (i."specification_values" ? 'flow');
