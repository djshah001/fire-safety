import type { CompanyProfile } from './profile.schema.js';
import { sharedEnabledModules, sharedTemplateSelection, sharedWorkWeekDays } from './sharedPreset.js';

export const kanhaFireSafetyProfile: CompanyProfile = {
  key: 'kanha_fire_safety',
  displayName: 'Kanha Fire Safety',
  themeKey: 'crimson',
  workWeekDays: [...sharedWorkWeekDays],
  enabledModules: { ...sharedEnabledModules },
  defaults: {
    defaultLegalName: 'Kanha Fire Safety',
    defaultTradeName: 'Kanha Fire Safety',
    defaultDocumentPrefix: 'KFS',
    defaultOperationsName: 'Kanha Fire Safety Operations',
    defaultErpName: 'Kanha Fire Safety ERP',
    defaultReportSubtitle: 'Kanha Fire Safety Preventive Maintenance & Inspection Report',
    defaultBranchName: 'Main Branch',
    defaultAdminOverrideDualApprovalThreshold: '500000.00',
  },
  templates: { ...sharedTemplateSelection },
};
