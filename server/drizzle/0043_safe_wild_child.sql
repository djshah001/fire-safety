ALTER TABLE "stock_document_lines" ADD COLUMN "brand_offering_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_brand_offering_id_item_brand_offerings_id_fk" FOREIGN KEY ("brand_offering_id") REFERENCES "public"."item_brand_offerings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('inventory.opening_stock.export', 'Export warehouse stock balances and opening stock valuation data to Excel.'),
  ('inventory.opening_stock.import', 'Import opening stock balances and quantity reconciliations via Excel.'),
  ('amc.contract.export', 'Export AMC contracts in assigned scope to Excel.'),
  ('amc.contract.import', 'Import or update draft AMC contracts via Excel.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'system_admin'
  AND p."code" IN (
    'inventory.opening_stock.export',
    'inventory.opening_stock.import',
    'amc.contract.export',
    'amc.contract.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'storekeeper'
  AND p."code" IN ('inventory.opening_stock.export', 'inventory.opening_stock.import')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'management'
  AND p."code" IN (
    'inventory.opening_stock.export',
    'inventory.opening_stock.import',
    'amc.contract.export',
    'amc.contract.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'project_manager'
  AND p."code" IN ('inventory.opening_stock.export', 'amc.contract.export', 'amc.contract.import')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN ('inventory.opening_stock.export', 'amc.contract.export')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
