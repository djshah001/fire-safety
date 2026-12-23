CREATE TYPE "public"."delivery_challan_source_type" AS ENUM('store_mir', 'discrepancy_replacement', 'po_direct');--> statement-breakpoint
ALTER TABLE "material_issue_request_lines" DROP CONSTRAINT "material_issue_request_lines_quantities_valid";--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ALTER COLUMN "mir_line_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challans" ALTER COLUMN "mir_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challans" ALTER COLUMN "warehouse_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challans" ALTER COLUMN "site_location_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ALTER COLUMN "warehouse_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD COLUMN "purchase_order_line_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD COLUMN "direct_mir_allocations_jsonb" jsonb;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "source_type" "delivery_challan_source_type" DEFAULT 'store_mir' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "purchase_order_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "goods_receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "vendor_challan_number" varchar(100);--> statement-breakpoint
ALTER TABLE "material_issue_request_lines" ADD COLUMN "direct_in_transit_qty" numeric(18, 4) DEFAULT '0.0000' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD CONSTRAINT "delivery_challan_lines_purchase_order_line_id_purchase_order_lines_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_goods_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("goods_receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_challan_lines_po_line_idx" ON "delivery_challan_lines" USING btree ("company_id","purchase_order_line_id");--> statement-breakpoint
CREATE INDEX "delivery_challans_po_idx" ON "delivery_challans" USING btree ("company_id","purchase_order_id");--> statement-breakpoint
CREATE INDEX "delivery_challans_grn_idx" ON "delivery_challans" USING btree ("company_id","goods_receipt_id");--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD CONSTRAINT "delivery_challan_lines_source_line_required" CHECK ("delivery_challan_lines"."mir_line_id" is not null or "delivery_challan_lines"."purchase_order_line_id" is not null);--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_source_consistency" CHECK (("delivery_challans"."source_type" = 'po_direct' and "delivery_challans"."purchase_order_id" is not null) or ("delivery_challans"."source_type" in ('store_mir', 'discrepancy_replacement') and "delivery_challans"."mir_id" is not null and "delivery_challans"."warehouse_id" is not null and "delivery_challans"."site_location_id" is not null));--> statement-breakpoint
ALTER TABLE "material_issue_request_lines" ADD CONSTRAINT "material_issue_request_lines_quantities_valid" CHECK ("material_issue_request_lines"."requested_qty" > 0 and "material_issue_request_lines"."reserved_qty" >= 0 and "material_issue_request_lines"."dispatched_qty" >= 0 and "material_issue_request_lines"."direct_in_transit_qty" >= 0 and "material_issue_request_lines"."direct_fulfilled_qty" >= 0 and "material_issue_request_lines"."dispatched_qty" + "material_issue_request_lines"."direct_in_transit_qty" + "material_issue_request_lines"."direct_fulfilled_qty" <= "material_issue_request_lines"."requested_qty" and "material_issue_request_lines"."verified_received_qty" >= 0 and "material_issue_request_lines"."damaged_or_short_qty" >= 0 and "material_issue_request_lines"."verified_received_qty" + "material_issue_request_lines"."damaged_or_short_qty" <= "material_issue_request_lines"."dispatched_qty");