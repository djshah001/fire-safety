ALTER TABLE "item_families" ADD COLUMN "group_variants_in_documents" boolean DEFAULT true NOT NULL;
UPDATE "item_families"
SET
  "group_variants_in_documents" = CASE
    WHEN "code" IN (
      'ELECTRIC_PUMP',
      'DIESEL_PUMP',
      'JOCKEY_PUMP',
      'BRIGADE_INLET',
      'FOAM_CLEAN_EXT',
      'PASSIVE_FIRE_BARRIER',
      'HARDWARE_MISC',
      'ALARM_ACCESSORY',
      'POWER_SUPPLY_BATTERY',
      'CONSULTANCY_AMC',
      'SITE_TOOLS',
      'SAFETY_PPE',
      'EXT_SPARES',
      'BLADDER_TANK',
      'WATER_MONITOR',
      'AIR_VESSEL',
      'SWITCHGEAR',
      'ELECTRICAL_CONDUIT',
      'PAINT_COATING',
      'CHEMICAL_ANCHOR',
      'ALARM_CHECK_VALVE',
      'WATER_CURTAIN_NOZZLE',
      'VALVE_CHAMBER'
    ) THEN false
    ELSE true
  END,
  "group_variants_in_pdf" = CASE
    WHEN "code" IN (
      'ELECTRIC_PUMP',
      'DIESEL_PUMP',
      'JOCKEY_PUMP',
      'BRIGADE_INLET',
      'FOAM_CLEAN_EXT',
      'PASSIVE_FIRE_BARRIER',
      'HARDWARE_MISC',
      'ALARM_ACCESSORY',
      'POWER_SUPPLY_BATTERY',
      'CONSULTANCY_AMC',
      'SITE_TOOLS',
      'SAFETY_PPE',
      'EXT_SPARES',
      'BLADDER_TANK',
      'WATER_MONITOR',
      'AIR_VESSEL',
      'SWITCHGEAR',
      'ELECTRICAL_CONDUIT',
      'PAINT_COATING',
      'CHEMICAL_ANCHOR',
      'ALARM_CHECK_VALVE',
      'WATER_CURTAIN_NOZZLE',
      'VALVE_CHAMBER'
    ) THEN false
    ELSE true
  END;
