ALTER TYPE "public"."stock_ledger_source_type" ADD VALUE 'dc_picking_error_restock' BEFORE 'site_return_out';--> statement-breakpoint
ALTER TYPE "public"."stock_ledger_source_type" ADD VALUE 'dc_damaged_return' BEFORE 'site_return_out';--> statement-breakpoint
ALTER TYPE "public"."stock_location_type" ADD VALUE 'damaged';--> statement-breakpoint
ALTER TABLE "delivery_challans" DROP CONSTRAINT "delivery_challans_resolution_type_valid";--> statement-breakpoint
ALTER TABLE "discrepancy_reports" DROP CONSTRAINT "discrepancy_reports_resolution_type_valid";--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_resolution_type_valid" CHECK ("delivery_challans"."resolution_type" is null or "delivery_challans"."resolution_type" in ('picking_error', 'replacement_dc', 'write_off', 'return_damaged_to_store', 'vendor_claim_rtv'));--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_resolution_type_valid" CHECK ("discrepancy_reports"."resolution_type" is null or "discrepancy_reports"."resolution_type" in ('picking_error', 'replacement_dc', 'write_off', 'return_damaged_to_store', 'vendor_claim_rtv'));