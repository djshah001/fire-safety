import { z } from 'zod';
import { blendWithWhite } from './colorPalette.js';

export const markupBasisEnum = z.enum(['supply_and_labour', 'supply_only']);
export type MarkupBasisSetting = z.infer<typeof markupBasisEnum>;

export const quotationPricingModeEnum = z.enum([
  'lump_sum_parent',
  'rollup_children',
]);
export type QuotationPricingMode = z.infer<typeof quotationPricingModeEnum>;

export const pdfTemplateStyleEnum = z.enum(['local', 'professional']);
export type PdfTemplateStyle = z.infer<typeof pdfTemplateStyleEnum>;

export const pdfHeaderModeEnum = z.enum(['full_letterhead', 'logo_and_text']);
export type PdfHeaderMode = z.infer<typeof pdfHeaderModeEnum>;

export const brochurePlacementEnum = z.enum(['front_cover', 'back_page']);
export type BrochurePlacement = z.infer<typeof brochurePlacementEnum>;

export const repeatModeEnum = z.enum(['first_page_only', 'every_page']);
export type PdfRepeatMode = z.infer<typeof repeatModeEnum>;

export const termsPlacementEnum = z.enum(['after_summary', 'end_of_boq']);
export type PdfTermsPlacement = z.infer<typeof termsPlacementEnum>;

export const DEFAULT_SECTION_BAND_COLOR = '#8B1E1E';
export const DEFAULT_SUB_SECTION_BAND_COLOR = '#F1E4E4';
export const DEFAULT_TOTAL_ROW_COLOR = '#F6EDED';

export const DEFAULT_DOCUMENT_TITLES = {
  summaryPageTitle: 'Bill Of Quantities (BOQ) — Summary',
  summarySectionHeading: 'SUMMARY OF WORKS',
  detailPageTitle: 'QUOTATION',
  detailSectionHeading: 'DETAILED BILL OF QUANTITIES',
} as const;

export const DEFAULT_DOCUMENT_LABELS = {
  rateColumnLabel: 'RATE',
  amountColumnLabel: 'AMOUNT',
  subtotalRowLabel: 'TOTAL AMOUNT',
} as const;

export const documentTitlesSchema = z.object({
  summaryPageTitle: z.string().trim().min(1).max(120).default(DEFAULT_DOCUMENT_TITLES.summaryPageTitle),
  summarySectionHeading: z.string().trim().min(1).max(120).default(DEFAULT_DOCUMENT_TITLES.summarySectionHeading),
  detailPageTitle: z.string().trim().min(1).max(120).default(DEFAULT_DOCUMENT_TITLES.detailPageTitle),
  detailSectionHeading: z.string().trim().min(1).max(120).default(DEFAULT_DOCUMENT_TITLES.detailSectionHeading),
});

export type PdfDocumentTitlesConfig = z.infer<typeof documentTitlesSchema>;

export const documentLabelsSchema = z.object({
  rateColumnLabel: z.string().trim().min(1).max(40).default(DEFAULT_DOCUMENT_LABELS.rateColumnLabel),
  amountColumnLabel: z.string().trim().min(1).max(40).default(DEFAULT_DOCUMENT_LABELS.amountColumnLabel),
  subtotalRowLabel: z.string().trim().min(1).max(60).default(DEFAULT_DOCUMENT_LABELS.subtotalRowLabel),
});

export type PdfDocumentLabelsConfig = z.infer<typeof documentLabelsSchema>;

