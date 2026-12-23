import { describe, expect, it } from 'vitest';
import {
  buildVariantItemCopy,
  computeCanonicalVariantSpec,
  nextSequentialVariantCode,
  parsePumpSpecsFromText,
  type FamilySpecDefinition,
} from './variantSpec.js';

const pumpSpecs: FamilySpecDefinition[] = [
  {
    key: 'flow',
    label: 'Flow',
    valueType: 'number',
    unitLabel: 'LPM',
    unitOptionsJsonb: [
      { unit: 'LPM', toBaseFactor: 1 },
      { unit: 'm3/hr', toBaseFactor: 16.666667 },
    ],
    isRequired: true,
    sortOrder: 1,
  },
  {
    key: 'head',
    label: 'Head',
    valueType: 'number',
    unitLabel: 'm',
    unitOptionsJsonb: [{ unit: 'm', toBaseFactor: 1 }],
    isRequired: true,
    sortOrder: 2,
  },
  {
    key: 'power',
    label: 'Power',
    valueType: 'number',
    unitLabel: 'HP',
    unitOptionsJsonb: [{ unit: 'HP', toBaseFactor: 1 }],
    isRequired: true,
    sortOrder: 3,
  },
];

describe('variantSpec canonicalization, unit normalization, template rendering & parser', () => {
  it('computes canonical variant_spec_key and preserves original m3/hr unit in specificationValues', () => {
    const resLpm = computeCanonicalVariantSpec(pumpSpecs, {
      flow: { value: 4550, unit: 'LPM' },
      head: { value: 105, unit: 'm' },
      power: { value: 170, unit: 'HP' },
    });
    const resM3 = computeCanonicalVariantSpec(pumpSpecs, {
      flow: { value: 273, unit: 'm3/hr' },
      head: { value: 105, unit: 'm' },
      power: { value: 170, unit: 'HP' },
    });

    expect(resLpm.ok).toBe(true);
    expect(resM3.ok).toBe(true);
    if (!resLpm.ok || !resM3.ok) return;

    expect(resLpm.result.canonicalSpecKey).toBe('flow=4550LPM|head=105M|power=170HP');
    expect(resM3.result.canonicalSpecKey).toBe('flow=4550LPM|head=105M|power=170HP');
    expect(resM3.result.specificationValues).toEqual({
      flow: '273 m3/hr',
      head: 105,
      power: 170,
    });

    const copy = buildVariantItemCopy(
      {
        name: 'Main Electric Fire Pump',
        scopeDescription: 'Horizontal centrifugal single-stage fire pump.',
        variantNameTemplate: 'ELECTRIC DRIVEN MAIN PUMP {flow} {head}M HEAD {power} HP',
        variantLabelTemplate: '{flow} · {head}m · {power} HP',
      },
      pumpSpecs,
      resM3.result,
    );
    expect(copy.name).toBe('ELECTRIC DRIVEN MAIN PUMP 273 m3/hr 105M HEAD 170 HP');
    expect(copy.variantLabel).toBe('273 m3/hr · 105m · 170 HP');
  });

  it('rejects missing, non-positive, or unsupported-unit specification values', () => {
    const neg = computeCanonicalVariantSpec(pumpSpecs, {
      flow: { value: -10, unit: 'LPM' },
      head: { value: 80, unit: 'm' },
      power: { value: 60, unit: 'HP' },
    });
    expect(neg.ok).toBe(false);

    const badUnit = computeCanonicalVariantSpec(pumpSpecs, {
      flow: { value: 2280, unit: 'GPM' },
      head: { value: 80, unit: 'm' },
      power: { value: 60, unit: 'HP' },
    });
    expect(badUnit.ok).toBe(false);
  });

  it('allocates next sequential padded code from existing codes', () => {
    expect(
      nextSequentialVariantCode('PMP-ELCX', ['PMP-ELC-70-900', 'PMP-ELCX-029', 'PMP-ELCX-031']),
    ).toBe('PMP-ELCX-032');
    expect(nextSequentialVariantCode('PMP-JCK', [])).toBe('PMP-JCK-001');
  });

  it('parses legacy names/specs into structured inputs and flags missing HP cleanly', () => {
    const complete = parsePumpSpecsFromText({
      name: 'ELECTRIC DRIVEN MAIN PUMP 273 m³/hr 105M HEAD 170 HP',
      specification: 'Head: 105 Mtr, Flow: 273 m3/hr',
    });
    expect(complete.missingKeys).toEqual([]);
    expect(complete.inputs.flow).toEqual({ value: 273, unit: 'm3/hr' });
    expect(complete.inputs.head).toEqual({ value: 105, unit: 'm' });
    expect(complete.inputs.power).toEqual({ value: 170, unit: 'HP' });

    const missingHp = parsePumpSpecsFromText({
      name: 'Main Fire Pump 80m Head / 2280 LPM',
      specification: 'Head: 80 Mtr, Discharge: 2280 LPM.',
      existingSpecValues: { head: 80, discharge: 2280 },
    });
    expect(missingHp.missingKeys).toEqual(['power']);
  });
});
