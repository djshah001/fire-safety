import type { AmcAssetCategory, AmcChecklistItemType, AmcChecklistModuleScope } from '@/api/amc';

export type BuilderTemplateItem = {
  clientId: string;
  itemKey: string;
  keyLocked: boolean;
  sectionKey: string;
  sectionTitle: string;
  itemType: AmcChecklistItemType;
  title: string;
  description: string;
  acceptanceCriteria: string;
  unit: string;
  minValue: string;
  maxValue: string;
  optionsText: string;
  isMandatory: boolean;
  requirePhotoOnFail: boolean;
};

export type BuilderSection = {
  sectionKey: string;
  sectionTitle: string;
};

export const AMC_CATEGORY_OPTIONS: Array<{
  value: AmcAssetCategory;
  label: string;
}> = [
  { value: 'general', label: 'General / Multi-System' },
  { value: 'fire_pump', label: 'Fire Pump Room' },
  { value: 'hydrant_piping', label: 'Wet Riser & Hydrant System' },
  { value: 'sprinkler_system', label: 'Sprinkler System' },
  { value: 'fire_alarm', label: 'Fire Alarm & Detection' },
  { value: 'extinguishers', label: 'Fire Extinguishers' },
];

export const AMC_SCOPE_OPTIONS: Array<{
  value: AmcChecklistModuleScope;
  label: string;
  shortLabel: string;
}> = [
  {
    value: 'amc_pm',
    label: 'AMC Preventive Visits Only',
    shortLabel: 'AMC PM',
  },
  {
    value: 'both',
    label: 'AMC PM Visits + Project Quality',
    shortLabel: 'AMC + Quality',
  },
  {
    value: 'quality_inspection',
    label: 'Project Quality Inspections Only',
    shortLabel: 'Quality Only',
  },
];

export const AMC_ITEM_TYPE_OPTIONS: Array<{
  value: AmcChecklistItemType;
  label: string;
}> = [
  { value: 'boolean_status', label: 'Pass / Fail / N/A' },
  { value: 'numeric_reading', label: 'Numeric Reading (Min/Max)' },
  { value: 'select', label: 'Dropdown Select' },
  { value: 'text', label: 'Text / Remarks' },
];

export type SectionPreset = {
  sectionKey: string;
  sectionTitle: string;
  summary: string;
  items: Array<{
    itemKey: string;
    itemType: AmcChecklistItemType;
    title: string;
    acceptanceCriteria: string;
    unit?: string;
    minValue?: string;
    maxValue?: string;
    optionsText?: string;
    isMandatory: boolean;
    requirePhotoOnFail: boolean;
  }>;
};

