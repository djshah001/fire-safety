import { z } from 'zod';

export const companyProfileKeys = ['fire_relief', 'kanha_fire_safety'] as const;
export type CompanyProfileKey = (typeof companyProfileKeys)[number];

export const brandThemeKeys = ['default', 'crimson'] as const;
export type BrandThemeKey = (typeof brandThemeKeys)[number];

export const weekdayCodes = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type WeekdayCode = (typeof weekdayCodes)[number];

export const moduleKeys = [
  'crm',
  'masters',
  'engineering',
  'projects',
  'procurement',
  'inventory',
  'execution',
  'quality',
  'finance',
  'amc',
  'hr',
] as const;
export type ModuleKey = (typeof moduleKeys)[number];

export const MODULE_DEPENDENCIES: Record<ModuleKey, readonly ModuleKey[]> = {
  crm: [],
  masters: [],
  engineering: ['crm'],
  projects: ['crm', 'engineering'],
  procurement: ['masters', 'projects'],
  inventory: ['masters', 'procurement'],
  execution: ['projects', 'inventory'],
  quality: ['projects', 'execution'],
  finance: ['crm', 'projects'],
  amc: ['crm', 'masters'],
  hr: [],
};

const enabledModulesShape = {
  crm: z.boolean(),
  masters: z.boolean(),
  engineering: z.boolean(),
  projects: z.boolean(),
  procurement: z.boolean(),
  inventory: z.boolean(),
  execution: z.boolean(),
  quality: z.boolean(),
  finance: z.boolean(),
  amc: z.boolean(),
  hr: z.boolean(),
};

export const companyProfileSchema = z
  .object({
    key: z.enum(companyProfileKeys),
    displayName: z.string().trim().min(1).max(120),
    themeKey: z.enum(brandThemeKeys),
    workWeekDays: z
      .array(z.enum(weekdayCodes))
      .min(1, 'workWeekDays must include at least one working weekday.')
      .max(7)
      .refine((days) => new Set(days).size === days.length, 'workWeekDays must not contain duplicate weekdays.'),
    enabledModules: z.object(enabledModulesShape),
    defaults: z.object({
      defaultLegalName: z.string().trim().min(1).max(160),
      defaultTradeName: z.string().trim().min(1).max(160),
      defaultDocumentPrefix: z
        .string()
        .trim()
        .min(1)
        .max(12)
        .regex(/^[A-Za-z0-9]+$/, 'defaultDocumentPrefix must be 1-12 alphanumeric characters without hyphens.'),
      defaultOperationsName: z.string().trim().min(1).max(160),
      defaultErpName: z.string().trim().min(1).max(160),
      defaultReportSubtitle: z.string().trim().min(1).max(200),
      defaultBranchName: z.string().trim().min(1).max(120),
      defaultAdminOverrideDualApprovalThreshold: z
        .string()
        .regex(/^\d+(?:\.\d{1,2})?$/, 'defaultAdminOverrideDualApprovalThreshold must be a non-negative decimal.')
        .default('500000.00'),
    }),
    templates: z.object({
      boqPdf: z.enum(['boq-reference-v6-customer', 'local', 'professional']),
      quotationPdf: z.enum(['boq-reference-v6-customer', 'local', 'professional']),
      purchaseOrderPdf: z.enum(['po-commercial-v1']),
      deliveryChallanPdf: z.enum(['dc-dispatch-v1']),
      invoicePdf: z.enum(['finance-invoice-v2']),
      creditNotePdf: z.enum(['finance-invoice-v2']),
      amcReportPdf: z.enum(['amc-service-report-v2']),
      supplierReturnPdf: z.enum(['rtv-challan-v1']),
      payslipPdf: z.enum(['hr-payslip-v1']),
    }),
  })
  .superRefine((profile, context) => {
    for (const moduleKey of moduleKeys) {
      if (!profile.enabledModules[moduleKey]) continue;
      for (const dependency of MODULE_DEPENDENCIES[moduleKey]) {
        if (!profile.enabledModules[dependency]) {
          context.addIssue({
            code: 'custom',
            path: ['enabledModules', moduleKey],
            message: `Enabled module "${moduleKey}" requires dependency "${dependency}" to also be enabled.`,
          });
        }
      }
    }
  });

export type CompanyProfile = z.infer<typeof companyProfileSchema>;
export type TemplateMap = CompanyProfile['templates'];

export function validateCompanyProfile(profile: CompanyProfile): CompanyProfile {
  return companyProfileSchema.parse(profile);
}