export const sectionBandColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a valid 6-digit hex value (e.g. #8B1E1E).')
  .transform((v) => v.toUpperCase());

export const quotationPdfColumnsSchema = z.object({
  showMakeModel: z.boolean().default(true),
  showUnitRate: z.boolean().default(true),
  showAmount: z.boolean().default(true),
  showSupplyRate: z.boolean().default(false),
  showLabourRate: z.boolean().default(false),
  showSectionTotals: z.boolean().default(true),
  showSignatureAndStamp: z.boolean().default(true),
});

export type QuotationPdfColumnsConfig = z.infer<typeof quotationPdfColumnsSchema>;

export const companyQuotationSettingsSchema = z
  .object({
    allowedParentPricingModes: z
      .array(quotationPricingModeEnum)
      .min(1, 'Select at least one allowed parent pricing mode.')
      .default(['lump_sum_parent', 'rollup_children']),
    defaultParentPricingMode: quotationPricingModeEnum.default('rollup_children'),
    defaultMarkupBasis: markupBasisEnum.default('supply_and_labour'),
    defaultPdfTemplate: pdfTemplateStyleEnum.default('professional'),
    sectionBandColor: sectionBandColorSchema.default(DEFAULT_SECTION_BAND_COLOR),
    subSectionBandColor: sectionBandColorSchema.optional(),
    totalRowColor: sectionBandColorSchema.optional(),
    headerMode: pdfHeaderModeEnum.optional(),
    showFooterBanner: z.boolean().default(true),
    showSummaryCover: z.boolean().optional(),
    showBrochurePage: z.boolean().optional(),
    brochurePlacement: brochurePlacementEnum.default('front_cover'),
    repeatLetterheadMode: repeatModeEnum.default('every_page'),
    repeatMetaBoxMode: repeatModeEnum.default('first_page_only'),
    termsPlacement: termsPlacementEnum.default('after_summary'),
    titles: documentTitlesSchema.default({ ...DEFAULT_DOCUMENT_TITLES }),
    labels: documentLabelsSchema.default({ ...DEFAULT_DOCUMENT_LABELS }),
    pdfColumns: quotationPdfColumnsSchema.default({
      showMakeModel: true,
      showUnitRate: true,
      showAmount: true,
      showSupplyRate: false,
      showLabourRate: false,
      showSectionTotals: true,
      showSignatureAndStamp: true,
    }),
  })
  .superRefine((val, ctx) => {
    const uniqueModes = Array.from(new Set(val.allowedParentPricingModes));
    if (!uniqueModes.includes(val.defaultParentPricingMode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultParentPricingMode'],
        message: 'Default parent pricing mode must be one of the allowed parent pricing modes.',
      });
    }
    const cols = val.pdfColumns;
    const anyRateOrAmount =
      cols.showUnitRate ||
      cols.showAmount ||
      cols.showSupplyRate ||
      cols.showLabourRate;
    if (cols.showSectionTotals && !anyRateOrAmount) {
      ctx.addIssue({
        code: 'custom',
        path: ['pdfColumns'],
        message:
          'At least one of Unit Rate, Amount, Supply Rate, or Labour Rate must be enabled when commercial totals are shown.',
      });
    }
  });

export type CompanyQuotationSettings = {
  allowedParentPricingModes: QuotationPricingMode[];
  defaultParentPricingMode: QuotationPricingMode;
  defaultMarkupBasis?: MarkupBasisSetting;
  defaultPdfTemplate: PdfTemplateStyle;
  sectionBandColor: string;
  subSectionBandColor?: string;
  totalRowColor?: string;
  headerMode: PdfHeaderMode;
  showFooterBanner?: boolean;
  showSummaryCover?: boolean;
  showBrochurePage?: boolean;
  brochurePlacement?: BrochurePlacement;
  repeatLetterheadMode?: PdfRepeatMode;
  repeatMetaBoxMode?: PdfRepeatMode;
  termsPlacement?: PdfTermsPlacement;
  titles?: PdfDocumentTitlesConfig;
  labels?: PdfDocumentLabelsConfig;
  pdfColumns: QuotationPdfColumnsConfig;
};

export type QuotationLineGroupingSnapshot = {
  familyId: string | null;
  familyCode: string | null;
  familyName: string | null;
  familyScopeDescription: string | null;
  groupVariantsInDocuments: boolean;
  variantLabel: string | null;
  hasCustomSpecificationOverride?: boolean;
};

