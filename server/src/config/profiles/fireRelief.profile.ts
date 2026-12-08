import type { CompanyProfile } from './profile.schema.js';
import { sharedEnabledModules, sharedTemplateSelection, sharedWorkWeekDays } from './sharedPreset.js';

export const fireReliefProfile: CompanyProfile = {
  key: 'fire_relief',
  displayName: 'Fire Relief',
  themeKey: 'default',
  workWeekDays: [...sharedWorkWeekDays],
  enabledModules: { ...sharedEnabledModules },
  defaults: {
    defaultLegalName: 'Fire Safety',
    defaultTradeName: 'Fire Safety',
    defaultDocumentPrefix: 'FS',
    defaultOperationsName: 'Fire Safety Operations',
    defaultErpName: 'Fire Safety ERP',
    defaultReportSubtitle: 'Fire Safety Preventive Maintenance & Inspection Report',
    defaultBranchName: 'Main Branch',
    defaultAdminOverrideDualApprovalThreshold: '500000.00',
  },
  templates: { ...sharedTemplateSelection },
};
