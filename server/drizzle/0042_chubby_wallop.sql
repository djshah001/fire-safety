ALTER TABLE "customers" ADD COLUMN "code" varchar(50);--> statement-breakpoint
CREATE UNIQUE INDEX "customers_company_code_uidx" ON "customers" USING btree ("company_id","code") WHERE "customers"."code" is not null;--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('crm.customer.export', 'Export scoped customer master records to Excel.'),
  ('crm.customer.import', 'Import and update customer master records from Excel.'),
  ('masters.vendor.export', 'Export vendor master records to Excel.'),
  ('masters.vendor.import', 'Import and update vendor master records from Excel.'),
  ('masters.item.export', 'Export catalogue items to Excel.'),
  ('masters.item.import', 'Import and update catalogue items from Excel.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'system_admin'
  AND p."code" IN (
    'crm.customer.export',
    'crm.customer.import',
    'masters.vendor.export',
    'masters.vendor.import',
    'masters.item.export',
    'masters.item.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('sales_executive', 'sales_manager')
  AND p."code" IN ('crm.customer.export', 'crm.customer.import')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('purchase_executive', 'purchase_manager')
  AND p."code" IN (
    'masters.vendor.export',
    'masters.vendor.import',
    'masters.item.export',
    'masters.item.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN ('crm.customer.export', 'masters.vendor.export')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;