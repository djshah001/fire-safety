ALTER TABLE "quotation_revisions" ADD COLUMN "pdf_render_snapshot_jsonb" jsonb;--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD COLUMN "full_letterhead_storage_name" varchar(255);--> statement-breakpoint
UPDATE "company_commercial_settings"
SET "quotation_settings_jsonb" = jsonb_set(
  "quotation_settings_jsonb",
  '{pdfColumns}',
  (("quotation_settings_jsonb"->'pdfColumns') - 'showInstallationRate') ||
    jsonb_build_object(
      'showLabourRate',
      COALESCE(
        ("quotation_settings_jsonb"->'pdfColumns'->'showLabourRate'),
        ("quotation_settings_jsonb"->'pdfColumns'->'showInstallationRate'),
        'false'::jsonb
      )
    ),
  true
)
WHERE jsonb_exists("quotation_settings_jsonb", 'pdfColumns')
  AND jsonb_exists("quotation_settings_jsonb"->'pdfColumns', 'showInstallationRate');--> statement-breakpoint
UPDATE "quotation_revisions"
SET "pdf_columns_snapshot_jsonb" = (
  ("pdf_columns_snapshot_jsonb" - 'showInstallationRate') ||
  jsonb_build_object(
    'showLabourRate',
    COALESCE(
      ("pdf_columns_snapshot_jsonb"->'showLabourRate'),
      ("pdf_columns_snapshot_jsonb"->'showInstallationRate'),
      'false'::jsonb
    )
  )
)
WHERE "pdf_columns_snapshot_jsonb" IS NOT NULL
  AND jsonb_exists("pdf_columns_snapshot_jsonb", 'showInstallationRate');