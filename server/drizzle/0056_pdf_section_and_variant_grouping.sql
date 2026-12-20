ALTER TABLE "item_categories" ADD COLUMN "display_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "item_families" ADD COLUMN "group_variants_in_pdf" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "item_families" ADD COLUMN "shared_boq_description" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "variant_label" text;--> statement-breakpoint
ALTER TABLE "boq_revisions" ADD COLUMN "section_order_jsonb" jsonb;--> statement-breakpoint
ALTER TABLE "boq_templates" ADD COLUMN "section_order_jsonb" jsonb;--> statement-breakpoint
ALTER TABLE "quotation_revisions" ADD COLUMN "section_order_jsonb" jsonb;--> statement-breakpoint
CREATE INDEX "item_categories_company_order_idx" ON "item_categories" USING btree ("company_id","display_order");--> statement-breakpoint
ALTER TABLE "item_categories" ADD CONSTRAINT "item_categories_display_order_nonnegative" CHECK ("item_categories"."display_order" >= 0);