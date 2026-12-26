-- Project Scope Snapshot (project_structures & project_floors) + Execution Location Tagging

CREATE TABLE IF NOT EXISTS "project_structures" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "site_structure_id" uuid NOT NULL REFERENCES "site_structures"("id") ON DELETE RESTRICT,
  "name_snapshot" text NOT NULL,
  "structure_type" text NOT NULL,
  "sort_order" integer NOT NULL DEFAULT 1,
  "is_in_scope" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_structures_company_project_site_uidx"
  ON "project_structures" ("company_id", "project_id", "site_structure_id");

CREATE INDEX IF NOT EXISTS "project_structures_project_order_idx"
  ON "project_structures" ("company_id", "project_id", "sort_order");

CREATE TABLE IF NOT EXISTS "project_floors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "project_structure_id" uuid NOT NULL REFERENCES "project_structures"("id") ON DELETE CASCADE,
  "site_floor_id" uuid NOT NULL REFERENCES "site_floors"("id") ON DELETE RESTRICT,
  "name_snapshot" text NOT NULL,
  "floor_type" text NOT NULL,
  "level_index" integer NOT NULL,
  "sort_order" integer NOT NULL DEFAULT 1,
  "is_in_scope" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_floors_company_project_site_uidx"
  ON "project_floors" ("company_id", "project_id", "site_floor_id");

CREATE INDEX IF NOT EXISTS "project_floors_structure_level_idx"
  ON "project_floors" ("company_id", "project_structure_id", "level_index", "sort_order");

-- Nullable location tagging columns on execution tables
ALTER TABLE "daily_progress_reports"
  ADD COLUMN IF NOT EXISTS "project_structure_id" uuid REFERENCES "project_structures"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "project_floor_id" uuid REFERENCES "project_floors"("id") ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "daily_progress_reports_location_idx"
  ON "daily_progress_reports" ("company_id", "project_id", "project_structure_id", "project_floor_id");

ALTER TABLE "project_tasks"
  ADD COLUMN IF NOT EXISTS "project_structure_id" uuid REFERENCES "project_structures"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "project_floor_id" uuid REFERENCES "project_floors"("id") ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "project_tasks_location_idx"
  ON "project_tasks" ("company_id", "project_id", "project_structure_id", "project_floor_id");

ALTER TABLE "material_issue_requests"
  ADD COLUMN IF NOT EXISTS "project_structure_id" uuid REFERENCES "project_structures"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "project_floor_id" uuid REFERENCES "project_floors"("id") ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "material_issue_requests_location_idx"
  ON "material_issue_requests" ("company_id", "project_id", "project_structure_id", "project_floor_id");

ALTER TABLE "quality_inspections"
  ADD COLUMN IF NOT EXISTS "project_structure_id" uuid REFERENCES "project_structures"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "project_floor_id" uuid REFERENCES "project_floors"("id") ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "quality_inspections_location_idx"
  ON "quality_inspections" ("company_id", "project_id", "project_structure_id", "project_floor_id");

ALTER TABLE "quality_test_reports"
  ADD COLUMN IF NOT EXISTS "project_structure_id" uuid REFERENCES "project_structures"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "project_floor_id" uuid REFERENCES "project_floors"("id") ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "quality_test_reports_location_idx"
  ON "quality_test_reports" ("company_id", "project_id", "project_structure_id", "project_floor_id");

ALTER TABLE "project_punch_items"
  ADD COLUMN IF NOT EXISTS "project_structure_id" uuid REFERENCES "project_structures"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "project_floor_id" uuid REFERENCES "project_floors"("id") ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS "project_punch_items_location_idx"
  ON "project_punch_items" ("company_id", "project_id", "project_structure_id", "project_floor_id");
