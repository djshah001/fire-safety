import { z } from "zod";
import type { BoqCatalogItem } from "@/api/engineering";

export const DEFAULT_TEMPLATE_SECTIONS = [
  "General",
  "Hydrant System",
  "Sprinkler System",
  "Fire Alarm & Detection",
  "Pump Room",
  "Portable Extinguishers",
] as const;

export const boqTemplateLineFormSchema = z
  .object({
    id: z.string().uuid().optional().nullable(),
    clientId: z.string().optional(),
    parentLineId: z.string().uuid().optional().nullable(),
    parentClientId: z.string().optional().nullable(),
    lineVisibility: z.enum(["customer", "internal_bundled"]),
    itemId: z.string().uuid(),
    itemCode: z.string(),
    itemName: z.string(),
    specification: z.string().nullable().optional(),
    categoryName: z.string().nullable().optional(),
    unitId: z.string().optional(),
    unitSymbol: z.string(),
    allowFractional: z.boolean(),
    section: z.string().trim().min(1, "Section name is required.").max(120),
    defaultQuantity: z
      .string()
      .trim()
      .regex(/^\d{1,14}(?:\.\d{1,4})?$/, "Enter a valid positive quantity.")
      .refine((v) => Number(v) > 0, "Quantity must be greater than zero."),
    notes: z.string().max(500).optional(),
  })
  .superRefine((line, ctx) => {
    if (!line.allowFractional && !Number.isInteger(Number(line.defaultQuantity))) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultQuantity"],
        message: `${line.unitSymbol} quantities must be whole numbers.`,
      });
    }
  });

export const boqTemplateBuilderSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Template name must be at least 2 characters.")
    .max(160, "Template name must not exceed 160 characters."),
  code: z
    .string()
    .trim()
    .max(60)
    .refine(
      (value) => value === "" || /^[A-Za-z0-9_-]{2,60}$/.test(value),
      "Code must be 2–60 characters using letters, numbers, hyphens, or underscores.",
    ),
  sectorId: z.string().uuid("Select a market sector."),
  purposeId: z.string().optional(),
  description: z.string().max(2000).optional(),
  status: z.enum(["draft", "active", "inactive"]),
  items: z
    .array(boqTemplateLineFormSchema)
    .min(1, "Add at least one technical catalog item before saving."),
});

export type BoqTemplateBuilderLine = z.infer<typeof boqTemplateLineFormSchema>;
export type BoqTemplateBuilderFormValues = z.infer<typeof boqTemplateBuilderSchema>;

export function toBuilderLine(
  item: BoqCatalogItem,
  section: string,
  defaultQuantity = "1",
  notes = "",
  options?: {
    lineVisibility?: "customer" | "internal_bundled";
    parentClientId?: string | null;
    clientId?: string;
  },
): BoqTemplateBuilderLine {
  return {
    clientId: options?.clientId ?? (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`),
    parentLineId: null,
    parentClientId: options?.parentClientId ?? null,
    lineVisibility: options?.lineVisibility ?? "customer",
    itemId: item.id,
    itemCode: item.code,
    itemName: item.name,
    specification: item.specification ?? null,
    categoryName: item.categoryName,
    unitId: item.unitId,
    unitSymbol: item.unitSymbol,
    allowFractional: item.allowFractional,
    section: section.trim() || "General",
    defaultQuantity,
    notes,
  };
}

export function appendCatalogItemsToLines(
  existing: BoqTemplateBuilderLine[],
  catalogItems: BoqCatalogItem[],
  section: string,
): BoqTemplateBuilderLine[] {
  const targetSection = section.trim() || "General";
  const next = catalogItems.map((item) => toBuilderLine(item, targetSection));
  return [...existing, ...next];
}

export function moveTemplateLine<T>(lines: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= lines.length || target < 0 || target >= lines.length) {
    return lines;
  }
  const copy = [...lines];
  const [moved] = copy.splice(index, 1);
  copy.splice(target, 0, moved!);
  return copy;
}

export function duplicateTemplateLine(
  lines: BoqTemplateBuilderLine[],
  index: number,
): BoqTemplateBuilderLine[] {
  const source = lines[index];
  if (!source) return lines;
  const copy = [...lines];
  copy.splice(index + 1, 0, { ...source });
  return copy;
}

export function summarizeTemplateSections(lines: Array<{ section: string }>) {
  const counts = new Map<string, number>();
  for (const line of lines) {
    const key = line.section.trim() || "General";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count }));
}

export function countTemplateItemOccurrences(lines: Array<{ itemId: string }>) {
  const map = new Map<string, number>();
  for (const line of lines) {
    map.set(line.itemId, (map.get(line.itemId) ?? 0) + 1);
  }
  return map;
}

export function filterTemplateLines<
  T extends { section: string; itemCode: string; itemName: string; notes?: string },
>(lines: T[], search: string, sectionFilter: string): Array<{ line: T; index: number }> {
  const q = search.trim().toLowerCase();
  const hasSectionFilter = sectionFilter !== "" && sectionFilter !== "__all__";
  const result: Array<{ line: T; index: number }> = [];
  lines.forEach((line, index) => {
    if (hasSectionFilter && line.section.trim() !== sectionFilter) return;
    if (q) {
      const hay = `${line.itemCode} ${line.itemName} ${line.section} ${line.notes ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return;
    }
    result.push({ line, index });
  });
  return result;
}
