CREATE TABLE IF NOT EXISTS "project_variation_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "variation_id" uuid NOT NULL REFERENCES "project_variations"("id") ON DELETE CASCADE,
  "line_number" integer NOT NULL,
  "item_id" uuid NOT NULL REFERENCES "items"("id") ON DELETE RESTRICT,
  "brand_offering_id" uuid REFERENCES "item_brand_offerings"("id") ON DELETE RESTRICT,
  "unit_id" uuid REFERENCES "units"("id") ON DELETE RESTRICT,
  "quantity" numeric(18, 4) NOT NULL,
  "unit_rate" numeric(14, 2),
  "line_total" numeric(14, 2),
  "notes" varchar(500),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "project_variation_lines_number_positive" CHECK ("line_number" > 0),
  CONSTRAINT "project_variation_lines_quantity_nonzero" CHECK ("quantity" <> 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_variation_lines_var_line_uidx"
  ON "project_variation_lines" ("variation_id", "line_number");
CREATE INDEX IF NOT EXISTS "project_variation_lines_var_idx"
  ON "project_variation_lines" ("company_id", "variation_id");
CREATE INDEX IF NOT EXISTS "project_variation_lines_item_idx"
  ON "project_variation_lines" ("company_id", "item_id");

INSERT INTO "project_variation_lines" (
  "company_id",
  "variation_id",
  "line_number",
  "item_id",
  "brand_offering_id",
  "unit_id",
  "quantity",
  "notes",
  "created_at"
)
SELECT
  pv."company_id",
  pv."id",
  (elem."ord")::integer,
  (elem."val"->>'itemId')::uuid,
  NULLIF(elem."val"->>'brandOfferingId', '')::uuid,
  COALESCE(NULLIF(elem."val"->>'unitId', '')::uuid, i."unit_id"),
  (elem."val"->>'deltaQty')::numeric(18,4),
  NULLIF(elem."val"->>'notes', ''),
  pv."created_at"
FROM "project_variations" pv
CROSS JOIN LATERAL jsonb_array_elements(pv."extra_material_items") WITH ORDINALITY AS elem("val", "ord")
JOIN "items" i ON i."id" = (elem."val"->>'itemId')::uuid
WHERE jsonb_array_length(pv."extra_material_items") > 0
  AND NULLIF(elem."val"->>'deltaQty', '') IS NOT NULL
  AND (elem."val"->>'deltaQty')::numeric <> 0
  AND NOT EXISTS (
    SELECT 1 FROM "project_variation_lines" pvl WHERE pvl."variation_id" = pv."id"
  );

ALTER TABLE "material_issue_request_lines"
  ADD COLUMN IF NOT EXISTS "variation_line_id" uuid REFERENCES "project_variation_lines"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "material_issue_request_lines_variation_line_idx"
  ON "material_issue_request_lines" ("company_id", "variation_line_id");
ALTER TABLE "material_issue_request_lines"
  DROP CONSTRAINT IF EXISTS "material_issue_request_lines_scope_line_required";
ALTER TABLE "material_issue_request_lines"
  ADD CONSTRAINT "material_issue_request_lines_scope_line_required"
  CHECK ("request_category" = 'site_consumable' OR "quotation_line_id" IS NOT NULL OR "variation_line_id" IS NOT NULL);

ALTER TABLE "procurement_requisition_lines"
  ADD COLUMN IF NOT EXISTS "variation_line_id" uuid REFERENCES "project_variation_lines"("id") ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "procurement_requisition_lines_variation_line_uidx"
  ON "procurement_requisition_lines" ("requisition_id", "variation_line_id")
  WHERE "variation_line_id" IS NOT NULL;
ALTER TABLE "procurement_requisition_lines"
  DROP CONSTRAINT IF EXISTS "procurement_requisition_lines_scope_line_required";
ALTER TABLE "procurement_requisition_lines"
  ADD CONSTRAINT "procurement_requisition_lines_scope_line_required"
  CHECK ("request_category" = 'site_consumable' OR "quotation_line_id" IS NOT NULL OR "boq_line_id" IS NOT NULL OR "srr_id" IS NOT NULL OR "variation_line_id" IS NOT NULL);

ALTER TABLE "purchase_order_lines"
  ADD COLUMN IF NOT EXISTS "variation_line_id" uuid REFERENCES "project_variation_lines"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "purchase_order_lines_variation_line_idx"
  ON "purchase_order_lines" ("company_id", "variation_line_id");

DO $$ BEGIN
  CREATE TYPE "public"."site_return_line_condition" AS ENUM('usable', 'damaged');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "site_return_lines"
  ADD COLUMN IF NOT EXISTS "return_condition" "public"."site_return_line_condition" DEFAULT 'usable' NOT NULL;
ALTER TABLE "site_return_lines"
  ADD COLUMN IF NOT EXISTS "damage_notes" varchar(1000);
