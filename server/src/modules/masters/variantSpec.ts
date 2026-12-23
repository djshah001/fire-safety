export interface SpecUnitOption {
  unit: string;
  toBaseFactor: number;
}

export interface FamilySpecDefinition {
  key: string;
  label: string;
  valueType: string;
  unitLabel: string | null;
  unitOptionsJsonb?: SpecUnitOption[] | null;
  isRequired: boolean;
  sortOrder?: number;
}

export interface SpecValueInput {
  value: number | string;
  unit?: string;
}

export type VariantSpecsInputMap = Record<string, SpecValueInput | number | string>;

export interface ComputedVariantSpec {
  canonicalSpecKey: string;
  specificationValues: Record<string, string | number>;
  displayValuesByKey: Record<string, { scalarText: string; unit: string | null; fullText: string }>;
  normalizedBaseByKey: Record<string, { baseValue: number; baseUnitToken: string }>;
}

const UNIT_CANONICAL_ALIASES: Record<string, string> = {
  lpm: 'LPM',
  'l/min': 'LPM',
  'm3/hr': 'm3/hr',
  'm³/hr': 'm3/hr',
  'm3/h': 'm3/hr',
  'm³/h': 'm3/hr',
  cmh: 'm3/hr',
  m: 'm',
  mtr: 'm',
  mtrs: 'm',
  meter: 'm',
  meters: 'm',
  hp: 'HP',
  bhp: 'HP',
};

export function normalizeSpecUnit(rawUnit: string | null | undefined): string | null {
  if (!rawUnit) return null;
  const trimmed = rawUnit.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase().replace(/\s+/g, '');
  return UNIT_CANONICAL_ALIASES[lower] ?? trimmed;
}

function toCanonicalKeyUnitToken(unit: string | null | undefined): string {
  if (!unit) return '';
  return unit
    .trim()
    .replace(/³/g, '3')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
}

export function parsePositiveSpecNumber(raw: number | string): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function parseScalarAndUnitFromStoredValue(
  raw: string | number | boolean | null | undefined,
): { scalar: number; unit: string | null } | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? { scalar: raw, unit: null } : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (!match) return null;
  const scalar = Number(match[1]);
  if (!Number.isFinite(scalar) || scalar <= 0) return null;
  const unit = match[2] ? normalizeSpecUnit(match[2]) : null;
  return { scalar, unit };
}

export function formatSpecScalar(num: number): string {
  if (Math.abs(num - Math.round(num)) < 1e-6) {
    return String(Math.round(num));
  }
  return String(Number(num.toFixed(4)));
}

export function resolveUnitOptionsForSpec(
  definition: Pick<FamilySpecDefinition, 'unitLabel' | 'unitOptionsJsonb'>,
): SpecUnitOption[] {
  if (Array.isArray(definition.unitOptionsJsonb) && definition.unitOptionsJsonb.length > 0) {
    return definition.unitOptionsJsonb.map((opt) => ({
      unit: normalizeSpecUnit(opt.unit) ?? opt.unit.trim(),
      toBaseFactor: Number(opt.toBaseFactor),
    }));
  }
  const baseUnit = normalizeSpecUnit(definition.unitLabel);
  return baseUnit ? [{ unit: baseUnit, toBaseFactor: 1 }] : [];
}

/**
 * Validates spec inputs against a configurable family's specification definitions,
 * computes `canonicalSpecKey` (sorted keys with Math.round(value * toBaseFactor) when unit conversion applies),
 * and formats `specification_values` preserving each chosen unit (e.g. `273 m3/hr`).
 */
