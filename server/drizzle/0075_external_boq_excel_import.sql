-- External BOQ Excel Import (V1): catalog_scope isolation, tender metadata, rate-only lines,
-- import session state, and unambiguous company_unit_aliases.

ALTER TABLE "items"
  ADD COLUMN IF NOT EXISTS "catalog_scope" varchar(20) DEFAULT 'master' NOT NULL;

UPDATE "items"
SET "catalog_scope" = 'master'
WHERE "catalog_scope" IS NULL;

ALTER TABLE "items"
  DROP CONSTRAINT IF EXISTS "items_created_via_valid";
ALTER TABLE "items"
  ADD CONSTRAINT "items_created_via_valid"
  CHECK ("created_via" IN ('manual', 'inline_variant', 'boq_import'));

ALTER TABLE "items"
  DROP CONSTRAINT IF EXISTS "items_catalog_scope_valid";
ALTER TABLE "items"
  ADD CONSTRAINT "items_catalog_scope_valid"
  CHECK ("catalog_scope" IN ('master', 'draft_custom'));

CREATE INDEX IF NOT EXISTS "items_company_scope_status_idx"
  ON "items" USING btree ("company_id", "catalog_scope", "status");

ALTER TABLE "boq_lines"
  ADD COLUMN IF NOT EXISTS "source_row_index" integer,
  ADD COLUMN IF NOT EXISTS "tender_section_path" text,
  ADD COLUMN IF NOT EXISTS "tender_item_code" varchar(64),
  ADD COLUMN IF NOT EXISTS "tender_description" text,
  ADD COLUMN IF NOT EXISTS "is_rate_only" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "matched_via" varchar(30);

ALTER TABLE "boq_lines"
  DROP CONSTRAINT IF EXISTS "boq_lines_matched_via_valid";
ALTER TABLE "boq_lines"
  ADD CONSTRAINT "boq_lines_matched_via_valid"
  CHECK ("matched_via" IS NULL OR "matched_via" IN ('exact_code', 'alias', 'fuzzy', 'manual', 'draft_custom'));

ALTER TABLE "quotation_lines"
  ADD COLUMN IF NOT EXISTS "is_rate_only" boolean DEFAULT false NOT NULL;

ALTER TABLE "quotation_lines"
  DROP CONSTRAINT IF EXISTS "quotation_lines_quantity_positive";
ALTER TABLE "quotation_lines"
  ADD CONSTRAINT "quotation_lines_quantity_positive"
  CHECK ("quantity" > 0 OR ("is_rate_only" = true AND "quantity" >= 0));

CREATE TABLE IF NOT EXISTS "boq_excel_imports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "design_job_id" uuid NOT NULL REFERENCES "design_jobs"("id") ON DELETE RESTRICT,
  "boq_revision_id" uuid NOT NULL REFERENCES "boq_revisions"("id") ON DELETE RESTRICT,
  "storage_key" varchar(255) NOT NULL,
  "original_filename" varchar(255) NOT NULL,
  "file_sha256" varchar(64) NOT NULL,
  "byte_size" integer NOT NULL,
  "sheet_name" varchar(120),
  "header_row_index" integer,
  "column_mapping_json" jsonb,
  "parse_summary_json" jsonb,
  "parsed_rows_json" jsonb,
  "status" varchar(20) DEFAULT 'staged' NOT NULL,
  "created_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "committed_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "committed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "boq_excel_imports_status_valid" CHECK ("status" IN ('staged', 'committed', 'cancelled', 'expired', 'failed')),
  CONSTRAINT "boq_excel_imports_byte_size_positive" CHECK ("byte_size" > 0)
);

CREATE INDEX IF NOT EXISTS "boq_excel_imports_company_sha_status_idx"
  ON "boq_excel_imports" USING btree ("company_id", "file_sha256", "status");

CREATE INDEX IF NOT EXISTS "boq_excel_imports_company_rev_status_idx"
  ON "boq_excel_imports" USING btree ("company_id", "boq_revision_id", "status");

CREATE INDEX IF NOT EXISTS "boq_excel_imports_company_job_idx"
  ON "boq_excel_imports" USING btree ("company_id", "design_job_id");

CREATE TABLE IF NOT EXISTS "company_unit_aliases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "alias_normalized" varchar(60) NOT NULL,
  "unit_id" uuid NOT NULL REFERENCES "units"("id") ON DELETE RESTRICT,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "company_unit_aliases_company_alias_uidx"
  ON "company_unit_aliases" USING btree ("company_id", "alias_normalized");

CREATE INDEX IF NOT EXISTS "company_unit_aliases_company_unit_idx"
  ON "company_unit_aliases" USING btree ("company_id", "unit_id");

