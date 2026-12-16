CREATE TABLE "lead_service_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"service_category_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "opportunity_attachments" DROP CONSTRAINT "opportunity_attachments_size_positive";--> statement-breakpoint
ALTER TABLE "boq_templates" DROP CONSTRAINT "boq_templates_status_valid";--> statement-breakpoint
ALTER TABLE "design_jobs" DROP CONSTRAINT "design_jobs_assignees_distinct";--> statement-breakpoint
DROP INDEX "boq_template_items_template_item_uidx";--> statement-breakpoint
DROP INDEX "boq_templates_company_sector_uidx";--> statement-breakpoint
ALTER TABLE "boq_template_items" ALTER COLUMN "section" SET DEFAULT 'General';--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD COLUMN "default_quantity" numeric(18, 4) DEFAULT '1.0000' NOT NULL;--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "boq_templates" ADD COLUMN "lead_purpose_id" uuid;--> statement-breakpoint
ALTER TABLE "boq_templates" ADD COLUMN "code" varchar(60) DEFAULT 'TPL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)) NOT NULL;--> statement-breakpoint
ALTER TABLE "boq_templates" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "lead_service_categories" ADD CONSTRAINT "lead_service_categories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_service_categories" ADD CONSTRAINT "lead_service_categories_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_service_categories" ADD CONSTRAINT "lead_service_categories_service_category_id_service_categories_id_fk" FOREIGN KEY ("service_category_id") REFERENCES "public"."service_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_service_categories_company_lead_cat_uidx" ON "lead_service_categories" USING btree ("company_id","lead_id","service_category_id");--> statement-breakpoint
CREATE INDEX "lead_service_categories_company_cat_lead_idx" ON "lead_service_categories" USING btree ("company_id","service_category_id","lead_id");--> statement-breakpoint
ALTER TABLE "boq_templates" ADD CONSTRAINT "boq_templates_lead_purpose_id_lead_purposes_id_fk" FOREIGN KEY ("lead_purpose_id") REFERENCES "public"."lead_purposes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "boq_templates_company_code_uidx" ON "boq_templates" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "boq_templates_company_sector_idx" ON "boq_templates" USING btree ("company_id","sector_id");--> statement-breakpoint
ALTER TABLE "opportunity_attachments" ADD CONSTRAINT "opportunity_attachments_size_positive" CHECK ("opportunity_attachments"."size_bytes" > 0 and ((lower("opportunity_attachments"."original_name") ~ '\.(dwg|dxf)$' and "opportunity_attachments"."size_bytes" <= 104857600) or (lower("opportunity_attachments"."original_name") !~ '\.(dwg|dxf)$' and "opportunity_attachments"."size_bytes" <= 20971520)));--> statement-breakpoint
ALTER TABLE "boq_template_items" ADD CONSTRAINT "boq_template_items_default_quantity_positive" CHECK ("boq_template_items"."default_quantity" > 0);--> statement-breakpoint
ALTER TABLE "boq_templates" ADD CONSTRAINT "boq_templates_status_valid" CHECK ("boq_templates"."status" in ('draft', 'active', 'inactive'));--> statement-breakpoint
INSERT INTO "lead_service_categories" ("company_id", "lead_id", "service_category_id", "sort_order")
SELECT "company_id", "id", "service_category_id", 0
FROM "leads"
WHERE "service_category_id" IS NOT NULL
ON CONFLICT ("company_id", "lead_id", "service_category_id") DO NOTHING;
