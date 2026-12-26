-- Repair corrupted number-unit aliases created by older imports/seeds.
-- Aliases are company-scoped and always re-point to an active NOS / Number unit.
WITH number_units AS (
  SELECT DISTINCT ON (u.company_id)
    u.company_id,
    u.id AS unit_id
  FROM units u
  WHERE u.status = 'active'
    AND (
      upper(trim(u.code)) LIKE '%NOS%'
      OR lower(trim(u.symbol)) IN ('nos', 'no', 'nos.')
      OR lower(trim(u.name)) = 'number'
    )
  ORDER BY
    u.company_id,
    CASE
      WHEN upper(trim(u.code)) LIKE '%NOS%' THEN 0
      WHEN lower(trim(u.symbol)) IN ('nos', 'no', 'nos.') THEN 1
      ELSE 2
    END,
    u.created_at ASC
),
repair_aliases AS (
  SELECT nu.company_id, nu.unit_id, aliases.alias_normalized
  FROM number_units nu
  CROSS JOIN (
    VALUES ('nos'), ('nos.'), ('no'), ('no.'), ('each'), ('ea')
  ) AS aliases(alias_normalized)
)
INSERT INTO company_unit_aliases (company_id, alias_normalized, unit_id)
SELECT company_id, alias_normalized, unit_id
FROM repair_aliases
ON CONFLICT (company_id, alias_normalized)
DO UPDATE SET unit_id = EXCLUDED.unit_id, updated_at = now();
