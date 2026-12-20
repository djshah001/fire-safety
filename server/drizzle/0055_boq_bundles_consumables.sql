ALTER TYPE "public"."procurement_requisition_status" ADD VALUE 'pending_approval' BEFORE 'open';--> statement-breakpoint
ALTER TYPE "public"."material_issue_request_status" ADD VALUE 'pending_approval' BEFORE 'open';--> statement-breakpoint
CREATE TABLE "item_default_accessories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"parent_item_id" uuid NOT NULL,
	"child_item_id" uuid NOT NULL,
	"default_qty_per_unit" numeric(18, 4) NOT NULL,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_default_accessories_distinct_items" CHECK ("item_default_accessories"."parent_item_id" <> "item_default_accessories"."child_item_id"),
	CONSTRAINT "item_default_accessories_qty_positive" CHECK ("item_default_accessories"."default_qty_per_unit" > 0)
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "item_type" varchar(20) DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "default_boq_visibility" varchar(30) DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD COLUMN "parent_line_id" uuid;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD COLUMN "line_visibility" varchar(30) DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD COLUMN "parent_line_id" uuid;--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD COLUMN "line_visibility" varchar(30) DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "parent_line_id" uuid;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "line_visibility" varchar(30) DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "bundle_pricing_mode" varchar(30) DEFAULT 'rollup_children' NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_requisition_lines" ADD COLUMN "request_category" varchar(30) DEFAULT 'boq_scope' NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD COLUMN "request_category" varchar(30) DEFAULT 'boq_scope' NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD COLUMN "non_consumable_exception_by" uuid;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD COLUMN "non_consumable_exception_reason" text;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD COLUMN "approved_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "material_issue_request_lines" ADD COLUMN "request_category" varchar(30) DEFAULT 'boq_scope' NOT NULL;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD COLUMN "request_category" varchar(30) DEFAULT 'boq_scope' NOT NULL;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD COLUMN "non_consumable_exception_by" uuid;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD COLUMN "non_consumable_exception_reason" text;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD COLUMN "approved_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "item_default_accessories" ADD CONSTRAINT "item_default_accessories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_default_accessories" ADD CONSTRAINT "item_default_accessories_parent_item_id_items_id_fk" FOREIGN KEY ("parent_item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_default_accessories" ADD CONSTRAINT "item_default_accessories_child_item_id_items_id_fk" FOREIGN KEY ("child_item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_default_accessories_company_parent_child_uidx" ON "item_default_accessories" USING btree ("company_id","parent_item_id","child_item_id");--> statement-breakpoint
CREATE INDEX "item_default_accessories_company_parent_sort_idx" ON "item_default_accessories" USING btree ("company_id","parent_item_id","sort_order");--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_parent_line_id_boq_lines_id_fk" FOREIGN KEY ("parent_line_id") REFERENCES "public"."boq_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD CONSTRAINT "boq_template_items_parent_line_id_boq_template_items_id_fk" FOREIGN KEY ("parent_line_id") REFERENCES "public"."boq_template_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_parent_line_id_quotation_lines_id_fk" FOREIGN KEY ("parent_line_id") REFERENCES "public"."quotation_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD CONSTRAINT "procurement_requisitions_non_consumable_exception_by_users_id_fk" FOREIGN KEY ("non_consumable_exception_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD CONSTRAINT "procurement_requisitions_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD CONSTRAINT "material_issue_requests_non_consumable_exception_by_users_id_fk" FOREIGN KEY ("non_consumable_exception_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD CONSTRAINT "material_issue_requests_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "boq_lines_revision_parent_idx" ON "boq_lines" USING btree ("boq_revision_id","parent_line_id");--> statement-breakpoint
CREATE INDEX "boq_template_items_template_parent_idx" ON "boq_template_items" USING btree ("template_id","parent_line_id");--> statement-breakpoint
CREATE INDEX "quotation_lines_revision_parent_idx" ON "quotation_lines" USING btree ("quotation_revision_id","parent_line_id");--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_item_type_valid" CHECK ("items"."item_type" in ('standard', 'consumable'));--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_default_boq_visibility_valid" CHECK ("items"."default_boq_visibility" in ('customer', 'internal_bundled'));--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_visibility_valid" CHECK ("boq_lines"."line_visibility" in ('customer', 'internal_bundled'));--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_parent_visibility_consistent" CHECK (("boq_lines"."line_visibility" = 'internal_bundled' and "boq_lines"."parent_line_id" is not null) or ("boq_lines"."line_visibility" = 'customer' and "boq_lines"."parent_line_id" is null));--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD CONSTRAINT "boq_template_items_visibility_valid" CHECK ("boq_template_items"."line_visibility" in ('customer', 'internal_bundled'));--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD CONSTRAINT "boq_template_items_parent_visibility_consistent" CHECK (("boq_template_items"."line_visibility" = 'internal_bundled' and "boq_template_items"."parent_line_id" is not null) or ("boq_template_items"."line_visibility" = 'customer' and "boq_template_items"."parent_line_id" is null));--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_visibility_valid" CHECK ("quotation_lines"."line_visibility" in ('customer', 'internal_bundled'));--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_parent_visibility_consistent" CHECK (("quotation_lines"."line_visibility" = 'internal_bundled' and "quotation_lines"."parent_line_id" is not null) or ("quotation_lines"."line_visibility" = 'customer' and "quotation_lines"."parent_line_id" is null));--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_bundle_pricing_mode_valid" CHECK ("quotation_lines"."bundle_pricing_mode" in ('rollup_children', 'lump_sum_parent'));--> statement-breakpoint
ALTER TABLE "procurement_requisition_lines" ADD CONSTRAINT "procurement_requisition_lines_category_valid" CHECK ("procurement_requisition_lines"."request_category" in ('boq_scope', 'site_consumable'));--> statement-breakpoint
ALTER TABLE "procurement_requisition_lines" ADD CONSTRAINT "procurement_requisition_lines_scope_line_required" CHECK ("procurement_requisition_lines"."request_category" = 'site_consumable' or "procurement_requisition_lines"."quotation_line_id" is not null or "procurement_requisition_lines"."boq_line_id" is not null or "procurement_requisition_lines"."srr_id" is not null);--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD CONSTRAINT "procurement_requisitions_category_valid" CHECK ("procurement_requisitions"."request_category" in ('boq_scope', 'site_consumable'));--> statement-breakpoint
ALTER TABLE "procurement_requisitions" ADD CONSTRAINT "procurement_requisitions_category_consistent" CHECK ("procurement_requisitions"."request_category" = 'boq_scope' or ("procurement_requisitions"."project_id" is not null and "procurement_requisitions"."reason" is not null and length(trim("procurement_requisitions"."reason")) > 0));--> statement-breakpoint
ALTER TABLE "material_issue_request_lines" ADD CONSTRAINT "material_issue_request_lines_category_valid" CHECK ("material_issue_request_lines"."request_category" in ('boq_scope', 'site_consumable'));--> statement-breakpoint
ALTER TABLE "material_issue_request_lines" ADD CONSTRAINT "material_issue_request_lines_scope_line_required" CHECK ("material_issue_request_lines"."request_category" = 'site_consumable' or "material_issue_request_lines"."quotation_line_id" is not null);--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD CONSTRAINT "material_issue_requests_category_valid" CHECK ("material_issue_requests"."request_category" in ('boq_scope', 'site_consumable'));--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD CONSTRAINT "material_issue_requests_category_consistent" CHECK (("material_issue_requests"."request_category" = 'boq_scope' and "material_issue_requests"."quotation_revision_id" is not null) or ("material_issue_requests"."request_category" = 'site_consumable' and "material_issue_requests"."reason" is not null and length(trim("material_issue_requests"."reason")) > 0));