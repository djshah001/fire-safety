import { randomUUID } from 'node:crypto';
import type { FamilySpecMetaItem } from '@fire-safety/shared/pdf-templates';
import { eq } from 'drizzle-orm';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  resolveCompanyQuotationSettings,
  type PdfTemplateStyle,
} from '../../core/documents/quotationSettings.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { Decimal } from 'decimal.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { db, type Database } from '../../infrastructure/database/db.js';
import { companyCommercialSettings } from '../../infrastructure/database/schema/platform.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createCrmRepository } from '../crm/crm.repository.js';
import { createMastersRepository } from '../masters/masters.repository.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { createBoqRepository } from './boq.repository.js';
import { createEngineeringRepository } from './engineering.repository.js';
import { createQuotationRepository } from './quotation.repository.js';
import { getPdfTemplates } from '../../infrastructure/documents/templates/registry.js';
import {
  renderCustomerBoqOrQuotationExcel,
  renderTechnicalBoqExcel,
} from './customerExcel.js';
import { quotationDefaults } from './quotation.defaults.js';

type TemplateInput = {
  sectorId: string;
  purposeId?: string | null;
  code?: string;
  name: string;
  description?: string | null;
  status?: 'draft' | 'active' | 'inactive';
  costingUserId?: string;
  purchaseHeadUserId?: string;
  adminApproverUserId?: string;
  sectionOrder?: string[] | null;
  expectedVersion?: number;
  items: Array<{
    clientId?: string;
    parentClientId?: string | null;
    lineVisibility?: 'customer' | 'internal_bundled';
    itemId: string;
    section: string;
    defaultQuantity: string;
    notes: string | null;
  }>;
};

export type BoqSyncLineInput = {
  id?: string | null;
  clientId: string;
  parentClientId: string | null;
  sectionName?: string;
  itemId: string;
  description?: string;
  quantity: string;
  unitId: string;
  lineVisibility: 'customer' | 'internal_bundled';
  notes?: string | null;
  sortOrder: number;
};

function validateNestedSyncLines(lines: BoqSyncLineInput[]) {
  const byClientId = new Map<string, BoqSyncLineInput>();
  for (const line of lines) {
    if (byClientId.has(line.clientId)) {
      throw validationError(`Duplicate clientId "${line.clientId}" in lines payload.`);
    }
    byClientId.set(line.clientId, line);
  }
  for (const line of lines) {
    if (line.lineVisibility === 'customer') {
      if (line.parentClientId !== null) {
        throw validationError('Customer-visible lines cannot have a parentClientId.');
      }
    } else {
      if (!line.parentClientId) {
        throw validationError('Internal bundled accessory lines must specify a parentClientId.');
      }
      const parent = byClientId.get(line.parentClientId);
      if (!parent) {
        throw validationError('Internal bundled accessory references a missing parentClientId.');
      }
      if (parent.lineVisibility !== 'customer' || parent.parentClientId !== null) {
        throw validationError('Bundled accessories can only nest 1 level deep under a customer line.');
      }
    }
  }
}

type TemplateListQuery = {
  search?: string;
  sectorId?: string;
  marketSector?: string;
  purposeId?: string;
  leadPurpose?: string;
  status?: 'draft' | 'active' | 'inactive';
  isActive?: boolean;
  page: number;
  pageSize: number;
};

function validationError(message: string) {
  return new AppError('VALIDATION_ERROR', message, 422);
}

