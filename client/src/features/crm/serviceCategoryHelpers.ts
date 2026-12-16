import type { LeadServiceCategoryItem, ServiceCategory } from "@/api/crm";

export type ServiceOption = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
};

export function mergeServiceOptions(
  activeCategories: ServiceCategory[] | undefined,
  existingAttached: LeadServiceCategoryItem[] | undefined,
): ServiceOption[] {
  const byId = new Map<string, ServiceOption>();
  for (const cat of activeCategories ?? []) {
    byId.set(cat.id, {
      id: cat.id,
      code: cat.code,
      name: cat.name,
      isActive: cat.status === "active",
    });
  }
  for (const cat of existingAttached ?? []) {
    if (!byId.has(cat.id)) {
      byId.set(cat.id, {
        id: cat.id,
        code: cat.code,
        name: cat.name,
        isActive: cat.isActive,
      });
    }
  }
  return [...byId.values()];
}

export function toggleServiceSelection(selectedIds: string[], id: string, maxItems = 25): string[] {
  if (selectedIds.includes(id)) {
    return selectedIds.filter((entry) => entry !== id);
  }
  if (selectedIds.length >= maxItems) return selectedIds;
  return [...selectedIds, id];
}
