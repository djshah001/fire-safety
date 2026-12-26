ALTER TABLE "procurement_requisitions" ADD COLUMN IF NOT EXISTS "delivery_destination_type" text NOT NULL DEFAULT 'central_warehouse';--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD COLUMN IF NOT EXISTS "delivery_warehouse_id" uuid;--> statement-breakpoint
ALTER TABLE "procurement_requisition_lines" ADD COLUMN IF NOT EXISTS "delivery_destination_type" text;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'procurement_requisitions_delivery_warehouse_id_warehouses_id_fk'
  ) THEN
    ALTER TABLE "procurement_requisitions"
      ADD CONSTRAINT "procurement_requisitions_delivery_warehouse_id_warehouses_id_fk"
      FOREIGN KEY ("delivery_warehouse_id") REFERENCES "public"."warehouses"("id")
      ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'procurement_requisitions_delivery_dest_valid'
  ) THEN
    ALTER TABLE "procurement_requisitions"
      ADD CONSTRAINT "procurement_requisitions_delivery_dest_valid"
      CHECK ("delivery_destination_type" IN ('central_warehouse', 'direct_to_site'));
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'procurement_requisition_lines_delivery_dest_valid'
  ) THEN
    ALTER TABLE "procurement_requisition_lines"
      ADD CONSTRAINT "procurement_requisition_lines_delivery_dest_valid"
      CHECK ("delivery_destination_type" IS NULL OR "delivery_destination_type" IN ('central_warehouse', 'direct_to_site'));
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "procurement_requisitions_company_project_status_idx"
  ON "procurement_requisitions" USING btree ("company_id", "project_id", "status");--> statement-breakpoint
UPDATE "procurement_requisitions" pr
SET "delivery_destination_type" = 'direct_to_site'
WHERE EXISTS (
  SELECT 1
  FROM "procurement_requisition_lines" prl
  WHERE prl."requisition_id" = pr."id"
    AND prl."destination_type" = 'direct_to_site'
)
AND NOT EXISTS (
  SELECT 1
  FROM "procurement_requisition_lines" prl2
  WHERE prl2."requisition_id" = pr."id"
    AND prl2."destination_type" = 'warehouse'
);