function normalizeSectionOrder(sectionOrder?: string[] | null): string[] | null | undefined {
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

function publicTechnicalLine(
  line: Awaited<ReturnType<ReturnType<typeof createBoqRepository>['listLines']>>[number],
  meta?: {
    categoryName: string;
    categoryDisplayOrder?: number;
    familyId?: string | null;
    familyCode?: string | null;
    familyName: string | null;
    familyScopeDescription?: string | null;
    groupVariantsInDocuments?: boolean;
    groupVariantsInPdf?: boolean;
    sharedBoqDescription?: string | null;
    variantLabel?: string | null;
    specificationValues?: Record<string, string> | null;
    familySpecsMeta?: FamilySpecMetaItem[];
    hasCustomSpecificationOverride?: boolean;
    allowFractional: boolean;
    itemType?: string;
    defaultBoqVisibility?: string;
    catalogScope?: string;
  },
) {
  return {
    id: line.id,
    parentLineId: line.parentLineId ?? null,
    lineVisibility: (line.lineVisibility as 'customer' | 'internal_bundled') ?? 'customer',
    lineNumber: line.lineNumber,
    sortOrder: line.sortOrder,
    section: line.section,
    itemId: line.itemId,
    itemCode: line.itemCodeSnapshot,
    itemName: line.itemNameSnapshot,
    specification: line.specificationSnapshot,
    variantLabel: meta?.variantLabel ?? null,
    categoryName: meta?.categoryName ?? 'General',
    categoryDisplayOrder: meta?.categoryDisplayOrder ?? 0,
    familyId: meta?.familyId ?? null,
    familyCode: meta?.familyCode ?? null,
    familyName: meta?.familyName ?? null,
    familyScopeDescription: meta?.familyScopeDescription ?? meta?.sharedBoqDescription ?? null,
    familyGroupVariantsInDocuments:
      meta?.groupVariantsInDocuments ?? (meta?.familyId ? true : false),
    familyGroupVariantsInPdf: meta?.groupVariantsInPdf ?? false,
    sharedBoqDescription: meta?.sharedBoqDescription ?? null,
    specificationValues: meta?.specificationValues ?? null,
    familySpecsMeta: meta?.familySpecsMeta ?? [],
    hasCustomSpecificationOverride: meta?.hasCustomSpecificationOverride ?? false,
    allowFractional: meta?.allowFractional ?? true,
    itemType: meta?.itemType ?? 'standard',
    defaultBoqVisibility: meta?.defaultBoqVisibility ?? 'customer',
    catalogScope: (meta?.catalogScope as 'master' | 'draft_custom' | undefined) ?? 'master',
    brand: line.brand,
    model: line.model,
    unitId: line.unitId,
    unitSymbol: line.unitSymbolSnapshot,
    quantity: line.quantity,
    drawingReference: line.drawingReference,
    notes: line.notes,
    sourceRowIndex: line.sourceRowIndex ?? null,
    tenderSectionPath: line.tenderSectionPath ?? null,
    tenderItemCode: line.tenderItemCode ?? null,
    tenderDescription: line.tenderDescription ?? null,
    isRateOnly: line.isRateOnly ?? false,
    matchedVia: line.matchedVia ?? null,
    rowVersion: line.rowVersion,
    createdAt: line.createdAt,
    updatedAt: line.updatedAt,
  };
}

export class BoqService {
  constructor(private readonly database: Database = db) {}

  private async getDocumentBrandingPreview(companyId: string, fallbackCompanyName?: string) {
    if (typeof (this.database as { select?: unknown })?.select !== 'function') {
      const defaults = resolveCompanyQuotationSettings();
      return {
        defaultPdfTemplate: defaults.defaultPdfTemplate,
        sectionBandColor: defaults.sectionBandColor,
        subSectionBandColor: defaults.subSectionBandColor,
        totalRowColor: defaults.totalRowColor,
        headerMode: defaults.headerMode,
        showFooterBanner: defaults.showFooterBanner !== false,
        showSummaryCover: defaults.showSummaryCover ?? (defaults.defaultPdfTemplate === 'professional'),
        showBrochurePage: false,
        brochurePlacement: defaults.brochurePlacement ?? 'front_cover',
        repeatLetterheadMode: defaults.repeatLetterheadMode ?? 'every_page',
        repeatMetaBoxMode: defaults.repeatMetaBoxMode ?? 'first_page_only',
        termsPlacement: defaults.termsPlacement ?? 'after_summary',
        titles: defaults.titles,
        labels: defaults.labels,
        pdfColumns: defaults.pdfColumns,
        hasFullLetterhead: false,
        hasFullFooter: false,
        hasBrochurePage: false,
        hasLogo: false,
        hasSignature: false,
        hasStamp: false,
        brandingVersion: 1,
        senderName: fallbackCompanyName ?? activeCompanyProfile.defaults.defaultTradeName,
        senderTagline: null as string | null,
        senderAddress: null as string | null,
        senderContact: null as string | null,
        senderGstin: null as string | null,
      };
    }
    try {
      const row = await this.database
        .select()
        .from(companyCommercialSettings)
        .where(eq(companyCommercialSettings.companyId, companyId))
        .limit(1)
        .then((rows) => rows[0]);
      const resolved = resolveCompanyQuotationSettings(row?.quotationSettingsJsonb, {
        hasFullLetterhead: Boolean(row?.fullLetterheadStorageName),
        hasBrochure: Boolean(row?.brochureStorageName),
      });
      const senderContact = [row?.contactPhone, row?.contactEmail].filter(Boolean).join(' | ') || null;
      return {
        defaultPdfTemplate: resolved.defaultPdfTemplate,
        sectionBandColor: resolved.sectionBandColor,
        subSectionBandColor: resolved.subSectionBandColor,
        totalRowColor: resolved.totalRowColor,
        headerMode: resolved.headerMode,
        showFooterBanner: resolved.showFooterBanner !== false,
        showSummaryCover: resolved.showSummaryCover ?? (resolved.defaultPdfTemplate === 'professional'),
        showBrochurePage: Boolean(resolved.showBrochurePage && row?.brochureStorageName),
        brochurePlacement: resolved.brochurePlacement ?? 'front_cover',
        repeatLetterheadMode: resolved.repeatLetterheadMode ?? 'every_page',
        repeatMetaBoxMode: resolved.repeatMetaBoxMode ?? 'first_page_only',
        termsPlacement: resolved.termsPlacement ?? 'after_summary',
        titles: resolved.titles,
        labels: resolved.labels,
        pdfColumns: resolved.pdfColumns,
        hasFullLetterhead: Boolean(row?.fullLetterheadStorageName),
        hasFullFooter: Boolean(row?.fullFooterStorageName),
        hasBrochurePage: Boolean(row?.brochureStorageName),
        hasLogo: Boolean(row?.logoStorageName),
        hasSignature: Boolean(row?.signatureStorageName),
        hasStamp: Boolean(row?.stampStorageName),
        brandingVersion: row?.rowVersion ?? 1,
        senderName:
          row?.tradeName ||
          row?.legalName ||
          fallbackCompanyName ||
          activeCompanyProfile.defaults.defaultTradeName,
        senderTagline: row?.tagline ?? null,
        senderAddress: row?.addressLine ?? null,
        senderContact,
        senderGstin: row?.gstin ?? null,
      };
    } catch {
      const defaults = resolveCompanyQuotationSettings();
      return {
        defaultPdfTemplate: defaults.defaultPdfTemplate,
        sectionBandColor: defaults.sectionBandColor,
        subSectionBandColor: defaults.subSectionBandColor,
        totalRowColor: defaults.totalRowColor,
        headerMode: defaults.headerMode,
        showFooterBanner: defaults.showFooterBanner !== false,
        showSummaryCover: defaults.showSummaryCover ?? (defaults.defaultPdfTemplate === 'professional'),
        showBrochurePage: false,
        brochurePlacement: defaults.brochurePlacement ?? 'front_cover',
        repeatLetterheadMode: defaults.repeatLetterheadMode ?? 'every_page',
        repeatMetaBoxMode: defaults.repeatMetaBoxMode ?? 'first_page_only',
        termsPlacement: defaults.termsPlacement ?? 'after_summary',
        titles: defaults.titles,
        labels: defaults.labels,
        pdfColumns: defaults.pdfColumns,
        hasFullLetterhead: false,
        hasFullFooter: false,
        hasBrochurePage: false,
        hasLogo: false,
        hasSignature: false,
        hasStamp: false,
        brandingVersion: 1,
        senderName: fallbackCompanyName ?? activeCompanyProfile.defaults.defaultTradeName,
        senderTagline: null as string | null,
        senderAddress: null as string | null,
        senderContact: null as string | null,
        senderGstin: null as string | null,
      };
    }
  }

  private async buildTechnicalDocumentData(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    templateOverride?: PdfTemplateStyle,
  ) {
    const workspace = await this.getWorkspace(principal, jobId);
    const boq = workspace.boqs.find((entry) => entry.id === boqId);
    if (!boq) throw new NotFoundError('BOQ revision not found.');
    const [context, brandingPreview] = await Promise.all([
      createQuotationRepository(this.database).findContext(principal.companyId, jobId),
      this.getDocumentBrandingPreview(principal.companyId),
    ]);
    if (!context) throw new NotFoundError('BOQ customer not found.');
    const effectiveTemplate: PdfTemplateStyle =
      templateOverride ?? brandingPreview.defaultPdfTemplate;
    const childrenByParent = new Map<string, typeof boq.technicalLines>();
    for (const entry of boq.technicalLines) {
      if (entry.lineVisibility === 'internal_bundled' && entry.parentLineId) {
        const list = childrenByParent.get(entry.parentLineId) ?? [];
        list.push(entry);
        childrenByParent.set(entry.parentLineId, list);
      }
    }
    const mapTechPdfLine = (entry: typeof boq.technicalLines[number]) => ({
      ...entry,
      categoryDisplayOrder: entry.categoryDisplayOrder,
      familyId: entry.familyId,
      familyCode: entry.familyCode,
      familyName: entry.familyName,
      familyScopeDescription: entry.familyScopeDescription,
      groupVariantsInDocuments: entry.familyGroupVariantsInDocuments,
      groupVariantsInPdf: entry.familyGroupVariantsInPdf,
      sharedBoqDescription: entry.sharedBoqDescription,
      variantLabel: entry.variantLabel,
      specificationValues: entry.specificationValues,
      familySpecsMeta: entry.familySpecsMeta,
      hasCustomSpecificationOverride: entry.hasCustomSpecificationOverride,
      itemName: entry.lineVisibility === 'internal_bundled' ? `↳ [Bundled] ${entry.itemName}` : entry.itemName,
      brandName: entry.brand,
      supplyRate: '0',
      labourRate: '0',
      miscellaneousRate: '0',
      markupPercent: '0',
      markupAmount: '0',
      quotedUnitRate: '0',
      unitRate: '0',
      discountAmount: '0',
      lineTotal: '0',
      isRateOnly: entry.isRateOnly ?? false,
      tenderSectionPath: entry.tenderSectionPath ?? null,
      tenderItemCode: entry.tenderItemCode ?? null,
    });
    const lines = boq.technicalLines
      .filter((entry) => entry.lineVisibility !== 'internal_bundled')
      .map((entry) => ({
        ...mapTechPdfLine(entry),
        bundledChildren: (childrenByParent.get(entry.id) ?? []).map(mapTechPdfLine),
      }));
    return {
      boq,
      effectiveTemplate,
      doc: {
        quotationNumber: `BOQ R${boq.revisionNumber}`,
        revisionNumber: boq.revisionNumber,
        template: effectiveTemplate,
        headerMode: brandingPreview.headerMode,
        sectionBandColor: brandingPreview.sectionBandColor,
        subSectionBandColor: brandingPreview.subSectionBandColor,
        totalRowColor: brandingPreview.totalRowColor,
        showFooterBanner: brandingPreview.showFooterBanner,
        showSummaryCover:
          templateOverride && templateOverride !== brandingPreview.defaultPdfTemplate
            ? templateOverride === 'professional'
            : brandingPreview.showSummaryCover,
        showBrochurePage: brandingPreview.showBrochurePage,
        brochurePlacement: brandingPreview.brochurePlacement,
        repeatLetterheadMode: brandingPreview.repeatLetterheadMode,
        repeatMetaBoxMode: brandingPreview.repeatMetaBoxMode,
        termsPlacement: brandingPreview.termsPlacement,
        titles: brandingPreview.titles,
        labels: brandingPreview.labels,
        pdfColumns: brandingPreview.pdfColumns,
        showPrices: false,
        sectionOrder: boq.sectionOrder ?? null,
        preview: boq.status !== 'approved',
        details: { senderName: context.companyName },
        customerName: context.customerName,
        title: boq.title,
        currency: boq.estimateCurrency,
        ...quotationDefaults,
        subtotal: '0',
        grandTotal: '0',
        lineDiscountTotal: '0',
        additionalDiscount: '0',
        taxLabel: null,
        taxAmount: '0',
        roundingAdjustment: '0',
        lines,
      },
    };
  }

  async exportPdf(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    templateOverride?: PdfTemplateStyle,
  ) {
    const { effectiveTemplate, doc } = await this.buildTechnicalDocumentData(
      principal,
      jobId,
      boqId,
      templateOverride,
    );
    return getPdfTemplates(activeCompanyProfile, { boqPdf: effectiveTemplate }).boqPdf(
      doc,
      principal.companyId,
    );
  }

  async exportCustomerExcel(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
  ) {
    const { boq, doc } = await this.buildTechnicalDocumentData(principal, jobId, boqId);
    const buffer = await renderCustomerBoqOrQuotationExcel({
      mode: 'boq',
      doc,
    });
    return {
      buffer,
      filename: `BOQ-R${boq.revisionNumber}-Customer.xlsx`,
    };
  }

  async exportTechnicalExcel(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
  ) {
    const workspace = await this.getWorkspace(principal, jobId);
    const boq = workspace.boqs.find((entry) => entry.id === boqId);
    if (!boq) throw new NotFoundError('BOQ revision not found.');
    const buffer = await renderTechnicalBoqExcel({
      title: `${workspace.job.title} — ${boq.title} (Rev ${boq.revisionNumber})`,
      subtitle: `Lead: ${workspace.job.leadNumber} · Customer: ${workspace.job.customerName ?? '—'} · Status: ${boq.status}`,
      sectionOrder: boq.sectionOrder ?? null,
      lines: boq.technicalLines.map((l) => ({
        id: l.id,
        parentLineId: l.parentLineId,
        lineVisibility: l.lineVisibility,
        section: l.section,
        itemCode: l.itemCode,
        itemName: l.itemName,
        specification: l.specification,
        quantity: l.quantity,
        unitSymbol: l.unitSymbol,
        notes: l.notes,
      })),
    });
    return {
      buffer,
      filename: `BOQ-R${boq.revisionNumber}-Technical.xlsx`,
    };
  }

  async exportTemplateExcel(
    principal: AuthenticatedPrincipal,
    templateId: string,
  ) {
    const template = await this.getTemplate(principal, templateId);
    const templateTitle = `${template.code} — ${template.name}`;
    const buffer = await renderTechnicalBoqExcel({
      title: `BOQ Template: ${templateTitle}`,
      subtitle: `Sector: ${template.sectorName ?? '—'} · Status: ${template.status}`,
      sectionOrder: template.sectionOrder ?? null,
      lines: template.items.map((item) => ({
        id: item.id,
        parentLineId: item.parentLineId,
        lineVisibility: (item.lineVisibility === 'internal_bundled'
          ? 'internal_bundled'
          : 'customer') as 'customer' | 'internal_bundled',
        section: item.section,
        itemCode: item.itemCode,
        itemName: item.itemName,
        specification: item.specification,
        quantity: item.defaultQuantity,
        unitSymbol: item.unitSymbol,
        notes: item.notes,
      })),
    });
    return {
      buffer,
      filename: `${template.code || 'BOQ-Template'}.xlsx`,
    };
  }

  private async job(principal: AuthenticatedPrincipal, jobId: string) {
    if (principal.mustChangePassword) throw new ForbiddenError('Change the temporary password before using this feature.');
    if (![
      'engineering.design.write',
      'engineering.design.review',
      'engineering.design.customer_decision',
      'engineering.quotation.read',
      'engineering.quotation.write',
      'engineering.estimate.read',
    ].some((permission) => hasPermission(principal, permission))) throw new ForbiddenError();
    const job = await createEngineeringRepository(this.database).findJob(
      { companyId: principal.companyId, userId: principal.userId }, jobId,
    );
    if (!job) throw new NotFoundError('Design job not found.');
    return job;
  }

  private async designer(principal: AuthenticatedPrincipal, jobId: string) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    if (!isAdministrator(principal) && (!job.designerUserId || job.designerUserId !== principal.userId)) {
      throw new ForbiddenError('Only the assigned design engineer can enter BOQ quantities.');
    }
    return job;
  }

  async getWorkspace(principal: AuthenticatedPrincipal, jobId: string) {
    const job = await this.job(principal, jobId);
    const repository = createBoqRepository(this.database);
    const isAdmin = isAdministrator(principal);
    const [revisions, availableTemplates, eligibleDesignRevisions, categoriesAndFamilies, documentBranding] = await Promise.all([
      repository.listRevisions(principal.companyId, jobId),
      repository.listActiveTemplatesSummary(principal.companyId),
      repository.listEligibleDesignRevisions(principal.companyId, jobId),
      typeof repository.listActiveCategoriesAndFamilies === 'function'
        ? repository.listActiveCategoriesAndFamilies(principal.companyId)
        : Promise.resolve({ categories: [], families: [] }),
      this.getDocumentBrandingPreview(principal.companyId),
    ]);
    const boqs = await Promise.all(revisions.map(async (revision) => {
      const [rawLines, lineMeta, reviews] = await Promise.all([
        repository.listLines(principal.companyId, revision.id),
        repository.listLineMeta(principal.companyId, revision.id),
        repository.listReviews(principal.companyId, revision.id),
      ]);
      const metaMap = new Map(lineMeta.map((entry) => [entry.lineId, entry]));
      const technicalLines = rawLines.map((line) => publicTechnicalLine(line, metaMap.get(line.id)));
      const awaitHeadReview =
        revision.status === 'design_head_review' ||
        (revision.status === 'submitted' && !revision.templateId);
      const canEditQuantity = revision.status === 'draft' && (job.designerUserId === principal.userId || isAdmin);
      const isSelfSubmittedByHead =
        job.designerUserId === job.designHeadUserId ||
        revision.createdByUserId === job.designHeadUserId ||
        revision.submittedByUserId === job.designHeadUserId;
      const isSelfPrepared =
        revision.createdByUserId === principal.userId ||
        revision.submittedByUserId === principal.userId ||
        (awaitHeadReview && !isAdmin
          ? await repository.hasContributor(principal.companyId, revision.id, principal.userId)
          : false);
      const canDesignHeadReview =
        awaitHeadReview &&
        hasPermission(principal, 'engineering.design.review') &&
        (isAdmin || ((job.designHeadUserId === principal.userId || isSelfSubmittedByHead) && !isSelfPrepared));
      return {
        ...revision,
        sectionOrder: revision.sectionOrderJsonb ?? null,
        technicalLines,
        reviews,
        canEditQuantity,
        canDesignHeadReview,
        canViewEstimate: false,
        canEditCosting: false,
        canPurchaseReview: false,
        canFinalReview: false,
        canReassignChain: false,
        hasStaleRates: false,
        staleLineIds: [] as string[],
        staleEstimateLineIds: [] as string[],
      };
    }));
    const hasDraftBoq = revisions.some((item) => item.status === 'draft');
    const hasApprovedBoq = revisions.some((item) => item.status === 'approved');
    const latestBoq = revisions[0];
    const latestDesignId = eligibleDesignRevisions[0]?.id;
    const canCreateBoq =
      Boolean(latestDesignId) &&
      !hasDraftBoq &&
      !hasApprovedBoq &&
      hasPermission(principal, 'engineering.design.write') &&
      (isAdmin || job.designerUserId === principal.userId) &&
      (revisions.length === 0 || latestBoq!.status === 'returned');
    return {
      job,
      eligibleDesignRevisions,
      availableTemplates,
      categories: categoriesAndFamilies.categories,
      families: categoriesAndFamilies.families,
      canCreateBoq,
      boqs,
      documentBranding,
    };
  }

  async resolveJobIdForBoq(principal: AuthenticatedPrincipal, boqId: string) {
    const revision = await createBoqRepository(this.database).findRevisionById(principal.companyId, boqId);
    if (!revision) throw new NotFoundError('BOQ revision not found.');
    return revision.designJobId;
  }

  async listCatalog(principal: AuthenticatedPrincipal, jobId: string, search?: string) {
    await this.job(principal, jobId);
    return createBoqRepository(this.database).listActiveItems(principal.companyId, search);
  }

  async listTemplates(principal: AuthenticatedPrincipal, query: TemplateListQuery) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    const repository = createBoqRepository(this.database);
    const statusFilter =
      query.status ?? (query.isActive === true ? 'active' : query.isActive === false ? 'inactive' : undefined);
    const result = await repository.listTemplates(principal.companyId, {
      search: query.search,
      sectorId: query.sectorId ?? query.marketSector,
      purposeId: query.purposeId ?? query.leadPurpose,
      status: statusFilter,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return {
      ...result,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getTemplate(principal: AuthenticatedPrincipal, templateId: string) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    const repository = createBoqRepository(this.database);
    const template = await repository.findTemplateDetail(principal.companyId, templateId);
    if (!template) throw new NotFoundError('BOQ template not found.');
    const items = await repository.listTemplateItems(principal.companyId, templateId);
    return { ...template, items };
  }

  async listTemplateCatalog(
    principal: AuthenticatedPrincipal,
    query: { search?: string; categoryId?: string; familyId?: string; page: number; limit: number },
  ) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    const repository = createBoqRepository(this.database);
    const result = await repository.searchActiveItems(principal.companyId, {
      search: query.search,
      categoryId: query.categoryId,
      familyId: query.familyId,
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
    });
    return { ...result, page: query.page, limit: query.limit };
  }

  async templateOptions(principal: AuthenticatedPrincipal) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    const crm = createCrmRepository(this.database);
    const boq = createBoqRepository(this.database);
    const [sectors, purposes, meta, items] = await Promise.all([
      crm.listMarketSectors(principal.companyId),
      crm.listLeadPurposes(principal.companyId),
      boq.listActiveCategoriesAndFamilies(principal.companyId),
      boq.listActiveItems(principal.companyId),
    ]);
    return {
      sectors,
      purposes,
      categories: meta.categories,
      families: meta.families,
      items,
      costingUsers: [],
      purchaseHeads: [],
      adminApprovers: [],
    };
  }

  async saveTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string | undefined,
    input: TemplateInput,
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    if (templateId && !input.expectedVersion) {
      throw validationError('expectedVersion is required when updating a BOQ template.');
    }
    const repository = createBoqRepository(this.database);
    const crm = createCrmRepository(this.database);
    const [sector, purpose, existingTemplate, catalogItems] = await Promise.all([
      crm.findMarketSector(principal.companyId, input.sectorId),
      input.purposeId ? crm.findLeadPurpose(principal.companyId, input.purposeId) : Promise.resolve(undefined),
      templateId ? repository.findTemplate(principal.companyId, templateId) : Promise.resolve(undefined),
      Promise.all(input.items.map((item) => repository.findActiveItem(principal.companyId, item.itemId))),
    ]);
    if (templateId && !existingTemplate) throw new NotFoundError('BOQ template not found.');
    if (!sector || sector.status !== 'active') throw validationError('Choose an active market sector.');
    if (input.purposeId && (!purpose || purpose.status !== 'active')) {
      throw validationError('Choose an active lead purpose.');
    }
    for (let index = 0; index < input.items.length; index += 1) {
      const catalogItem = catalogItems[index];
      const entry = input.items[index]!;
      if (!catalogItem) throw validationError('Every template item must be active and use an active unit.');
      if (!catalogItem.allowFractional && !new Decimal(entry.defaultQuantity).isInteger()) {
        throw validationError(`${catalogItem.name}: ${catalogItem.unitName} quantities must be whole numbers.`);
      }
    }
    const resolvedCode =
      input.code ?? existingTemplate?.code ?? `TPL-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const existingWithCode = await repository.findTemplateByCode(principal.companyId, resolvedCode);
    if (existingWithCode && existingWithCode.id !== templateId) {
      throw new ConflictError(`BOQ template code ${resolvedCode} is already in use.`);
    }

    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const values = {
        sectorId: input.sectorId,
        purposeId: input.purposeId ?? null,
        code: resolvedCode,
        name: input.name,
        description: input.description ?? null,
        sectionOrderJsonb: input.sectionOrder !== undefined ? (normalizeSectionOrder(input.sectionOrder) ?? null) : existingTemplate?.sectionOrderJsonb ?? null,
        costingUserId: input.costingUserId ?? null,
        purchaseHeadUserId: input.purchaseHeadUserId ?? null,
        adminApproverUserId: input.adminApproverUserId ?? null,
        status: input.status ?? existingTemplate?.status ?? 'active',
      };
      const template = templateId
        ? await tx.updateTemplate(principal.companyId, templateId, input.expectedVersion!, values)
        : await tx.createTemplate({
            companyId: principal.companyId,
            ...values,
            createdByUserId: principal.userId,
          });
      if (!template) throw new ConflictError('The BOQ template changed. Refresh and try again.');
      await tx.replaceTemplateItems(principal.companyId, template.id, input.items);
      const [detail, templateItems] = await Promise.all([
        tx.findTemplateDetail(principal.companyId, template.id),
        tx.listTemplateItems(principal.companyId, template.id),
      ]);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: templateId ? 'engineering.boq_template_updated' : 'engineering.boq_template_created',
        targetType: 'boq_template',
        targetId: template.id,
        requestId,
        metadata: { sectorId: input.sectorId, purposeId: input.purposeId ?? null, code: resolvedCode, itemCount: input.items.length },
      });
      return { ...(detail ?? template), items: templateItems };
    });
  }

  async cloneTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string,
    input: { name?: string; code?: string },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    const repository = createBoqRepository(this.database);
    const source = await repository.findTemplate(principal.companyId, templateId);
    if (!source) throw new NotFoundError('BOQ template not found.');
    const sourceItems = await repository.listTemplateItems(principal.companyId, templateId);
    const cloneCode = input.code ?? `TPL-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    if (await repository.findTemplateByCode(principal.companyId, cloneCode)) {
      throw new ConflictError(`BOQ template code ${cloneCode} is already in use.`);
    }
    const baseName = source.name.slice(0, 152).trim();
    const cloneName = input.name ?? `${baseName} (Copy)`;

    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const cloned = await tx.createTemplate({
        companyId: principal.companyId,
        sectorId: source.sectorId,
        purposeId: source.purposeId,
        code: cloneCode,
        name: cloneName,
        description: source.description,
        sectionOrderJsonb: source.sectionOrderJsonb ?? null,
        costingUserId: source.costingUserId,
        purchaseHeadUserId: source.purchaseHeadUserId,
        adminApproverUserId: source.adminApproverUserId,
        status: 'draft',
        createdByUserId: principal.userId,
      });
      if (sourceItems.length > 0) {
        const hasNested = sourceItems.some(
          (entry) => entry.lineVisibility === 'internal_bundled' || Boolean(entry.parentLineId),
        );
        await tx.replaceTemplateItems(
          principal.companyId,
          cloned.id,
          sourceItems.map((entry) => ({
            ...(hasNested
              ? {
                  clientId: entry.id,
                  parentClientId: entry.parentLineId ?? null,
                  lineVisibility: (entry.lineVisibility as 'customer' | 'internal_bundled') ?? 'customer',
                }
              : {}),
            itemId: entry.itemId,
            section: entry.section,
            defaultQuantity: entry.defaultQuantity,
            notes: entry.notes,
          })),
        );
      }
      const [detail, clonedItems] = await Promise.all([
        tx.findTemplateDetail(principal.companyId, cloned.id),
        tx.listTemplateItems(principal.companyId, cloned.id),
      ]);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_template_cloned',
        targetType: 'boq_template',
        targetId: cloned.id,
        requestId,
        metadata: { sourceTemplateId: source.id, code: cloneCode, itemCount: clonedItems.length },
      });
      return { ...(detail ?? cloned), items: clonedItems };
    });
  }

  async syncTemplateItems(
    principal: AuthenticatedPrincipal,
    templateId: string,
    input: { rowVersion: number; sectionOrder?: string[] | null; lines: BoqSyncLineInput[] },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    validateNestedSyncLines(input.lines);

    const repository = createBoqRepository(this.database);
    const activeItems = await repository.findActiveItemsByIds(
      principal.companyId,
      [...new Set(input.lines.map((line) => line.itemId))],
    );
    const itemMap = new Map(activeItems.map((item) => [item.id, item]));
    for (const line of input.lines) {
      const catalogItem = itemMap.get(line.itemId);
      if (!catalogItem) {
        throw validationError('Every template item must be active and use an active unit.');
      }
      if (catalogItem.unitId !== line.unitId) {
        throw validationError(`${catalogItem.name}: unitId does not match the active catalogue unit.`);
      }
      const qty = new Decimal(line.quantity);
      if (qty.lte(0)) {
        throw validationError(`${catalogItem.name}: template default quantity must be greater than zero.`);
      }
      if (!catalogItem.allowFractional && !qty.isInteger()) {
        throw validationError(`${catalogItem.name}: ${catalogItem.unitName} quantities must be whole numbers.`);
      }
    }

    const sorted = input.lines
      .map((line, originalIndex) => ({ line, originalIndex }))
      .sort((a, b) => a.line.sortOrder - b.line.sortOrder || a.originalIndex - b.originalIndex)
      .map((entry, idx) => ({ ...entry.line, normalizedOrder: idx + 1 }));

    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const existingTemplate = await tx.findTemplate(principal.companyId, templateId);
      if (!existingTemplate) throw new NotFoundError('BOQ template not found.');
      if (!['draft', 'active'].includes(existingTemplate.status)) {
        throw new ConflictError('Inactive BOQ templates cannot be edited. Clone or reactivate first.');
      }
      const normalizedSectionOrder = normalizeSectionOrder(input.sectionOrder);
      const bumped = await tx.bumpTemplateForSync(principal.companyId, templateId, input.rowVersion, normalizedSectionOrder);
      if (!bumped) {
        throw new ConflictError('The BOQ template changed before this update (409 Conflict). Refresh and try again.');
      }

      const existingIds = new Set(await tx.listTemplateItemIds(principal.companyId, templateId));
      for (const line of sorted) {
        if (line.id && !existingIds.has(line.id)) {
          throw validationError('One or more line IDs do not belong to this BOQ template.');
        }
      }

      await tx.offsetTemplateItemSortOrders(principal.companyId, templateId);

      const clientToDbId = new Map<string, string>();
      const keptIds: string[] = [];

      // Pass 1: Upsert customer (parent) lines
      for (const line of sorted) {
        if (line.lineVisibility !== 'customer') continue;
        const payload = {
          parentLineId: null,
          lineVisibility: 'customer' as const,
          itemId: line.itemId,
          section: line.sectionName?.trim() || 'General',
          sortOrder: line.normalizedOrder,
          defaultQuantity: new Decimal(line.quantity).toFixed(4),
          notes: line.notes?.trim() ? line.notes.trim() : null,
        };
        const persisted = line.id && existingIds.has(line.id)
          ? await tx.updateTemplateItem(principal.companyId, templateId, line.id, payload)
          : await tx.createTemplateItem({
              companyId: principal.companyId,
              templateId,
              ...payload,
            });
        clientToDbId.set(line.clientId, persisted.id);
        keptIds.push(persisted.id);
      }

      // Pass 2: Upsert internal_bundled (child) lines
      for (const line of sorted) {
        if (line.lineVisibility !== 'internal_bundled') continue;
        const parentDbId = line.parentClientId ? clientToDbId.get(line.parentClientId) : undefined;
        if (!parentDbId) {
          throw validationError('Bundled accessory parent line could not be resolved.');
        }
        const payload = {
          parentLineId: parentDbId,
          lineVisibility: 'internal_bundled' as const,
          itemId: line.itemId,
          section: line.sectionName?.trim() || 'General',
          sortOrder: line.normalizedOrder,
          defaultQuantity: new Decimal(line.quantity).toFixed(4),
          notes: line.notes?.trim() ? line.notes.trim() : null,
        };
        const persisted = line.id && existingIds.has(line.id)
          ? await tx.updateTemplateItem(principal.companyId, templateId, line.id, payload)
          : await tx.createTemplateItem({
              companyId: principal.companyId,
              templateId,
              ...payload,
            });
        keptIds.push(persisted.id);
      }

      // Pass 3: Delete removed lines
      await tx.deleteTemplateItemsNotIn(principal.companyId, templateId, keptIds);

      const [detail, items] = await Promise.all([
        tx.findTemplateDetail(principal.companyId, templateId),
        tx.listTemplateItems(principal.companyId, templateId),
      ]);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_template_items_synced',
        targetType: 'boq_template',
        targetId: templateId,
        requestId,
        metadata: { rowVersion: bumped.rowVersion, itemCount: items.length },
      });
      return { rowVersion: bumped.rowVersion, template: detail ?? bumped, items };
    });
  }

  async syncBoqLines(
    principal: AuthenticatedPrincipal,
    boqId: string,
    input: { rowVersion: number; sectionOrder?: string[] | null; lines: BoqSyncLineInput[] },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    validateNestedSyncLines(input.lines);

    const repository = createBoqRepository(this.database);
    const rev = await repository.findRevisionById(principal.companyId, boqId);
    if (!rev) throw new NotFoundError('BOQ revision not found.');
    await this.designer(principal, rev.designJobId);
    if (!['draft', 'returned'].includes(rev.status)) {
      throw new ConflictError('Technical quantities are frozen after submission.');
    }

    const activeItems = await repository.findActiveItemsByIds(
      principal.companyId,
      [...new Set(input.lines.map((line) => line.itemId))],
    );
    const itemMap = new Map(activeItems.map((item) => [item.id, item]));
    for (const line of input.lines) {
      const catalogItem = itemMap.get(line.itemId);
      if (!catalogItem) {
        throw validationError('Every BOQ item must be active and use an active unit.');
      }
      if (catalogItem.unitId !== line.unitId) {
        throw validationError(`${catalogItem.name}: unitId does not match the active catalogue unit.`);
      }
      const qty = new Decimal(line.quantity);
      if (qty.isNegative()) {
        throw validationError(`${catalogItem.name}: quantity cannot be negative.`);
      }
      if (!catalogItem.allowFractional && !qty.isInteger()) {
        throw validationError(`${catalogItem.name}: ${catalogItem.unitName} quantities must be whole numbers.`);
      }
    }

    const sorted = input.lines
      .map((line, originalIndex) => ({ line, originalIndex }))
      .sort((a, b) => a.line.sortOrder - b.line.sortOrder || a.originalIndex - b.originalIndex)
      .map((entry, idx) => ({ ...entry.line, normalizedOrder: idx + 1 }));

    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const normalizedSectionOrder = normalizeSectionOrder(input.sectionOrder);
      const bumped = await tx.bumpRevisionForSync(principal.companyId, boqId, input.rowVersion, normalizedSectionOrder);
      if (!bumped) {
        throw new ConflictError('The BOQ changed before this update (409 Conflict). Refresh and try again.');
      }

      const existingLines = await tx.listLines(principal.companyId, boqId);
      const existingIds = new Set(existingLines.map((l) => l.id));
      const existingItemIdByLineId = new Map(existingLines.map((l) => [l.id, l.itemId]));
      const swappedLineIds: string[] = [];
      for (const line of sorted) {
        if (line.id && !existingIds.has(line.id)) {
          throw validationError('One or more line IDs do not belong to this BOQ revision.');
        }
        if (line.id && existingItemIdByLineId.get(line.id) !== line.itemId) {
          swappedLineIds.push(line.id);
        }
      }

      await tx.offsetBoqLineOrders(principal.companyId, boqId);

      const clientToDbId = new Map<string, string>();
      const keptIds: string[] = [];

      // Pass 1: Upsert customer (parent) lines
      for (const line of sorted) {
        if (line.lineVisibility !== 'customer') continue;
        const catalogItem = itemMap.get(line.itemId)!;
        const itemChanged = Boolean(line.id && existingItemIdByLineId.get(line.id) !== catalogItem.id);
        const spec = line.description?.trim()
          || catalogItem.specification
          || 'As per approved design and active item master.';
        const payload = {
          parentLineId: null,
          lineVisibility: 'customer' as const,
          lineNumber: line.normalizedOrder,
          sortOrder: line.normalizedOrder,
          section: line.sectionName?.trim() || catalogItem.categoryName || 'General',
          itemId: catalogItem.id,
          itemCodeSnapshot: catalogItem.code,
          itemNameSnapshot: catalogItem.name,
          specificationSnapshot: spec,
          ...(itemChanged ? { brand: null, model: null } : {}),
          unitId: catalogItem.unitId,
          unitSymbolSnapshot: catalogItem.unitSymbol,
          quantity: new Decimal(line.quantity).toFixed(4),
          notes: line.notes?.trim() ? line.notes.trim() : null,
        };
        const persisted = line.id && existingIds.has(line.id)
          ? await tx.updateLineUnchecked(principal.companyId, boqId, line.id, payload)
          : await tx.createLine({
              companyId: principal.companyId,
              boqRevisionId: boqId,
              ...payload,
            });
        clientToDbId.set(line.clientId, persisted!.id);
        keptIds.push(persisted!.id);
      }

      // Pass 2: Upsert internal_bundled (child) lines
      for (const line of sorted) {
        if (line.lineVisibility !== 'internal_bundled') continue;
        const parentDbId = line.parentClientId ? clientToDbId.get(line.parentClientId) : undefined;
        if (!parentDbId) {
          throw validationError('Bundled accessory parent line could not be resolved.');
        }
        const catalogItem = itemMap.get(line.itemId)!;
        const itemChanged = Boolean(line.id && existingItemIdByLineId.get(line.id) !== catalogItem.id);
        const spec = line.description?.trim()
          || catalogItem.specification
          || 'As per approved design and active item master.';
        const payload = {
          parentLineId: parentDbId,
          lineVisibility: 'internal_bundled' as const,
          lineNumber: line.normalizedOrder,
          sortOrder: line.normalizedOrder,
          section: line.sectionName?.trim() || catalogItem.categoryName || 'General',
          itemId: catalogItem.id,
          itemCodeSnapshot: catalogItem.code,
          itemNameSnapshot: catalogItem.name,
          specificationSnapshot: spec,
          ...(itemChanged ? { brand: null, model: null } : {}),
          unitId: catalogItem.unitId,
          unitSymbolSnapshot: catalogItem.unitSymbol,
          quantity: new Decimal(line.quantity).toFixed(4),
          notes: line.notes?.trim() ? line.notes.trim() : null,
        };
        const persisted = line.id && existingIds.has(line.id)
          ? await tx.updateLineUnchecked(principal.companyId, boqId, line.id, payload)
          : await tx.createLine({
              companyId: principal.companyId,
              boqRevisionId: boqId,
              ...payload,
            });
        keptIds.push(persisted!.id);
      }

      // Clear stale costing snapshots on any BOQ line whose itemId was swapped
      let clearedCostSnapshots = 0;
      if (swappedLineIds.length > 0) {
        clearedCostSnapshots = await tx.clearEstimateSnapshotsForBoqLines(
          principal.companyId,
          boqId,
          swappedLineIds,
        );
      }

      // Pass 3: Delete removed lines
      await tx.deleteBoqLinesNotIn(principal.companyId, boqId, keptIds);

      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_lines_synced',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: {
          designJobId: rev.designJobId,
          rowVersion: bumped.rowVersion,
          lineCount: keptIds.length,
          swappedLineCount: swappedLineIds.length,
          clearedCostSnapshots,
        },
      });
      return { rowVersion: bumped.rowVersion, sectionOrder: bumped.sectionOrderJsonb ?? null, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async updateTemplateStatus(
    principal: AuthenticatedPrincipal,
    templateId: string,
    input: { status: 'draft' | 'active' | 'inactive'; expectedVersion: number },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.boq.template.manage')) throw new ForbiddenError();
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const existing = await tx.findTemplate(principal.companyId, templateId);
      if (!existing) throw new NotFoundError('BOQ template not found.');
      const updated = await tx.updateTemplate(principal.companyId, templateId, input.expectedVersion, {
        status: input.status,
      });
      if (!updated) throw new ConflictError('The BOQ template changed. Refresh and try again.');
      const detail = await tx.findTemplateDetail(principal.companyId, templateId);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_template_status_updated',
        targetType: 'boq_template',
        targetId: templateId,
        requestId,
        metadata: { previousStatus: existing.status, status: input.status },
      });
      return detail ?? updated;
    });
  }

  async createRevision(
    principal: AuthenticatedPrincipal,
    jobId: string,
    input: { designRevisionId: string; sourceBoqRevisionId?: string; templateId?: string; startBlank?: boolean; title: string; changeSummary: string },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const repository = createBoqRepository(this.database);
    const designRevision = await createEngineeringRepository(this.database)
      .findRevision(principal.companyId, jobId, input.designRevisionId);
    if (!designRevision || designRevision.status !== 'customer_approved') {
      throw validationError('Choose a customer-approved design revision.');
    }
    let templateResult:
      | { template: { id: string; name: string; sectionOrderJsonb: string[] | null }; sectorName: string }
      | null = null;
    let templateItems: Awaited<ReturnType<typeof repository.listTemplateItems>> = [];
    if (!input.startBlank) {
      if (input.templateId) {
        const detail = await repository.findTemplateDetail(principal.companyId, input.templateId);
        templateResult = detail && detail.status === 'active'
          ? {
              template: {
                id: detail.id,
                name: detail.name,
                sectionOrderJsonb: detail.sectionOrder,
              },
              sectorName: detail.sectorName,
            }
          : null;
      } else {
        const active = await repository.findActiveTemplateForJob(principal.companyId, jobId);
        templateResult = active
          ? {
              template: {
                id: active.template.id,
                name: active.template.name,
                sectionOrderJsonb: active.template.sectionOrderJsonb,
              },
              sectorName: active.sectorName,
            }
          : null;
      }
      if (!templateResult) {
        throw new ConflictError('No active BOQ template is configured for this lead market sector. Ask an engineering admin to configure one.');
      }
      templateItems = await repository.listTemplateItems(principal.companyId, templateResult.template.id);
      if (templateItems.length === 0 || templateItems.some((item) => item.itemStatus !== 'active' || item.unitStatus !== 'active')) {
        throw new ConflictError('The sector BOQ template has no usable active items. Ask an engineering admin to update it.');
      }
    }
    const existing = await repository.listRevisions(principal.companyId, jobId);
    if (existing.some((revision) => revision.status === 'draft')) {
      throw new ConflictError('This design job already has a draft BOQ.');
    }
    if (existing.some((revision) => revision.status === 'approved')) {
      throw new ConflictError('An approved BOQ already exists for this design job. Proceed to Quotation for commercial pricing.');
    }
    if (existing.length > 0 && existing[0]!.status !== 'returned') {
      throw new ConflictError('Create a new BOQ revision only after the current submission is returned.');
    }
    const source = input.sourceBoqRevisionId
      ? await repository.findRevision(principal.companyId, jobId, input.sourceBoqRevisionId)
      : undefined;
    if (input.sourceBoqRevisionId && (!source || source.status !== 'returned')) {
      throw validationError('Only a returned BOQ revision can supply previous quantities.');
    }

    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const created = await tx.createRevision({
        companyId: principal.companyId,
        designJobId: jobId,
        designRevisionId: input.designRevisionId,
        templateId: templateResult?.template.id ?? null,
        templateNameSnapshot: templateResult?.template.name ?? null,
        sectionOrderJsonb: source?.sectionOrderJsonb ?? templateResult?.template.sectionOrderJsonb ?? null,
        costingUserId: null,
        purchaseHeadUserId: null,
        adminApproverUserId: null,
        revisionNumber: await tx.nextRevisionNumber(principal.companyId, jobId),
        title: input.title,
        changeSummary: input.changeSummary,
        calculationVersion: 'technical-only-v1',
        createdByUserId: principal.userId,
      });
      const previousQuantities = new Map<string, string>();
      if (source) {
        for (const line of await tx.listLines(principal.companyId, source.id)) {
          previousQuantities.set(line.itemId, line.quantity);
        }
      }
      const templateIdToBoqLineId = new Map<string, string>();
      for (const [index, templateItem] of templateItems.entries()) {
        if ((templateItem.lineVisibility ?? 'customer') !== 'customer') continue;
        const createdLine = await tx.createLine({
          companyId: principal.companyId,
          boqRevisionId: created.id,
          parentLineId: null,
          lineVisibility: 'customer',
          lineNumber: index + 1,
          sortOrder: index + 1,
          section: templateItem.section,
          itemId: templateItem.itemId,
          itemCodeSnapshot: templateItem.itemCode,
          itemNameSnapshot: templateItem.itemName,
          specificationSnapshot: templateItem.specification ?? 'As per approved design and active item master.',
          unitId: templateItem.unitId,
          unitSymbolSnapshot: templateItem.unitSymbol,
          quantity: previousQuantities.get(templateItem.itemId) ?? templateItem.defaultQuantity ?? '0.0000',
          notes: templateItem.notes ?? 'Selected automatically from the sector BOQ template.',
        });
        templateIdToBoqLineId.set(templateItem.id, createdLine.id);
      }
      for (const [index, templateItem] of templateItems.entries()) {
        if (templateItem.lineVisibility !== 'internal_bundled') continue;
        const parentBoqLineId = templateItem.parentLineId ? templateIdToBoqLineId.get(templateItem.parentLineId) ?? null : null;
        await tx.createLine({
          companyId: principal.companyId,
          boqRevisionId: created.id,
          parentLineId: parentBoqLineId,
          lineVisibility: parentBoqLineId ? 'internal_bundled' : 'customer',
          lineNumber: index + 1,
          sortOrder: index + 1,
          section: templateItem.section,
          itemId: templateItem.itemId,
          itemCodeSnapshot: templateItem.itemCode,
          itemNameSnapshot: templateItem.itemName,
          specificationSnapshot: templateItem.specification ?? 'As per approved design and active item master.',
          unitId: templateItem.unitId,
          unitSymbolSnapshot: templateItem.unitSymbol,
          quantity: previousQuantities.get(templateItem.itemId) ?? templateItem.defaultQuantity ?? '0.0000',
          notes: templateItem.notes ?? 'Selected automatically from the sector BOQ template.',
        });
      }
      await tx.addContributor(principal.companyId, created.id, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_revision_created_from_template',
        targetType: 'boq_revision',
        targetId: created.id,
        requestId,
        metadata: {
          designJobId: jobId,
          designRevisionId: input.designRevisionId,
          templateId: templateResult?.template.id ?? null,
          itemCount: templateItems.length,
          copiedQuantitiesFrom: source?.id,
        },
      });
      return created;
    });
  }

  private async revision(principal: AuthenticatedPrincipal, jobId: string, boqId: string) {
    await this.job(principal, jobId);
    const revision = await createBoqRepository(this.database).findRevision(principal.companyId, jobId, boqId);
    if (!revision) throw new NotFoundError('BOQ revision not found.');
    return revision;
  }

  async saveQuantity(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    lineId: string,
    input: { quantity: string; expectedBoqVersion: number; expectedLineVersion: number },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('Technical quantities are frozen after submission.');
    const repository = createBoqRepository(this.database);
    const existingLine = await repository.findLine(principal.companyId, boqId, lineId);
    if (!existingLine) throw new NotFoundError('BOQ line not found.');
    const unit = await createMastersRepository(this.database).findUnit(principal.companyId, existingLine.unitId);
    if (!unit) throw new ConflictError('The BOQ line unit is no longer available.');
    if (!unit.allowFractional && !new Decimal(input.quantity).isInteger()) {
      throw validationError(`${unit.name} quantities must be whole numbers.`);
    }
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      if (!await tx.bumpRevision(principal.companyId, boqId, input.expectedBoqVersion, 'draft')) {
        throw new ConflictError('The BOQ changed. Refresh and try again.');
      }
      const line = await tx.updateLine(principal.companyId, boqId, lineId, input.expectedLineVersion, {
        quantity: input.quantity,
      });
      if (!line) throw new ConflictError('The BOQ line changed. Refresh and try again.');
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_quantity_updated',
        targetType: 'boq_line',
        targetId: line.id,
        requestId,
        metadata: { designJobId: jobId, boqRevisionId: boqId, quantity: input.quantity },
      });
      return publicTechnicalLine(line);
    });
  }

  private async enrichedLines(repository: ReturnType<typeof createBoqRepository>, companyId: string, boqId: string) {
    const [lines, meta] = await Promise.all([repository.listLines(companyId, boqId), repository.listLineMeta(companyId, boqId)]);
    const metaMap = new Map(meta.map((entry) => [entry.lineId, entry]));
    return lines.map((line) => publicTechnicalLine(line, metaMap.get(line.id)));
  }

  async saveQuantitiesBatch(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    input: { expectedVersion: number; updates: Array<{ lineId: string; quantity: string }> },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('Technical quantities are frozen after submission.');
    const repository = createBoqRepository(this.database);
    const lines = await repository.listLines(principal.companyId, boqId);
    const lineMap = new Map(lines.map((line) => [line.id, line]));
    const units = await repository.listUnitsByIds(principal.companyId, [...new Set(lines.map((line) => line.unitId))]);
    const unitMap = new Map(units.map((unit) => [unit.id, unit]));
    for (const update of input.updates) {
      const existing = lineMap.get(update.lineId);
      if (!existing) throw new NotFoundError('One or more BOQ lines were not found.');
      const unit = unitMap.get(existing.unitId);
      if (!unit) throw new ConflictError('The BOQ line unit is no longer available.');
      const parsed = new Decimal(update.quantity);
      if (!unit.allowFractional && !parsed.isInteger()) {
        throw validationError(`${existing.itemNameSnapshot}: ${unit.name} quantities must be whole numbers.`);
      }
    }
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.bumpRevision(principal.companyId, boqId, input.expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');
      for (const update of input.updates) {
        await tx.updateLineUnchecked(principal.companyId, boqId, update.lineId, {
          quantity: new Decimal(update.quantity).toFixed(4),
        });
      }
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_quantities_batch_updated',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, count: input.updates.length },
      });
      return { rowVersion: updated.rowVersion, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async reorderLines(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    input: { expectedVersion: number; orderedLineIds: string[] },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('BOQ line order is frozen after submission.');
    const lines = await createBoqRepository(this.database).listLines(principal.companyId, boqId);
    const lineIds = new Set(lines.map((line) => line.id));
    if (input.orderedLineIds.length !== lines.length || input.orderedLineIds.some((id) => !lineIds.has(id))) {
      throw validationError('Ordered line IDs must match the exact lines present in this draft BOQ.');
    }
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.bumpRevision(principal.companyId, boqId, input.expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');
      await tx.renumberLines(principal.companyId, boqId, input.orderedLineIds);
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_lines_reordered',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, count: input.orderedLineIds.length },
      });
      return { rowVersion: updated.rowVersion, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async applyTemplate(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    input: { expectedVersion: number; templateId: string; mode: 'replace' | 'append' },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('BOQ templates can only be applied while in draft.');
    const repository = createBoqRepository(this.database);
    const template = await repository.findTemplate(principal.companyId, input.templateId);
    if (!template || template.status !== 'active') throw new NotFoundError('Selected BOQ template is unavailable or inactive.');
    const templateItems = (await repository.listTemplateItems(principal.companyId, template.id))
      .filter((item) => item.itemStatus === 'active' && item.unitStatus === 'active');
    if (templateItems.length === 0) throw validationError('The selected BOQ template has no active items.');

    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const existing = await tx.listLines(principal.companyId, boqId);
      const updated = input.mode === 'replace'
        ? await tx.updateRevisionMetadata(principal.companyId, boqId, input.expectedVersion, 'draft', {
            templateId: template.id,
            templateNameSnapshot: template.name,
            sectionOrderJsonb: template.sectionOrderJsonb ?? null,
          })
        : await tx.bumpRevision(principal.companyId, boqId, input.expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');

      if (input.mode === 'replace') {
        await tx.deleteAllLines(principal.companyId, boqId);
        const templateIdToBoqLineId = new Map<string, string>();
        for (const [index, item] of templateItems.entries()) {
          if ((item.lineVisibility ?? 'customer') !== 'customer') continue;
          const createdLine = await tx.createLine({
            companyId: principal.companyId,
            boqRevisionId: boqId,
            parentLineId: null,
            lineVisibility: 'customer',
            lineNumber: index + 1,
            sortOrder: index + 1,
            section: item.section,
            itemId: item.itemId,
            itemCodeSnapshot: item.itemCode,
            itemNameSnapshot: item.itemName,
            specificationSnapshot: item.specification ?? 'As per approved design and active item master.',
            unitId: item.unitId,
            unitSymbolSnapshot: item.unitSymbol,
            quantity: item.defaultQuantity ?? '0.0000',
            notes: item.notes ?? 'Applied from BOQ template.',
          });
          templateIdToBoqLineId.set(item.id, createdLine.id);
        }
        for (const [index, item] of templateItems.entries()) {
          if (item.lineVisibility !== 'internal_bundled') continue;
          const parentBoqLineId = item.parentLineId ? templateIdToBoqLineId.get(item.parentLineId) ?? null : null;
          await tx.createLine({
            companyId: principal.companyId,
            boqRevisionId: boqId,
            parentLineId: parentBoqLineId,
            lineVisibility: parentBoqLineId ? 'internal_bundled' : 'customer',
            lineNumber: index + 1,
            sortOrder: index + 1,
            section: item.section,
            itemId: item.itemId,
            itemCodeSnapshot: item.itemCode,
            itemNameSnapshot: item.itemName,
            specificationSnapshot: item.specification ?? 'As per approved design and active item master.',
            unitId: item.unitId,
            unitSymbolSnapshot: item.unitSymbol,
            quantity: item.defaultQuantity ?? '0.0000',
            notes: item.notes ?? 'Applied from BOQ template.',
          });
        }
      } else {
        const existingItemIds = new Set(existing.map((line) => line.itemId));
        const appendedParentIds = new Map<string, string>();
        let nextOrder = existing.length + 1;
        for (const item of templateItems) {
          if ((item.lineVisibility ?? 'customer') !== 'customer') continue;
          if (existingItemIds.has(item.itemId)) continue;
          const createdLine = await tx.createLine({
            companyId: principal.companyId,
            boqRevisionId: boqId,
            parentLineId: null,
            lineVisibility: 'customer',
            lineNumber: nextOrder,
            sortOrder: nextOrder,
            section: item.section,
            itemId: item.itemId,
            itemCodeSnapshot: item.itemCode,
            itemNameSnapshot: item.itemName,
            specificationSnapshot: item.specification ?? 'As per approved design and active item master.',
            unitId: item.unitId,
            unitSymbolSnapshot: item.unitSymbol,
            quantity: item.defaultQuantity ?? '0.0000',
            notes: item.notes ?? 'Appended from BOQ template.',
          });
          appendedParentIds.set(item.id, createdLine.id);
          nextOrder++;
        }
        for (const item of templateItems) {
          if (item.lineVisibility !== 'internal_bundled') continue;
          const parentBoqLineId = item.parentLineId ? appendedParentIds.get(item.parentLineId) : undefined;
          if (!parentBoqLineId) continue;
          await tx.createLine({
            companyId: principal.companyId,
            boqRevisionId: boqId,
            parentLineId: parentBoqLineId,
            lineVisibility: 'internal_bundled',
            lineNumber: nextOrder,
            sortOrder: nextOrder,
            section: item.section,
            itemId: item.itemId,
            itemCodeSnapshot: item.itemCode,
            itemNameSnapshot: item.itemName,
            specificationSnapshot: item.specification ?? 'As per approved design and active item master.',
            unitId: item.unitId,
            unitSymbolSnapshot: item.unitSymbol,
            quantity: item.defaultQuantity ?? '0.0000',
            notes: item.notes ?? 'Appended from BOQ template.',
          });
          nextOrder++;
        }
      }
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: `engineering.boq_template_${input.mode === 'replace' ? 'replaced' : 'appended'}`,
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, templateId: template.id, templateName: template.name, mode: input.mode },
      });
      return { revision: updated, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async addLines(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    rawInput: {
      expectedVersion: number;
      items?: Array<{ itemId: string; section?: string; quantity?: string; drawingReference?: string; notes?: string }>;
      itemId?: string;
      section?: string;
      quantity?: string;
      drawingReference?: string;
      notes?: string;
    },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('Items can only be added while the BOQ is in draft.');
    const entries = rawInput.items ?? (rawInput.itemId ? [{
      itemId: rawInput.itemId,
      section: rawInput.section,
      quantity: rawInput.quantity,
      drawingReference: rawInput.drawingReference,
      notes: rawInput.notes,
    }] : []);
    if (entries.length === 0) throw validationError('Provide at least one catalogue item.');
    const repository = createBoqRepository(this.database);
    const resolved = await Promise.all(entries.map(async (entry) => {
      const item = await repository.findActiveItem(principal.companyId, entry.itemId);
      if (!item) throw new NotFoundError('One or more selected catalogue items are inactive or missing.');
      const qtyString = entry.quantity ? new Decimal(entry.quantity).toFixed(4) : '0.0000';
      if (!item.allowFractional && !new Decimal(qtyString).isInteger()) {
        throw validationError(`${item.name}: ${item.unitName} quantities must be whole numbers.`);
      }
      return { entry, item, qtyString };
    }));
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.bumpRevision(principal.companyId, boqId, rawInput.expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');
      let nextOrder = await tx.nextLineNumber(principal.companyId, boqId);
      for (const { entry, item, qtyString } of resolved) {
        await tx.createLine({
          companyId: principal.companyId,
          boqRevisionId: boqId,
          lineNumber: nextOrder,
          sortOrder: nextOrder,
          section: entry.section?.trim() || item.categoryName || 'General',
          itemId: item.id,
          itemCodeSnapshot: item.code,
          itemNameSnapshot: item.name,
          specificationSnapshot: item.specification ?? 'As per approved design and active item master.',
          unitId: item.unitId,
          unitSymbolSnapshot: item.unitSymbol,
          quantity: qtyString,
          drawingReference: entry.drawingReference,
          notes: entry.notes ?? 'Added in BOQ workspace.',
        });
        nextOrder++;
      }
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_lines_added',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, addedCount: resolved.length },
      });
      return { rowVersion: updated.rowVersion, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async removeLine(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    lineId: string,
    expectedVersion: number,
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('Items can only be removed while the BOQ is in draft.');
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.bumpRevision(principal.companyId, boqId, expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');
      const deleted = await tx.deleteLineById(principal.companyId, boqId, lineId);
      if (!deleted) throw new NotFoundError('BOQ line not found.');
      await tx.renumberLines(principal.companyId, boqId);
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_line_removed',
        targetType: 'boq_line',
        targetId: lineId,
        requestId,
        metadata: { designJobId: jobId, boqRevisionId: boqId, itemCode: deleted.itemCodeSnapshot },
      });
      return { rowVersion: updated.rowVersion, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async bulkDeleteLines(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    input: { expectedVersion: number; lineIds: string[] },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('Items can only be deleted while the BOQ is in draft.');
    const existing = await createBoqRepository(this.database).listLines(principal.companyId, boqId);
    const existingIds = new Set(existing.map((line) => line.id));
    if (input.lineIds.some((id) => !existingIds.has(id))) {
      throw validationError('One or more selected BOQ lines were not found in this revision.');
    }
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.bumpRevision(principal.companyId, boqId, input.expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');
      const deleted = await tx.deleteLinesByIds(principal.companyId, boqId, input.lineIds);
      await tx.renumberLines(principal.companyId, boqId);
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_lines_bulk_deleted',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, deletedCount: deleted.length },
      });
      return { rowVersion: updated.rowVersion, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async duplicateLines(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    input: { expectedVersion: number; lineIds: string[] },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (!['draft', 'returned'].includes(revision.status)) {
      throw new ConflictError('BOQ lines can only be duplicated while in draft or returned status.');
    }
    const repository = createBoqRepository(this.database);
    const existing = await repository.listLines(principal.companyId, boqId);
    const selectedSet = new Set(input.lineIds);
    const existingIds = new Set(existing.map((line) => line.id));
    if (input.lineIds.some((id) => !existingIds.has(id))) {
      throw validationError('One or more selected BOQ lines were not found in this revision.');
    }

    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.bumpRevisionForSync(principal.companyId, boqId, input.expectedVersion);
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');

      await tx.offsetBoqLineOrders(principal.companyId, boqId);

      const childrenByParentId = new Map<string, typeof existing>();
      for (const line of existing) {
        if (line.lineVisibility === 'internal_bundled' && line.parentLineId) {
          const list = childrenByParentId.get(line.parentLineId) ?? [];
          list.push(line);
          childrenByParentId.set(line.parentLineId, list);
        }
      }

      const orderedIds: string[] = [];
      let nextTempOrder = 2_000_000;
      let duplicatedCount = 0;

      for (const line of existing) {
        if (line.lineVisibility === 'internal_bundled') continue;
        orderedIds.push(line.id);
        const originalChildren = childrenByParentId.get(line.id) ?? [];
        const parentSelected = selectedSet.has(line.id);

        for (const child of originalChildren) {
          orderedIds.push(child.id);
          if (!parentSelected && selectedSet.has(child.id)) {
            nextTempOrder += 1;
            const clonedChild = await tx.createLine({
              companyId: principal.companyId,
              boqRevisionId: boqId,
              parentLineId: child.parentLineId,
              lineVisibility: 'internal_bundled',
              lineNumber: nextTempOrder,
              sortOrder: nextTempOrder,
              section: child.section,
              itemId: child.itemId,
              itemCodeSnapshot: child.itemCodeSnapshot,
              itemNameSnapshot: child.itemNameSnapshot,
              specificationSnapshot: child.specificationSnapshot,
              brand: child.brand,
              model: child.model,
              unitId: child.unitId,
              unitSymbolSnapshot: child.unitSymbolSnapshot,
              quantity: child.quantity,
              notes: child.notes,
            });
            orderedIds.push(clonedChild.id);
            duplicatedCount += 1;
          }
        }

        if (parentSelected) {
          nextTempOrder += 1;
          const clonedParent = await tx.createLine({
            companyId: principal.companyId,
            boqRevisionId: boqId,
            parentLineId: null,
            lineVisibility: 'customer',
            lineNumber: nextTempOrder,
            sortOrder: nextTempOrder,
            section: line.section,
            itemId: line.itemId,
            itemCodeSnapshot: line.itemCodeSnapshot,
            itemNameSnapshot: line.itemNameSnapshot,
            specificationSnapshot: line.specificationSnapshot,
            brand: line.brand,
            model: line.model,
            unitId: line.unitId,
            unitSymbolSnapshot: line.unitSymbolSnapshot,
            quantity: line.quantity,
            notes: line.notes,
          });
          orderedIds.push(clonedParent.id);
          duplicatedCount += 1;

          for (const child of originalChildren) {
            nextTempOrder += 1;
            const clonedChild = await tx.createLine({
              companyId: principal.companyId,
              boqRevisionId: boqId,
              parentLineId: clonedParent.id,
              lineVisibility: 'internal_bundled',
              lineNumber: nextTempOrder,
              sortOrder: nextTempOrder,
              section: child.section,
              itemId: child.itemId,
              itemCodeSnapshot: child.itemCodeSnapshot,
              itemNameSnapshot: child.itemNameSnapshot,
              specificationSnapshot: child.specificationSnapshot,
              brand: child.brand,
              model: child.model,
              unitId: child.unitId,
              unitSymbolSnapshot: child.unitSymbolSnapshot,
              quantity: child.quantity,
              notes: child.notes,
            });
            orderedIds.push(clonedChild.id);
            duplicatedCount += 1;
          }
        }
      }

      await tx.renumberLines(principal.companyId, boqId, orderedIds);
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_lines_duplicated',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, selectedCount: input.lineIds.length, duplicatedCount },
      });
      return { rowVersion: updated.rowVersion, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async bulkUpdateLines(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    input: {
      expectedVersion: number;
      lineIds: string[];
      patch?: { sectionName?: string; quantity?: string };
      sectionName?: string;
      quantity?: string;
    },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft') throw new ConflictError('BOQ lines can only be updated while in draft.');
    const sectionName = input.patch?.sectionName ?? input.sectionName;
    const quantity = input.patch?.quantity ?? input.quantity;
    const repository = createBoqRepository(this.database);
    const existing = await repository.listLines(principal.companyId, boqId);
    const lineMap = new Map(existing.map((line) => [line.id, line]));
    for (const lineId of input.lineIds) {
      if (!lineMap.has(lineId)) throw validationError('One or more selected BOQ lines were not found in this revision.');
    }
    let formattedQuantity: string | undefined;
    if (quantity !== undefined) {
      const parsed = new Decimal(quantity);
      formattedQuantity = parsed.toFixed(4);
      const units = await repository.listUnitsByIds(principal.companyId, [...new Set(input.lineIds.map((id) => lineMap.get(id)!.unitId))]);
      const unitMap = new Map(units.map((unit) => [unit.id, unit]));
      for (const lineId of input.lineIds) {
        const line = lineMap.get(lineId)!;
        const unit = unitMap.get(line.unitId);
        if (!unit) throw new ConflictError('A BOQ line unit is no longer available.');
        if (!unit.allowFractional && !parsed.isInteger()) {
          throw validationError(`${line.itemNameSnapshot}: ${unit.name} quantities must be whole numbers.`);
        }
      }
    }
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.bumpRevision(principal.companyId, boqId, input.expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');
      const values: { section?: string; quantity?: string } = {};
      if (sectionName !== undefined) values.section = sectionName;
      if (formattedQuantity !== undefined) values.quantity = formattedQuantity;
      for (const lineId of input.lineIds) {
        await tx.updateLineUnchecked(principal.companyId, boqId, lineId, values);
      }
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_lines_bulk_updated',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, count: input.lineIds.length, sectionName: sectionName ?? null, quantity: formattedQuantity ?? null },
      });
      return { rowVersion: updated.rowVersion, technicalLines: await this.enrichedLines(tx, principal.companyId, boqId) };
    });
  }

  async submitQuantities(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    expectedVersion: number,
    requestId: string,
  ) {
    const job = await this.designer(principal, jobId);
    const revision = await this.revision(principal, jobId, boqId);
    if (revision.status !== 'draft' && revision.status !== 'returned') throw new ConflictError('This BOQ is no longer accepting quantities.');
    const lines = await createBoqRepository(this.database).listLines(principal.companyId, boqId);
    if (lines.length === 0) throw validationError('The sector template did not provide any BOQ items.');
    if (lines.some((line) => !line.isRateOnly && new Decimal(line.quantity).lte(0))) {
      throw validationError('Enter a quantity greater than zero for every non-rate-only BOQ item before submitting for Design Head review.');
    }
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.transitionRevision(principal.companyId, boqId, expectedVersion, revision.status, {
        status: 'design_head_review',
        submittedByUserId: principal.userId,
        submittedAt: new Date(),
        calculationVersion: 'technical-only-v1',
        roundingVersion: 'half-up-line-2-v1',
      });
      if (!updated) throw new ConflictError('The BOQ changed or is no longer a draft.');
      await tx.addContributor(principal.companyId, boqId, principal.userId, 'quantity');
      if (job.designHeadUserId && job.designHeadUserId !== principal.userId) {
        await createNotificationRepository(transaction).create({
          companyId: principal.companyId,
          recipientUserId: job.designHeadUserId,
          type: 'engineering.boq_ready_for_design_head_review',
          severity: 'info',
          title: 'BOQ ready for Design Head review',
          message: `${revision.title} quantities were submitted by ${principal.name}.`,
          link: `/engineering/design-jobs/${jobId}/boq`,
          targetType: 'boq_revision',
          targetId: boqId,
          dedupKey: `boq-design-head-review:${boqId}`,
        });
      } else {
        const peerReviewers = await createCrmRepository(transaction).listEligibleUsers(
          principal.companyId,
          'engineering.design.review',
        );
        for (const reviewer of peerReviewers) {
          if (reviewer.id === principal.userId || reviewer.isOnLeave) continue;
          await createNotificationRepository(transaction).create({
            companyId: principal.companyId,
            recipientUserId: reviewer.id,
            type: 'engineering.boq_ready_for_design_head_review',
            severity: 'info',
            title: 'BOQ ready for Design Head review',
            message: `${revision.title} quantities were self-submitted by ${principal.name} and require peer review.`,
            link: `/engineering/design-jobs/${jobId}/boq`,
            targetType: 'boq_revision',
            targetId: boqId,
            dedupKey: `boq-design-head-review:${boqId}:${reviewer.id}`,
          });
        }
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_quantities_submitted',
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: { designJobId: jobId, revisionNumber: revision.revisionNumber, technicalLines: lines.length },
      });
      return updated;
    });
  }

  async reviewBoq(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    input: { decision: 'approved' | 'returned'; reason?: string; expectedVersion: number },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.review')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    const repository = createBoqRepository(this.database);
    const revision = await this.revision(principal, jobId, boqId);
    const isSelfSubmittedByHead =
      job.designerUserId === job.designHeadUserId ||
      revision.createdByUserId === job.designHeadUserId ||
      revision.submittedByUserId === job.designHeadUserId;
    if (!isAdministrator(principal) && job.designHeadUserId !== principal.userId && !isSelfSubmittedByHead) {
      throw new ForbiddenError('Only the assigned Design Head can review this BOQ.');
    }
    const isLegacySubmitted = revision.status === 'submitted' && !revision.templateId;
    if (revision.status !== 'design_head_review' && !isLegacySubmitted) {
      throw new ConflictError('This BOQ is not awaiting Design Head review.');
    }
    const isSelfPrepared =
      revision.createdByUserId === principal.userId ||
      revision.submittedByUserId === principal.userId ||
      (await repository.hasContributor(principal.companyId, boqId, principal.userId));
    if (!isAdministrator(principal) && isSelfPrepared) {
      throw new ForbiddenError('You cannot review or approve a BOQ revision that you prepared.');
    }
    const target = input.decision === 'approved' ? 'approved' : 'returned';
    const reviewStage = isLegacySubmitted ? 'legacy' : 'design_head';
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.transitionRevision(
        principal.companyId,
        boqId,
        input.expectedVersion,
        revision.status,
        { status: target },
      );
      if (!updated) throw new ConflictError('The BOQ changed or is no longer awaiting Design Head review.');
      await tx.createReview({
        companyId: principal.companyId,
        boqRevisionId: boqId,
        reviewStage,
        decision: input.decision,
        reason: input.reason,
        actorUserId: principal.userId,
      });
      const recipients = [...new Set([
        revision.createdByUserId,
        revision.submittedByUserId,
        job.designerUserId,
      ].filter((id): id is string => Boolean(id) && id !== principal.userId))];
      if (recipients.length > 0) {
        await createNotificationRepository(transaction).createMany(recipients.map((recipientUserId) => ({
          companyId: principal.companyId,
          recipientUserId,
          type: `engineering.boq_design_head_${input.decision}`,
          severity: input.decision === 'approved' ? ('success' as const) : ('warning' as const),
          title: input.decision === 'approved' ? 'Technical BOQ approved' : 'BOQ returned by Design Head',
          message: input.decision === 'approved'
            ? `${revision.title} passed Design Head review and is ready for commercial quotation.`
            : `${revision.title}: ${input.reason}`,
          link: `/engineering/design-jobs/${jobId}/boq`,
          targetType: 'boq_revision',
          targetId: boqId,
          dedupKey: `boq-dh:${boqId}:${input.decision}`,
        })));
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: `engineering.boq_design_head_${input.decision}`,
        targetType: 'boq_revision',
        targetId: boqId,
        requestId,
        metadata: {
          administratorOverride: isAdministrator(principal),
          designJobId: jobId,
          reason: input.reason,
          reviewStage,
        },
      });
      return updated;
    });
  }
}

export const boqService = new BoqService();