export function computeCanonicalVariantSpec(
  definitions: readonly FamilySpecDefinition[],
  rawInputs: VariantSpecsInputMap,
): { ok: true; result: ComputedVariantSpec } | { ok: false; message: string } {
  const numericDefs = [...definitions]
    .filter((d) => d.valueType === 'number')
    .sort((a, b) => a.key.localeCompare(b.key));

  if (numericDefs.length === 0) {
    return { ok: false, message: 'Family has no configurable numeric specifications.' };
  }

  const defKeys = new Set(definitions.map((d) => d.key));
  for (const key of Object.keys(rawInputs)) {
    if (!defKeys.has(key)) {
      return { ok: false, message: `Unknown specification key "${key}" for this family.` };
    }
  }

  const keyParts: string[] = [];
  const specificationValues: Record<string, string | number> = {};
  const displayValuesByKey: ComputedVariantSpec['displayValuesByKey'] = {};
  const normalizedBaseByKey: ComputedVariantSpec['normalizedBaseByKey'] = {};

  for (const def of numericDefs) {
    const raw = rawInputs[def.key];
    let numericValue: number | null = null;
    let chosenUnit: string | null = null;

    if (raw === undefined || raw === null) {
      if (def.isRequired) {
        return { ok: false, message: `${def.label} is required.` };
      }
      continue;
    }

    if (typeof raw === 'object' && 'value' in raw) {
      numericValue = parsePositiveSpecNumber(raw.value);
      chosenUnit = raw.unit ? normalizeSpecUnit(raw.unit) : null;
    } else if (typeof raw === 'string') {
      const parsed = parseScalarAndUnitFromStoredValue(raw);
      if (parsed) {
        numericValue = parsed.scalar;
        chosenUnit = parsed.unit;
      }
    } else {
      numericValue = parsePositiveSpecNumber(raw);
    }

    if (numericValue === null) {
      return { ok: false, message: `${def.label} must be a positive number.` };
    }

    const unitOptions = resolveUnitOptionsForSpec(def);
    const defaultUnit = normalizeSpecUnit(def.unitLabel) ?? unitOptions[0]?.unit ?? null;
    const effectiveUnit = chosenUnit ?? defaultUnit;

    let toBaseFactor = 1;
    let baseUnit = defaultUnit;

    if (unitOptions.length > 0 && effectiveUnit) {
      const matched = unitOptions.find(
        (opt) => opt.unit.toLowerCase() === effectiveUnit.toLowerCase(),
      );
      if (!matched) {
        return {
          ok: false,
          message: `Unsupported unit "${effectiveUnit}" for ${def.label}. Allowed units: ${unitOptions.map((o) => o.unit).join(', ')}.`,
        };
      }
      toBaseFactor = matched.toBaseFactor;
      const baseOpt = unitOptions.find((o) => Math.abs(o.toBaseFactor - 1) < 1e-6);
      baseUnit = baseOpt?.unit ?? defaultUnit;
    }

    const scaled = numericValue * toBaseFactor;
    const normalizedBase =
      Math.abs(toBaseFactor - 1) > 1e-6
        ? Math.round(scaled)
        : Math.abs(scaled - Math.round(scaled)) < 1e-6
          ? Math.round(scaled)
          : Number(scaled.toFixed(4));

    const scalarText = formatSpecScalar(numericValue);
    const baseUnitToken = toCanonicalKeyUnitToken(baseUnit);
    keyParts.push(`${def.key}=${formatSpecScalar(normalizedBase)}${baseUnitToken}`);

    if (unitOptions.length > 1 && effectiveUnit) {
      specificationValues[def.key] = `${scalarText} ${effectiveUnit}`;
    } else {
      specificationValues[def.key] = numericValue;
    }

    displayValuesByKey[def.key] = {
      scalarText,
      unit: effectiveUnit,
      fullText: effectiveUnit ? `${scalarText} ${effectiveUnit}` : scalarText,
    };
    normalizedBaseByKey[def.key] = {
      baseValue: normalizedBase,
      baseUnitToken,
    };
  }

  return {
    ok: true,
    result: {
      canonicalSpecKey: keyParts.join('|'),
      specificationValues,
      displayValuesByKey,
      normalizedBaseByKey,
    },
  };
}