export type QuotationPdfRenderSnapshot = {
  template: PdfTemplateStyle;
  sectionBandColor: string;
  subSectionBandColor?: string;
  totalRowColor?: string;
  headerMode: PdfHeaderMode;
  fullLetterheadStorageName: string | null;
  fullFooterStorageName?: string | null;
  brochureStorageName?: string | null;
  logoStorageName: string | null;
  signatureStorageName: string | null;
  stampStorageName: string | null;
  showFooterBanner?: boolean;
  showSummaryCover?: boolean;
  showBrochurePage?: boolean;
  brochurePlacement?: BrochurePlacement;
  repeatLetterheadMode?: PdfRepeatMode;
  repeatMetaBoxMode?: PdfRepeatMode;
  termsPlacement?: PdfTermsPlacement;
  titles?: PdfDocumentTitlesConfig;
  labels?: PdfDocumentLabelsConfig;
  pdfColumns: QuotationPdfColumnsConfig;
  lineGroupingSnapshots?: Record<string, QuotationLineGroupingSnapshot>;
};

export const DEFAULT_QUOTATION_PDF_COLUMNS: QuotationPdfColumnsConfig = {
  showMakeModel: true,
  showUnitRate: true,
  showAmount: true,
  showSupplyRate: false,
  showLabourRate: false,
  showSectionTotals: true,
  showSignatureAndStamp: true,
};

export const DEFAULT_COMPANY_QUOTATION_SETTINGS: CompanyQuotationSettings = {
  allowedParentPricingModes: ['lump_sum_parent', 'rollup_children'],
  defaultParentPricingMode: 'rollup_children',
  defaultMarkupBasis: 'supply_and_labour',
  defaultPdfTemplate: 'professional',
  sectionBandColor: DEFAULT_SECTION_BAND_COLOR,
  subSectionBandColor: DEFAULT_SUB_SECTION_BAND_COLOR,
  totalRowColor: DEFAULT_TOTAL_ROW_COLOR,
  headerMode: 'logo_and_text',
  showFooterBanner: true,
  showSummaryCover: true,
  showBrochurePage: false,
  brochurePlacement: 'front_cover',
  repeatLetterheadMode: 'every_page',
  repeatMetaBoxMode: 'first_page_only',
  termsPlacement: 'after_summary',
  titles: { ...DEFAULT_DOCUMENT_TITLES },
  labels: { ...DEFAULT_DOCUMENT_LABELS },
  pdfColumns: { ...DEFAULT_QUOTATION_PDF_COLUMNS },
};

function resolveNonEmptyString(
  raw: unknown,
  fallback: string,
  maxLength: number,
): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLength);
}

/**
 * Resolves persisted JSONB (which defaults to `{}`) into a complete, valid
 * `CompanyQuotationSettings` object while keeping a defensive read-time fallback
 * for legacy `showInstallationRate`.
 */
