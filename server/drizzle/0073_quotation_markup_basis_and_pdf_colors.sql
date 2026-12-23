ALTER TABLE "company_commercial_settings"
  ADD COLUMN IF NOT EXISTS "default_markup_basis" varchar(30) DEFAULT 'supply_and_labour' NOT NULL;
ALTER TABLE "company_commercial_settings"
  DROP CONSTRAINT IF EXISTS "company_commercial_settings_default_markup_basis_valid";
ALTER TABLE "company_commercial_settings"
  ADD CONSTRAINT "company_commercial_settings_default_markup_basis_valid"
  CHECK ("default_markup_basis" in ('supply_and_labour', 'supply_only'));

ALTER TABLE "quotation_revisions"
  ADD COLUMN IF NOT EXISTS "markup_basis" varchar(30) DEFAULT 'supply_and_labour' NOT NULL;
ALTER TABLE "quotation_revisions"
  DROP CONSTRAINT IF EXISTS "quotation_revisions_markup_basis_valid";
ALTER TABLE "quotation_revisions"
  ADD CONSTRAINT "quotation_revisions_markup_basis_valid"
  CHECK ("markup_basis" in ('supply_and_labour', 'supply_only'));
