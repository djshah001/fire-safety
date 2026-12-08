INSERT INTO "permissions" ("code", "description") VALUES
  ('identity.employee.export', 'Export employee accounts and role assignments to Excel (system administrator only).'),
  ('identity.employee.import', 'Import or update employee accounts and role assignments from Excel without passwords (system administrator only).')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'system_admin'
  AND p."code" IN ('identity.employee.export', 'identity.employee.import')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
