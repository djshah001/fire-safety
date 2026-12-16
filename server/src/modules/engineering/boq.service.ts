import { randomUUID } from 'node:crypto';
import { isAdministrator } from '../../core/security/administrator.js';
import { Decimal } from 'decimal.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { db, type Database } from '../../infrastructure/database/db.js';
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
  expectedVersion?: number;
  items: Array<{ itemId: string; section: string; defaultQuantity: string; notes: string | null }>;
};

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

function publicTechnicalLine(
  line: Awaited<ReturnType<ReturnType<typeof createBoqRepository>['listLines']>>[number],
  meta?: { categoryName: string; familyName: string | null; allowFractional: boolean },
) {
  return {
    id: line.id,
    lineNumber: line.lineNumber,
    sortOrder: line.sortOrder,
    section: line.section,
    itemId: line.itemId,
    itemCode: line.itemCodeSnapshot,
    itemName: line.itemNameSnapshot,
    specification: line.specificationSnapshot,
    categoryName: meta?.categoryName ?? 'General',
    familyName: meta?.familyName ?? null,
    allowFractional: meta?.allowFractional ?? true,
    brand: line.brand,
    model: line.model,
    unitId: line.unitId,
    unitSymbol: line.unitSymbolSnapshot,
    quantity: line.quantity,
    drawingReference: line.drawingReference,
    notes: line.notes,
    rowVersion: line.rowVersion,
    createdAt: line.createdAt,
    updatedAt: line.updatedAt,
  };
}

export class BoqService {
  constructor(private readonly database: Database = db) {}

  async exportPdf(principal: AuthenticatedPrincipal, jobId: string, boqId: string) {
    const workspace = await this.getWorkspace(principal, jobId);
    const boq = workspace.boqs.find((entry) => entry.id === boqId);
    if (!boq) throw new NotFoundError('BOQ revision not found.');
    const context = await createQuotationRepository(this.database).findContext(principal.companyId, jobId);
    if (!context) throw new NotFoundError('BOQ customer not found.');
    const lines = boq.technicalLines.map((entry) => ({
      ...entry,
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
    }));
    return getPdfTemplates().boqPdf({
      documentTitle: 'BILL OF QUANTITIES - TECHNICAL',
      quotationNumber: `BOQ R${boq.revisionNumber}`,
      revisionNumber: boq.revisionNumber,
      showPrices: false,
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
    }, principal.companyId);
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
    const [revisions, availableTemplates, eligibleDesignRevisions] = await Promise.all([
      repository.listRevisions(principal.companyId, jobId),
      repository.listActiveTemplatesSummary(principal.companyId),
      repository.listEligibleDesignRevisions(principal.companyId, jobId),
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
      canCreateBoq,
      boqs,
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
        costingUserId: source.costingUserId,
        purchaseHeadUserId: source.purchaseHeadUserId,
        adminApproverUserId: source.adminApproverUserId,
        status: 'draft',
        createdByUserId: principal.userId,
      });
      if (sourceItems.length > 0) {
        await tx.replaceTemplateItems(
          principal.companyId,
          cloned.id,
          sourceItems.map((entry) => ({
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
    input: { designRevisionId: string; sourceBoqRevisionId?: string; title: string; changeSummary: string },
    requestId: string,
  ) {
    await this.designer(principal, jobId);
    const repository = createBoqRepository(this.database);
    const designRevision = await createEngineeringRepository(this.database)
      .findRevision(principal.companyId, jobId, input.designRevisionId);
    if (!designRevision || designRevision.status !== 'customer_approved') {
      throw validationError('Choose a customer-approved design revision.');
    }
    const templateResult = await repository.findActiveTemplateForJob(principal.companyId, jobId);
    if (!templateResult) {
      throw new ConflictError('No active BOQ template is configured for this lead market sector. Ask an engineering admin to configure one.');
    }
    const templateItems = await repository.listTemplateItems(principal.companyId, templateResult.template.id);
    if (templateItems.length === 0 || templateItems.some((item) => item.itemStatus !== 'active' || item.unitStatus !== 'active')) {
      throw new ConflictError('The sector BOQ template has no usable active items. Ask an engineering admin to update it.');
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
        templateId: templateResult.template.id,
        templateNameSnapshot: templateResult.template.name,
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
      for (const [index, templateItem] of templateItems.entries()) {
        await tx.createLine({
          companyId: principal.companyId,
          boqRevisionId: created.id,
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
          templateId: templateResult.template.id,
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
          })
        : await tx.bumpRevision(principal.companyId, boqId, input.expectedVersion, 'draft');
      if (!updated) throw new ConflictError('The BOQ changed. Refresh and try again.');

      if (input.mode === 'replace') {
        await tx.deleteAllLines(principal.companyId, boqId);
        for (const [index, item] of templateItems.entries()) {
          await tx.createLine({
            companyId: principal.companyId,
            boqRevisionId: boqId,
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
        const toAppend = templateItems.filter((item) => !existingItemIds.has(item.itemId));
        let nextOrder = existing.length + 1;
        for (const item of toAppend) {
          await tx.createLine({
            companyId: principal.companyId,
            boqRevisionId: boqId,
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
    if (revision.status !== 'draft') throw new ConflictError('This BOQ is no longer accepting quantities.');
    const lines = await createBoqRepository(this.database).listLines(principal.companyId, boqId);
    if (lines.length === 0) throw validationError('The sector template did not provide any BOQ items.');
    if (lines.some((line) => new Decimal(line.quantity).lte(0))) {
      throw validationError('Enter a quantity greater than zero for every BOQ item before submitting for Design Head review.');
    }
    return this.database.transaction(async (transaction) => {
      const tx = createBoqRepository(transaction);
      const updated = await tx.transitionRevision(principal.companyId, boqId, expectedVersion, 'draft', {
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
