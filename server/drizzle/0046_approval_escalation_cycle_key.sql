DROP INDEX "approval_escalation_logs_entity_uidx";--> statement-breakpoint
ALTER TABLE "approval_escalation_logs" ADD COLUMN "cycle_key" varchar(120) DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_escalation_logs_entity_uidx" ON "approval_escalation_logs" USING btree ("company_id","entity_type","entity_id","cycle_key");