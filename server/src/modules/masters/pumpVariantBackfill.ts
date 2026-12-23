import type { PoolClient } from 'pg';
import {
  computeCanonicalVariantSpec,
  parsePumpSpecsFromText,
  type FamilySpecDefinition,
} from './variantSpec.js';

export interface PumpBackfillIssue {
  companyId: string;
  itemId: string;
  code: string;
  name: string;
  reason: string;
}

export interface PumpBackfillReport {
  familiesConfigured: number;
  scannedItems: number;
  updatedItems: number;
  skippedAlreadyComplete: number;
  failedParsing: PumpBackfillIssue[];
  collisions: PumpBackfillIssue[];
}

const FLOW_UNIT_OPTIONS = [
  { unit: 'LPM', toBaseFactor: 1 },
  { unit: 'm3/hr', toBaseFactor: 16.666667 },
];

export async function backfillPumpVariants(
  client: PoolClient,
  options: { companyId?: string; log?: (message: string) => void } = {},
): Promise<PumpBackfillReport> {
  const log = options.log ?? ((msg: string) => console.warn(msg));
  const report: PumpBackfillReport = {
    familiesConfigured: 0,
    scannedItems: 0,
    updatedItems: 0,
    skippedAlreadyComplete: 0,
    failedParsing: [],
    collisions: [],
  };

  const familyQuery = await client.query<{
    id: string;
    company_id: string;
    code: string;
    name: string;
    allow_inline_variant_config: boolean;
    variant_code_prefix: string | null;
  }>(
    `
    select id, company_id, code, name, allow_inline_variant_config, variant_code_prefix
    from item_families
    where ($1::uuid is null or company_id = $1)
      and (
        allow_inline_variant_config = true
        or code in ('ELECTRIC_PUMP', 'DIESEL_PUMP', 'JOCKEY_PUMP', 'DEMO-REF-ELECTRIC-PUMP', 'DEMO-REF-DIESEL-PUMP', 'DEMO-REF-JOCKEY-PUMP')
        or lower(trim(name)) in (
          'main electric fire pump',
          'electric fire pump (boq demo)',
          'diesel engine driven fire pump',
          'diesel engine fire pump',
          'diesel fire pump set (boq demo)',
          'jockey fire pump',
          'jockey fire pump (boq demo)'
        )
      )
    order by company_id, code
    `,
    [options.companyId ?? null],
  );

  const specsByFamilyId = new Map<string, FamilySpecDefinition[]>();

  for (const fam of familyQuery.rows) {
    const codeUpper = fam.code.toUpperCase();
    const nameLower = fam.name.trim().toLowerCase();
    let prefix = fam.variant_code_prefix;
    let nameTemplate = 'MAIN FIRE PUMP {flow} {head}M HEAD {power} HP';

    if (codeUpper.includes('DIESEL') || nameLower.includes('diesel')) {
      prefix = prefix || 'PMP-DSL';
      nameTemplate = 'DIESEL ENGINE DRIVEN FIRE PUMP {flow} {head}M HEAD {power} HP';
    } else if (codeUpper.includes('JOCKEY') || nameLower.includes('jockey')) {
      prefix = prefix || 'PMP-JCK';
      nameTemplate = 'JOCKEY FIRE PUMP {flow} {head}M HEAD {power} HP';
    } else {
      prefix = prefix || 'PMP-ELCX';
      nameTemplate = 'ELECTRIC DRIVEN MAIN PUMP {flow} {head}M HEAD {power} HP';
    }

    await client.query(
      `
      update item_families
      set allow_inline_variant_config = true,
          variant_code_prefix = coalesce(variant_code_prefix, $2),
          variant_name_template = coalesce(variant_name_template, $3),
          variant_label_template = coalesce(variant_label_template, '{flow} · {head}m · {power} HP'),
          updated_at = now()
      where id = $1
      `,
      [fam.id, prefix, nameTemplate],
    );

    await client.query(
      `update item_family_specifications set sort_order = sort_order + 1000 where family_id = $1`,
      [fam.id],
    );

    await client.query(
      `
      delete from item_family_specifications s
      where s.family_id = $1 and s.key = 'discharge'
        and exists (select 1 from item_family_specifications s2 where s2.family_id = $1 and s2.key = 'flow')
      `,
      [fam.id],
    );
    await client.query(
      `
      update item_family_specifications
      set key = 'flow'
      where family_id = $1 and key = 'discharge'
      `,
      [fam.id],
    );

    const canonicalSpecs: Array<{
      key: string;
      label: string;
      unitLabel: string;
      unitOptions: Array<{ unit: string; toBaseFactor: number }>;
      sortOrder: number;
    }> = [
      { key: 'flow', label: 'Flow', unitLabel: 'LPM', unitOptions: FLOW_UNIT_OPTIONS, sortOrder: 1 },
      { key: 'head', label: 'Head', unitLabel: 'm', unitOptions: [{ unit: 'm', toBaseFactor: 1 }], sortOrder: 2 },
      { key: 'power', label: 'Power', unitLabel: 'HP', unitOptions: [{ unit: 'HP', toBaseFactor: 1 }], sortOrder: 3 },
    ];

    for (const spec of canonicalSpecs) {
      await client.query(
        `
        insert into item_family_specifications (
          company_id, family_id, key, label, value_type, unit_label, unit_options_jsonb, is_required, sort_order
        ) values ($1, $2, $3, $4, 'number', $5, $6::jsonb, true, $7)
        on conflict (family_id, key) do update
          set label = excluded.label,
              value_type = 'number',
              unit_label = excluded.unit_label,
              unit_options_jsonb = excluded.unit_options_jsonb,
              is_required = true,
              sort_order = excluded.sort_order
        `,
        [fam.company_id, fam.id, spec.key, spec.label, spec.unitLabel, JSON.stringify(spec.unitOptions), spec.sortOrder],
      );
    }

    await client.query(
      `
      with extra as (
        select id, row_number() over (order by sort_order, key) as rn
        from item_family_specifications
        where family_id = $1 and sort_order > 1000
      )
      update item_family_specifications s
      set sort_order = 3 + extra.rn
      from extra
      where s.id = extra.id
      `,
      [fam.id],
    );

    const specRows = await client.query<{
      key: string;
      label: string;
      value_type: string;
      unit_label: string | null;
      unit_options_jsonb: Array<{ unit: string; toBaseFactor: number }> | null;
      is_required: boolean;
      sort_order: number;
    }>(
      `
      select key, label, value_type, unit_label, unit_options_jsonb, is_required, sort_order
      from item_family_specifications
      where family_id = $1
      order by sort_order asc
      `,
      [fam.id],
    );
    specsByFamilyId.set(
      fam.id,
      specRows.rows.map((r) => ({
        key: r.key,
        label: r.label,
        valueType: r.value_type,
        unitLabel: r.unit_label,
        unitOptionsJsonb: r.unit_options_jsonb,
        isRequired: r.is_required,
        sortOrder: r.sort_order,
      })),
    );
    report.familiesConfigured += 1;
  }

  const familyIds = [...specsByFamilyId.keys()];
  if (familyIds.length === 0) {
    return report;
  }

  const itemsRes = await client.query<{
    id: string;
    company_id: string;
    family_id: string | null;
    code: string;
    name: string;
    specification: string | null;
    specification_values: Record<string, string | number | boolean> | null;
    variant_spec_key: string | null;
  }>(
    `
    select id, company_id, family_id, code, name, specification, specification_values, variant_spec_key
    from items
    where ($1::uuid is null or company_id = $1)
      and (
        family_id = any($2::uuid[])
        or code like 'PMP-ELC%'
        or code like 'PMP-ELCX%'
        or code like 'PMP-DSL%'
        or code like 'PMP-JKY%'
        or code like 'PMP-JCK%'
      )
    order by company_id, code
    `,
    [options.companyId ?? null, familyIds],
  );

  // Track claimed (company_id, family_id, variant_spec_key) so collisions are reported explicitly instead of throwing 23505
  const existingKeys = new Map<string, string>();
  for (const row of itemsRes.rows) {
    if (row.family_id && row.variant_spec_key) {
      existingKeys.set(`${row.company_id}|${row.family_id}|${row.variant_spec_key}`, row.code);
    }
  }

  for (const item of itemsRes.rows) {
    report.scannedItems += 1;
    if (!item.family_id) {
      const issue: PumpBackfillIssue = {
        companyId: item.company_id,
        itemId: item.id,
        code: item.code,
        name: item.name,
        reason: 'Item has no family_id assigned.',
      };
      report.failedParsing.push(issue);
      log(`[pump-backfill] SKIP ${item.code} (${item.name}): ${issue.reason}`);
      continue;
    }

    const definitions = specsByFamilyId.get(item.family_id);
    if (!definitions) {
      const issue: PumpBackfillIssue = {
        companyId: item.company_id,
        itemId: item.id,
        code: item.code,
        name: item.name,
        reason: `Family ${item.family_id} is not configured for inline pump variants.`,
      };
      report.failedParsing.push(issue);
      log(`[pump-backfill] SKIP ${item.code} (${item.name}): ${issue.reason}`);
      continue;
    }

    const { inputs, missingKeys } = parsePumpSpecsFromText({
      name: item.name,
      specification: item.specification,
      existingSpecValues: item.specification_values,
    });

    if (missingKeys.length > 0) {
      const issue: PumpBackfillIssue = {
        companyId: item.company_id,
        itemId: item.id,
        code: item.code,
        name: item.name,
        reason: `Missing required spec(s): ${missingKeys.join(', ')}.`,
      };
      report.failedParsing.push(issue);
      log(`[pump-backfill] UNPARSED ${item.code} (${item.name}): ${issue.reason}`);
      continue;
    }

    const computed = computeCanonicalVariantSpec(definitions, inputs);
    if (!computed.ok) {
      const issue: PumpBackfillIssue = {
        companyId: item.company_id,
        itemId: item.id,
        code: item.code,
        name: item.name,
        reason: computed.message,
      };
      report.failedParsing.push(issue);
      log(`[pump-backfill] INVALID ${item.code} (${item.name}): ${issue.reason}`);
      continue;
    }

    const { canonicalSpecKey, specificationValues } = computed.result;
    const collisionKey = `${item.company_id}|${item.family_id}|${canonicalSpecKey}`;
    const ownerCode = existingKeys.get(collisionKey);
    if (ownerCode && ownerCode !== item.code) {
      const issue: PumpBackfillIssue = {
        companyId: item.company_id,
        itemId: item.id,
        code: item.code,
        name: item.name,
        reason: `Duplicate canonical spec key "${canonicalSpecKey}" already held by ${ownerCode}.`,
      };
      report.collisions.push(issue);
      log(`[pump-backfill] COLLISION ${item.code} (${item.name}): ${issue.reason}`);
      continue;
    }

    const alreadySame =
      item.variant_spec_key === canonicalSpecKey &&
      JSON.stringify(item.specification_values ?? {}) === JSON.stringify(specificationValues);
    if (alreadySame) {
      report.skippedAlreadyComplete += 1;
      continue;
    }

    existingKeys.set(collisionKey, item.code);
    await client.query(
      `
      update items
      set specification_values = $2::jsonb,
          variant_spec_key = $3,
          updated_at = now()
      where id = $1
      `,
      [item.id, JSON.stringify(specificationValues), canonicalSpecKey],
    );
    report.updatedItems += 1;
  }

  return report;
}
