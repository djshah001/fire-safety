import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  resolveVariantLabel,
  type FamilySpecMetaItem,
  type QuotationLineGroupingSnapshot,
} from '@fire-safety/shared/pdf-templates';
import { isAdministrator } from '../../core/security/administrator.js';
import type { CommercialDocumentDetails } from '../../core/documents/commercialDocument.js';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { Decimal } from 'decimal.js';
import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import {
  resolveCompanyQuotationSettings,
  type CompanyQuotationSettings,
  type PdfTemplateStyle,
  type QuotationPdfRenderSnapshot,
} from '../../core/documents/quotationSettings.js';
import { neutralizeSpreadsheetCell } from '../data-exchange/utils/excel-builder.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { db, type Database } from '../../infrastructure/database/db.js';
import { companyCommercialSettings } from '../../infrastructure/database/schema/platform.js';
import { getPdfTemplates } from '../../infrastructure/documents/templates/registry.js';
import { resolvePrivateDocumentPath } from '../../infrastructure/storage/folderResolver.js';
import { removePrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { createProjectRepository } from '../projects/project.repository.js';
import { calculateQuotationLinePricing, calculateQuotedLine, type MarkupBasis } from './boq.calculation.js';
import { createEngineeringRepository } from './engineering.repository.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { renderCustomerBoqOrQuotationExcel } from './customerExcel.js';
import { renderQuotationExcel } from './quotation.excel.js';
import { quotationDefaults } from './quotation.defaults.js';
import type { PdfQuotation } from './quotation.template.js';
import { createQuotationRepository } from './quotation.repository.js';

type HeaderInput = {
  title: string; validityDays: number; exclusions: string; deliveryTerms: string; paymentTerms: string;
  additionalDiscount: string; taxLabel?: string; taxAmount: string; roundingAdjustment: string;
  sectionOrder?: string[] | null;
  hideMiscellaneous?: boolean;
  markupBasis?: MarkupBasis;
  expectedVersion: number;
};

function normalizeQuotationSectionOrder(sectionOrder?: string[] | null): string[] | null | undefined {
  if (sectionOrder === undefined) return undefined;
  if (sectionOrder === null) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of sectionOrder) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function validationError(message: string) { return new AppError('VALIDATION_ERROR', message, 422); }

function totals(lines: Array<{ lineSubtotal: string; discountAmount: string }>, additionalDiscount: string, taxAmount: string, roundingAdjustment: string) {
  const subtotal = lines.reduce((sum, line) => sum.plus(line.lineSubtotal), new Decimal(0));
  const lineDiscountTotal = lines.reduce((sum, line) => sum.plus(line.discountAmount), new Decimal(0));
  const afterLineDiscounts = subtotal.minus(lineDiscountTotal);
  const additional = new Decimal(additionalDiscount);
  if (additional.gt(afterLineDiscounts)) throw validationError('Additional discount cannot exceed the value after line discounts.');
  const grandTotal = afterLineDiscounts.minus(additional).plus(taxAmount).plus(roundingAdjustment);
  if (grandTotal.isNegative()) throw validationError('Quotation grand total cannot be negative.');
  return {
    subtotal: subtotal.toFixed(2),
    lineDiscountTotal: lineDiscountTotal.toFixed(2),
    additionalDiscount: additional.toFixed(2),
    taxAmount: new Decimal(taxAmount).toFixed(2),
    roundingAdjustment: new Decimal(roundingAdjustment).toFixed(2),
    grandTotal: grandTotal.toFixed(2),
  };
}

type RevisionRow = Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['listRevisions']>>[number];
type QuotationLineRow = Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['listLines']>>[number];
type CostOptionRow = Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['listCostOptionsForBoqLines']>>[number];
type MasterOfferingOptionRow = Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['listMasterOfferingOptionsForBoqLines']>>[number];

export type QuotationReadinessItem = {
  key: string;
  label: string;
  status: 'complete' | 'missing' | 'warning';
  detail: string;
  actionTarget:
    | 'lines'
    | 'document_details'
    | 'terms'
    | 'review'
    | 'issue'
    | 'customer_decision'
    | 'payment_plan'
    | 'project_start';
};

export type QuotationNextStepReadiness = {
  currentStage: RevisionRow['status'];
  nextStageLabel: string;
  isReady: boolean;
  completedCount: number;
  totalCount: number;
  items: QuotationReadinessItem[];
};

type UnifiedOfferingOption = {
  id: string;
  boqLineId: string;
  costOptionId: string | null;
  rateVersionId: string | null;
  brandId: string | null;
  brandName: string | null;
  manufacturerModel: string;
  manufacturerSku: string | null;
  isPreferred: boolean;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent?: string | null;
  markupAmount?: string | null;
  quotedUnitRate?: string | null;
  lineTotal?: string | null;
};

function mergeOfferingOptions(
  masterOptions: MasterOfferingOptionRow[],
  costOptions: CostOptionRow[],
): UnifiedOfferingOption[] {
  const byKey = new Map<string, UnifiedOfferingOption>();
  for (const option of masterOptions) {
    byKey.set(`${option.boqLineId}:${option.id}`, option);
  }
  for (const option of costOptions) {
    if (!option.boqLineId || !option.offeringId) continue;
    const key = `${option.boqLineId}:${option.offeringId}`;
    const existing = byKey.get(key);
    byKey.set(key, {
      id: option.offeringId,
      boqLineId: option.boqLineId,
      costOptionId: option.id,
      rateVersionId: option.rateVersionId ?? existing?.rateVersionId ?? null,
      brandId: option.brandId ?? existing?.brandId ?? null,
      brandName: option.brandName ?? existing?.brandName ?? null,
      manufacturerModel: option.manufacturerModel ?? existing?.manufacturerModel ?? 'Standard',
      manufacturerSku: option.manufacturerSku ?? existing?.manufacturerSku ?? null,
      isPreferred: option.isPreferred,
      supplyRate: option.supplyRate ?? existing?.supplyRate ?? '0.0000',
      labourRate: option.labourRate ?? existing?.labourRate ?? '0.0000',
      miscellaneousRate: option.miscellaneousRate ?? existing?.miscellaneousRate ?? '0.0000',
      markupPercent: option.markupPercent ?? existing?.markupPercent,
      markupAmount: option.markupAmount ?? existing?.markupAmount,
      quotedUnitRate: option.quotedUnitRate ?? existing?.quotedUnitRate,
      lineTotal: option.lineTotal ?? existing?.lineTotal,
    });
  }
  return [...byKey.values()];
}

export function computeQuotationReadiness(params: {
  revision: RevisionRow;
  lines: QuotationLineRow[];
  hasEligibleReviewer: boolean;
  hasApprovedCad: boolean;
  hasActiveSite: boolean;
  projectStarted: boolean;
  unresolvedDraftItemsCount?: number;
}): QuotationNextStepReadiness {
  const {
    revision,
    lines,
    hasEligibleReviewer,
    hasApprovedCad,
    hasActiveSite,
    projectStarted,
    unresolvedDraftItemsCount = 0,
  } = params;
  const items: QuotationReadinessItem[] = [];
  const overriddenCount = lines.filter((l) => l.isRateOverridden).length;

  if (revision.status === 'draft' || revision.status === 'returned') {
    const missingOfferings = lines.filter((l) => !l.offeringId).length;
    items.push({
      key: 'offerings_selected',
      label: 'Brand / Make offering selected on every line',
      status: lines.length > 0 && missingOfferings === 0 ? 'complete' : 'missing',
      detail: lines.length === 0
        ? 'No BOQ scope lines found on this quotation.'
        : missingOfferings === 0
          ? `All ${lines.length} line(s) have a selected Brand/Make offering.`
          : `${missingOfferings} of ${lines.length} line(s) still need a Brand/Make selection.`,
      actionTarget: 'lines',
    });

    const lumpSumParentIds = new Set(
      lines
        .filter((l) => l.lineVisibility === 'customer' && l.bundlePricingMode === 'lump_sum_parent')
        .map((l) => l.id),
    );
    const zeroRateLines = lines.filter((l) => {
      if (l.lineVisibility === 'internal_bundled' && l.parentLineId && lumpSumParentIds.has(l.parentLineId)) {
        return false;
      }
      return new Decimal(l.quotedUnitRate).lte(0);
    }).length;
    const validTotal =
      new Decimal(revision.grandTotal).gt(0) ||
      (lines.length > 0 && lines.every((l) => l.isRateOnly));
    items.push({
      key: 'rates_configured',
      label: 'Line rates & markup configured',
      status: lines.length > 0 && zeroRateLines === 0 && validTotal ? 'complete' : 'missing',
      detail: zeroRateLines > 0
        ? `${zeroRateLines} line(s) have a ₹0 unit rate. Verify supply/labour/misc or master rate.`
        : !validTotal
          ? 'Quotation grand total must be greater than zero.'
          : overriddenCount > 0
            ? `All rates configured (${overriddenCount} line(s) manually overridden from master default).`
            : 'All line rates and markups are valid.',
      actionTarget: 'lines',
    });

    if (unresolvedDraftItemsCount > 0) {
      items.push({
        key: 'draft_custom_items',
        label: 'Resolve Draft Custom BOQ items before acceptance',
        status: 'missing',
        detail: `${unresolvedDraftItemsCount} line(s) still reference Draft Custom items. Promote or remap them in BOQ before customer acceptance.`,
        actionTarget: 'lines',
      });
    }

    const d = revision.documentDetails ?? {};
    const missingDocFields: string[] = [];
    if (!d.senderName?.trim()) missingDocFields.push('Sender Name');
    if (!d.senderAddress?.trim()) missingDocFields.push('Sender Address');
    if (!d.senderContact?.trim()) missingDocFields.push('Sender Contact');
    if (!d.recipientAddress?.trim()) missingDocFields.push('Recipient Address');
    if (!d.recipientContact?.trim() && !d.recipientPhone?.trim()) missingDocFields.push('Recipient Contact');
    if (!d.documentDate?.trim()) missingDocFields.push('Document Date');
    items.push({
      key: 'document_details',
      label: 'Sender & recipient document details',
      status: missingDocFields.length === 0 ? 'complete' : 'missing',
      detail: missingDocFields.length === 0
        ? 'Letterhead, billing addresses, contact, and date are configured.'
        : `Missing: ${missingDocFields.join(', ')}.`,
      actionTarget: 'document_details',
    });

    const termsOk =
      revision.exclusions.trim().length >= 2 &&
      revision.deliveryTerms.trim().length >= 2 &&
      revision.paymentTerms.trim().length >= 2 &&
      revision.validityDays >= 1;
    items.push({
      key: 'terms',
      label: 'Commercial terms & validity configured',
      status: termsOk ? 'complete' : 'missing',
      detail: termsOk
        ? `${revision.validityDays}-day validity, exclusions, delivery, and payment terms are set.`
        : 'Provide valid exclusions, delivery terms, payment terms, and validity days.',
      actionTarget: 'terms',
    });

    items.push({
      key: 'reviewer_available',
      label: 'Eligible independent reviewer available',
      status: hasEligibleReviewer ? 'complete' : 'missing',
      detail: hasEligibleReviewer
        ? 'An independent manager or administrator is available to review this revision.'
        : 'No independent user with Quotation Approve permission exists for this revision.',
      actionTarget: 'review',
    });

    const completedCount = items.filter((i) => i.status === 'complete').length;
    return {
      currentStage: revision.status,
      nextStageLabel: 'Submit for Review',
      isReady: items.every((i) => i.status === 'complete'),
      completedCount,
      totalCount: items.length,
      items,
    };
  }

  if (revision.status === 'submitted') {
    items.push({
      key: 'awaiting_review',
      label: 'Independent Manager / Admin review',
      status: 'warning',
      detail: overriddenCount > 0
        ? `Awaiting independent approval (${overriddenCount} line(s) override master defaults).`
        : 'Submitted and awaiting independent reviewer approval.',
      actionTarget: 'review',
    });
    return {
      currentStage: revision.status,
      nextStageLabel: 'Approve Quotation',
      isReady: false,
      completedCount: 0,
      totalCount: items.length,
      items,
    };
  }

  if (revision.status === 'approved') {
    if (unresolvedDraftItemsCount > 0) {
      items.push({
        key: 'draft_custom_items',
        label: 'Resolve Draft Custom BOQ items before acceptance',
        status: 'missing',
        detail: `${unresolvedDraftItemsCount} line(s) still reference Draft Custom items. Resolve them before recording customer acceptance.`,
        actionTarget: 'lines',
      });
    }
    items.push({
      key: 'ready_to_issue',
      label: 'Generate customer PDF & issue quotation',
      status: 'complete',
      detail: 'Quotation is approved. Issue to render the customer-facing PDF (boq-reference-v6-customer).',
      actionTarget: 'issue',
    });
    return {
      currentStage: revision.status,
      nextStageLabel: 'Issue Customer PDF',
      isReady: true,
      completedCount: 1,
      totalCount: items.length,
      items,
    };
  }

  if (revision.status === 'issued') {
    if (unresolvedDraftItemsCount > 0) {
      items.push({
        key: 'draft_custom_items',
        label: 'Resolve Draft Custom BOQ items before acceptance',
        status: 'missing',
        detail: `${unresolvedDraftItemsCount} line(s) still reference Draft Custom items. Resolve or remap all Draft Custom items in BOQ before marking Accepted.`,
        actionTarget: 'lines',
      });
    }
    items.push({
      key: 'awaiting_customer_decision',
      label: 'Record Customer Decision (Accepted / Declined)',
      status: 'warning',
      detail: 'Customer PDF issued. Record signed PO/acceptance or customer decline feedback.',
      actionTarget: 'customer_decision',
    });
    return {
      currentStage: revision.status,
      nextStageLabel: 'Record Customer Decision',
      isReady: false,
      completedCount: 0,
      totalCount: items.length,
      items,
    };
  }

  if (revision.status === 'accepted') {
    const paymentPlanConfigured =
      revision.cashPercentage !== null && revision.nonCashPercentage !== null;
    items.push({
      key: 'payment_plan',
      label: 'Cash / Non-Cash payment plan (100% split)',
      status: paymentPlanConfigured ? 'complete' : 'missing',
      detail: paymentPlanConfigured
        ? `Configured: ${revision.cashPercentage}% Cash / ${revision.nonCashPercentage}% Non-Cash.`
        : 'Configure the 100% Cash vs. Non-Cash payment plan split.',
      actionTarget: 'payment_plan',
    });
    items.push({
      key: 'approved_cad',
      label: 'Customer-approved CAD design revision',
      status: hasApprovedCad ? 'complete' : 'missing',
      detail: hasApprovedCad
        ? 'Verified customer-approved CAD revision is linked.'
        : 'Customer-approved CAD revision is required before project creation.',
      actionTarget: 'project_start',
    });
    items.push({
      key: 'active_site',
      label: 'Active customer site linked',
      status: hasActiveSite ? 'complete' : 'missing',
      detail: hasActiveSite
        ? 'Active project site is linked on the opportunity.'
        : 'Link an active Customer Site to the opportunity before starting the project.',
      actionTarget: 'project_start',
    });
    items.push({
      key: 'project_start',
      label: 'Start project execution',
      status: projectStarted
        ? 'complete'
        : paymentPlanConfigured && hasApprovedCad && hasActiveSite
          ? 'warning'
          : 'missing',
      detail: projectStarted
        ? 'Project has already been created from this accepted baseline.'
        : paymentPlanConfigured && hasApprovedCad && hasActiveSite
          ? 'All gates satisfied — ready to start project.'
          : 'Complete payment plan, CAD approval, and site link first.',
      actionTarget: 'project_start',
    });
    const completedCount = items.filter((i) => i.status === 'complete').length;
    return {
      currentStage: revision.status,
      nextStageLabel: 'Payment Plan & Project Start',
      isReady: paymentPlanConfigured && hasApprovedCad && hasActiveSite,
      completedCount,
      totalCount: items.length,
      items,
    };
  }

  // declined
  items.push({
    key: 'declined_revision',
    label: 'Quotation declined by customer',
    status: 'warning',
    detail: 'Create a revised quotation draft if commercial negotiation resumes.',
    actionTarget: 'lines',
  });
  return {
    currentStage: revision.status,
    nextStageLabel: 'Create New Revision',
    isReady: false,
    completedCount: 0,
    totalCount: 1,
    items,
  };
}

type LinePresentationMeta = {
  quotationLineId: string;
  categoryId: string;
  categoryName: string;
  categoryDisplayOrder: number;
  familyId: string | null;
  familyCode?: string | null;
  familyName: string | null;
  familyScopeDescription?: string | null;
  groupVariantsInDocuments?: boolean;
  groupVariantsInPdf: boolean;
  sharedBoqDescription: string | null;
  variantLabel: string | null;
  specificationValues?: Record<string, string> | null;
  familySpecsMeta?: FamilySpecMetaItem[];
  hasCustomSpecificationOverride?: boolean;
  itemId?: string;
  catalogScope?: string;
  tenderSectionPath?: string | null;
  tenderItemCode?: string | null;
  tenderDescription?: string | null;
  matchedVia?: string | null;
};

function resolveEffectiveLineGrouping(
  lineId: string,
  meta: LinePresentationMeta | undefined,
  frozen: QuotationLineGroupingSnapshot | undefined,
) {
  if (frozen) {
    return {
      familyId: frozen.familyId,
      familyCode: frozen.familyCode,
      familyName: frozen.familyName,
      familyScopeDescription: frozen.familyScopeDescription,
      groupVariantsInDocuments: frozen.groupVariantsInDocuments,
      groupVariantsInPdf: frozen.groupVariantsInDocuments,
      sharedBoqDescription: frozen.familyScopeDescription,
      variantLabel: frozen.variantLabel,
      specificationValues: null as Record<string, string> | null,
      familySpecsMeta: [] as FamilySpecMetaItem[],
      hasCustomSpecificationOverride: Boolean(frozen.hasCustomSpecificationOverride),
    };
  }
  return {
    familyId: meta?.familyId ?? null,
    familyCode: meta?.familyCode ?? null,
    familyName: meta?.familyName ?? null,
    familyScopeDescription: meta?.familyScopeDescription ?? meta?.sharedBoqDescription ?? null,
    groupVariantsInDocuments:
      meta?.groupVariantsInDocuments !== undefined
        ? meta.groupVariantsInDocuments
        : (meta?.groupVariantsInPdf ?? false),
    groupVariantsInPdf: meta?.groupVariantsInPdf ?? false,
    sharedBoqDescription: meta?.sharedBoqDescription ?? null,
    variantLabel: meta?.variantLabel ?? null,
    specificationValues: meta?.specificationValues ?? null,
    familySpecsMeta: meta?.familySpecsMeta ?? [],
    hasCustomSpecificationOverride: meta?.hasCustomSpecificationOverride ?? false,
  };
}

function revisionDto(revision: RevisionRow, options: {
  lines: QuotationLineRow[];
  lineMeta?: LinePresentationMeta[];
  review: Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['findReview']>> | null;
  document: Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['findIssueDocument']>> | null;
  decision: Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['findCustomerDecision']>> | null;
  offeringOptions: UnifiedOfferingOption[];
  nextStepReadiness: QuotationNextStepReadiness;
  canViewPaymentPlan: boolean;
  canViewCosts: boolean;
  isContributor: boolean;
}) {
  const metaMap = new Map((options.lineMeta ?? []).map((m) => [m.quotationLineId, m]));
  const revisionMarkupBasis: MarkupBasis =
    revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour';
  const base = {
    id: revision.id, quotationId: revision.quotationId, boqRevisionId: revision.boqRevisionId,
    revisionNumber: revision.revisionNumber, status: revision.status, title: revision.title,
    documentDetails: revision.documentDetails,
    sectionOrder: revision.sectionOrderJsonb ?? null,
    hideMiscellaneous: Boolean(revision.hideMiscellaneous),
    markupBasis: revisionMarkupBasis,
    pdfRenderSnapshot: revision.pdfRenderSnapshotJsonb ?? null,
    customerName: revision.customerNameSnapshot, currency: revision.currency, validityDays: revision.validityDays,
    exclusions: revision.exclusions, deliveryTerms: revision.deliveryTerms, paymentTerms: revision.paymentTerms,
    taxLabel: revision.taxLabel, subtotal: revision.subtotal, lineDiscountTotal: revision.lineDiscountTotal,
    additionalDiscount: revision.additionalDiscount, taxAmount: revision.taxAmount,
    roundingAdjustment: revision.roundingAdjustment, grandTotal: revision.grandTotal,
    createdByUserId: revision.createdByUserId, submittedByUserId: revision.submittedByUserId,
    submittedAt: revision.submittedAt, approvedByUserId: revision.approvedByUserId, approvedAt: revision.approvedAt,
    issuedByUserId: revision.issuedByUserId, issuedAt: revision.issuedAt, rowVersion: revision.rowVersion,
    createdAt: revision.createdAt, updatedAt: revision.updatedAt,
    lines: options.lines.map((line) => {
      const grouping = resolveEffectiveLineGrouping(
        line.id,
        metaMap.get(line.id),
        revision.pdfRenderSnapshotJsonb?.lineGroupingSnapshots?.[line.id],
      );
      return {
      id: line.id,
      parentLineId: line.parentLineId ?? null,
      lineVisibility: (line.lineVisibility as 'customer' | 'internal_bundled') ?? 'customer',
      bundlePricingMode: (line.bundlePricingMode as 'rollup_children' | 'lump_sum_parent') ?? 'rollup_children',
      boqLineId: line.boqLineId, lineNumber: line.lineNumber, sortOrder: line.sortOrder, section: line.sectionSnapshot,
      categoryDisplayOrder: metaMap.get(line.id)?.categoryDisplayOrder ?? 0,
      familyId: grouping.familyId,
      familyCode: grouping.familyCode,
      familyName: grouping.familyName,
      familyScopeDescription: grouping.familyScopeDescription,
      familyGroupVariantsInDocuments: grouping.groupVariantsInDocuments,
      familyGroupVariantsInPdf: grouping.groupVariantsInPdf,
      sharedBoqDescription: grouping.sharedBoqDescription,
      variantLabel: grouping.variantLabel,
      specificationValues: grouping.specificationValues,
      familySpecsMeta: grouping.familySpecsMeta,
      hasCustomSpecificationOverride: grouping.hasCustomSpecificationOverride,
      itemCode: line.itemCodeSnapshot, itemName: line.itemNameSnapshot, specification: line.specificationSnapshot,
      offeringId: line.offeringId, boqCostOptionId: line.boqCostOptionId,
      brandId: line.brandId, brandName: line.brandNameSnapshot,
      manufacturerModel: line.manufacturerModelSnapshot, manufacturerSku: line.manufacturerSkuSnapshot,
      offeringOptions: options.offeringOptions.filter((option) => option.boqLineId === line.boqLineId).map((option) => ({
        id: option.id, costOptionId: option.costOptionId ?? option.id, rateVersionId: option.rateVersionId,
        brandId: option.brandId, brandName: option.brandName, manufacturerModel: option.manufacturerModel,
        manufacturerSku: option.manufacturerSku, isPreferred: option.isPreferred,
        ...(options.canViewCosts ? {
          supplyRate: option.supplyRate, labourRate: option.labourRate, miscellaneousRate: option.miscellaneousRate,
          markupPercent: option.markupPercent ?? line.markupPercent,
          markupAmount: option.markupAmount ?? line.markupAmount,
        } : {}),
        quotedUnitRate: option.quotedUnitRate ?? line.quotedUnitRate,
        lineTotal: option.lineTotal ?? line.lineTotal,
      })),
      defaultRateVersionId: line.defaultRateVersionId ?? null,
      ...(options.canViewCosts ? {
        defaultSupplyRate: line.defaultSupplyRate ?? line.supplyRate,
        defaultLabourRate: line.defaultLabourRate ?? line.labourRate,
        defaultMiscRate: line.defaultMiscRate ?? line.miscellaneousRate,
        supplyRate: line.supplyRate, labourRate: line.labourRate, miscellaneousRate: line.miscellaneousRate,
        markupPercent: line.markupPercent, markupAmount: line.markupAmount,
        updatedSupplyRate: calculateQuotationLinePricing({
          quantity: line.quantity,
          supplyRate: line.supplyRate,
          labourRate: line.labourRate,
          miscellaneousRate: line.miscellaneousRate,
          markupPercent: line.markupPercent,
          markupBasis: revisionMarkupBasis,
        }).updatedSupplyRate,
      } : {}),
      isRateOverridden: line.isRateOverridden ?? false,
      isRateOnly: line.isRateOnly ?? false,
      itemId: metaMap.get(line.id)?.itemId ?? null,
      catalogScope: (metaMap.get(line.id)?.catalogScope as 'master' | 'draft_custom' | undefined) ?? 'master',
      tenderSectionPath: metaMap.get(line.id)?.tenderSectionPath ?? null,
      tenderItemCode: metaMap.get(line.id)?.tenderItemCode ?? null,
      tenderDescription: metaMap.get(line.id)?.tenderDescription ?? null,
      matchedVia: metaMap.get(line.id)?.matchedVia ?? null,
      unitSymbol: line.unitSymbolSnapshot, quantity: line.quantity, unitRate: line.unitRate,
      quotedUnitRate: line.quotedUnitRate,
      discountAmount: line.discountAmount, lineSubtotal: line.lineSubtotal, lineTotal: line.lineTotal,
      notes: line.notes, rowVersion: line.rowVersion,
    };
    }),
    overriddenLineCount: options.lines.filter((l) => l.isRateOverridden).length,
    unresolvedDraftItemsCount: options.lineMeta
      ? options.lineMeta.filter((m) => m.catalogScope === 'draft_custom').length
      : 0,
    nextStepReadiness: options.nextStepReadiness,
    review: options.review ? { decision: options.review.decision, reason: options.review.reason, actorUserId: options.review.actorUserId, actedAt: options.review.actedAt } : null,
    issueDocument: options.document ? { id: options.document.id, originalName: options.document.originalName, mimeType: options.document.mimeType, sizeBytes: options.document.sizeBytes, templateVersion: options.document.templateVersion, isDemo: options.document.isDemo, createdAt: options.document.createdAt } : null,
    customerDecision: options.decision ? { decision: options.decision.decision, evidenceReference: options.decision.evidenceReference, customerOrderReference: options.decision.customerOrderReference, notes: options.decision.notes, recordedByUserId: options.decision.recordedByUserId, recordedAt: options.decision.recordedAt } : null,
    isContributor: options.isContributor,
  };
  return options.canViewPaymentPlan
    ? { ...base, paymentPlan: revision.cashPercentage === null ? null : { cashPercentage: revision.cashPercentage, nonCashPercentage: revision.nonCashPercentage! } }
    : base;
}

function redactRevisionHeader<T extends RevisionRow>(revision: T, canViewPaymentPlan: boolean) {
    const { cashPercentage, nonCashPercentage, ...safe } = revision;
  const base = {
    ...safe,
    sectionOrder: revision.sectionOrderJsonb ?? null,
    hideMiscellaneous: Boolean(revision.hideMiscellaneous),
    markupBasis: (revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour') as MarkupBasis,
  };
  return canViewPaymentPlan
    ? {
        ...base,
        cashPercentage,
        nonCashPercentage,
        paymentPlan: cashPercentage === null ? null : { cashPercentage, nonCashPercentage: nonCashPercentage! },
      }
    : base;
}

export class QuotationService {
  constructor(private readonly database: Database = db) {}

  private assertPermission(principal: AuthenticatedPrincipal, permission: string) {
    if (principal.mustChangePassword) throw new ForbiddenError('Change the temporary password before using this feature.');
    if (!hasPermission(principal, permission)) throw new ForbiddenError();
  }

  private async job(principal: AuthenticatedPrincipal, jobId: string, permission = 'engineering.quotation.read') {
    this.assertPermission(principal, permission);
    const job = await createEngineeringRepository(this.database).findJob({ companyId: principal.companyId, userId: principal.userId }, jobId);
    if (!job) throw new NotFoundError('Design job not found.');
    return job;
  }

  async listQueue(
    principal: AuthenticatedPrincipal,
    input: {
      search?: string;
      status?: 'not_prepared' | RevisionRow['status'];
      commercialState?: 'unawarded' | 'quoted' | 'awarded' | 'lost' | 'on_hold';
      sectorId?: string;
      assigneeUserId?: string;
      page: number;
      pageSize: number;
      sort: 'quotationNumber' | 'title' | 'status' | 'commercialState' | 'revisionNumber' | 'updatedAt' | 'grandTotal';
      direction: 'asc' | 'desc';
    },
  ) {
    this.assertPermission(principal, 'engineering.quotation.read');
    const result = await createQuotationRepository(this.database).listQueue(
      { companyId: principal.companyId, userId: principal.userId },
      { ...input, limit: input.pageSize, offset: (input.page - 1) * input.pageSize },
    );
    return { ...result, page: input.page, pageSize: input.pageSize };
  }

  async exportQueueExcel(
    principal: AuthenticatedPrincipal,
    input: {
      search?: string;
      status?: 'not_prepared' | RevisionRow['status'];
      commercialState?: 'unawarded' | 'quoted' | 'awarded' | 'lost' | 'on_hold';
      sectorId?: string;
      assigneeUserId?: string;
      sort: 'quotationNumber' | 'title' | 'status' | 'commercialState' | 'revisionNumber' | 'updatedAt' | 'grandTotal';
      direction: 'asc' | 'desc';
    },
  ) {
    this.assertPermission(principal, 'engineering.quotation.read');
    const result = await createQuotationRepository(this.database).listQueue(
      { companyId: principal.companyId, userId: principal.userId },
      { ...input, limit: 2_000, offset: 0 },
    );

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Fire Safety ERP';
    const sheet = workbook.addWorksheet('Quotation Pipeline', {
      views: [{ state: 'frozen', ySplit: 4 }],
    });

    sheet.addRow([neutralizeSpreadsheetCell('Quotation Pipeline & Status Report')]);
    sheet.getRow(1).font = { bold: true, size: 12 };
    sheet.addRow([
      neutralizeSpreadsheetCell(
        `Records: ${result.items.length} · Ready to Quote: ${result.quoteSummary.readyToQuote} · Active Pipeline: INR ${result.quoteSummary.pipelineValue}`,
      ),
    ]);
    sheet.addRow([]);

    const header = sheet.addRow([
      'Quotation #',
      'Rev',
      'Lead #',
      'Design Job',
      'Customer',
      'Sector',
      'Quote Status',
      'Commercial State',
      'Approved BOQ',
      'Lines',
      'Rates Needed',
      'Missing Make',
      'Currency',
      'Grand Total',
      'Valid Until',
      'Last Updated',
    ]);
    header.font = { bold: true };
    header.eachCell((cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE2E8F0' },
      };
    });

    for (const row of result.items) {
      sheet.addRow([
        neutralizeSpreadsheetCell(row.quotationNumber ?? 'Not Prepared'),
        row.revisionNumber ?? 0,
        neutralizeSpreadsheetCell(row.leadNumber),
        neutralizeSpreadsheetCell(row.jobTitle),
        neutralizeSpreadsheetCell(row.customerName ?? ''),
        neutralizeSpreadsheetCell(row.sectorName ?? ''),
        neutralizeSpreadsheetCell((row.quotationStatusBucket ?? 'not_prepared').replace(/_/g, ' ')),
        neutralizeSpreadsheetCell(row.opportunityCommercialState.replace(/_/g, ' ')),
        row.approvedBoqRevisionNumber ? `R${row.approvedBoqRevisionNumber}` : 'Pending BOQ',
        row.lineCount ?? 0,
        row.zeroRateCount ?? 0,
        row.missingOfferingCount ?? 0,
        neutralizeSpreadsheetCell(row.currency ?? 'INR'),
        row.grandTotal ? Number(row.grandTotal) : 0,
        neutralizeSpreadsheetCell(row.validUntil ?? ''),
        neutralizeSpreadsheetCell((row.updatedAt ?? row.jobUpdatedAt ?? '').slice(0, 10)),
      ]);
      const last = sheet.lastRow;
      if (last) {
        last.getCell(14).numFmt = '#,##,##0.00';
      }
    }

    sheet.columns.forEach((col, idx) => {
      if (idx === 3 || idx === 4) col.width = 30;
      else if (idx === 0 || idx === 2 || idx === 5) col.width = 18;
      else col.width = 15;
    });

    const raw = await workbook.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(raw as ArrayBuffer),
      filename: 'Quotation-Status-Pipeline.xlsx',
    };
  }

  private async buildOfferingOptionsForLines(
    repository: ReturnType<typeof createQuotationRepository>,
    companyId: string,
    boqLineIds: string[],
    currency: string,
  ): Promise<UnifiedOfferingOption[]> {
    const todayDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const [masterOptions, costOptions] = await Promise.all([
      typeof repository.listMasterOfferingOptionsForBoqLines === 'function'
        ? repository.listMasterOfferingOptionsForBoqLines(companyId, boqLineIds, currency, todayDate)
        : Promise.resolve([]),
      typeof repository.listCostOptionsForBoqLines === 'function'
        ? repository.listCostOptionsForBoqLines(companyId, boqLineIds)
        : Promise.resolve([]),
    ]);
    return mergeOfferingOptions(masterOptions, costOptions);
  }

  private async hasEligibleReviewerForRevision(
    repository: ReturnType<typeof createQuotationRepository>,
    companyId: string,
    revisionId: string,
  ) {
    if (typeof repository.listPermittedApproverUserIds !== 'function') return true;
    const [approvers, contributors] = await Promise.all([
      repository.listPermittedApproverUserIds(companyId),
      typeof repository.listContributorIds === 'function'
        ? repository.listContributorIds(companyId, revisionId)
        : Promise.resolve([]),
    ]);
    const contributorSet = new Set(contributors.map((c) => c.userId));
    return approvers.some((a) => a.isSystemAdmin || !contributorSet.has(a.userId));
  }

  private async getCompanyBrandingSnapshotSource(companyId: string) {
    if (typeof (this.database as { select?: unknown })?.select !== 'function') {
      return {
        settings: resolveCompanyQuotationSettings(),
        fullLetterheadStorageName: null as string | null,
        fullFooterStorageName: null as string | null,
        brochureStorageName: null as string | null,
        logoStorageName: null as string | null,
        signatureStorageName: null as string | null,
        stampStorageName: null as string | null,
        senderName: activeCompanyProfile.defaults.defaultTradeName,
        senderTagline: null as string | null,
        senderAddress: null as string | null,
        senderContact: null as string | null,
        senderGstin: null as string | null,
        brandingVersion: 1,
      };
    }
    try {
      const row = await this.database
        .select()
        .from(companyCommercialSettings)
        .where(eq(companyCommercialSettings.companyId, companyId))
        .limit(1)
        .then((rows) => rows[0]);
      const settings = resolveCompanyQuotationSettings(
        {
          ...(row?.quotationSettingsJsonb && typeof row.quotationSettingsJsonb === 'object'
            ? row.quotationSettingsJsonb
            : {}),
          ...(row?.defaultMarkupBasis ? { defaultMarkupBasis: row.defaultMarkupBasis } : {}),
        },
        {
          hasFullLetterhead: Boolean(row?.fullLetterheadStorageName),
          hasBrochure: Boolean(row?.brochureStorageName),
        },
      );
      const senderContact = [row?.contactPhone, row?.contactEmail].filter(Boolean).join(' | ') || null;
      return {
        settings,
        fullLetterheadStorageName: row?.fullLetterheadStorageName ?? null,
        fullFooterStorageName: row?.fullFooterStorageName ?? null,
        brochureStorageName: row?.brochureStorageName ?? null,
        logoStorageName: row?.logoStorageName ?? null,
        signatureStorageName: row?.signatureStorageName ?? null,
        stampStorageName: row?.stampStorageName ?? null,
        senderName: row?.tradeName || row?.legalName || activeCompanyProfile.defaults.defaultTradeName,
        senderTagline: row?.tagline ?? null,
        senderAddress: row?.addressLine ?? null,
        senderContact,
        senderGstin: row?.gstin ?? null,
        brandingVersion: row?.rowVersion ?? 1,
      };
    } catch {
      return {
        settings: resolveCompanyQuotationSettings(),
        fullLetterheadStorageName: null as string | null,
        fullFooterStorageName: null as string | null,
        brochureStorageName: null as string | null,
        logoStorageName: null as string | null,
        signatureStorageName: null as string | null,
        stampStorageName: null as string | null,
        senderName: activeCompanyProfile.defaults.defaultTradeName,
        senderTagline: null as string | null,
        senderAddress: null as string | null,
        senderContact: null as string | null,
        senderGstin: null as string | null,
        brandingVersion: 1,
      };
    }
  }

  private async getCompanyQuotationSettings(companyId: string): Promise<CompanyQuotationSettings> {
    const source = await this.getCompanyBrandingSnapshotSource(companyId);
    return source.settings;
  }

  async getWorkspace(principal: AuthenticatedPrincipal, jobId: string) {
    const job = await this.job(principal, jobId);
    const repository = createQuotationRepository(this.database);
    const quotation = await repository.findQuotation(principal.companyId, jobId);
    const canViewPaymentPlan = hasPermission(principal, 'engineering.payment_plan.read');
    const canViewCosts = hasPermission(principal, 'engineering.estimate.read') || hasPermission(principal, 'engineering.quotation.write');
    const [context, revisions, eligibleBoqs, hasApprovedCad, brandingSource] = await Promise.all([
      repository.findContext(principal.companyId, jobId),
      quotation ? repository.listRevisions(principal.companyId, quotation.id) : Promise.resolve([]),
      repository.listApprovedBoqs(principal.companyId, jobId),
      typeof repository.hasCustomerApprovedDesignRevision === 'function'
        ? repository.hasCustomerApprovedDesignRevision(principal.companyId, jobId)
        : Promise.resolve(false),
      this.getCompanyBrandingSnapshotSource(principal.companyId),
    ]);
    const companySettings = brandingSource.settings;
    const projectStarted =
      context && typeof repository.hasStartedProjectForOpportunity === 'function'
        ? await repository.hasStartedProjectForOpportunity(principal.companyId, context.opportunityId)
        : false;
    const hasActiveSite = Boolean(context?.siteId);

    return {
      job,
      context,
      quotation: quotation ? { id: quotation.id, quotationNumber: quotation.quotationNumber, createdAt: quotation.createdAt } : null,
      eligibleBoqs,
      revisions: await Promise.all(revisions.map(async (revision) => {
        const lines = await repository.listLines(principal.companyId, revision.id);
        const [offeringOptions, lineMeta, review, document, decision, isContributor, hasEligibleReviewer] = await Promise.all([
          this.buildOfferingOptionsForLines(
            repository,
            principal.companyId,
            lines.map((line) => line.boqLineId),
            revision.currency,
          ),
          typeof repository.listLinePresentationMeta === 'function'
            ? repository.listLinePresentationMeta(principal.companyId, revision.id)
            : Promise.resolve([]),
          repository.findReview(principal.companyId, revision.id).then((r) => r ?? null),
          repository.findIssueDocument(principal.companyId, revision.id).then((d) => d ?? null),
          repository.findCustomerDecision(principal.companyId, revision.id).then((c) => c ?? null),
          repository.hasContributor(principal.companyId, revision.id, principal.userId),
          this.hasEligibleReviewerForRevision(repository, principal.companyId, revision.id),
        ]);
        const unresolvedDraftItemsCount = lineMeta.filter(
          (m) => (m as LinePresentationMeta).catalogScope === 'draft_custom',
        ).length;
        const nextStepReadiness = computeQuotationReadiness({
          revision,
          lines,
          hasEligibleReviewer,
          hasApprovedCad,
          hasActiveSite,
          projectStarted,
          unresolvedDraftItemsCount,
        });
        return revisionDto(revision, {
          lines,
          lineMeta,
          offeringOptions,
          nextStepReadiness,
          review,
          document,
          decision,
          canViewPaymentPlan,
          canViewCosts,
          isContributor,
        });
      })),
      capabilities: {
        canWrite: hasPermission(principal, 'engineering.quotation.write'),
        canApprove: hasPermission(principal, 'engineering.quotation.approve'),
        canOverrideApprovals: isAdministrator(principal),
        canIssue: hasPermission(principal, 'engineering.quotation.issue'),
        canRecordDecision: hasPermission(principal, 'engineering.quotation.customer_decision'),
        canViewPaymentPlan,
        canWritePaymentPlan: hasPermission(principal, 'engineering.payment_plan.write'),
      },
      documentMode: 'demo' as const,
      defaults: quotationDefaults,
      quotationPolicy: {
        allowedParentPricingModes: companySettings.allowedParentPricingModes,
        defaultParentPricingMode: companySettings.defaultParentPricingMode,
        defaultMarkupBasis: companySettings.defaultMarkupBasis ?? 'supply_and_labour',
      },
      documentBranding: {
        defaultPdfTemplate: companySettings.defaultPdfTemplate,
        sectionBandColor: companySettings.sectionBandColor,
        subSectionBandColor: companySettings.subSectionBandColor,
        totalRowColor: companySettings.totalRowColor,
        headerMode: companySettings.headerMode,
        showFooterBanner: companySettings.showFooterBanner !== false,
        showSummaryCover: companySettings.showSummaryCover ?? (companySettings.defaultPdfTemplate === 'professional'),
        showBrochurePage: Boolean(companySettings.showBrochurePage && brandingSource.brochureStorageName),
        brochurePlacement: companySettings.brochurePlacement ?? 'front_cover',
        repeatLetterheadMode: companySettings.repeatLetterheadMode ?? 'every_page',
        repeatMetaBoxMode: companySettings.repeatMetaBoxMode ?? 'first_page_only',
        termsPlacement: companySettings.termsPlacement ?? 'after_summary',
        titles: companySettings.titles,
        labels: companySettings.labels,
        pdfColumns: companySettings.pdfColumns,
        hasFullLetterhead: Boolean(brandingSource.fullLetterheadStorageName),
        hasFullFooter: Boolean(brandingSource.fullFooterStorageName),
        hasBrochurePage: Boolean(brandingSource.brochureStorageName),
        hasLogo: Boolean(brandingSource.logoStorageName),
        hasSignature: Boolean(brandingSource.signatureStorageName),
        hasStamp: Boolean(brandingSource.stampStorageName),
        brandingVersion: brandingSource.brandingVersion,
        senderName: brandingSource.senderName,
        senderTagline: brandingSource.senderTagline,
        senderAddress: brandingSource.senderAddress,
        senderContact: brandingSource.senderContact,
        senderGstin: brandingSource.senderGstin,
      },
    };
  }

  async resolveJobIdForRevision(
    principal: AuthenticatedPrincipal,
    revisionId: string,
    permission = 'engineering.quotation.read',
  ) {
    this.assertPermission(principal, permission);
    const found = await createQuotationRepository(this.database).findRevisionById(principal.companyId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    await this.job(principal, found.quotation.designJobId, permission);
    return found.quotation.designJobId;
  }

  async getRevisionDetail(principal: AuthenticatedPrincipal, revisionId: string) {
    this.assertPermission(principal, 'engineering.quotation.read');
    const repository = createQuotationRepository(this.database);
    const found = await repository.findRevisionById(principal.companyId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    const jobId = found.quotation.designJobId;
    await this.job(principal, jobId);
    const canViewPaymentPlan = hasPermission(principal, 'engineering.payment_plan.read');
    const canViewCosts = hasPermission(principal, 'engineering.estimate.read') || hasPermission(principal, 'engineering.quotation.write');
    const [context, lines, lineMeta, hasApprovedCad, review, document, decision, isContributor, hasEligibleReviewer] = await Promise.all([
      repository.findContext(principal.companyId, jobId),
      repository.listLines(principal.companyId, revisionId),
      typeof repository.listLinePresentationMeta === 'function'
        ? repository.listLinePresentationMeta(principal.companyId, revisionId)
        : Promise.resolve([]),
      repository.hasCustomerApprovedDesignRevision(principal.companyId, jobId),
      repository.findReview(principal.companyId, revisionId).then((r) => r ?? null),
      repository.findIssueDocument(principal.companyId, revisionId).then((d) => d ?? null),
      repository.findCustomerDecision(principal.companyId, revisionId).then((c) => c ?? null),
      repository.hasContributor(principal.companyId, revisionId, principal.userId),
      this.hasEligibleReviewerForRevision(repository, principal.companyId, revisionId),
    ]);
    const projectStarted = context
      ? await repository.hasStartedProjectForOpportunity(principal.companyId, context.opportunityId)
      : false;
    const offeringOptions = await this.buildOfferingOptionsForLines(
      repository,
      principal.companyId,
      lines.map((line) => line.boqLineId),
      found.revision.currency,
    );
    const nextStepReadiness = computeQuotationReadiness({
      revision: found.revision,
      lines,
      hasEligibleReviewer,
      hasApprovedCad,
      hasActiveSite: Boolean(context?.siteId),
      projectStarted,
    });
    return {
      quotation: {
        id: found.quotation.id,
        quotationNumber: found.quotation.quotationNumber,
        designJobId: found.quotation.designJobId,
      },
      context,
      revision: revisionDto(found.revision, {
        lines,
        lineMeta,
        offeringOptions,
        nextStepReadiness,
        review,
        document,
        decision,
        canViewPaymentPlan,
        canViewCosts,
        isContributor,
      }),
    };
  }

  async createRevision(principal: AuthenticatedPrincipal, jobId: string, input: { boqRevisionId: string; sourceRevisionId?: string; title: string; exclusions: string; deliveryTerms: string; paymentTerms: string }, requestId: string) {
    await this.job(principal, jobId, 'engineering.quotation.write');
    const repository = createQuotationRepository(this.database);
    const [context, boq, existingQuotation] = await Promise.all([
      repository.findContext(principal.companyId, jobId),
      repository.findApprovedBoq(principal.companyId, jobId, input.boqRevisionId),
      repository.findQuotation(principal.companyId, jobId),
    ]);
    if (!context) throw new NotFoundError('Design job context not found.');
    if (!boq) throw validationError('Choose an approved BOQ revision from this design job.');
    const boqScope = await repository.listBoqLines(principal.companyId, boq.id);
    if (boqScope.length === 0) throw validationError('The approved BOQ has no technical scope lines.');

    const existingRevisions = existingQuotation ? await repository.listRevisions(principal.companyId, existingQuotation.id) : [];
    if (existingRevisions.some((revision) => revision.status === 'draft')) throw new ConflictError('This quotation already has a draft revision.');
    if (existingRevisions.length > 0 && !['returned', 'issued', 'declined'].includes(existingRevisions[0]!.status)) {
      throw new ConflictError('Create a revision only after return, issue for negotiation, or customer decline.');
    }
    const source = input.sourceRevisionId ? await repository.findRevision(principal.companyId, jobId, input.sourceRevisionId) : undefined;
    if (input.sourceRevisionId && (!source || !['returned', 'issued', 'declined'].includes(source.revision.status))) {
      throw validationError('Only a returned, issued, or declined quotation can be copied.');
    }

    const todayDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const boqLineIds = boqScope.map((line) => line.id);
    const [masterOfferings, legacyCostOptions, companySettings] = await Promise.all([
      repository.listMasterOfferingOptionsForBoqLines(principal.companyId, boqLineIds, boq.estimateCurrency, todayDate),
      repository.listCostOptionsForBoqLines(principal.companyId, boqLineIds),
      this.getCompanyQuotationSettings(principal.companyId),
    ]);
    const offeringOptions = mergeOfferingOptions(masterOfferings, legacyCostOptions);

    const snapshotMarkupBasis: MarkupBasis =
      source?.revision.markupBasis === 'supply_only'
        ? 'supply_only'
        : source?.revision.markupBasis === 'supply_and_labour'
          ? 'supply_and_labour'
          : (companySettings.defaultMarkupBasis ?? 'supply_and_labour');

    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const now = new Date();
      const quotation = existingQuotation ?? await tx.createQuotation({
        companyId: principal.companyId, designJobId: jobId, opportunityId: context.opportunityId,
        quotationNumber: await tx.allocateQuotationNumber(principal.companyId, now), createdByUserId: principal.userId,
      });
      const revision = await tx.createRevision({
        companyId: principal.companyId, quotationId: quotation.id, boqRevisionId: boq.id,
        revisionNumber: await tx.nextRevisionNumber(principal.companyId, quotation.id), title: input.title,
        customerNameSnapshot: context.customerName, exclusions: input.exclusions,
        deliveryTerms: input.deliveryTerms, paymentTerms: input.paymentTerms, createdByUserId: principal.userId,
        calculationVersion: 'quotation-master-defaults-v1',
        roundingVersion: boq.roundingVersion,
        validityDays: source?.revision.validityDays ?? quotationDefaults.validityDays,
        currency: boq.estimateCurrency,
        sectionOrderJsonb: source?.revision.sectionOrderJsonb ?? boq.sectionOrderJsonb ?? null,
        hideMiscellaneous: Boolean(source?.revision.hideMiscellaneous),
        markupBasis: snapshotMarkupBasis,
        documentDetails: source?.revision.documentDetails ?? { senderName: context.companyName, documentDate: todayDate },
      });
      const sourceLines = source ? await tx.listLines(principal.companyId, source.revision.id) : [];
      const sourceByBoqLine = new Map(sourceLines.map((line) => [line.boqLineId, line]));
      const boqLineToQuotationLineId = new Map<string, string>();
      const parentModeByQuotationLineId = new Map<string, 'rollup_children' | 'lump_sum_parent'>();

      const buildLinePayload = (
        line: typeof boqScope[number],
        index: number,
        parentQuotationLineId: string | null,
        visibility: 'customer' | 'internal_bundled',
        forceZeroPricing: boolean,
      ) => {
        const copied = sourceByBoqLine.get(line.id);
        const options = offeringOptions.filter((option) => option.boqLineId === line.id);
        const selected = copied?.offeringId
          ? (options.find((option) => option.id === copied.offeringId) ?? options.find((o) => o.isPreferred) ?? options[0])
          : (options.find((o) => o.isPreferred) ?? options[0]);

        const defaultSupply = new Decimal(selected?.supplyRate ?? '0').toFixed(4);
        const defaultLabour = new Decimal(selected?.labourRate ?? '0').toFixed(4);
        const defaultMisc = new Decimal(selected?.miscellaneousRate ?? '0').toFixed(4);
        const useCopiedRates = Boolean(copied && copied.offeringId === selected?.id);
        const rawSupplyRate = useCopiedRates ? new Decimal(copied!.supplyRate).toFixed(4) : defaultSupply;
        const rawLabourRate = useCopiedRates ? new Decimal(copied!.labourRate).toFixed(4) : defaultLabour;
        const rawMiscRate = (revision.hideMiscellaneous || forceZeroPricing)
          ? '0.0000'
          : useCopiedRates
            ? new Decimal(copied!.miscellaneousRate).toFixed(4)
            : defaultMisc;
        const rawMarkupPercent = useCopiedRates
          ? new Decimal(copied!.markupPercent).toFixed(4)
          : new Decimal(selected?.markupPercent ?? '0').toFixed(4);

        const supplyRate = forceZeroPricing ? '0.0000' : rawSupplyRate;
        const labourRate = forceZeroPricing ? '0.0000' : rawLabourRate;
        const miscellaneousRate = forceZeroPricing ? '0.0000' : rawMiscRate;
        const markupPercent = forceZeroPricing ? '0.0000' : rawMarkupPercent;

        const isRateOverridden = forceZeroPricing
          ? false
          : (
              !new Decimal(supplyRate).eq(defaultSupply) ||
              !new Decimal(labourRate).eq(defaultLabour) ||
              (!revision.hideMiscellaneous && !new Decimal(miscellaneousRate).eq(defaultMisc))
            );

        const calc = forceZeroPricing
          ? { markupAmount: '0.0000', quotedUnitRate: '0.0000', lineAmount: '0.00' }
          : calculateQuotedLine({
              quantity: line.quantity,
              supplyRate,
              labourRate,
              miscellaneousRate,
              markupPercent,
              markupBasis: snapshotMarkupBasis,
            });
        const unitRate = new Decimal(calc.quotedUnitRate).toFixed(2);
        const copiedMode = copied?.bundlePricingMode as
          | 'rollup_children'
          | 'lump_sum_parent'
          | undefined;
        const bundlePricingMode: 'rollup_children' | 'lump_sum_parent' =
          visibility === 'customer'
            ? copiedMode && companySettings.allowedParentPricingModes.includes(copiedMode)
              ? copiedMode
              : companySettings.defaultParentPricingMode
            : 'rollup_children';

        return {
          companyId: principal.companyId,
          quotationRevisionId: revision.id,
          boqLineId: line.id,
          parentLineId: parentQuotationLineId,
          lineVisibility: visibility,
          bundlePricingMode,
          lineNumber: index + 1,
          sortOrder: line.sortOrder ?? index + 1,
          sectionSnapshot: line.section,
          itemCodeSnapshot: line.itemCodeSnapshot,
          itemNameSnapshot: line.itemNameSnapshot,
          specificationSnapshot: line.specificationSnapshot,
          offeringId: selected?.id ?? null,
          boqCostOptionId: selected?.costOptionId ?? null,
          brandId: selected?.brandId ?? null,
          brandNameSnapshot: selected?.brandName ?? null,
          manufacturerModelSnapshot: selected?.manufacturerModel ?? null,
          manufacturerSkuSnapshot: selected?.manufacturerSku ?? null,
          defaultRateVersionId: selected?.rateVersionId ?? null,
          defaultSupplyRate: defaultSupply,
          defaultLabourRate: defaultLabour,
          defaultMiscRate: defaultMisc,
          isRateOverridden,
          unitSymbolSnapshot: line.unitSymbolSnapshot,
          quantity: line.quantity,
          unitRate,
          supplyRate,
          labourRate,
          miscellaneousRate,
          markupPercent,
          markupAmount: calc.markupAmount,
          quotedUnitRate: calc.quotedUnitRate,
          discountAmount: '0',
          lineSubtotal: calc.lineAmount,
          lineTotal: calc.lineAmount,
          isRateOnly: Boolean((line as { isRateOnly?: boolean }).isRateOnly),
          notes: copied?.notes ?? null,
        };
      };

      // Pass 1: Customer (parent) lines
      for (const [index, line] of boqScope.entries()) {
        if ((line.lineVisibility ?? 'customer') !== 'customer') continue;
        const payload = buildLinePayload(line, index, null, 'customer', false);
        const createdLine = await tx.createLine(payload);
        boqLineToQuotationLineId.set(line.id, createdLine.id);
        parentModeByQuotationLineId.set(createdLine.id, payload.bundlePricingMode);
      }

      // Pass 2: Internal bundled (child) lines
      for (const [index, line] of boqScope.entries()) {
        if (line.lineVisibility !== 'internal_bundled') continue;
        const parentQuotationLineId = line.parentLineId ? boqLineToQuotationLineId.get(line.parentLineId) ?? null : null;
        const visibility: 'customer' | 'internal_bundled' = parentQuotationLineId ? 'internal_bundled' : 'customer';
        const forceZeroPricing = Boolean(
          parentQuotationLineId && parentModeByQuotationLineId.get(parentQuotationLineId) === 'lump_sum_parent',
        );
        const payload = buildLinePayload(line, index, parentQuotationLineId, visibility, forceZeroPricing);
        await tx.createLine(payload);
      }
      const copiedLines = await tx.listLines(principal.companyId, revision.id);
      const initialized = await tx.updateDraft(principal.companyId, revision.id, revision.rowVersion, totals(copiedLines, '0', '0', '0'));
      if (!initialized) throw new ConflictError('The quotation changed during creation.');
      await tx.addContributor(principal.companyId, revision.id, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.quotation_revision_created', targetType: 'quotation_revision', targetId: revision.id, requestId, metadata: { designJobId: jobId, quotationNumber: quotation.quotationNumber, revisionNumber: revision.revisionNumber, boqRevisionId: boq.id, copiedFrom: source?.revision.id } });
      return { quotation, revision: initialized };
    });
  }

  private async draft(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, permission = 'engineering.quotation.write') {
    await this.job(principal, jobId, permission);
    const found = await createQuotationRepository(this.database).findRevision(principal.companyId, jobId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    if (found.revision.status !== 'draft') throw new ConflictError('Submitted quotation revisions are immutable. Create a new revision for changes.');
    return found;
  }

  async updateHeader(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, input: HeaderInput, requestId: string) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const currentLines = await repository.listLines(principal.companyId, revisionId);
    const currentBasis: MarkupBasis = found.revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour';
    const nextBasis: MarkupBasis = input.markupBasis ?? currentBasis;
    const basisChanged = nextBasis !== currentBasis;
    const lumpSumParentIds = new Set(
      currentLines
        .filter((l) => l.lineVisibility === 'customer' && l.bundlePricingMode === 'lump_sum_parent')
        .map((l) => l.id),
    );
    const basisLineUpdates = basisChanged
      ? currentLines
          .filter((l) => !(l.lineVisibility === 'internal_bundled' && l.parentLineId && lumpSumParentIds.has(l.parentLineId)))
          .map((line) => {
            const calc = calculateQuotedLine({
              quantity: line.quantity,
              supplyRate: line.supplyRate,
              labourRate: line.labourRate,
              miscellaneousRate: found.revision.hideMiscellaneous ? '0.0000' : line.miscellaneousRate,
              markupPercent: line.markupPercent,
              markupBasis: nextBasis,
            });
            return {
              lineId: line.id,
              expectedLineVersion: line.rowVersion,
              values: {
                unitRate: new Decimal(calc.quotedUnitRate).toFixed(2),
                markupAmount: calc.markupAmount,
                quotedUnitRate: calc.quotedUnitRate,
                lineSubtotal: calc.lineAmount,
                lineTotal: calc.lineAmount,
              },
            };
          })
      : [];
    const patchMap = new Map(basisLineUpdates.map((u) => [u.lineId, u.values]));
    const prospective = currentLines.map((entry) => {
      const patched = patchMap.get(entry.id);
      return patched ? { ...entry, lineSubtotal: patched.lineSubtotal, discountAmount: entry.discountAmount } : entry;
    });
    const calculated = totals(prospective, input.additionalDiscount, input.taxAmount, input.roundingAdjustment);
    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updated = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, {
        title: input.title, validityDays: input.validityDays, exclusions: input.exclusions,
        deliveryTerms: input.deliveryTerms, paymentTerms: input.paymentTerms, taxLabel: input.taxLabel,
        ...(input.sectionOrder !== undefined ? { sectionOrderJsonb: normalizeQuotationSectionOrder(input.sectionOrder) ?? null } : {}),
        ...(input.hideMiscellaneous !== undefined ? { hideMiscellaneous: input.hideMiscellaneous } : {}),
        ...(input.markupBasis !== undefined ? { markupBasis: input.markupBasis } : {}),
        ...calculated,
      });
      if (!updated) throw new ConflictError('The quotation changed. Refresh and try again.');
      for (const patch of basisLineUpdates) {
        const updatedLine = await tx.updateLine(principal.companyId, revisionId, patch.lineId, patch.expectedLineVersion, patch.values);
        if (!updatedLine) throw new ConflictError('A quotation line changed concurrently. Refresh and try again.');
      }
      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.quotation_header_updated', targetType: 'quotation_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId, grandTotal: calculated.grandTotal, markupBasis: nextBasis, previousVersion: found.revision.rowVersion } });
      return redactRevisionHeader(updated, hasPermission(principal, 'engineering.payment_plan.read'));
    });
  }

  async updateSectionOrder(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: { expectedVersion: number; sectionOrder: string[] | null },
    requestId: string,
  ) {
    const found = await this.draft(principal, jobId, revisionId);
    const normalized = normalizeQuotationSectionOrder(input.sectionOrder) ?? null;
    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updated = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, {
        sectionOrderJsonb: normalized,
      });
      if (!updated) throw new ConflictError('The quotation changed. Refresh and try again.');
      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.quotation_section_order_updated',
        targetType: 'quotation_revision',
        targetId: revisionId,
        requestId,
        metadata: { designJobId: jobId, sectionOrder: normalized, previousVersion: found.revision.rowVersion },
      });
      return redactRevisionHeader(updated, hasPermission(principal, 'engineering.payment_plan.read'));
    });
  }

  async updateMiscVisibility(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: { expectedVersion: number; hideMiscellaneous: boolean },
    requestId: string,
  ) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const currentLines = await repository.listLines(principal.companyId, revisionId);

    const lineUpdates: Array<{
      lineId: string;
      expectedLineVersion: number;
      values: {
        isRateOverridden: boolean;
        unitRate: string;
        miscellaneousRate: string;
        markupAmount: string;
        quotedUnitRate: string;
        lineSubtotal: string;
        lineTotal: string;
      };
    }> = [];

    const revisionMarkupBasis: MarkupBasis =
      found.revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour';
    if (input.hideMiscellaneous) {
      for (const line of currentLines) {
        if (new Decimal(line.miscellaneousRate).eq(0)) continue;
        const calc = calculateQuotedLine({
          quantity: line.quantity,
          supplyRate: line.supplyRate,
          labourRate: line.labourRate,
          miscellaneousRate: '0.0000',
          markupPercent: line.markupPercent,
          markupBasis: revisionMarkupBasis,
        });
        const isRateOverridden =
          !new Decimal(line.supplyRate).eq(line.defaultSupplyRate ?? line.supplyRate) ||
          !new Decimal(line.labourRate).eq(line.defaultLabourRate ?? line.labourRate);
        lineUpdates.push({
          lineId: line.id,
          expectedLineVersion: line.rowVersion,
          values: {
            isRateOverridden,
            unitRate: new Decimal(calc.quotedUnitRate).toFixed(2),
            miscellaneousRate: '0.0000',
            markupAmount: calc.markupAmount,
            quotedUnitRate: calc.quotedUnitRate,
            lineSubtotal: calc.lineAmount,
            lineTotal: calc.lineAmount,
          },
        });
      }
    }

    const patchMap = new Map(lineUpdates.map((u) => [u.lineId, u.values]));
    const prospective = currentLines.map((entry) => {
      const patched = patchMap.get(entry.id);
      return patched ? { ...entry, lineSubtotal: patched.lineSubtotal, discountAmount: entry.discountAmount } : entry;
    });
    const calculated = totals(
      prospective,
      found.revision.additionalDiscount,
      found.revision.taxAmount,
      found.revision.roundingAdjustment,
    );

    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updatedRevision = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, {
        hideMiscellaneous: input.hideMiscellaneous,
        ...(input.hideMiscellaneous ? calculated : {}),
      });
      if (!updatedRevision) throw new ConflictError('The quotation changed. Refresh and try again.');

      for (const patch of lineUpdates) {
        const updatedLine = await tx.updateLine(
          principal.companyId,
          revisionId,
          patch.lineId,
          patch.expectedLineVersion,
          patch.values,
        );
        if (!updatedLine) throw new ConflictError('A quotation line changed concurrently. Refresh and try again.');
      }

      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.quotation_misc_visibility_updated',
        targetType: 'quotation_revision',
        targetId: revisionId,
        requestId,
        metadata: {
          designJobId: jobId,
          hideMiscellaneous: input.hideMiscellaneous,
          zeroedLineCount: lineUpdates.length,
          grandTotal: updatedRevision.grandTotal,
        },
      });
      return redactRevisionHeader(updatedRevision, hasPermission(principal, 'engineering.payment_plan.read'));
    });
  }

  async updateMarkupBasis(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: { expectedVersion: number; markupBasis: MarkupBasis },
    requestId: string,
  ) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const currentLines = await repository.listLines(principal.companyId, revisionId);
    const lumpSumParentIds = new Set(
      currentLines
        .filter((l) => l.lineVisibility === 'customer' && l.bundlePricingMode === 'lump_sum_parent')
        .map((l) => l.id),
    );

    const lineUpdates = currentLines
      .filter((line) => !(line.lineVisibility === 'internal_bundled' && line.parentLineId && lumpSumParentIds.has(line.parentLineId)))
      .map((line) => {
        const calc = calculateQuotedLine({
          quantity: line.quantity,
          supplyRate: line.supplyRate,
          labourRate: line.labourRate,
          miscellaneousRate: found.revision.hideMiscellaneous ? '0.0000' : line.miscellaneousRate,
          markupPercent: line.markupPercent,
          markupBasis: input.markupBasis,
        });
        return {
          lineId: line.id,
          expectedLineVersion: line.rowVersion,
          values: {
            unitRate: new Decimal(calc.quotedUnitRate).toFixed(2),
            markupAmount: calc.markupAmount,
            quotedUnitRate: calc.quotedUnitRate,
            lineSubtotal: calc.lineAmount,
            lineTotal: calc.lineAmount,
          },
        };
      });

    const patchMap = new Map(lineUpdates.map((u) => [u.lineId, u.values]));
    const prospective = currentLines.map((entry) => {
      const patched = patchMap.get(entry.id);
      return patched ? { ...entry, lineSubtotal: patched.lineSubtotal, discountAmount: entry.discountAmount } : entry;
    });
    const calculated = totals(
      prospective,
      found.revision.additionalDiscount,
      found.revision.taxAmount,
      found.revision.roundingAdjustment,
    );

    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updatedRevision = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, {
        markupBasis: input.markupBasis,
        ...calculated,
      });
      if (!updatedRevision) throw new ConflictError('The quotation changed. Refresh and try again.');

      for (const patch of lineUpdates) {
        const updatedLine = await tx.updateLine(
          principal.companyId,
          revisionId,
          patch.lineId,
          patch.expectedLineVersion,
          patch.values,
        );
        if (!updatedLine) throw new ConflictError('A quotation line changed concurrently. Refresh and try again.');
      }

      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.quotation_markup_basis_updated',
        targetType: 'quotation_revision',
        targetId: revisionId,
        requestId,
        metadata: {
          designJobId: jobId,
          markupBasis: input.markupBasis,
          recalculatedLines: lineUpdates.length,
          grandTotal: updatedRevision.grandTotal,
        },
      });
      const lines = await tx.listLines(principal.companyId, revisionId);
      return {
        revision: redactRevisionHeader(updatedRevision, hasPermission(principal, 'engineering.payment_plan.read')),
        lines,
      };
    });
  }

  private resolveLinePricing(
    line: QuotationLineRow,
    offeringOptions: UnifiedOfferingOption[],
    input: {
      offeringId?: string;
      bundlePricingMode?: 'rollup_children' | 'lump_sum_parent';
      supplyRate?: string;
      labourRate?: string;
      miscellaneousRate?: string;
      markupPercent?: string;
      notes?: string | null;
    },
    options: { lockZeroForBundled?: boolean; restoreFromDefaultsIfZeroed?: boolean; hideMiscellaneous?: boolean; markupBasis?: MarkupBasis } = {},
  ) {
    if (input.bundlePricingMode && line.lineVisibility === 'internal_bundled') {
      throw validationError('Bundle pricing mode can only be set on parent customer lines.');
    }

    let selected: UnifiedOfferingOption | undefined;
    if (input.offeringId) {
      selected = offeringOptions.find((option) => option.id === input.offeringId && option.boqLineId === line.boqLineId);
      if (!selected) {
        throw validationError('Choose an active brand/model offering for this BOQ item.');
      }
    }

    const switchingOffering = Boolean(selected && selected.id !== line.offeringId);
    const defaultRateVersionId = switchingOffering
      ? selected!.rateVersionId
      : (line.defaultRateVersionId ?? selected?.rateVersionId ?? null);
    const defaultSupplyRate = switchingOffering
      ? new Decimal(selected!.supplyRate).toFixed(4)
      : new Decimal(line.defaultSupplyRate ?? line.supplyRate).toFixed(4);
    const defaultLabourRate = switchingOffering
      ? new Decimal(selected!.labourRate).toFixed(4)
      : new Decimal(line.defaultLabourRate ?? line.labourRate).toFixed(4);
    const defaultMiscRate = switchingOffering
      ? new Decimal(selected!.miscellaneousRate).toFixed(4)
      : new Decimal(line.defaultMiscRate ?? line.miscellaneousRate).toFixed(4);

    const bundlePricingMode =
      line.lineVisibility === 'customer'
        ? (input.bundlePricingMode ?? (line.bundlePricingMode as 'rollup_children' | 'lump_sum_parent') ?? 'rollup_children')
        : 'rollup_children';

    const resolvedNotes = input.notes === undefined ? line.notes : (input.notes || null);

    if (options.lockZeroForBundled) {
      return {
        offeringId: selected ? selected.id : line.offeringId,
        boqCostOptionId: selected ? (selected.costOptionId ?? line.boqCostOptionId) : line.boqCostOptionId,
        brandId: selected ? selected.brandId : line.brandId,
        brandNameSnapshot: selected ? selected.brandName : line.brandNameSnapshot,
        manufacturerModelSnapshot: selected ? selected.manufacturerModel : line.manufacturerModelSnapshot,
        manufacturerSkuSnapshot: selected ? selected.manufacturerSku : line.manufacturerSkuSnapshot,
        defaultRateVersionId,
        defaultSupplyRate,
        defaultLabourRate,
        defaultMiscRate,
        bundlePricingMode,
        isRateOverridden: false,
        unitRate: '0.00',
        supplyRate: '0.0000',
        labourRate: '0.0000',
        miscellaneousRate: '0.0000',
        markupPercent: '0.0000',
        markupAmount: '0.0000',
        quotedUnitRate: '0.0000',
        discountAmount: '0.00',
        lineSubtotal: '0.00',
        lineTotal: '0.00',
        notes: resolvedNotes,
      };
    }

    const wasLockedZero =
      options.restoreFromDefaultsIfZeroed &&
      new Decimal(line.supplyRate).eq(0) &&
      new Decimal(line.labourRate).eq(0) &&
      new Decimal(line.miscellaneousRate).eq(0) &&
      new Decimal(line.quotedUnitRate).eq(0);

    const supplyRate = input.supplyRate ?? (switchingOffering ? selected!.supplyRate : wasLockedZero ? defaultSupplyRate : line.supplyRate);
    const labourRate = input.labourRate ?? (switchingOffering ? selected!.labourRate : wasLockedZero ? defaultLabourRate : line.labourRate);
    const miscellaneousRate = options.hideMiscellaneous
      ? '0.0000'
      : (input.miscellaneousRate ?? (switchingOffering ? selected!.miscellaneousRate : wasLockedZero ? defaultMiscRate : line.miscellaneousRate));
    const markupPercent =
      input.markupPercent ??
      (switchingOffering ? (selected!.markupPercent ?? line.markupPercent) : line.markupPercent);

    const isRateOverridden =
      !new Decimal(supplyRate).eq(defaultSupplyRate) ||
      !new Decimal(labourRate).eq(defaultLabourRate) ||
      (!options.hideMiscellaneous && !new Decimal(miscellaneousRate).eq(defaultMiscRate));

    const calc = calculateQuotedLine({
      quantity: line.quantity,
      supplyRate,
      labourRate,
      miscellaneousRate,
      markupPercent,
      markupBasis: options.markupBasis,
    });
    const unitRate = new Decimal(calc.quotedUnitRate).toFixed(2);

    return {
      offeringId: selected ? selected.id : line.offeringId,
      boqCostOptionId: selected ? (selected.costOptionId ?? line.boqCostOptionId) : line.boqCostOptionId,
      brandId: selected ? selected.brandId : line.brandId,
      brandNameSnapshot: selected ? selected.brandName : line.brandNameSnapshot,
      manufacturerModelSnapshot: selected ? selected.manufacturerModel : line.manufacturerModelSnapshot,
      manufacturerSkuSnapshot: selected ? selected.manufacturerSku : line.manufacturerSkuSnapshot,
      defaultRateVersionId,
      defaultSupplyRate,
      defaultLabourRate,
      defaultMiscRate,
      bundlePricingMode,
      isRateOverridden,
      unitRate,
      supplyRate: new Decimal(supplyRate).toFixed(4),
      labourRate: new Decimal(labourRate).toFixed(4),
      miscellaneousRate: new Decimal(miscellaneousRate).toFixed(4),
      markupPercent: new Decimal(markupPercent).toFixed(4),
      markupAmount: calc.markupAmount,
      quotedUnitRate: calc.quotedUnitRate,
      discountAmount: line.discountAmount,
      lineSubtotal: calc.lineAmount,
      lineTotal: calc.lineAmount,
      notes: resolvedNotes,
    };
  }

  async updateLine(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    lineId: string,
    input: {
      offeringId: string;
      bundlePricingMode?: 'rollup_children' | 'lump_sum_parent';
      supplyRate?: string;
      labourRate?: string;
      miscellaneousRate?: string;
      markupPercent?: string;
      notes?: string;
      expectedRevisionVersion: number;
      expectedLineVersion: number;
    },
    requestId: string,
  ) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const currentLines = await repository.listLines(principal.companyId, revisionId);
    const line = currentLines.find((entry) => entry.id === lineId);
    if (!line) throw new NotFoundError('Quotation line not found.');
    if (input.bundlePricingMode) {
      if (line.lineVisibility === 'internal_bundled') {
        throw validationError('Bundle pricing mode can only be set on parent customer lines.');
      }
      const companySettings = await this.getCompanyQuotationSettings(principal.companyId);
      if (!companySettings.allowedParentPricingModes.includes(input.bundlePricingMode)) {
        throw new AppError(
          'PRICING_MODE_NOT_ALLOWED',
          'The selected parent pricing mode is disabled by company quotation settings.',
          422,
        );
      }
    }
    const parentLine = line.parentLineId ? currentLines.find((entry) => entry.id === line.parentLineId) : undefined;
    const isParentLumpSum = Boolean(
      line.lineVisibility === 'internal_bundled' && parentLine?.bundlePricingMode === 'lump_sum_parent',
    );
    const affectedLines = [
      line,
      ...(line.lineVisibility === 'customer'
        ? currentLines.filter((entry) => entry.parentLineId === line.id)
        : []),
    ];
    const offeringOptions = await this.buildOfferingOptionsForLines(
      repository,
      principal.companyId,
      affectedLines.map((entry) => entry.boqLineId),
      found.revision.currency,
    );
    const revisionMarkupBasis: MarkupBasis =
      found.revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour';
    const nextValues = this.resolveLinePricing(
      line,
      offeringOptions,
      {
        offeringId: input.offeringId,
        bundlePricingMode: input.bundlePricingMode,
        supplyRate: input.supplyRate,
        labourRate: input.labourRate,
        miscellaneousRate: input.miscellaneousRate,
        markupPercent: input.markupPercent,
        notes: input.notes === undefined ? null : input.notes,
      },
      { lockZeroForBundled: isParentLumpSum, hideMiscellaneous: Boolean(found.revision.hideMiscellaneous), markupBasis: revisionMarkupBasis },
    );

    const childPatches = new Map<string, { expectedLineVersion: number; values: ReturnType<QuotationService['resolveLinePricing']> }>();
    if (line.lineVisibility === 'customer' && input.bundlePricingMode && input.bundlePricingMode !== line.bundlePricingMode) {
      const children = currentLines.filter((entry) => entry.parentLineId === line.id);
      for (const child of children) {
        childPatches.set(child.id, {
          expectedLineVersion: child.rowVersion,
          values: this.resolveLinePricing(
            child,
            offeringOptions,
            {},
            {
              lockZeroForBundled: input.bundlePricingMode === 'lump_sum_parent',
              restoreFromDefaultsIfZeroed: input.bundlePricingMode === 'rollup_children',
              hideMiscellaneous: Boolean(found.revision.hideMiscellaneous),
              markupBasis: revisionMarkupBasis,
            },
          ),
        });
      }
    }

    const prospective = currentLines.map((entry) => {
      if (entry.id === lineId) return { ...entry, lineSubtotal: nextValues.lineSubtotal, discountAmount: nextValues.discountAmount };
      const cp = childPatches.get(entry.id);
      return cp ? { ...entry, lineSubtotal: cp.values.lineSubtotal, discountAmount: cp.values.discountAmount } : entry;
    });
    const calculated = totals(prospective, found.revision.additionalDiscount, found.revision.taxAmount, found.revision.roundingAdjustment);
    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updatedLine = await tx.updateLine(principal.companyId, revisionId, lineId, input.expectedLineVersion, nextValues);
      if (!updatedLine) throw new ConflictError('The quotation line changed. Refresh and try again.');
      for (const [childId, patch] of childPatches.entries()) {
        const updatedChild = await tx.updateLine(principal.companyId, revisionId, childId, patch.expectedLineVersion, patch.values);
        if (!updatedChild) throw new ConflictError('A bundled quotation line changed concurrently. Refresh and try again.');
      }
      const updatedRevision = await tx.updateDraft(principal.companyId, revisionId, input.expectedRevisionVersion, calculated);
      if (!updatedRevision) throw new ConflictError('The quotation changed. Refresh and try again.');
      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.quotation_line_configured', targetType: 'quotation_line', targetId: lineId, requestId, metadata: { designJobId: jobId, quotationRevisionId: revisionId, offeringId: nextValues.offeringId, brandId: nextValues.brandId, brandName: nextValues.brandNameSnapshot, manufacturerModel: nextValues.manufacturerModelSnapshot, quotedUnitRate: nextValues.quotedUnitRate, bundlePricingMode: nextValues.bundlePricingMode, isRateOverridden: nextValues.isRateOverridden, lineTotal: updatedLine.lineTotal } });
      return updatedLine;
    });
  }

  async updateLinesPricingBatch(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: {
      expectedVersion: number;
      updates: Array<{
        lineId: string;
        expectedLineVersion?: number;
        offeringId?: string;
        bundlePricingMode?: 'rollup_children' | 'lump_sum_parent';
        supplyRate?: string;
        labourRate?: string;
        miscellaneousRate?: string;
        markupPercent?: string;
        notes?: string | null;
      }>;
    },
    requestId: string,
  ) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const currentLines = await repository.listLines(principal.companyId, revisionId);
    const byId = new Map(currentLines.map((entry) => [entry.id, entry]));
    const updateMap = new Map(input.updates.map((u) => [u.lineId, u]));
    const requestedModes = input.updates
      .map((u) => u.bundlePricingMode)
      .filter((m): m is 'rollup_children' | 'lump_sum_parent' => Boolean(m));
    const companySettings =
      requestedModes.length > 0
        ? await this.getCompanyQuotationSettings(principal.companyId)
        : null;
    for (const update of input.updates) {
      const existing = byId.get(update.lineId);
      if (!existing) throw new NotFoundError('Quotation line not found.');
      if (update.bundlePricingMode && existing.lineVisibility === 'internal_bundled') {
        throw validationError('Bundle pricing mode can only be set on parent customer lines.');
      }
      if (
        update.bundlePricingMode &&
        companySettings &&
        !companySettings.allowedParentPricingModes.includes(update.bundlePricingMode)
      ) {
        throw new AppError(
          'PRICING_MODE_NOT_ALLOWED',
          'The selected parent pricing mode is disabled by company quotation settings.',
          422,
        );
      }
    }

    const effectiveParentMode = new Map<string, 'rollup_children' | 'lump_sum_parent'>();
    const switchedToRollupParents = new Set<string>();
    for (const line of currentLines) {
      if (line.lineVisibility !== 'customer') continue;
      const update = updateMap.get(line.id);
      const nextMode = update?.bundlePricingMode ?? (line.bundlePricingMode as 'rollup_children' | 'lump_sum_parent') ?? 'rollup_children';
      effectiveParentMode.set(line.id, nextMode);
      if (update?.bundlePricingMode === 'rollup_children' && line.bundlePricingMode === 'lump_sum_parent') {
        switchedToRollupParents.add(line.id);
      }
    }

    const offeringOptions = await this.buildOfferingOptionsForLines(
      repository,
      principal.companyId,
      currentLines.map((entry) => entry.boqLineId),
      found.revision.currency,
    );

    const revisionMarkupBasis: MarkupBasis =
      found.revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour';
    const patches = new Map<string, { expectedLineVersion: number; values: ReturnType<QuotationService['resolveLinePricing']> }>();
    for (const update of input.updates) {
      const existing = byId.get(update.lineId)!;
      const parentMode = existing.parentLineId ? effectiveParentMode.get(existing.parentLineId) : undefined;
      const lockZeroForBundled = existing.lineVisibility === 'internal_bundled' && parentMode === 'lump_sum_parent';
      const restoreFromDefaultsIfZeroed = Boolean(
        existing.lineVisibility === 'internal_bundled' && existing.parentLineId && switchedToRollupParents.has(existing.parentLineId),
      );
      const values = this.resolveLinePricing(existing, offeringOptions, update, {
        lockZeroForBundled,
        restoreFromDefaultsIfZeroed,
        hideMiscellaneous: Boolean(found.revision.hideMiscellaneous),
        markupBasis: revisionMarkupBasis,
      });
      patches.set(update.lineId, {
        expectedLineVersion: update.expectedLineVersion ?? existing.rowVersion,
        values,
      });
    }

    // Cascade bundlePricingMode lock/restore to any child lines not explicitly included in updates
    for (const line of currentLines) {
      if (line.lineVisibility !== 'internal_bundled' || !line.parentLineId) continue;
      if (patches.has(line.id)) continue;
      const parentMode = effectiveParentMode.get(line.parentLineId);
      const parentWasUpdated = updateMap.get(line.parentLineId)?.bundlePricingMode !== undefined;
      if (parentMode === 'lump_sum_parent' && (parentWasUpdated || !new Decimal(line.lineTotal).eq(0))) {
        patches.set(line.id, {
          expectedLineVersion: line.rowVersion,
          values: this.resolveLinePricing(line, offeringOptions, {}, { lockZeroForBundled: true, markupBasis: revisionMarkupBasis }),
        });
      } else if (parentMode === 'rollup_children' && switchedToRollupParents.has(line.parentLineId)) {
        patches.set(line.id, {
          expectedLineVersion: line.rowVersion,
          values: this.resolveLinePricing(line, offeringOptions, {}, { restoreFromDefaultsIfZeroed: true, markupBasis: revisionMarkupBasis }),
        });
      }
    }

    const prospective = currentLines.map((entry) => {
      const patch = patches.get(entry.id);
      return patch ? { ...entry, lineSubtotal: patch.values.lineSubtotal, discountAmount: patch.values.discountAmount } : entry;
    });
    const calculated = totals(prospective, found.revision.additionalDiscount, found.revision.taxAmount, found.revision.roundingAdjustment);

    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updatedRevision = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, calculated);
      if (!updatedRevision) throw new ConflictError('The quotation changed. Refresh and try again.');

      for (const [lineId, patch] of patches.entries()) {
        const updatedLine = await tx.updateLine(principal.companyId, revisionId, lineId, patch.expectedLineVersion, patch.values);
        if (!updatedLine) throw new ConflictError('A quotation line changed concurrently. Refresh and try again.');
      }

      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.quotation_lines_pricing_updated',
        targetType: 'quotation_revision',
        targetId: revisionId,
        requestId,
        metadata: { designJobId: jobId, count: patches.size, grandTotal: calculated.grandTotal },
      });

      const lines = await tx.listLines(principal.companyId, revisionId);
      return {
        revision: redactRevisionHeader(updatedRevision, hasPermission(principal, 'engineering.payment_plan.read')),
        lines,
      };
    });
  }

  async applyPreferredOfferings(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: { expectedVersion: number; lineIds?: string[]; onlyUnselected?: boolean },
    requestId: string,
  ) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const currentLines = await repository.listLines(principal.companyId, revisionId);
    const lumpSumParentIds = new Set(
      currentLines
        .filter((l) => l.lineVisibility === 'customer' && l.bundlePricingMode === 'lump_sum_parent')
        .map((l) => l.id),
    );
    const requestedSet = input.lineIds?.length ? new Set(input.lineIds) : null;
    const targets = currentLines.filter((line) => {
      if (line.lineVisibility === 'internal_bundled' && line.parentLineId && lumpSumParentIds.has(line.parentLineId)) {
        return false;
      }
      if (input.onlyUnselected && line.offeringId) return false;
      if (requestedSet) return requestedSet.has(line.id);
      return true;
    });
    if (targets.length === 0) {
      return {
        appliedCount: 0,
        revision: redactRevisionHeader(found.revision, hasPermission(principal, 'engineering.payment_plan.read')),
        lines: currentLines,
      };
    }

    const offeringOptions = await this.buildOfferingOptionsForLines(
      repository,
      principal.companyId,
      targets.map((line) => line.boqLineId),
      found.revision.currency,
    );
    const revisionMarkupBasis: MarkupBasis =
      found.revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour';
    const patches = new Map<string, { expectedLineVersion: number; values: ReturnType<QuotationService['resolveLinePricing']> }>();

    for (const line of targets) {
      const optionsForLine = offeringOptions.filter((opt) => opt.boqLineId === line.boqLineId);
      const preferred = optionsForLine.find((opt) => opt.isPreferred) ?? optionsForLine[0];
      if (!preferred) continue;
      if (line.offeringId === preferred.id && !line.isRateOverridden) continue;
      const values = this.resolveLinePricing(
        line,
        offeringOptions,
        {
          offeringId: preferred.id,
          supplyRate: new Decimal(preferred.supplyRate ?? '0').toFixed(4),
          labourRate: new Decimal(preferred.labourRate ?? '0').toFixed(4),
          miscellaneousRate: found.revision.hideMiscellaneous
            ? '0.0000'
            : new Decimal(preferred.miscellaneousRate ?? '0').toFixed(4),
          markupPercent: new Decimal(preferred.markupPercent ?? '0').toFixed(4),
        },
        {
          hideMiscellaneous: Boolean(found.revision.hideMiscellaneous),
          markupBasis: revisionMarkupBasis,
        },
      );
      patches.set(line.id, { expectedLineVersion: line.rowVersion, values });
    }

    if (patches.size === 0) {
      return {
        appliedCount: 0,
        revision: redactRevisionHeader(found.revision, hasPermission(principal, 'engineering.payment_plan.read')),
        lines: currentLines,
      };
    }

    const prospective = currentLines.map((entry) => {
      const patch = patches.get(entry.id);
      return patch ? { ...entry, lineSubtotal: patch.values.lineSubtotal, discountAmount: patch.values.discountAmount } : entry;
    });
    const calculated = totals(prospective, found.revision.additionalDiscount, found.revision.taxAmount, found.revision.roundingAdjustment);

    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updatedRevision = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, calculated);
      if (!updatedRevision) throw new ConflictError('The quotation changed. Refresh and try again.');

      for (const [lineId, patch] of patches.entries()) {
        const updatedLine = await tx.updateLine(principal.companyId, revisionId, lineId, patch.expectedLineVersion, patch.values);
        if (!updatedLine) throw new ConflictError('A quotation line changed concurrently. Refresh and try again.');
      }

      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.quotation_preferred_offerings_applied',
        targetType: 'quotation_revision',
        targetId: revisionId,
        requestId,
        metadata: { designJobId: jobId, appliedCount: patches.size, grandTotal: calculated.grandTotal },
      });

      const lines = await tx.listLines(principal.companyId, revisionId);
      return {
        appliedCount: patches.size,
        revision: redactRevisionHeader(updatedRevision, hasPermission(principal, 'engineering.payment_plan.read')),
        lines,
      };
    });
  }

  async bulkMarkup(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: { expectedVersion: number; lineIds?: string[]; sectionName?: string; markupPercent: string },
    requestId: string,
  ) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const currentLines = await repository.listLines(principal.companyId, revisionId);
    const lumpSumParentIds = new Set(
      currentLines
        .filter((l) => l.lineVisibility === 'customer' && l.bundlePricingMode === 'lump_sum_parent')
        .map((l) => l.id),
    );
    const requestedSet = input.lineIds?.length ? new Set(input.lineIds) : null;
    const targets = currentLines.filter((line) => {
      if (line.lineVisibility === 'internal_bundled' && line.parentLineId && lumpSumParentIds.has(line.parentLineId)) {
        return false;
      }
      if (requestedSet) return requestedSet.has(line.id);
      if (input.sectionName) return line.sectionSnapshot === input.sectionName;
      return true;
    });
    if (targets.length === 0) throw validationError('No matching quotation lines were found for bulk markup.');
    const offeringOptions = await this.buildOfferingOptionsForLines(
      repository,
      principal.companyId,
      targets.map((line) => line.boqLineId),
      found.revision.currency,
    );
    const revisionMarkupBasis: MarkupBasis =
      found.revision.markupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour';
    const patches = new Map<string, { expectedLineVersion: number; values: ReturnType<QuotationService['resolveLinePricing']> }>();
    for (const line of targets) {
      const values = this.resolveLinePricing(line, offeringOptions, {
        markupPercent: input.markupPercent,
      }, { hideMiscellaneous: Boolean(found.revision.hideMiscellaneous), markupBasis: revisionMarkupBasis });
      patches.set(line.id, { expectedLineVersion: line.rowVersion, values });
    }
    const prospective = currentLines.map((entry) => {
      const patch = patches.get(entry.id);
      return patch ? { ...entry, lineSubtotal: patch.values.lineSubtotal, discountAmount: patch.values.discountAmount } : entry;
    });
    const calculated = totals(prospective, found.revision.additionalDiscount, found.revision.taxAmount, found.revision.roundingAdjustment);

    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updatedRevision = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, calculated);
      if (!updatedRevision) throw new ConflictError('The quotation changed. Refresh and try again.');
      for (const [lineId, patch] of patches.entries()) {
        const updatedLine = await tx.updateLine(principal.companyId, revisionId, lineId, patch.expectedLineVersion, patch.values);
        if (!updatedLine) throw new ConflictError('A quotation line changed concurrently. Refresh and try again.');
      }
      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.quotation_bulk_markup_updated',
        targetType: 'quotation_revision',
        targetId: revisionId,
        requestId,
        metadata: { designJobId: jobId, count: targets.length, markupPercent: input.markupPercent, sectionName: input.sectionName ?? null, grandTotal: calculated.grandTotal },
      });
      const lines = await tx.listLines(principal.companyId, revisionId);
      return {
        revision: redactRevisionHeader(updatedRevision, hasPermission(principal, 'engineering.payment_plan.read')),
        lines,
      };
    });
  }

  async updatePaymentPlan(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, input: { cashPercentage: string; nonCashPercentage: string; expectedVersion: number }, requestId: string) {
    await this.job(principal, jobId, 'engineering.payment_plan.write');
    const found = await createQuotationRepository(this.database).findRevision(principal.companyId, jobId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    if (found.revision.status !== 'accepted') throw new ConflictError('Configure the payment plan after customer acceptance.');
    if (!new Decimal(input.cashPercentage).plus(input.nonCashPercentage).eq(100)) throw validationError('Cash and non-cash percentages must total exactly 100.');
    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updated = await tx.updateAcceptedPaymentPlan(principal.companyId, revisionId, input.expectedVersion, {
        cashPercentage: new Decimal(input.cashPercentage).toFixed(2), nonCashPercentage: new Decimal(input.nonCashPercentage).toFixed(2),
      });
      if (!updated) throw new ConflictError('The quotation changed. Refresh and try again.');
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.quotation_payment_plan_updated', targetType: 'quotation_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId, cashPercentage: input.cashPercentage, nonCashPercentage: input.nonCashPercentage } });
      return updated;
    });
  }

  async submit(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, expectedVersion: number, requestId: string) {
    const found = await this.draft(principal, jobId, revisionId);
    const repository = createQuotationRepository(this.database);
    const lines = await repository.listLines(principal.companyId, revisionId);
    const allRateOnlyWithPositiveRates =
      lines.length > 0 &&
      lines.every((line) => line.isRateOnly && new Decimal(line.quotedUnitRate).gt(0));
    if (new Decimal(found.revision.grandTotal).lte(0) && !allRateOnlyWithPositiveRates) {
      throw validationError('Quotation grand total must be greater than zero before submission.');
    }
    const allowedOptions = await this.buildOfferingOptionsForLines(
      repository,
      principal.companyId,
      lines.map((line) => line.boqLineId),
      found.revision.currency,
    );
    if (lines.some((line) => !line.offeringId || !allowedOptions.some((option) => option.id === line.offeringId && option.boqLineId === line.boqLineId))) {
      throw validationError('Select a Brand/Make offering for every quotation line before submission.');
    }
    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const updated = await tx.transition(principal.companyId, revisionId, expectedVersion, 'draft', { status: 'submitted', submittedByUserId: principal.userId, submittedAt: new Date() });
      if (!updated) throw new ConflictError('The quotation changed or is no longer a draft.');
      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.quotation_submitted', targetType: 'quotation_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId, quotationId: found.quotation.id, revisionNumber: found.revision.revisionNumber } });
      return updated;
    });
  }

  async review(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, input: { decision: 'approved' | 'returned'; reason?: string; expectedVersion: number }, requestId: string) {
    await this.job(principal, jobId, 'engineering.quotation.approve');
    const repository = createQuotationRepository(this.database);
    const found = await repository.findRevision(principal.companyId, jobId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    if (found.revision.status !== 'submitted') throw new ConflictError('This quotation is not awaiting approval.');
    const isSelfContributed = await repository.hasContributor(principal.companyId, revisionId, principal.userId);
    if (!isAdministrator(principal) && isSelfContributed) throw new ForbiddenError('You cannot approve or return a quotation revision that you prepared.');
    const administratorOverride = isAdministrator(principal) && isSelfContributed;
    const now = new Date();
    return this.database.transaction(async (transaction) => {
      let countersignId: string | null = null;
      if (input.decision === 'approved' && administratorOverride) {
        const dualApproval = await assertAdminDualApprovalInTx(transaction, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'quotation_revision',
          entityId: revisionId,
          revisionId,
          action: 'engineering.quotation_approved',
          amount: found.revision.grandTotal,
          currency: found.revision.currency,
          payload: {
            revisionId,
            quotationId: found.quotation.id,
            expectedVersion: input.expectedVersion,
            grandTotal: found.revision.grandTotal,
          },
          reason: input.reason,
          requestId,
          now,
        });
        countersignId = dualApproval.countersignId;
      }
      const tx = createQuotationRepository(transaction);
      const updated = await tx.transition(principal.companyId, revisionId, input.expectedVersion, 'submitted', input.decision === 'approved'
        ? { status: 'approved', approvedByUserId: principal.userId, approvedAt: now }
        : { status: 'returned' });
      if (!updated) throw new ConflictError('The quotation changed or is no longer awaiting approval.');
      await tx.createReview({ companyId: principal.companyId, quotationRevisionId: revisionId, decision: input.decision, reason: input.reason, actorUserId: principal.userId });
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: `engineering.quotation_${input.decision}`, targetType: 'quotation_revision', targetId: revisionId, requestId, metadata: { administratorOverride, countersignId, designJobId: jobId, reason: input.reason } });
      return updated;
    });
  }

  private document(
    revision: RevisionRow,
    quotationNumber: string,
    lines: Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['listLines']>>,
    preview = false,
    options: { includeBundledChildren?: boolean; lineMeta?: LinePresentationMeta[] } = {},
  ): PdfQuotation {
    const metaMap = new Map((options.lineMeta ?? []).map((m) => [m.quotationLineId, m]));
    const childrenByParent = new Map<string, typeof lines>();
    for (const line of lines) {
      if (line.lineVisibility === 'internal_bundled' && line.parentLineId) {
        const list = childrenByParent.get(line.parentLineId) ?? [];
        list.push(line);
        childrenByParent.set(line.parentLineId, list);
      }
    }

    const snapshotLineGrouping = revision.pdfRenderSnapshotJsonb?.lineGroupingSnapshots;
    const mappedLines = options.includeBundledChildren
      ? lines.map((line) => {
          const meta = metaMap.get(line.id);
          const grouping = resolveEffectiveLineGrouping(line.id, meta, snapshotLineGrouping?.[line.id]);
          return {
            section: line.sectionSnapshot,
            categoryName: meta?.categoryName ?? null,
            categoryDisplayOrder: meta?.categoryDisplayOrder ?? null,
            familyId: grouping.familyId,
            familyCode: grouping.familyCode,
            familyName: grouping.familyName,
            familyScopeDescription: grouping.familyScopeDescription,
            groupVariantsInDocuments: grouping.groupVariantsInDocuments,
            groupVariantsInPdf: grouping.groupVariantsInPdf,
            sharedBoqDescription: grouping.sharedBoqDescription,
            variantLabel: grouping.variantLabel,
            specificationValues: grouping.specificationValues,
            familySpecsMeta: grouping.familySpecsMeta,
            hasCustomSpecificationOverride: grouping.hasCustomSpecificationOverride,
            sortOrder: line.sortOrder ?? line.lineNumber,
            lineNumber: line.lineNumber,
            itemCode: line.itemCodeSnapshot,
            itemName: line.lineVisibility === 'internal_bundled' ? `↳ [Bundled] ${line.itemNameSnapshot}` : line.itemNameSnapshot,
            specification: line.specificationSnapshot,
            brandName: line.manufacturerModelSnapshot ? `${line.brandNameSnapshot ?? 'Unbranded'} · ${line.manufacturerModelSnapshot}${line.manufacturerSkuSnapshot ? ` · ${line.manufacturerSkuSnapshot}` : ''}` : line.brandNameSnapshot,
            quantity: line.quantity,
            unitSymbol: line.unitSymbolSnapshot,
            unitRate: line.unitRate,
            supplyRate: line.supplyRate,
            labourRate: line.labourRate,
            miscellaneousRate: line.miscellaneousRate,
            markupPercent: line.markupPercent,
            markupAmount: line.markupAmount,
            quotedUnitRate: line.quotedUnitRate,
            discountAmount: line.discountAmount,
            lineTotal: line.lineTotal,
            isRateOnly: line.isRateOnly ?? false,
            tenderSectionPath: meta?.tenderSectionPath ?? null,
            tenderItemCode: meta?.tenderItemCode ?? null,
          };
        })
      : lines
          .filter((line) => (line.lineVisibility ?? 'customer') !== 'internal_bundled')
          .map((line, visibleIdx) => {
            const meta = metaMap.get(line.id);
            const grouping = resolveEffectiveLineGrouping(line.id, meta, snapshotLineGrouping?.[line.id]);
            const children = childrenByParent.get(line.id) ?? [];
            let displayedLineTotal = new Decimal(line.lineTotal);
            let displayedQuotedUnitRate = new Decimal(line.quotedUnitRate);
            let displayedUnitRate = new Decimal(line.unitRate);
            let displayedDiscount = new Decimal(line.discountAmount);
            let displayedSupplyRate = new Decimal(line.supplyRate);
            let displayedLabourRate = new Decimal(line.labourRate);

            if ((line.bundlePricingMode ?? 'rollup_children') === 'rollup_children' && children.length > 0) {
              const parentQty = new Decimal(line.quantity);
              let totalSupply = displayedSupplyRate.times(parentQty);
              let totalLabour = displayedLabourRate.times(parentQty);
              for (const child of children) {
                displayedLineTotal = displayedLineTotal.plus(child.lineTotal);
                displayedDiscount = displayedDiscount.plus(child.discountAmount);
                totalSupply = totalSupply.plus(new Decimal(child.supplyRate).times(child.quantity));
                totalLabour = totalLabour.plus(new Decimal(child.labourRate).times(child.quantity));
              }
              displayedLineTotal = displayedLineTotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
              displayedDiscount = displayedDiscount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
              displayedQuotedUnitRate = parentQty.gt(0)
                ? displayedLineTotal.div(parentQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
                : new Decimal(0);
              displayedUnitRate = displayedQuotedUnitRate.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
              if (parentQty.gt(0)) {
                displayedSupplyRate = totalSupply.div(parentQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
                displayedLabourRate = totalLabour.div(parentQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
              }
            }

            return {
              section: line.sectionSnapshot,
              categoryName: meta?.categoryName ?? null,
              categoryDisplayOrder: meta?.categoryDisplayOrder ?? null,
              familyId: grouping.familyId,
              familyCode: grouping.familyCode,
              familyName: grouping.familyName,
              familyScopeDescription: grouping.familyScopeDescription,
              groupVariantsInDocuments: grouping.groupVariantsInDocuments,
              groupVariantsInPdf: grouping.groupVariantsInPdf,
              sharedBoqDescription: grouping.sharedBoqDescription,
              variantLabel: grouping.variantLabel,
              specificationValues: grouping.specificationValues,
              familySpecsMeta: grouping.familySpecsMeta,
              hasCustomSpecificationOverride: grouping.hasCustomSpecificationOverride,
              sortOrder: line.sortOrder ?? line.lineNumber,
              lineNumber: visibleIdx + 1,
              itemCode: line.itemCodeSnapshot,
              itemName: line.itemNameSnapshot,
              specification: line.specificationSnapshot,
              brandName: line.manufacturerModelSnapshot ? `${line.brandNameSnapshot ?? 'Unbranded'} · ${line.manufacturerModelSnapshot}${line.manufacturerSkuSnapshot ? ` · ${line.manufacturerSkuSnapshot}` : ''}` : line.brandNameSnapshot,
              quantity: line.quantity,
              unitSymbol: line.unitSymbolSnapshot,
              unitRate: displayedUnitRate.toFixed(2),
              supplyRate: displayedSupplyRate.toFixed(4),
              labourRate: displayedLabourRate.toFixed(4),
              miscellaneousRate: line.miscellaneousRate,
              markupPercent: line.markupPercent,
              markupAmount: line.markupAmount,
              quotedUnitRate: displayedQuotedUnitRate.toFixed(4),
              discountAmount: displayedDiscount.toFixed(2),
              lineTotal: displayedLineTotal.toFixed(2),
              isRateOnly: line.isRateOnly ?? false,
              tenderSectionPath: meta?.tenderSectionPath ?? null,
              tenderItemCode: meta?.tenderItemCode ?? null,
            };
          });

    const snapshot = revision.pdfRenderSnapshotJsonb ?? null;
    return {
      preview,
      sectionOrder: revision.sectionOrderJsonb ?? null,
      hideMiscellaneous: Boolean(revision.hideMiscellaneous),
      template: snapshot?.template,
      headerMode: snapshot?.headerMode,
      sectionBandColor: snapshot?.sectionBandColor,
      subSectionBandColor: snapshot?.subSectionBandColor,
      totalRowColor: snapshot?.totalRowColor,
      showFooterBanner: snapshot?.showFooterBanner,
      showSummaryCover: snapshot?.showSummaryCover,
      showBrochurePage: snapshot?.showBrochurePage,
      brochurePlacement: snapshot?.brochurePlacement,
      repeatLetterheadMode: snapshot?.repeatLetterheadMode,
      repeatMetaBoxMode: snapshot?.repeatMetaBoxMode,
      termsPlacement: snapshot?.termsPlacement,
      titles: snapshot?.titles,
      labels: snapshot?.labels,
      pdfColumns: snapshot?.pdfColumns ?? revision.pdfColumnsSnapshotJsonb ?? undefined,
      details: revision.documentDetails,
      quotationNumber: quotationNumber, revisionNumber: revision.revisionNumber,
      customerName: revision.customerNameSnapshot, title: revision.title, currency: revision.currency,
      validityDays: revision.validityDays, exclusions: revision.exclusions, deliveryTerms: revision.deliveryTerms,
      paymentTerms: revision.paymentTerms, subtotal: revision.subtotal,
      lineDiscountTotal: revision.lineDiscountTotal, additionalDiscount: revision.additionalDiscount,
      taxLabel: revision.taxLabel, taxAmount: revision.taxAmount,
      roundingAdjustment: revision.roundingAdjustment, grandTotal: revision.grandTotal,
      lines: mappedLines,
    };
  }

  private async renderPdf(
    revision: RevisionRow,
    quotationNumber: string,
    lines: Awaited<ReturnType<ReturnType<typeof createQuotationRepository>['listLines']>>,
    preview = false,
    lineMeta?: LinePresentationMeta[],
    templateOverride?: PdfTemplateStyle,
  ) {
    const companySettings = await this.getCompanyQuotationSettings(revision.companyId);
    const effectiveTemplate: PdfTemplateStyle =
      templateOverride ??
      revision.pdfRenderSnapshotJsonb?.template ??
      companySettings.defaultPdfTemplate;
    const doc = this.document(revision, quotationNumber, lines, preview, { lineMeta });
    return getPdfTemplates(activeCompanyProfile, { quotationPdf: effectiveTemplate }).quotationPdf(
      {
        ...doc,
        template: effectiveTemplate,
      },
      revision.companyId,
    );
  }

  async previewPdf(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    templateOverride?: PdfTemplateStyle,
  ) {
    await this.job(principal, jobId);
    const repository = createQuotationRepository(this.database);
    const found = await repository.findRevision(principal.companyId, jobId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    const [lines, lineMeta] = await Promise.all([
      repository.listLines(principal.companyId, revisionId),
      typeof repository.listLinePresentationMeta === 'function'
        ? repository.listLinePresentationMeta(principal.companyId, revisionId)
        : Promise.resolve([]),
    ]);
    return this.renderPdf(
      found.revision,
      found.quotation.quotationNumber,
      lines,
      true,
      lineMeta,
      templateOverride,
    );
  }

  async updateDocumentDetails(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, input: { details: CommercialDocumentDetails; expectedVersion: number }, requestId: string) {
    await this.draft(principal, jobId, revisionId);
    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      const revision = await tx.updateDraft(principal.companyId, revisionId, input.expectedVersion, { documentDetails: input.details });
      if (!revision) throw new ConflictError('The quotation changed. Refresh and try again.');
      await tx.addContributor(principal.companyId, revisionId, principal.userId);
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.quotation_document_details_updated', targetType: 'quotation_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId } });
      return revision;
    });
  }

  async issue(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    expectedVersion: number,
    requestId: string,
    templateOverride?: PdfTemplateStyle,
  ) {
    await this.job(principal, jobId, 'engineering.quotation.issue');
    const repository = createQuotationRepository(this.database);
    const [found, context] = await Promise.all([
      repository.findRevision(principal.companyId, jobId, revisionId), repository.findContext(principal.companyId, jobId),
    ]);
    if (!found || !context) throw new NotFoundError('Quotation revision not found.');
    if (found.revision.status !== 'approved') throw new ConflictError('Only an approved quotation can be issued.');
    if (await repository.findIssueDocument(principal.companyId, revisionId)) throw new ConflictError('This quotation revision already has an issued snapshot.');
    const [lines, lineMeta, brandingSource] = await Promise.all([
      repository.listLines(principal.companyId, revisionId),
      typeof repository.listLinePresentationMeta === 'function'
        ? repository.listLinePresentationMeta(principal.companyId, revisionId)
        : Promise.resolve([]),
      this.getCompanyBrandingSnapshotSource(principal.companyId),
    ]);
    const companySettings = brandingSource.settings;
    const effectiveTemplate: PdfTemplateStyle =
      templateOverride ?? companySettings.defaultPdfTemplate;
    const metaByLineId = new Map(lineMeta.map((m) => [m.quotationLineId, m]));
    const lineGroupingSnapshots: Record<string, QuotationLineGroupingSnapshot> = {};
    for (const line of lines) {
      const meta = metaByLineId.get(line.id);
      if (!meta) continue;
      lineGroupingSnapshots[line.id] = {
        familyId: meta.familyId,
        familyCode: meta.familyCode ?? null,
        familyName: meta.familyName,
        familyScopeDescription: meta.familyScopeDescription ?? meta.sharedBoqDescription ?? null,
        groupVariantsInDocuments:
          meta.groupVariantsInDocuments !== undefined
            ? meta.groupVariantsInDocuments
            : meta.groupVariantsInPdf,
        variantLabel: resolveVariantLabel(
          {
            variantLabel: meta.variantLabel,
            specificationValues: meta.specificationValues,
            familySpecsMeta: meta.familySpecsMeta,
            familyCode: meta.familyCode,
            familyName: meta.familyName,
          },
          meta.familySpecsMeta,
        ),
        hasCustomSpecificationOverride: Boolean(meta.hasCustomSpecificationOverride),
      };
    }
    const pdfRenderSnapshot: QuotationPdfRenderSnapshot = {
      template: effectiveTemplate,
      sectionBandColor: companySettings.sectionBandColor,
      subSectionBandColor: companySettings.subSectionBandColor,
      totalRowColor: companySettings.totalRowColor,
      headerMode: companySettings.headerMode,
      fullLetterheadStorageName: brandingSource.fullLetterheadStorageName,
      fullFooterStorageName: brandingSource.fullFooterStorageName,
      brochureStorageName: brandingSource.brochureStorageName,
      logoStorageName: brandingSource.logoStorageName,
      signatureStorageName: brandingSource.signatureStorageName,
      stampStorageName: brandingSource.stampStorageName,
      showFooterBanner: companySettings.showFooterBanner !== false,
      showSummaryCover:
        typeof companySettings.showSummaryCover === 'boolean'
          ? companySettings.showSummaryCover
          : effectiveTemplate === 'professional',
      showBrochurePage: Boolean(
        companySettings.showBrochurePage && brandingSource.brochureStorageName,
      ),
      brochurePlacement: companySettings.brochurePlacement,
      repeatLetterheadMode: companySettings.repeatLetterheadMode,
      repeatMetaBoxMode: companySettings.repeatMetaBoxMode,
      termsPlacement: companySettings.termsPlacement,
      titles: companySettings.titles,
      labels: companySettings.labels,
      pdfColumns: companySettings.pdfColumns,
      lineGroupingSnapshots,
    };
    const pdf = await this.renderPdf(
      {
        ...found.revision,
        pdfColumnsSnapshotJsonb: companySettings.pdfColumns,
        pdfRenderSnapshotJsonb: pdfRenderSnapshot,
      },
      found.quotation.quotationNumber,
      lines,
      false,
      lineMeta,
      effectiveTemplate,
    );
    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName: context.customerName,
      subfolder: 'quotations',
      generatedFilename: `${randomUUID()}.pdf`,
    });
    await writeFile(absolutePath, pdf);
    const now = new Date();
    try {
      return await this.database.transaction(async (transaction) => {
        const tx = createQuotationRepository(transaction);
        const updated = await tx.transition(principal.companyId, revisionId, expectedVersion, 'approved', {
          status: 'issued',
          issuedByUserId: principal.userId,
          issuedAt: now,
          pdfColumnsSnapshotJsonb: companySettings.pdfColumns,
          pdfRenderSnapshotJsonb: pdfRenderSnapshot,
        });
        if (!updated) throw new ConflictError('The quotation changed or is no longer approved.');
        const templateVersion = activeCompanyProfile.templates.quotationPdf;
        const document = await tx.createIssueDocument({
          companyId: principal.companyId, quotationRevisionId: revisionId,
          originalName: `${found.quotation.quotationNumber}-R${found.revision.revisionNumber}-DEMO.pdf`, storageName,
          mimeType: 'application/pdf', sizeBytes: pdf.byteLength,
          checksumSha256: createHash('sha256').update(pdf).digest('hex'), templateVersion, isDemo: true,
          createdByUserId: principal.userId,
        });
        await tx.setCommercialState(principal.companyId, context.opportunityId, 'quoted');
        await tx.setLeadStage(principal.companyId, context.leadId, 'commercial_negotiation', { updatedByUserId: principal.userId });
        await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.quotation_issued_demo', targetType: 'quotation_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId, documentId: document.id, templateVersion, pdfTemplate: effectiveTemplate, pdfRenderSnapshot, grandTotal: found.revision.grandTotal } });
        return { revision: updated, document: {
          id: document.id, originalName: document.originalName, mimeType: document.mimeType,
          sizeBytes: document.sizeBytes, templateVersion: document.templateVersion,
          isDemo: document.isDemo, createdAt: document.createdAt,
        } };
      });
    } catch (error) {
      await removePrivateFile(storageName);
      throw error;
    }
  }

  async recordCustomerDecision(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: {
      decision: 'accepted' | 'declined';
      leadOutcome?: 'keep_negotiating' | 'mark_lost' | 'put_on_hold';
      evidenceReference: string;
      customerOrderReference?: string;
      notes?: string;
      expectedVersion: number;
    },
    requestId: string,
  ) {
    await this.job(principal, jobId, 'engineering.quotation.customer_decision');
    const repository = createQuotationRepository(this.database);
    const [found, context] = await Promise.all([
      repository.findRevision(principal.companyId, jobId, revisionId), repository.findContext(principal.companyId, jobId),
    ]);
    if (!found || !context) throw new NotFoundError('Quotation revision not found.');
    if (found.revision.status !== 'issued') throw new ConflictError('Record a customer decision only against an issued quotation revision.');
    if (input.decision === 'accepted' && typeof repository.listUnresolvedDraftCustomLines === 'function') {
      const unresolved = await repository.listUnresolvedDraftCustomLines(principal.companyId, revisionId);
      if (unresolved.length > 0) {
        throw new AppError(
          'UNRESOLVED_DRAFT_CUSTOM_ITEMS',
          `Cannot accept quotation while ${unresolved.length} line(s) still reference unresolved Draft Custom items. Promote or remap them in the BOQ first.`,
          409,
          { unresolvedCount: unresolved.length, lines: unresolved },
        );
      }
    }
    return this.database.transaction(async (transaction) => {
      const tx = createQuotationRepository(transaction);
      if (input.decision === 'accepted' && typeof tx.listUnresolvedDraftCustomLines === 'function') {
        const unresolvedInTx = await tx.listUnresolvedDraftCustomLines(principal.companyId, revisionId);
        if (unresolvedInTx.length > 0) {
          throw new AppError(
            'UNRESOLVED_DRAFT_CUSTOM_ITEMS',
            `Cannot accept quotation while ${unresolvedInTx.length} line(s) still reference unresolved Draft Custom items.`,
            409,
            { unresolvedCount: unresolvedInTx.length, lines: unresolvedInTx },
          );
        }
      }
      const now = new Date();
      const updated = await tx.transition(principal.companyId, revisionId, input.expectedVersion, 'issued', { status: input.decision });
      if (!updated) throw new ConflictError('The quotation changed or already has a customer decision.');
      const decision = await tx.createCustomerDecision({ companyId: principal.companyId, quotationRevisionId: revisionId, decision: input.decision, evidenceReference: input.evidenceReference, customerOrderReference: input.customerOrderReference, notes: input.notes, recordedByUserId: principal.userId });
      if (input.decision === 'accepted') {
        await tx.setCommercialState(principal.companyId, context.opportunityId, 'awarded');
        await tx.setLeadStage(principal.companyId, context.leadId, 'won', { updatedByUserId: principal.userId });
        const projects = createProjectRepository(transaction);
        const project = await projects.findByOpportunityUnscoped(principal.companyId, context.opportunityId);
        if (project) {
          await projects.attachCommercialBaseline({ companyId: principal.companyId, projectId: project.id, quotationRevisionId: revisionId, quotationCustomerDecisionId: decision.id, customerEvidenceSnapshot: input.evidenceReference, customerOrderReference: input.customerOrderReference, acceptedAt: decision.recordedAt, createdByUserId: principal.userId });
          const recipients = (await projects.listMemberIds(principal.companyId, project.id)).map((member) => member.userId).filter((userId) => userId !== principal.userId);
          await createNotificationRepository(transaction).createMany(recipients.map((recipientUserId) => ({ companyId: principal.companyId, recipientUserId, type: 'project.commercially_awarded', severity: 'success' as const, title: 'Project commercially awarded', message: `${project.projectNumber} now has an accepted quotation baseline.`, link: `/projects/${project.id}`, targetType: 'project', targetId: project.id, dedupKey: `project-awarded:${project.id}:${revisionId}` })));
        }
      } else if (input.leadOutcome === 'mark_lost' || input.leadOutcome === 'put_on_hold') {
        const outcomeReason = input.notes || input.evidenceReference;
        const jobSnapshot = await tx.findDesignJobSnapshot(principal.companyId, jobId);
        if (input.leadOutcome === 'mark_lost') {
          await tx.setCommercialState(principal.companyId, context.opportunityId, 'lost', null);
          await tx.setLeadStage(principal.companyId, context.leadId, 'lost', { lostReason: outcomeReason, previousStage: null, updatedByUserId: principal.userId });
        } else {
          await tx.setCommercialState(
            principal.companyId,
            context.opportunityId,
            'on_hold',
            context.opportunityCommercialState,
          );
          await tx.setLeadStage(principal.companyId, context.leadId, 'on_hold', {
            previousStage: context.leadStage,
            updatedByUserId: principal.userId,
          });
        }
        if (jobSnapshot) {
          await tx.freezeDesignJobOnQuotationOutcome(
            principal.companyId,
            jobId,
            input.leadOutcome,
            jobSnapshot.status,
            outcomeReason,
            now,
            principal.userId,
          );
        }
        const salesMembers = await tx.listSalesAndDesignRecipients(principal.companyId, context.leadId, context.opportunityId);
        const recipients = [...new Set([
          ...salesMembers,
          jobSnapshot?.designerUserId ?? null,
          jobSnapshot?.designHeadUserId ?? null,
        ].filter((id): id is string => Boolean(id) && id !== principal.userId))];
        if (recipients.length > 0) {
          await createNotificationRepository(transaction).createMany(recipients.map((recipientUserId) => ({
            companyId: principal.companyId,
            recipientUserId,
            type: input.leadOutcome === 'mark_lost' ? 'engineering.quotation_declined_lost' : 'engineering.quotation_declined_hold',
            severity: 'warning' as const,
            title: input.leadOutcome === 'mark_lost'
              ? 'Quotation declined — lead marked lost'
              : 'Quotation declined — lead put on hold',
            message: `${found.quotation.quotationNumber} R${found.revision.revisionNumber} was declined (${outcomeReason}).`,
            link: `/engineering/design-jobs/${jobId}/quotations`,
            targetType: 'quotation_revision',
            targetId: revisionId,
            dedupKey: `quotation-declined:${revisionId}:${input.leadOutcome}`,
          })));
        }
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: `engineering.quotation_customer_${input.decision}`,
        targetType: 'quotation_revision',
        targetId: revisionId,
        requestId,
        metadata: {
          designJobId: jobId,
          evidenceReference: input.evidenceReference,
          customerOrderReference: input.customerOrderReference,
          leadOutcome: input.leadOutcome ?? null,
        },
      });
      return updated;
    });
  }

  async getDocument(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, documentId: string) {
    await this.job(principal, jobId);
    const found = await createQuotationRepository(this.database).findRevision(principal.companyId, jobId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    const document = await createQuotationRepository(this.database).findIssueDocument(principal.companyId, revisionId, documentId);
    if (!document) throw new NotFoundError('Issued quotation document not found.');
    return document;
  }

  async exportExcel(principal: AuthenticatedPrincipal, jobId: string, revisionId: string) {
    await this.job(principal, jobId, 'engineering.quotation.read');
    const repository = createQuotationRepository(this.database);
    const found = await repository.findRevision(principal.companyId, jobId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    if (!['catalogue-markup-v1', 'quotation-master-defaults-v1'].includes(found.revision.calculationVersion)) {
      throw new ConflictError('Excel breakdown export is available only for catalogue-rate quotation revisions.');
    }
    const [lines, lineMeta] = await Promise.all([
      repository.listLines(principal.companyId, revisionId),
      typeof repository.listLinePresentationMeta === 'function'
        ? repository.listLinePresentationMeta(principal.companyId, revisionId)
        : Promise.resolve([]),
    ]);
    const buffer = await renderQuotationExcel(
      this.document(found.revision, found.quotation.quotationNumber, lines, false, { includeBundledChildren: true, lineMeta }),
    );
    return { buffer, filename: `${found.quotation.quotationNumber}-R${found.revision.revisionNumber}.xlsx` };
  }

  async exportCustomerExcel(principal: AuthenticatedPrincipal, jobId: string, revisionId: string) {
    await this.job(principal, jobId, 'engineering.quotation.read');
    const repository = createQuotationRepository(this.database);
    const found = await repository.findRevision(principal.companyId, jobId, revisionId);
    if (!found) throw new NotFoundError('Quotation revision not found.');
    const [lines, lineMeta, brandingSource] = await Promise.all([
      repository.listLines(principal.companyId, revisionId),
      typeof repository.listLinePresentationMeta === 'function'
        ? repository.listLinePresentationMeta(principal.companyId, revisionId)
        : Promise.resolve([]),
      this.getCompanyBrandingSnapshotSource(principal.companyId),
    ]);
    const snapshot = found.revision.pdfRenderSnapshotJsonb ?? null;
    const doc = this.document(found.revision, found.quotation.quotationNumber, lines, false, {
      includeBundledChildren: false,
      lineMeta,
    });
    const buffer = await renderCustomerBoqOrQuotationExcel({
      mode: 'quotation',
      doc: {
        ...doc,
        sectionBandColor: snapshot?.sectionBandColor ?? brandingSource.settings.sectionBandColor,
        pdfColumns: snapshot?.pdfColumns ?? doc.pdfColumns ?? brandingSource.settings.pdfColumns,
        titles: snapshot?.titles ?? brandingSource.settings.titles,
        labels: snapshot?.labels ?? brandingSource.settings.labels,
        details: {
          ...doc.details,
          senderName: doc.details?.senderName || brandingSource.senderName,
        },
      },
    });
    return {
      buffer,
      filename: `${found.quotation.quotationNumber}-R${found.revision.revisionNumber}-Customer.xlsx`,
    };
  }
}

export const quotationService = new QuotationService();