export const STARTER_SECTION_PRESETS: SectionPreset[] = [
  {
    sectionKey: 'fire_pump_room',
    sectionTitle: 'Fire Pump Room',
    summary: 'Auto mode, header pressure, diesel fuel & starter battery checks',
    items: [
      {
        itemKey: 'pump_auto_mode',
        itemType: 'boolean_status',
        title: 'All pump control panels (Main, Jockey, Diesel) in AUTO mode',
        acceptanceCriteria: 'Selector switches on Auto; healthy power/phase lamps lit.',
        isMandatory: true,
        requirePhotoOnFail: true,
      },
      {
        itemKey: 'pump_cut_in_pressure',
        itemType: 'numeric_reading',
        title: 'Hydrant Header Static Pressure Reading',
        acceptanceCriteria: 'Maintain between 5.5 and 8.5 kg/cm².',
        unit: 'kg/cm²',
        minValue: '5.5',
        maxValue: '8.5',
        isMandatory: true,
        requirePhotoOnFail: true,
      },
      {
        itemKey: 'pump_diesel_level',
        itemType: 'select',
        title: 'Diesel Engine Fuel Tank Level',
        acceptanceCriteria: 'Tank level must be at least 75% (Full preferred).',
        optionsText: 'Full, 75%, 50%, Low',
        isMandatory: true,
        requirePhotoOnFail: false,
      },
    ],
  },
  {
    sectionKey: 'wet_riser_hydrant',
    sectionTitle: 'Wet Riser / Hydrant System',
    summary: 'Landing valves, hose boxes, branch pipes & brigade inlet',
    items: [
      {
        itemKey: 'hydrant_valves_accessible',
        itemType: 'boolean_status',
        title: 'Landing valves unobstructed, free of leaks & strapping intact',
        acceptanceCriteria: 'Handwheels smooth; blank caps & chains secured.',
        isMandatory: true,
        requirePhotoOnFail: true,
      },
      {
        itemKey: 'hydrant_hose_boxes',
        itemType: 'boolean_status',
        title: 'Hose reel drums, canvas hoses & branch pipes serviceable',
        acceptanceCriteria: 'No mildew, cuts, or missing nozzles inside hose boxes.',
        isMandatory: true,
        requirePhotoOnFail: true,
      },
    ],
  },
  {
    sectionKey: 'sprinkler_system',
    sectionTitle: 'Sprinkler System',
    summary: 'ICV locked open, riser pressure gauge & deflector clearance',
    items: [
      {
        itemKey: 'sprinkler_icv_open',
        itemType: 'boolean_status',
        title: 'Installation Control Valve (ICV) locked open & alarm gong functional',
        acceptanceCriteria: 'Zone valve open; water motor gong rings on drain test.',
        isMandatory: true,
        requirePhotoOnFail: true,
      },
      {
        itemKey: 'sprinkler_zone_pressure',
        itemType: 'numeric_reading',
        title: 'Sprinkler Riser Pressure Gauge Reading',
        acceptanceCriteria: 'Pressure within 4.0 to 8.5 kg/cm².',
        unit: 'kg/cm²',
        minValue: '4.0',
        maxValue: '8.5',
        isMandatory: true,
        requirePhotoOnFail: false,
      },
    ],
  },
  {
    sectionKey: 'fire_alarm_detection',
    sectionTitle: 'Fire Alarm & Detection System',
    summary: 'FACP health, standby battery voltage & sample MCP/sounder test',
    items: [
      {
        itemKey: 'alarm_panel_healthy',
        itemType: 'boolean_status',
        title: 'FACP main panel healthy with zero active fault/trouble events',
        acceptanceCriteria: 'Green normal LED on; no open/short loop faults.',
        isMandatory: true,
        requirePhotoOnFail: true,
      },
      {
        itemKey: 'alarm_battery_backup',
        itemType: 'numeric_reading',
        title: 'FACP Standby Battery Voltage',
        acceptanceCriteria: 'Nominal 22.0V – 28.0V DC under load.',
        unit: 'V',
        minValue: '22',
        maxValue: '28',
        isMandatory: true,
        requirePhotoOnFail: false,
      },
    ],
  },
  {
    sectionKey: 'fire_extinguishers',
    sectionTitle: 'Fire Extinguishers',
    summary: 'Green pressure gauges, safety pins, refill/hydro-test tags',
    items: [
      {
        itemKey: 'ext_pressure_gauge',
        itemType: 'boolean_status',
        title: 'All extinguisher pressure gauges in green zone & pins sealed',
        acceptanceCriteria: 'Needle centered in green; tamper seal unbroken.',
        isMandatory: true,
        requirePhotoOnFail: true,
      },
      {
        itemKey: 'ext_hydro_refill_tags',
        itemType: 'boolean_status',
        title: 'Service tags updated & no overdue refill/hydro-test cylinders',
        acceptanceCriteria: 'Next due dates clearly marked and within validity.',
        isMandatory: true,
        requirePhotoOnFail: false,
      },
    ],
  },
];

export function slugifyKey(raw: string, fallbackPrefix = 'item'): string {
  const normalized = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return normalized || `${fallbackPrefix}_${Date.now().toString(36)}`;
}

export function makeUniqueKey(base: string, usedKeys: Set<string>): string {
  const clean = slugifyKey(base);
  if (!usedKeys.has(clean)) return clean;
  let idx = 2;
  while (usedKeys.has(`${clean}_${idx}`)) idx++;
  return `${clean}_${idx}`;
}

export function makeBuilderClientId(): string {
  return `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
