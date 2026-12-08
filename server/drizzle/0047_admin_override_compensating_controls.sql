CREATE TABLE "admin_override_countersigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"entity_type" varchar(80) NOT NULL,
	"entity_id" uuid NOT NULL,
	"revision_id" uuid,
	"action" varchar(120) NOT NULL,
	"amount" numeric(18, 2),
	"currency" varchar(10),
	"initiator_user_id" uuid NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"countersigner_user_id" uuid,
	"initiator_reason" text NOT NULL,
	"decision_reason" text,
	"payload_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "admin_override_countersigns_status_valid" CHECK ("admin_override_countersigns"."status" in ('pending', 'approved', 'rejected', 'expired')),
	CONSTRAINT "admin_override_countersigns_distinct_signer" CHECK ("admin_override_countersigns"."countersigner_user_id" is null or "admin_override_countersigns"."countersigner_user_id" <> "admin_override_countersigns"."initiator_user_id")
);
--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD COLUMN "admin_override_dual_approval_threshold" numeric(18, 2) DEFAULT '500000.00';--> statement-breakpoint
ALTER TABLE "admin_override_countersigns" ADD CONSTRAINT "admin_override_countersigns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_override_countersigns" ADD CONSTRAINT "admin_override_countersigns_initiator_user_id_users_id_fk" FOREIGN KEY ("initiator_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_override_countersigns" ADD CONSTRAINT "admin_override_countersigns_countersigner_user_id_users_id_fk" FOREIGN KEY ("countersigner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_override_countersigns_pending_uidx" ON "admin_override_countersigns" USING btree ("company_id","entity_type","entity_id","action") WHERE "admin_override_countersigns"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "admin_override_countersigns_company_status_idx" ON "admin_override_countersigns" USING btree ("company_id","status","created_at");--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD CONSTRAINT "company_commercial_settings_dual_threshold_nonneg" CHECK ("company_commercial_settings"."admin_override_dual_approval_threshold" is null or "company_commercial_settings"."admin_override_dual_approval_threshold" >= 0);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_audit_events_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only and cannot be modified or deleted' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS prevent_audit_events_update_delete ON audit_events;
--> statement-breakpoint
CREATE TRIGGER prevent_audit_events_update_delete
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION prevent_audit_events_mutation();
--> statement-breakpoint
DROP TRIGGER IF EXISTS prevent_audit_events_truncate ON audit_events;
--> statement-breakpoint
CREATE TRIGGER prevent_audit_events_truncate
BEFORE TRUNCATE ON audit_events
FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_events_mutation();
