CREATE TABLE "company_holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"holiday_date" date NOT NULL,
	"name" varchar(120) NOT NULL,
	"holiday_type" varchar(30) DEFAULT 'company' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_holidays_type_valid" CHECK ("company_holidays"."holiday_type" in ('national', 'regional', 'company')),
	CONSTRAINT "company_holidays_row_version_positive" CHECK ("company_holidays"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "company_holidays" ADD CONSTRAINT "company_holidays_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_holidays" ADD CONSTRAINT "company_holidays_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_holidays" ADD CONSTRAINT "company_holidays_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_holidays_company_date_uidx" ON "company_holidays" USING btree ("company_id","holiday_date");--> statement-breakpoint
CREATE INDEX "company_holidays_company_active_date_idx" ON "company_holidays" USING btree ("company_id","is_active","holiday_date");
--> statement-breakpoint
INSERT INTO "company_holidays" ("company_id", "holiday_date", "name", "holiday_type")
SELECT c."id", v."holiday_date"::date, v."name", v."holiday_type"
FROM "companies" c
CROSS JOIN (
  VALUES
    ('2026-12-25', 'Christmas Day', 'national'),
    ('2027-01-01', 'New Year''s Day', 'company'),
    ('2027-01-14', 'Makar Sankranti (Uttarayan)', 'regional'),
    ('2027-01-26', 'Republic Day', 'national'),
    ('2027-03-06', 'Maha Shivaratri', 'regional'),
    ('2027-03-10', 'Id-ul-Fitr', 'national'),
    ('2027-03-23', 'Holi / Dhuleti', 'regional'),
    ('2027-03-26', 'Good Friday', 'national'),
    ('2027-05-01', 'Gujarat Day / Labour Day', 'regional'),
    ('2027-08-15', 'Independence Day', 'national'),
    ('2027-08-17', 'Raksha Bandhan', 'regional'),
    ('2027-08-25', 'Janmashtami', 'regional'),
    ('2027-10-02', 'Mahatma Gandhi Jayanti', 'national'),
    ('2027-10-09', 'Dussehra (Vijaya Dashami)', 'national'),
    ('2027-10-29', 'Diwali (Deepavali)', 'national'),
    ('2027-10-30', 'Gujarati New Year (Bestu Varas)', 'regional'),
    ('2027-10-31', 'Bhai Dooj (Bhai Beej)', 'regional'),
    ('2027-12-25', 'Christmas Day', 'national')
) AS v("holiday_date", "name", "holiday_type")
ON CONFLICT ("company_id", "holiday_date") DO NOTHING;