export function resolveCompanyQuotationSettings(
  raw?: unknown,
  context: {
    hasFullLetterhead?: boolean;
    hasBrochure?: boolean;
    template?: PdfTemplateStyle;
  } = {},
): CompanyQuotationSettings {
  const defaultHeaderMode: PdfHeaderMode = context.hasFullLetterhead
    ? 'full_letterhead'
    : 'logo_and_text';

  if (!raw || typeof raw !== 'object') {
    const effectiveTemplate = context.template ?? DEFAULT_COMPANY_QUOTATION_SETTINGS.defaultPdfTemplate;
    return {
      allowedParentPricingModes: [...DEFAULT_COMPANY_QUOTATION_SETTINGS.allowedParentPricingModes],
      defaultParentPricingMode: DEFAULT_COMPANY_QUOTATION_SETTINGS.defaultParentPricingMode,
      defaultMarkupBasis: DEFAULT_COMPANY_QUOTATION_SETTINGS.defaultMarkupBasis,
      defaultPdfTemplate: DEFAULT_COMPANY_QUOTATION_SETTINGS.defaultPdfTemplate,
      sectionBandColor: DEFAULT_SECTION_BAND_COLOR,
      subSectionBandColor: DEFAULT_SUB_SECTION_BAND_COLOR,
      totalRowColor: DEFAULT_TOTAL_ROW_COLOR,
      headerMode: defaultHeaderMode,
      showFooterBanner: true,
      showSummaryCover: effectiveTemplate === 'professional',
      showBrochurePage: Boolean(context.hasBrochure),
      brochurePlacement: 'front_cover',
      repeatLetterheadMode: 'every_page',
      repeatMetaBoxMode: 'first_page_only',
      termsPlacement: 'after_summary',
      titles: { ...DEFAULT_DOCUMENT_TITLES },
      labels: { ...DEFAULT_DOCUMENT_LABELS },
      pdfColumns: { ...DEFAULT_QUOTATION_PDF_COLUMNS },
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawPdf =
    obj.pdfColumns && typeof obj.pdfColumns === 'object'
      ? (obj.pdfColumns as Record<string, unknown>)
      : {};
  const rawTitles =
    obj.titles && typeof obj.titles === 'object'
      ? (obj.titles as Record<string, unknown>)
      : {};
  const rawLabels =
    obj.labels && typeof obj.labels === 'object'
      ? (obj.labels as Record<string, unknown>)
      : {};
  const rawAllowed = Array.isArray(obj.allowedParentPricingModes)
    ? obj.allowedParentPricingModes.filter(
        (m): m is QuotationPricingMode =>
          m === 'lump_sum_parent' || m === 'rollup_children',
      )
    : [];
  const allowedParentPricingModes: QuotationPricingMode[] =
    rawAllowed.length > 0
      ? Array.from(new Set(rawAllowed))
      : [...DEFAULT_COMPANY_QUOTATION_SETTINGS.allowedParentPricingModes];

  const rawDefault = obj.defaultParentPricingMode;
  const defaultParentPricingMode: QuotationPricingMode =
    (rawDefault === 'lump_sum_parent' || rawDefault === 'rollup_children') &&
    allowedParentPricingModes.includes(rawDefault)
      ? rawDefault
      : allowedParentPricingModes[0]!;

  const defaultPdfTemplate: PdfTemplateStyle =
    obj.defaultPdfTemplate === 'local' || obj.defaultPdfTemplate === 'professional'
      ? obj.defaultPdfTemplate
      : DEFAULT_COMPANY_QUOTATION_SETTINGS.defaultPdfTemplate;

  const rawColor = typeof obj.sectionBandColor === 'string' ? obj.sectionBandColor.trim() : '';
  const sectionBandColor = /^#[0-9A-Fa-f]{6}$/.test(rawColor)
    ? rawColor.toUpperCase()
    : DEFAULT_SECTION_BAND_COLOR;

  const rawSubColor = typeof obj.subSectionBandColor === 'string' ? obj.subSectionBandColor.trim() : '';
  const subSectionBandColor = /^#[0-9A-Fa-f]{6}$/.test(rawSubColor)
    ? rawSubColor.toUpperCase()
    : blendWithWhite(sectionBandColor, 0.12);

  const rawTotalColor = typeof obj.totalRowColor === 'string' ? obj.totalRowColor.trim() : '';
  const totalRowColor = /^#[0-9A-Fa-f]{6}$/.test(rawTotalColor)
    ? rawTotalColor.toUpperCase()
    : blendWithWhite(sectionBandColor, 0.08);

  const defaultMarkupBasis: MarkupBasisSetting =
    obj.defaultMarkupBasis === 'supply_only' || obj.defaultMarkupBasis === 'supply_and_labour'
      ? obj.defaultMarkupBasis
      : 'supply_and_labour';

  const headerMode: PdfHeaderMode =
    obj.headerMode === 'full_letterhead' || obj.headerMode === 'logo_and_text'
      ? obj.headerMode
      : defaultHeaderMode;

  const effectiveTemplate = context.template ?? defaultPdfTemplate;
  const showSummaryCover =
    typeof obj.showSummaryCover === 'boolean'
      ? obj.showSummaryCover
      : effectiveTemplate === 'professional';

  const showBrochurePage =
    typeof obj.showBrochurePage === 'boolean'
      ? obj.showBrochurePage
      : Boolean(context.hasBrochure);

  const brochurePlacement: BrochurePlacement =
    obj.brochurePlacement === 'front_cover' || obj.brochurePlacement === 'back_page'
      ? obj.brochurePlacement
      : 'front_cover';

  const repeatLetterheadMode: PdfRepeatMode =
    obj.repeatLetterheadMode === 'first_page_only' || obj.repeatLetterheadMode === 'every_page'
      ? obj.repeatLetterheadMode
      : 'every_page';

  const repeatMetaBoxMode: PdfRepeatMode =
    obj.repeatMetaBoxMode === 'first_page_only' || obj.repeatMetaBoxMode === 'every_page'
      ? obj.repeatMetaBoxMode
      : 'first_page_only';

  const termsPlacement: PdfTermsPlacement =
    obj.termsPlacement === 'after_summary' || obj.termsPlacement === 'end_of_boq'
      ? obj.termsPlacement
      : 'after_summary';

  const titles: PdfDocumentTitlesConfig = {
    summaryPageTitle: resolveNonEmptyString(
      rawTitles.summaryPageTitle,
      DEFAULT_DOCUMENT_TITLES.summaryPageTitle,
      120,
    ),
    summarySectionHeading: resolveNonEmptyString(
      rawTitles.summarySectionHeading,
      DEFAULT_DOCUMENT_TITLES.summarySectionHeading,
      120,
    ),
    detailPageTitle: resolveNonEmptyString(
      rawTitles.detailPageTitle,
      DEFAULT_DOCUMENT_TITLES.detailPageTitle,
      120,
    ),
    detailSectionHeading: resolveNonEmptyString(
      rawTitles.detailSectionHeading,
      DEFAULT_DOCUMENT_TITLES.detailSectionHeading,
      120,
    ),
  };

  const labels: PdfDocumentLabelsConfig = {
    rateColumnLabel: resolveNonEmptyString(
      rawLabels.rateColumnLabel,
      DEFAULT_DOCUMENT_LABELS.rateColumnLabel,
      40,
    ),
    amountColumnLabel: resolveNonEmptyString(
      rawLabels.amountColumnLabel,
      DEFAULT_DOCUMENT_LABELS.amountColumnLabel,
      40,
    ),
    subtotalRowLabel: resolveNonEmptyString(
      rawLabels.subtotalRowLabel,
      DEFAULT_DOCUMENT_LABELS.subtotalRowLabel,
      60,
    ),
  };

  const resolvedLabour =
    typeof rawPdf.showLabourRate === 'boolean'
      ? rawPdf.showLabourRate
      : typeof rawPdf.showInstallationRate === 'boolean'
        ? rawPdf.showInstallationRate
        : DEFAULT_QUOTATION_PDF_COLUMNS.showLabourRate;

  const pdfColumns: QuotationPdfColumnsConfig = {
    showMakeModel:
      typeof rawPdf.showMakeModel === 'boolean'
        ? rawPdf.showMakeModel
        : DEFAULT_QUOTATION_PDF_COLUMNS.showMakeModel,
    showUnitRate:
      typeof rawPdf.showUnitRate === 'boolean'
        ? rawPdf.showUnitRate
        : DEFAULT_QUOTATION_PDF_COLUMNS.showUnitRate,
    showAmount:
      typeof rawPdf.showAmount === 'boolean'
        ? rawPdf.showAmount
        : DEFAULT_QUOTATION_PDF_COLUMNS.showAmount,
    showSupplyRate:
      typeof rawPdf.showSupplyRate === 'boolean'
        ? rawPdf.showSupplyRate
        : DEFAULT_QUOTATION_PDF_COLUMNS.showSupplyRate,
    showLabourRate: resolvedLabour,
    showSectionTotals:
      typeof rawPdf.showSectionTotals === 'boolean'
        ? rawPdf.showSectionTotals
        : DEFAULT_QUOTATION_PDF_COLUMNS.showSectionTotals,
    showSignatureAndStamp:
      typeof rawPdf.showSignatureAndStamp === 'boolean'
        ? rawPdf.showSignatureAndStamp
        : DEFAULT_QUOTATION_PDF_COLUMNS.showSignatureAndStamp,
  };

  const showFooterBanner =
    typeof obj.showFooterBanner === 'boolean' ? obj.showFooterBanner : true;

  return {
    allowedParentPricingModes,
    defaultParentPricingMode,
    defaultMarkupBasis,
    defaultPdfTemplate,
    sectionBandColor,
    subSectionBandColor,
    totalRowColor,
    headerMode,
    showFooterBanner,
    showSummaryCover,
    showBrochurePage,
    brochurePlacement,
    repeatLetterheadMode,
    repeatMetaBoxMode,
    termsPlacement,
    titles,
    labels,
    pdfColumns,
  };
}