-- Seed ONLY unambiguous default unit aliases per company.
-- Intentionally excludes ambiguous tokens 'mt' and 'm'.
WITH seed_map("alias_normalized", "match_codes", "match_symbols", "match_names") AS (
  VALUES
    ('rm',      ARRAY['MTR', 'RM'],           ARRAY['m', 'rm', 'rmt'],          ARRAY['meter', 'running meter']),
    ('rmt',     ARRAY['MTR', 'RM'],           ARRAY['m', 'rm', 'rmt'],          ARRAY['meter', 'running meter']),
    ('mtr',     ARRAY['MTR'],                 ARRAY['m', 'mtr'],                ARRAY['meter']),
    ('mtrs',    ARRAY['MTR'],                 ARRAY['m', 'mtr'],                ARRAY['meter']),
    ('meter',   ARRAY['MTR'],                 ARRAY['m', 'mtr'],                ARRAY['meter']),
    ('meters',  ARRAY['MTR'],                 ARRAY['m', 'mtr'],                ARRAY['meter']),
    ('metre',   ARRAY['MTR'],                 ARRAY['m', 'mtr'],                ARRAY['meter']),
    ('metres',  ARRAY['MTR'],                 ARRAY['m', 'mtr'],                ARRAY['meter']),
    ('each',    ARRAY['NOS', 'EA', 'EACH'],   ARRAY['nos', 'ea', 'each'],       ARRAY['number', 'each']),
    ('ea',      ARRAY['NOS', 'EA', 'EACH'],   ARRAY['nos', 'ea', 'each'],       ARRAY['number', 'each']),
    ('no',      ARRAY['NOS', 'NO'],           ARRAY['nos', 'no'],               ARRAY['number']),
    ('no.',     ARRAY['NOS', 'NO'],           ARRAY['nos', 'no'],               ARRAY['number']),
    ('nos',     ARRAY['NOS', 'NO'],           ARRAY['nos', 'no'],               ARRAY['number']),
    ('nos.',    ARRAY['NOS', 'NO'],           ARRAY['nos', 'no'],               ARRAY['number']),
    ('kg',      ARRAY['KG'],                  ARRAY['kg'],                    ARRAY['kilogram']),
    ('kgs',     ARRAY['KG'],                  ARRAY['kg'],                    ARRAY['kilogram']),
    ('kgs.',    ARRAY['KG'],                  ARRAY['kg'],                    ARRAY['kilogram']),
    ('set',     ARRAY['SET'],                 ARRAY['set'],                   ARRAY['set']),
    ('sets',    ARRAY['SET'],                 ARRAY['set'],                   ARRAY['set']),
    ('lot',     ARRAY['LOT'],                 ARRAY['lot'],                   ARRAY['lot']),
    ('lots',    ARRAY['LOT'],                 ARRAY['lot'],                   ARRAY['lot']),
    ('cum',     ARRAY['CUM'],                 ARRAY['cum', 'm3'],             ARRAY['cubic meter', 'cubic metre']),
    ('cu.m',    ARRAY['CUM'],                 ARRAY['cum', 'm3'],             ARRAY['cubic meter', 'cubic metre']),
    ('sqm',     ARRAY['SQM'],                 ARRAY['sqm', 'm2'],             ARRAY['square meter', 'square metre']),
    ('sq.m',    ARRAY['SQM'],                 ARRAY['sqm', 'm2'],             ARRAY['square meter', 'square metre']),
    ('ltr',     ARRAY['LTR'],                 ARRAY['l', 'ltr'],              ARRAY['litre', 'liter']),
    ('ltrs',    ARRAY['LTR'],                 ARRAY['l', 'ltr'],              ARRAY['litre', 'liter']),
    ('roll',    ARRAY['ROLL', 'ROL'],         ARRAY['roll'],                  ARRAY['roll']),
    ('rolls',   ARRAY['ROLL', 'ROL'],         ARRAY['roll'],                  ARRAY['roll']),
    ('mtn',     ARRAY['MTN'],                 ARRAY['mt', 'mtn'],             ARRAY['metric ton']),
    ('tonne',   ARRAY['MTN', 'TONNE'],        ARRAY['mt', 'mtn', 'tonne'],    ARRAY['metric ton', 'tonne']),
    ('tonnes',  ARRAY['MTN', 'TONNE'],        ARRAY['mt', 'mtn', 'tonne'],    ARRAY['metric ton', 'tonne'])
),
resolved AS (
  SELECT DISTINCT ON (u."company_id", sm."alias_normalized")
    u."company_id",
    sm."alias_normalized",
    u."id" AS "unit_id"
  FROM seed_map sm
  JOIN "units" u
    ON u."status" = 'active'
   AND (
     upper(trim(u."code")) = ANY(sm."match_codes")
     OR lower(trim(u."symbol")) = ANY(sm."match_symbols")
     OR u."name_normalized" = ANY(sm."match_names")
   )
  ORDER BY
    u."company_id",
    sm."alias_normalized",
    CASE WHEN upper(trim(u."code")) = ANY(sm."match_codes") THEN 0 ELSE 1 END,
    u."created_at" ASC
)
INSERT INTO "company_unit_aliases" ("company_id", "alias_normalized", "unit_id")
SELECT r."company_id", r."alias_normalized", r."unit_id"
FROM resolved r
ON CONFLICT ("company_id", "alias_normalized") DO NOTHING;
