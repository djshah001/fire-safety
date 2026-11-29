ALTER TABLE "material_issue_request_lines" ALTER COLUMN "quotation_line_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ALTER COLUMN "quotation_revision_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "project_variations" ALTER COLUMN "extra_material_items" SET DEFAULT '[]'::jsonb;