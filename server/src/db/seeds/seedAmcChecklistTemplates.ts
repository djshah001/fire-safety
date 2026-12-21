import { and, eq } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { qualityChecklistTemplates } from '../../infrastructure/database/schema/index.js';

export type AmcChecklistTemplateItemSpec = {
  itemKey: string;
  sectionKey: string;
  sectionTitle: string;
  itemType: 'boolean_status' | 'numeric_reading' | 'select' | 'text';
  title: string;
  description?: string;
  acceptanceCriteria: string;
  unit?: string;
  minValue?: number;
  maxValue?: number;
  options?: string[];
  isMandatory: boolean;
  requirePhotoOnFail: boolean;
};

export const REGULAR_AMC_CHECKLIST_TEMPLATE_CODE = 'AMC-PM-REGULAR-V1';

export const REGULAR_AMC_CHECKLIST_TEMPLATE_ITEMS: AmcChecklistTemplateItemSpec[] = [
  // 1. Fire Pump Room
  {
    itemKey: 'pump_auto_mode',
    sectionKey: 'fire_pump_room',
    sectionTitle: 'Fire Pump Room',
    itemType: 'boolean_status',
    title: 'All pump control panels (Main, Jockey, Diesel) in AUTO mode',
    acceptanceCriteria: 'Selector switches on Auto; healthy power/phase lamps lit.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  {
    itemKey: 'pump_cut_in_pressure',
    sectionKey: 'fire_pump_room',
    sectionTitle: 'Fire Pump Room',
    itemType: 'numeric_reading',
    title: 'Hydrant Header Static Pressure Reading',
    acceptanceCriteria: 'Maintain between 5.5 and 8.5 kg/cm².',
    unit: 'kg/cm²',
    minValue: 5.5,
    maxValue: 8.5,
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  {
    itemKey: 'pump_diesel_level',
    sectionKey: 'fire_pump_room',
    sectionTitle: 'Fire Pump Room',
    itemType: 'select',
    title: 'Diesel Engine Fuel Tank Level',
    acceptanceCriteria: 'Tank level must be at least 75% (Full preferred).',
    options: ['Full', '75%', '50%', 'Low'],
    isMandatory: true,
    requirePhotoOnFail: false,
  },
  {
    itemKey: 'pump_battery_voltage',
    sectionKey: 'fire_pump_room',
    sectionTitle: 'Fire Pump Room',
    itemType: 'numeric_reading',
    title: 'Diesel Starter Battery Voltage',
    acceptanceCriteria: 'Voltage between 12.0V and 14.8V (or 24V bank equivalent per site).',
    unit: 'V',
    minValue: 12,
    maxValue: 28,
    isMandatory: true,
    requirePhotoOnFail: false,
  },
  {
    itemKey: 'pump_leakage_gland',
    sectionKey: 'fire_pump_room',
    sectionTitle: 'Fire Pump Room',
    itemType: 'boolean_status',
    title: 'Pump gland packing, coupling guards & priming lines free of leakage',
    acceptanceCriteria: 'No abnormal drips, vibration, or overheating.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  // 2. Wet Riser / Hydrant System
  {
    itemKey: 'hydrant_valves_accessible',
    sectionKey: 'wet_riser_hydrant',
    sectionTitle: 'Wet Riser / Hydrant System',
    itemType: 'boolean_status',
    title: 'Landing valves unobstructed, free of leaks & strapping intact',
    acceptanceCriteria: 'Handwheels smooth; blank caps & chains secured.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  {
    itemKey: 'hydrant_hose_boxes',
    sectionKey: 'wet_riser_hydrant',
    sectionTitle: 'Wet Riser / Hydrant System',
    itemType: 'boolean_status',
    title: 'Hose reel drums, canvas hoses & branch pipes in serviceable condition',
    acceptanceCriteria: 'No mildew, cuts, or missing nozzles inside hose boxes.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  {
    itemKey: 'hydrant_inlet_coupling',
    sectionKey: 'wet_riser_hydrant',
    sectionTitle: 'Wet Riser / Hydrant System',
    itemType: 'boolean_status',
    title: 'Fire Brigade Inlet (2/4-way) & NRV accessible and capped',
    acceptanceCriteria: 'External inlet clean and free of debris.',
    isMandatory: false,
    requirePhotoOnFail: false,
  },
  // 3. Sprinkler System
  {
    itemKey: 'sprinkler_icv_open',
    sectionKey: 'sprinkler_system',
    sectionTitle: 'Sprinkler System',
    itemType: 'boolean_status',
    title: 'Installation Control Valve (ICV) locked open & alarm gong functional',
    acceptanceCriteria: 'Zone valve open; water motor gong rings on drain test.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  {
    itemKey: 'sprinkler_zone_pressure',
    sectionKey: 'sprinkler_system',
    sectionTitle: 'Sprinkler System',
    itemType: 'numeric_reading',
    title: 'Sprinkler Riser Pressure Gauge Reading',
    acceptanceCriteria: 'Pressure within 4.0 to 8.5 kg/cm².',
    unit: 'kg/cm²',
    minValue: 4.0,
    maxValue: 8.5,
    isMandatory: true,
    requirePhotoOnFail: false,
  },
  {
    itemKey: 'sprinkler_heads_clear',
    sectionKey: 'sprinkler_system',
    sectionTitle: 'Sprinkler System',
    itemType: 'boolean_status',
    title: 'Sprinkler heads unobstructed, unpainted & free of corrosion',
    acceptanceCriteria: 'Minimum 450mm clearance below deflectors.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  // 4. Fire Alarm & Detection System
  {
    itemKey: 'alarm_panel_healthy',
    sectionKey: 'fire_alarm_detection',
    sectionTitle: 'Fire Alarm & Detection System',
    itemType: 'boolean_status',
    title: 'FACP main panel healthy with zero active fault/trouble events',
    acceptanceCriteria: 'Green normal LED on; no open/short loop faults.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  {
    itemKey: 'alarm_battery_backup',
    sectionKey: 'fire_alarm_detection',
    sectionTitle: 'Fire Alarm & Detection System',
    itemType: 'numeric_reading',
    title: 'FACP Standby Battery Voltage',
    acceptanceCriteria: 'Nominal 24.0V – 27.6V DC under load.',
    unit: 'V',
    minValue: 22.0,
    maxValue: 28.0,
    isMandatory: true,
    requirePhotoOnFail: false,
  },
  {
    itemKey: 'alarm_mcp_hooter_test',
    sectionKey: 'fire_alarm_detection',
    sectionTitle: 'Fire Alarm & Detection System',
    itemType: 'boolean_status',
    title: 'Sample MCP / smoke detector & hooter sounder test verified',
    acceptanceCriteria: 'Signal registers on panel with clear audible alarm.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  // 5. Fire Extinguishers
  {
    itemKey: 'ext_pressure_gauge',
    sectionKey: 'fire_extinguishers',
    sectionTitle: 'Fire Extinguishers',
    itemType: 'boolean_status',
    title: 'All extinguisher pressure gauges in green zone & safety pins sealed',
    acceptanceCriteria: 'Needle centered in green; tamper seal unbroken.',
    isMandatory: true,
    requirePhotoOnFail: true,
  },
  {
    itemKey: 'ext_hydro_refill_tags',
    sectionKey: 'fire_extinguishers',
    sectionTitle: 'Fire Extinguishers',
    itemType: 'boolean_status',
    title: 'Service tags updated & no overdue refill/hydro-test cylinders',
    acceptanceCriteria: 'Next due dates clearly marked and within validity.',
    isMandatory: true,
    requirePhotoOnFail: false,
  },
  {
    itemKey: 'ext_remarks_general',
    sectionKey: 'fire_extinguishers',
    sectionTitle: 'Fire Extinguishers',
    itemType: 'text',
    title: 'General extinguisher count & mounting remarks',
    acceptanceCriteria: 'Note any missing brackets, discharged units, or signage needs.',
    isMandatory: false,
    requirePhotoOnFail: false,
  },
];

export async function ensureRegularAmcChecklistTemplate(
  executor: DatabaseExecutor,
  companyId: string,
): Promise<string> {
  const [existing] = await executor
    .select({ id: qualityChecklistTemplates.id })
    .from(qualityChecklistTemplates)
    .where(
      and(
        eq(qualityChecklistTemplates.companyId, companyId),
        eq(qualityChecklistTemplates.code, REGULAR_AMC_CHECKLIST_TEMPLATE_CODE),
      ),
    )
    .limit(1);

  if (existing) return existing.id;

  const [created] = await executor
    .insert(qualityChecklistTemplates)
    .values({
      companyId,
      code: REGULAR_AMC_CHECKLIST_TEMPLATE_CODE,
      title: 'Regular Fire Safety AMC Checking Report',
      category: 'general',
      moduleScope: 'amc_pm',
      version: 1,
      description:
        'Standard 5-section preventive maintenance checking template covering Fire Pump Room, Wet Riser/Hydrant, Sprinkler, Fire Alarm & Detection, and Fire Extinguishers.',
      items: REGULAR_AMC_CHECKLIST_TEMPLATE_ITEMS,
      isActive: true,
    })
    .onConflictDoNothing()
    .returning({ id: qualityChecklistTemplates.id });

  if (created) return created.id;

  const [raced] = await executor
    .select({ id: qualityChecklistTemplates.id })
    .from(qualityChecklistTemplates)
    .where(
      and(
        eq(qualityChecklistTemplates.companyId, companyId),
        eq(qualityChecklistTemplates.code, REGULAR_AMC_CHECKLIST_TEMPLATE_CODE),
      ),
    )
    .limit(1);

  return raced!.id;
}