export function renderVariantTemplateString(
  template: string,
  displayValuesByKey: ComputedVariantSpec['displayValuesByKey'],
): string {
  // If placeholder is immediately followed by an alphabetic unit suffix (e.g. `{head}M`, `{head}m`, `{power} HP`),
  // insert scalarText only so we don't duplicate the unit (`80M HEAD`, `60 HP`). Otherwise insert fullText (`2280 LPM`).
  return template
    .replace(/\{([a-z0-9_]+)\}(\s*[A-Za-z%³³]+)/g, (_match, key: string, suffix: string) => {
      const entry = displayValuesByKey[key];
      if (!entry) return `{${key}}${suffix}`;
      return `${entry.scalarText}${suffix}`;
    })
    .replace(/\{([a-z0-9_]+)\}/g, (_match, key: string) => {
      const entry = displayValuesByKey[key];
      return entry ? entry.fullText : `{${key}}`;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildVariantItemCopy(
  family: {
    name: string;
    scopeDescription: string;
    variantNameTemplate: string | null;
    variantLabelTemplate: string | null;
  },
  definitions: readonly FamilySpecDefinition[],
  computed: ComputedVariantSpec,
): { name: string; variantLabel: string; specification: string } {
  const defaultNameTpl = `${family.name.toUpperCase()} {flow} {head}M HEAD {power} HP`;
  const defaultLabelTpl = '{flow} · {head}m · {power} HP';

  const name = renderVariantTemplateString(
    family.variantNameTemplate?.trim() || defaultNameTpl,
    computed.displayValuesByKey,
  ).slice(0, 160);

  const variantLabel = renderVariantTemplateString(
    family.variantLabelTemplate?.trim() || defaultLabelTpl,
    computed.displayValuesByKey,
  ).slice(0, 300);

  const specLines = definitions
    .slice()
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
    .map((def) => {
      const val = computed.displayValuesByKey[def.key];
      return val ? `${def.label}: ${val.fullText}` : null;
    })
    .filter((line): line is string => Boolean(line));

  const specification = [family.scopeDescription.trim(), ...specLines]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2000);

  return { name, variantLabel, specification };
}

export function nextSequentialVariantCode(
  prefix: string,
  existingCodes: readonly string[],
): string {
  const cleanPrefix = prefix.trim().toUpperCase().replace(/-+$/, '');
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`^${escaped}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const code of existingCodes) {
    const match = code.trim().match(matcher);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  const next = maxNum + 1;
  return `${cleanPrefix}-${String(next).padStart(3, '0')}`;
}

/**
 * Extracts structured `{ flow, head, power }` inputs from legacy pump name/specification/existing spec_values.
 * Reports any missing required keys instead of guessing or fabricating HP.
 */
export function parsePumpSpecsFromText(input: {
  name: string;
  specification?: string | null;
  existingSpecValues?: Record<string, string | number | boolean> | null;
}): {
  inputs: VariantSpecsInputMap;
  missingKeys: Array<'flow' | 'head' | 'power'>;
} {
  const combined = `${input.name} ${input.specification ?? ''}`;
  const existing = input.existingSpecValues ?? {};
  const inputs: VariantSpecsInputMap = {};

  // Flow / Discharge: e.g., "273 m3/hr", "273 m³/hr", "2280 LPM", "Discharge: 2280 LPM"
  const existingFlow = parseScalarAndUnitFromStoredValue(existing.flow ?? existing.discharge);
  const flowMatch =
    combined.match(/(\d+(?:\.\d+)?)\s*(LPM|m3\/hr|m³\/hr|m3\/h|m³\/h|cmh)\b/i) ??
    combined.match(/(?:flow|discharge)\s*[:=-]\s*(\d+(?:\.\d+)?)(?:\s*(LPM|m3\/hr|m³\/hr))?/i);
  if (flowMatch) {
    const val = Number(flowMatch[1]);
    const unit = normalizeSpecUnit(flowMatch[2] ?? existingFlow?.unit ?? 'LPM') ?? 'LPM';
    if (Number.isFinite(val) && val > 0) {
      inputs.flow = { value: val, unit };
    }
  } else if (existingFlow) {
    inputs.flow = { value: existingFlow.scalar, unit: existingFlow.unit ?? 'LPM' };
  }

  // Head: e.g., "80m", "80 m", "80M HEAD", "Head: 80 Mtr"
  const existingHead = parseScalarAndUnitFromStoredValue(existing.head);
  const headMatch =
    combined.match(/head\s*[:=-]\s*(\d+(?:\.\d+)?)\s*(?:mtrs?|m)?/i) ??
    combined.match(/(\d+(?:\.\d+)?)\s*(?:mtrs?|m)\s*(?:head|\b)/i);
  if (headMatch) {
    const val = Number(headMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      inputs.head = { value: val, unit: 'm' };
    }
  } else if (existingHead) {
    inputs.head = { value: existingHead.scalar, unit: 'm' };
  }

  // Power: e.g., "60 HP", "60HP", "170 HP", "61 BHP", "Power: 60 HP"
  const existingPower = parseScalarAndUnitFromStoredValue(existing.power);
  const powerMatch =
    combined.match(/(\d+(?:\.\d+)?)\s*(?:BHP|HP)\b/i) ??
    combined.match(/(?:power|motor)\s*[:=-]\s*(\d+(?:\.\d+)?)\s*(?:BHP|HP)?/i);
  if (powerMatch) {
    const val = Number(powerMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      inputs.power = { value: val, unit: 'HP' };
    }
  } else if (existingPower) {
    inputs.power = { value: existingPower.scalar, unit: 'HP' };
  }

  const missingKeys: Array<'flow' | 'head' | 'power'> = [];
  if (!inputs.flow) missingKeys.push('flow');
  if (!inputs.head) missingKeys.push('head');
  if (!inputs.power) missingKeys.push('power');

  return { inputs, missingKeys };
}
