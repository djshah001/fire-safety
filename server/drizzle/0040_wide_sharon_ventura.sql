ALTER TABLE "procurement_requisition_lines" ADD COLUMN "brand_name_snapshot" varchar(120);--> statement-breakpoint
ALTER TABLE "procurement_requisition_lines" ADD COLUMN "model_sku_snapshot" varchar(160);--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "brand_name_snapshot" varchar(120);--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "model_sku_snapshot" varchar(160);--> statement-breakpoint
CREATE UNIQUE INDEX "procurement_requisition_lines_quotation_line_uidx" ON "procurement_requisition_lines" USING btree ("requisition_id","quotation_line_id") WHERE "procurement_requisition_lines"."quotation_line_id" is not null;--> statement-breakpoint
CREATE INDEX "procurement_requisitions_quotation_idx" ON "procurement_requisitions" USING btree ("company_id","quotation_revision_id");