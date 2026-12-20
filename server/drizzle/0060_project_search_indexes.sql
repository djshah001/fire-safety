CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "customers_display_name_trgm_idx" ON "customers" USING gin ("display_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "customers_legal_name_trgm_idx" ON "customers" USING gin ("legal_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "opportunities_company_commercial_state_idx" ON "opportunities" USING btree ("company_id","commercial_state");--> statement-breakpoint
CREATE INDEX "sites_name_trgm_idx" ON "sites" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "project_members_user_project_idx" ON "project_members" USING btree ("user_id","project_id");--> statement-breakpoint
CREATE INDEX "projects_company_status_opp_idx" ON "projects" USING btree ("company_id","status","opportunity_id");--> statement-breakpoint
CREATE INDEX "projects_company_customer_idx" ON "projects" USING btree ("company_id","customer_id");--> statement-breakpoint
CREATE INDEX "projects_company_site_idx" ON "projects" USING btree ("company_id","site_id");--> statement-breakpoint
CREATE INDEX "projects_project_number_trgm_idx" ON "projects" USING gin ("project_number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "projects_title_trgm_idx" ON "projects" USING gin ("title" gin_trgm_ops);