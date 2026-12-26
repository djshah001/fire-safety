-- Site Building Layout (Structures/Towers & Floors/Levels) + Site & Lead Metadata

ALTER TABLE "sites"
  ADD COLUMN IF NOT EXISTS "site_type" text NOT NULL DEFAULT 'commercial',
  ADD COLUMN IF NOT EXISTS "layout_status" text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS "layout_verified_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "layout_verified_at" timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_site_type_valid') THEN
    ALTER TABLE "sites"
      ADD CONSTRAINT "sites_site_type_valid"
      CHECK ("site_type" IN ('residential', 'commercial', 'industrial', 'warehouse', 'institutional', 'mixed_use'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_layout_status_valid') THEN
    ALTER TABLE "sites"
      ADD CONSTRAINT "sites_layout_status_valid"
      CHECK ("layout_status" IN ('pending', 'draft', 'verified', 'not_applicable'));
  END IF;
END $$;

ALTER TABLE "leads"
  ADD COLUMN IF NOT EXISTS "estimated_towers" integer,
  ADD COLUMN IF NOT EXISTS "estimated_floors" integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_estimated_towers_positive') THEN
    ALTER TABLE "leads"
      ADD CONSTRAINT "leads_estimated_towers_positive"
      CHECK ("estimated_towers" IS NULL OR "estimated_towers" > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_estimated_floors_positive') THEN
    ALTER TABLE "leads"
      ADD CONSTRAINT "leads_estimated_floors_positive"
      CHECK ("estimated_floors" IS NULL OR "estimated_floors" > 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "site_structures" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "name_normalized" text NOT NULL,
  "structure_type" text NOT NULL DEFAULT 'tower',
  "sort_order" integer NOT NULL DEFAULT 1,
  "status" text NOT NULL DEFAULT 'active',
  "notes" text,
  "row_version" integer NOT NULL DEFAULT 1,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "site_structures_name_required" CHECK (length(trim("name")) > 0),
  CONSTRAINT "site_structures_type_valid" CHECK ("structure_type" IN ('tower', 'wing', 'block', 'shed', 'podium', 'utility', 'yard')),
  CONSTRAINT "site_structures_status_valid" CHECK ("status" IN ('active', 'archived')),
  CONSTRAINT "site_structures_row_version_positive" CHECK ("row_version" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "site_structures_company_site_name_active_uidx"
  ON "site_structures" ("company_id", "site_id", "name_normalized")
  WHERE "status" = 'active';

CREATE INDEX IF NOT EXISTS "site_structures_company_site_order_idx"
  ON "site_structures" ("company_id", "site_id", "sort_order");

CREATE TABLE IF NOT EXISTS "site_floors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE CASCADE,
  "structure_id" uuid NOT NULL REFERENCES "site_structures"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "name_normalized" text NOT NULL,
  "floor_type" text NOT NULL DEFAULT 'typical',
  "level_index" integer NOT NULL,
  "sort_order" integer NOT NULL DEFAULT 1,
  "status" text NOT NULL DEFAULT 'active',
  "row_version" integer NOT NULL DEFAULT 1,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "site_floors_name_required" CHECK (length(trim("name")) > 0),
  CONSTRAINT "site_floors_type_valid" CHECK ("floor_type" IN ('basement', 'stilt', 'lower_ground', 'ground', 'podium', 'mezzanine', 'typical', 'refuge', 'service', 'terrace', 'roof', 'open_yard')),
  CONSTRAINT "site_floors_status_valid" CHECK ("status" IN ('active', 'archived')),
  CONSTRAINT "site_floors_row_version_positive" CHECK ("row_version" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "site_floors_company_structure_name_active_uidx"
  ON "site_floors" ("company_id", "structure_id", "name_normalized")
  WHERE "status" = 'active';

CREATE INDEX IF NOT EXISTS "site_floors_company_structure_level_idx"
  ON "site_floors" ("company_id", "structure_id", "level_index", "sort_order");
