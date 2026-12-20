import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FamilySpecMetaItem } from '@fire-safety/shared/pdf-templates';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { itemFamilySpecifications } from '../../infrastructure/database/schema/index.js';

export function resolveFamilyScopeDescription(
  sharedBoqDescription: string | null | undefined,
  scopeDescription: string | null | undefined,
): string | null {
  const shared = sharedBoqDescription?.trim();
  if (shared) return shared;
  const scope = scopeDescription?.trim();
  return scope || null;
}

function normalizeSpecificationComparison(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

export function isCustomSpecificationOverride(
  lineSpecification: string | null | undefined,
  itemSpecification: string | null | undefined,
): boolean {
  const catalogNorm = normalizeSpecificationComparison(itemSpecification);
  if (!catalogNorm) return false;
  return normalizeSpecificationComparison(lineSpecification) !== catalogNorm;
}

export async function loadFamilySpecsMetaMap(
  executor: DatabaseExecutor,
  companyId: string,
  rawFamilyIds: readonly (string | null | undefined)[],
): Promise<Map<string, FamilySpecMetaItem[]>> {
  const familyIds = [...new Set(rawFamilyIds.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, FamilySpecMetaItem[]>();
  if (familyIds.length === 0) return map;

  const specRows = await executor
    .select({
      familyId: itemFamilySpecifications.familyId,
      key: itemFamilySpecifications.key,
      label: itemFamilySpecifications.label,
      unitLabel: itemFamilySpecifications.unitLabel,
      sortOrder: itemFamilySpecifications.sortOrder,
    })
    .from(itemFamilySpecifications)
    .where(
      and(
        eq(itemFamilySpecifications.companyId, companyId),
        inArray(itemFamilySpecifications.familyId, familyIds),
      ),
    )
    .orderBy(asc(itemFamilySpecifications.sortOrder), asc(itemFamilySpecifications.key));

  for (const row of specRows) {
    const list = map.get(row.familyId) ?? [];
    list.push({
      key: row.key,
      label: row.label,
      unitLabel: row.unitLabel ?? null,
      sortOrder: row.sortOrder,
    });
    map.set(row.familyId, list);
  }
  return map;
}
