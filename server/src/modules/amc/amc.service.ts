import { Decimal } from 'decimal.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
} from '../../core/errors/appError.js';
import {
  normalizeEmail,
  normalizePhone,
} from '../../core/text/normalize.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createCrmRepository } from '../crm/crm.repository.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { AmcRepository } from './amc.repository.js';
import {
  activateAmcContractSchema,
  cancelAmcContractSchema,
  createAmcAssetInputSchema,
  createAmcContractSchema,
  createAmcFromProjectSchema,
  createRenewalLeadSchema,
  listContractsQuerySchema,
  renewAmcContractSchema,
  updateAmcAssetInputSchema,
  updateAmcContractSchema,
} from './amc.schemas.js';
import {
  assertAmcContractScope,
  assertAmcPermission,
  assertNonSelfAmcAction,
  hasCompanyAmcVisibility,
} from './amcScope.js';

function addMonthsUtc(isoDate: string, monthsToAdd: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const d = Number(dStr);
  const totalMonths = y * 12 + m + monthsToAdd;
  const nextY = Math.floor(totalMonths / 12);
  const nextM = totalMonths % 12;
  const maxDay = new Date(Date.UTC(nextY, nextM + 1, 0)).getUTCDate();
  const nextD = Math.min(d, maxDay);
  return new Date(Date.UTC(nextY, nextM, nextD)).toISOString().slice(0, 10);
}

function addYearsMinusOneDayUtc(isoDate: string): string {
  const nextYear = addMonthsUtc(isoDate, 12);
  const dt = new Date(`${nextYear}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

function addOneDayUtc(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

const MAX_SCHEDULE_OCCURRENCES = 120;
const MAX_CONTRACT_DAYS = 3660; // ~10 years

export function generateScheduleDates(
  startDate: string,
  endDate: string,
  stepMonths: number,
): string[] {
  if (endDate <= startDate) {
    throw new AppError(
      'VALIDATION_ERROR',
      'End date must be strictly after start date.',
      422,
    );
  }
  const durationDays =
    (new Date(`${endDate}T00:00:00Z`).getTime() -
      new Date(`${startDate}T00:00:00Z`).getTime()) /
    86_400_000;
  if (durationDays > MAX_CONTRACT_DAYS) {
    throw new AppError(
      'VALIDATION_ERROR',
      'AMC contract duration cannot exceed 10 years (3,660 days).',
      422,
    );
  }
  const dates: string[] = [];
  let cursor = startDate;
  while (cursor < endDate || dates.length === 0) {
    if (dates.length >= MAX_SCHEDULE_OCCURRENCES) {
      throw new AppError(
        'VALIDATION_ERROR',
        `AMC schedule exceeds the maximum allowed limit of ${MAX_SCHEDULE_OCCURRENCES} occurrences. Shorten the contract term or reduce visit frequency.`,
        422,
      );
    }
    dates.push(cursor);
    cursor = addMonthsUtc(startDate, dates.length * stepMonths);
  }
  return dates;
}

function mapCategoryCodeToAssetCategory(
  categoryCode: string | null | undefined,
  name: string,
):
  | 'hydrant_piping'
  | 'fire_alarm'
  | 'sprinkler_system'
  | 'fire_pump'
  | 'extinguishers'
  | 'general' {
  const haystack = `${categoryCode ?? ''} ${name}`.toLowerCase();
  if (haystack.includes('extinguish')) return 'extinguishers';
  if (haystack.includes('alarm') || haystack.includes('detector') || haystack.includes('panel')) {
    return 'fire_alarm';
  }
  if (haystack.includes('sprinkler')) return 'sprinkler_system';
  if (haystack.includes('pump')) return 'fire_pump';
  if (haystack.includes('hydrant') || haystack.includes('pipe') || haystack.includes('riser') || haystack.includes('valve')) {
    return 'hydrant_piping';
  }
  return 'general';
}

export class AmcService {
  constructor(private readonly repo = new AmcRepository()) {}

  async getLookups(principal: AuthenticatedPrincipal) {
    assertAmcPermission(principal, 'amc.contract.read');
    return this.repo.listLookups(principal.companyId);
  }

  async listContracts(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertAmcPermission(principal, 'amc.contract.read');
    const query = listContractsQuerySchema.parse(rawQuery ?? {});
    const allowedIds = hasCompanyAmcVisibility(principal)
      ? null
      : await this.repo.listAllowedContractIds(principal.companyId, principal.userId);
    const offset = (query.page - 1) * query.limit;

    const { items, total } = await this.repo.listContracts(principal.companyId, {
      status: query.status,
      contractType: query.contractType,
      customerId: query.customerId,
      sourceProjectId: query.sourceProjectId,
      search: query.search,
      allowedContractIds: allowedIds,
      limit: query.limit,
      offset,
      sort: query.sort ?? 'createdAt',
      direction: query.direction,
    });

    return {
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getContract(principal: AuthenticatedPrincipal, contractId: string) {
    assertAmcPermission(principal, 'amc.contract.read');
    await assertAmcContractScope(this.repo, principal, contractId);
    const detail = await this.repo.findContractDetail(principal.companyId, contractId);
    if (!detail) throw new NotFoundError('AMC contract not found.');
    return detail;
  }

  async createContract(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'amc-create',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = createAmcContractSchema.parse(payload ?? {});

    const customerSite = await this.repo.findCustomerAndSite(
      principal.companyId,
      parsed.customerId,
      parsed.siteId,
    );
    if (!customerSite || customerSite.customerStatus !== 'active' || customerSite.siteStatus !== 'active') {
      throw new AppError(
        'VALIDATION_ERROR',
        'Active customer and matching active site are required.',
        422,
      );
    }

    const managerId = parsed.assignedManagerUserId ?? principal.userId;
    const manager = await this.repo.findActiveUser(principal.companyId, managerId);
    if (!manager) throw new AppError('VALIDATION_ERROR', 'Assigned manager must be an active employee.', 422);

    if (parsed.defaultTechnicianUserId) {
      const tech = await this.repo.findActiveUser(
        principal.companyId,
        parsed.defaultTechnicianUserId,
      );
      if (!tech) {
        throw new AppError('VALIDATION_ERROR', 'Default technician must be an active employee.', 422);
      }
    }

    const contractId = await this.repo.withTransaction(async (tx) => {
      const amcNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'AMC_CONTRACT',
        'AMC',
        5,
        tx,
      );

      const created = await this.repo.createContract(
        {
          amcNumber,
          companyId: principal.companyId,
          customerId: parsed.customerId,
          siteId: parsed.siteId,
          sourceProjectId: parsed.sourceProjectId ?? null,
          contractType: parsed.contractType,
          status: 'draft',
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          visitFrequency: parsed.visitFrequency,
          billingFrequency: parsed.billingFrequency,
          contractValue: new Decimal(parsed.contractValue).toFixed(2),
          currency: parsed.currency,
          assignedManagerUserId: managerId,
          defaultTechnicianUserId: parsed.defaultTechnicianUserId ?? null,
          termsNotes: parsed.termsNotes ?? null,
          createdByUserId: principal.userId,
        },
        tx,
      );

      if (parsed.assets.length > 0) {
        await this.repo.createAssets(
          parsed.assets.map((asset) => ({
            companyId: principal.companyId,
            amcContractId: created.id,
            siteId: parsed.siteId,
            itemId: asset.itemId ?? null,
            assetName: asset.assetName,
            assetCategory: asset.assetCategory,
            brandMake: asset.brandMake ?? null,
            modelSerialNo: asset.modelSerialNo ?? null,
            locationTag: asset.locationTag ?? null,
            quantity: new Decimal(asset.quantity).toFixed(4),
            warrantyEndDate: asset.warrantyEndDate ?? null,
            nextRefillOrHydrotestDate: asset.nextRefillOrHydrotestDate ?? null,
            status: 'active',
          })),
          tx,
        );
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.contract_created',
          targetType: 'amc_contract',
          targetId: created.id,
          requestId,
          metadata: {
            amcNumber,
            contractType: created.contractType,
            sourceProjectId: created.sourceProjectId,
          },
        },
        tx,
      );

      return created.id;
    });

    return this.repo.findContractDetail(principal.companyId, contractId);
  }

  async previewAssetsFromProject(
    principal: AuthenticatedPrincipal,
    projectId: string,
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const source = await this.repo.findProjectHandoverImportSource(
      principal.companyId,
      projectId,
    );
    if (!source) throw new NotFoundError('Project not found.');
    return {
      project: {
        id: source.project.id,
        projectNumber: source.project.projectNumber,
        title: source.project.title,
        customerId: source.project.customerId,
        siteId: source.project.siteId,
        handoverStatus: source.project.handoverStatus,
      },
      assets: source.quoteLines.map((line) => ({
        itemId: line.itemId,
        assetName: line.itemName,
        assetCategory: mapCategoryCodeToAssetCategory(
          line.categoryCode ?? line.categoryName,
          line.itemName,
        ),
        brandMake: line.makeSnapshot ?? null,
        modelSerialNo: line.modelSnapshot ?? null,
        locationTag: null,
        quantity: Number(line.quantity) > 0 ? Number(line.quantity) : 1,
        unitSymbol: line.unitSymbol ?? null,
      })),
    };
  }

  async createFromProject(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
    requestId = 'amc-from-project',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = createAmcFromProjectSchema.parse(payload ?? {});

    const source = await this.repo.findProjectHandoverImportSource(
      principal.companyId,
      projectId,
    );
    if (!source) throw new NotFoundError('Project not found.');
    const { project, quoteLines } = source;

    const isHandedOver =
      project.handoverStatus === 'operationally_complete' ||
      project.handoverStatus === 'closed' ||
      Boolean(project.operationalCompletedAt);
    if (!isHandedOver) {
      throw new ConflictError(
        'Project must reach Operational Completion before converting into an AMC contract.',
      );
    }

    const managerId = parsed.assignedManagerUserId ?? principal.userId;
    const manager = await this.repo.findActiveUser(principal.companyId, managerId);
    if (!manager) throw new AppError('VALIDATION_ERROR', 'Assigned manager must be an active employee.', 422);

    if (parsed.defaultTechnicianUserId) {
      const tech = await this.repo.findActiveUser(
        principal.companyId,
        parsed.defaultTechnicianUserId,
      );
      if (!tech) {
        throw new AppError('VALIDATION_ERROR', 'Default technician must be an active employee.', 422);
      }
    }

    const assetsToCreate = parsed.assets
      ? parsed.assets.map((asset) => ({
          itemId: asset.itemId ?? null,
          assetName: asset.assetName,
          assetCategory: asset.assetCategory,
          brandMake: asset.brandMake ?? null,
          modelSerialNo: asset.modelSerialNo ?? null,
          locationTag: asset.locationTag ?? null,
          quantity: new Decimal(asset.quantity).toFixed(4),
          warrantyEndDate: asset.warrantyEndDate ?? null,
          nextRefillOrHydrotestDate: asset.nextRefillOrHydrotestDate ?? null,
        }))
      : quoteLines.map((line) => ({
          itemId: line.itemId,
          assetName: line.itemName,
          assetCategory: mapCategoryCodeToAssetCategory(
            line.categoryCode ?? line.categoryName,
            line.itemName,
          ),
          brandMake: line.makeSnapshot ?? null,
          modelSerialNo: line.modelSnapshot ?? null,
          locationTag: null,
          quantity: new Decimal(line.quantity).toFixed(4),
          warrantyEndDate: null,
          nextRefillOrHydrotestDate: null,
        }));

    const contractId = await this.repo.withTransaction(async (tx) => {
      const amcNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'AMC_CONTRACT',
        'AMC',
        5,
        tx,
      );

      const created = await this.repo.createContract(
        {
          amcNumber,
          companyId: principal.companyId,
          customerId: project.customerId,
          siteId: project.siteId,
          sourceProjectId: project.id,
          contractType: parsed.contractType,
          status: 'draft',
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          visitFrequency: parsed.visitFrequency,
          billingFrequency: parsed.billingFrequency,
          contractValue: new Decimal(parsed.contractValue).toFixed(2),
          currency: parsed.currency,
          assignedManagerUserId: managerId,
          defaultTechnicianUserId: parsed.defaultTechnicianUserId ?? null,
          termsNotes:
            parsed.termsNotes ??
            `Converted from completed project ${project.projectNumber} (${project.title}).`,
          createdByUserId: principal.userId,
        },
        tx,
      );

      if (assetsToCreate.length > 0) {
        await this.repo.createAssets(
          assetsToCreate.map((asset) => ({
            companyId: principal.companyId,
            amcContractId: created.id,
            siteId: project.siteId,
            ...asset,
            status: 'active',
          })),
          tx,
        );
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.contract_created_from_project',
          targetType: 'amc_contract',
          targetId: created.id,
          requestId,
          metadata: {
            amcNumber,
            sourceProjectId: project.id,
            importedAssetCount: assetsToCreate.length,
          },
        },
        tx,
      );

      return created.id;
    });

    return this.repo.findContractDetail(principal.companyId, contractId);
  }

  async updateContract(
    principal: AuthenticatedPrincipal,
    contractId: string,
    payload: unknown,
    requestId = 'amc-update',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = updateAmcContractSchema.parse(payload ?? {});

    const updatedId = await this.repo.withTransaction(async (tx) => {
      const existing = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
        true,
      );
      if (!existing) throw new NotFoundError('AMC contract not found.');
      if (existing.status !== 'draft') {
        throw new ConflictError('Only draft AMC contracts can be edited.');
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== existing.rowVersion
      ) {
        throw new ConflictError('AMC contract was modified concurrently.');
      }

      const nextStart = parsed.startDate ?? existing.startDate;
      const nextEnd = parsed.endDate ?? existing.endDate;
      if (nextEnd <= nextStart) {
        throw new AppError(
          'VALIDATION_ERROR',
          'End date must be strictly after start date.',
          422,
        );
      }

      if (parsed.assignedManagerUserId) {
        const manager = await this.repo.findActiveUser(
          principal.companyId,
          parsed.assignedManagerUserId,
          tx,
        );
        if (!manager) {
          throw new AppError('VALIDATION_ERROR', 'Assigned manager must be an active employee.', 422);
        }
      }
      if (parsed.defaultTechnicianUserId) {
        const tech = await this.repo.findActiveUser(
          principal.companyId,
          parsed.defaultTechnicianUserId,
          tx,
        );
        if (!tech) {
          throw new AppError('VALIDATION_ERROR', 'Default technician must be an active employee.', 422);
        }
      }

      const updated = await this.repo.updateContract(
        principal.companyId,
        contractId,
        {
          ...(parsed.contractType ? { contractType: parsed.contractType } : {}),
          ...(parsed.startDate ? { startDate: parsed.startDate } : {}),
          ...(parsed.endDate ? { endDate: parsed.endDate } : {}),
          ...(parsed.visitFrequency ? { visitFrequency: parsed.visitFrequency } : {}),
          ...(parsed.billingFrequency
            ? { billingFrequency: parsed.billingFrequency }
            : {}),
          ...(parsed.contractValue !== undefined
            ? { contractValue: new Decimal(parsed.contractValue).toFixed(2) }
            : {}),
          ...(parsed.assignedManagerUserId
            ? { assignedManagerUserId: parsed.assignedManagerUserId }
            : {}),
          ...(parsed.defaultTechnicianUserId !== undefined
            ? { defaultTechnicianUserId: parsed.defaultTechnicianUserId }
            : {}),
          ...(parsed.termsNotes !== undefined
            ? { termsNotes: parsed.termsNotes }
            : {}),
        },
        existing.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent AMC contract modification detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.contract_updated',
          targetType: 'amc_contract',
          targetId: contractId,
          requestId,
          metadata: { amcNumber: existing.amcNumber },
        },
        tx,
      );
      return updated.id;
    });

    return this.repo.findContractDetail(principal.companyId, updatedId);
  }

  async createContractInTx(
    tx: Parameters<Parameters<AmcRepository['withTransaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    input: {
      amcNumber?: string;
      customerId: string;
      siteId: string;
      sourceProjectId?: string | null;
      contractType: 'comprehensive' | 'non_comprehensive';
      startDate: string;
      endDate: string;
      visitFrequency: 'monthly' | 'quarterly' | 'half_yearly';
      billingFrequency: 'upfront' | 'quarterly' | 'half_yearly';
      contractValue: string;
      currency: string;
      assignedManagerUserId: string;
      defaultTechnicianUserId?: string | null;
      termsNotes?: string | null;
    },
    requestId = 'data-exchange-amc-create',
    auditAction = 'data_exchange.amc_contract_created',
  ) {
    if (input.endDate <= input.startDate) {
      throw new AppError(
        'VALIDATION_ERROR',
        'End date must be strictly after start date.',
        422,
      );
    }

    const amcNumber =
      input.amcNumber?.trim().toUpperCase() ||
      (await this.repo.allocateDocumentNumber(
        principal.companyId,
        'AMC_CONTRACT',
        'AMC',
        5,
        tx,
      ));

    const created = await this.repo.createContract(
      {
        amcNumber,
        companyId: principal.companyId,
        customerId: input.customerId,
        siteId: input.siteId,
        sourceProjectId: input.sourceProjectId ?? null,
        contractType: input.contractType,
        status: 'draft',
        startDate: input.startDate,
        endDate: input.endDate,
        visitFrequency: input.visitFrequency,
        billingFrequency: input.billingFrequency,
        contractValue: new Decimal(input.contractValue).toFixed(2),
        currency: input.currency,
        assignedManagerUserId: input.assignedManagerUserId,
        defaultTechnicianUserId: input.defaultTechnicianUserId ?? null,
        termsNotes: input.termsNotes ?? null,
        createdByUserId: principal.userId,
      },
      tx,
    );

    await this.repo.appendAuditEvent(
      {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: auditAction,
        targetType: 'amc_contract',
        targetId: created.id,
        requestId,
        metadata: {
          amcNumber,
          contractType: created.contractType,
        },
      },
      tx,
    );

    return created;
  }

  async updateContractInTx(
    tx: Parameters<Parameters<AmcRepository['withTransaction']>[0]>[0],
    principal: AuthenticatedPrincipal,
    contractId: string,
    expectedVersion: number,
    input: {
      customerId?: string;
      siteId?: string;
      contractType: 'comprehensive' | 'non_comprehensive';
      startDate: string;
      endDate: string;
      visitFrequency: 'monthly' | 'quarterly' | 'half_yearly';
      billingFrequency: 'upfront' | 'quarterly' | 'half_yearly';
      contractValue?: string | null;
      currency?: string;
      assignedManagerUserId: string;
      defaultTechnicianUserId?: string | null;
      termsNotes?: string | null;
    },
    requestId = 'data-exchange-amc-update',
    auditAction = 'data_exchange.amc_contract_updated',
  ) {
    const existing = await this.repo.findContractById(
      principal.companyId,
      contractId,
      tx,
      true,
    );
    if (!existing) throw new NotFoundError('AMC contract not found.');
    if (existing.status !== 'draft') {
      throw new ConflictError(
        `AMC contract '${existing.amcNumber}' is in locked status '${existing.status}' and cannot be overwritten by import.`,
      );
    }
    if (expectedVersion !== existing.rowVersion) {
      throw new ConflictError('Concurrent AMC contract modification detected.');
    }
    if (input.endDate <= input.startDate) {
      throw new AppError(
        'VALIDATION_ERROR',
        'End date must be strictly after start date.',
        422,
      );
    }

    const updated = await this.repo.updateContract(
      principal.companyId,
      contractId,
      {
        ...(input.customerId ? { customerId: input.customerId } : {}),
        ...(input.siteId ? { siteId: input.siteId } : {}),
        contractType: input.contractType,
        startDate: input.startDate,
        endDate: input.endDate,
        visitFrequency: input.visitFrequency,
        billingFrequency: input.billingFrequency,
        ...(input.contractValue !== undefined && input.contractValue !== null
          ? { contractValue: new Decimal(input.contractValue).toFixed(2) }
          : {}),
        ...(input.currency ? { currency: input.currency } : {}),
        assignedManagerUserId: input.assignedManagerUserId,
        defaultTechnicianUserId: input.defaultTechnicianUserId ?? null,
        termsNotes: input.termsNotes ?? null,
      },
      expectedVersion,
      tx,
    );
    if (!updated) {
      throw new ConflictError('Concurrent AMC contract modification detected.');
    }

    await this.repo.appendAuditEvent(
      {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: auditAction,
        targetType: 'amc_contract',
        targetId: contractId,
        requestId,
        metadata: { amcNumber: existing.amcNumber },
      },
      tx,
    );

    return updated;
  }

  async addAsset(
    principal: AuthenticatedPrincipal,
    contractId: string,
    payload: unknown,
    requestId = 'amc-asset-add',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = createAmcAssetInputSchema.parse(payload ?? {});

    const created = await this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
        true,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      if (contract.status !== 'draft' && contract.status !== 'active') {
        throw new ConflictError(`Cannot add assets to a ${contract.status} AMC contract.`);
      }

      const [asset] = await this.repo.createAssets(
        [
          {
            companyId: principal.companyId,
            amcContractId: contractId,
            siteId: contract.siteId,
            itemId: parsed.itemId ?? null,
            assetName: parsed.assetName,
            assetCategory: parsed.assetCategory,
            brandMake: parsed.brandMake ?? null,
            modelSerialNo: parsed.modelSerialNo ?? null,
            locationTag: parsed.locationTag ?? null,
            quantity: new Decimal(parsed.quantity).toFixed(4),
            warrantyEndDate: parsed.warrantyEndDate ?? null,
            nextRefillOrHydrotestDate: parsed.nextRefillOrHydrotestDate ?? null,
            status: 'active',
          },
        ],
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.asset_added',
          targetType: 'amc_installed_asset',
          targetId: asset!.id,
          requestId,
          metadata: { amcContractId: contractId, assetName: asset!.assetName },
        },
        tx,
      );
      return asset!;
    });

    return created;
  }

  async updateAsset(
    principal: AuthenticatedPrincipal,
    contractId: string,
    assetId: string,
    payload: unknown,
    requestId = 'amc-asset-update',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = updateAmcAssetInputSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
        true,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      if (contract.status !== 'draft' && contract.status !== 'active') {
        throw new ConflictError(
          `Cannot update assets on a ${contract.status} AMC contract.`,
        );
      }

      const updated = await this.repo.updateAsset(
        principal.companyId,
        contractId,
        assetId,
        {
          ...(parsed.itemId !== undefined ? { itemId: parsed.itemId } : {}),
          ...(parsed.assetName ? { assetName: parsed.assetName } : {}),
          ...(parsed.assetCategory ? { assetCategory: parsed.assetCategory } : {}),
          ...(parsed.brandMake !== undefined ? { brandMake: parsed.brandMake } : {}),
          ...(parsed.modelSerialNo !== undefined
            ? { modelSerialNo: parsed.modelSerialNo }
            : {}),
          ...(parsed.locationTag !== undefined
            ? { locationTag: parsed.locationTag }
            : {}),
          ...(parsed.quantity !== undefined
            ? { quantity: new Decimal(parsed.quantity).toFixed(4) }
            : {}),
          ...(parsed.warrantyEndDate !== undefined
            ? { warrantyEndDate: parsed.warrantyEndDate }
            : {}),
          ...(parsed.nextRefillOrHydrotestDate !== undefined
            ? {
                nextRefillOrHydrotestDate: parsed.nextRefillOrHydrotestDate,
                refillAlertSentAt: null,
              }
            : {}),
          ...(parsed.status ? { status: parsed.status } : {}),
        },
        tx,
      );
      if (!updated) throw new NotFoundError('Installed AMC asset not found.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.asset_updated',
          targetType: 'amc_installed_asset',
          targetId: assetId,
          requestId,
          metadata: { amcContractId: contractId },
        },
        tx,
      );
      return updated;
    });
  }

  async deleteAsset(
    principal: AuthenticatedPrincipal,
    contractId: string,
    assetId: string,
    requestId = 'amc-asset-delete',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');

    return this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
        true,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      if (contract.status !== 'draft') {
        throw new ConflictError(
          'Installed assets can only be deleted while the AMC contract is in draft status. Decommission the asset instead.',
        );
      }

      const deleted = await this.repo.deleteAsset(
        principal.companyId,
        contractId,
        assetId,
        tx,
      );
      if (!deleted) throw new NotFoundError('Installed AMC asset not found.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.asset_deleted',
          targetType: 'amc_installed_asset',
          targetId: assetId,
          requestId,
          metadata: { amcContractId: contractId, assetName: deleted.assetName },
        },
        tx,
      );
      return deleted;
    });
  }

  async cancelContract(
    principal: AuthenticatedPrincipal,
    contractId: string,
    payload: unknown,
    requestId = 'amc-cancel',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = cancelAmcContractSchema.parse(payload ?? {});

    await this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
        true,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      if (contract.status !== 'draft' && contract.status !== 'active') {
        throw new ConflictError(
          `Only draft or active AMC contracts can be cancelled (current status: ${contract.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== contract.rowVersion
      ) {
        throw new ConflictError('AMC contract was modified concurrently.');
      }

      const blockers = await this.repo.findContractCancelBlockers(
        principal.companyId,
        contractId,
        tx,
      );
      const hasBlockers =
        blockers.invoicedSchedulesCount > 0 ||
        blockers.inFlightVisitsCount > 0 ||
        blockers.uninvoicedSparesCount > 0 ||
        blockers.openTicketsCount > 0;

      if (hasBlockers && !parsed.forceCancel) {
        throw new AppError(
          'AMC_CANCEL_BLOCKED',
          `Cannot cancel ${contract.amcNumber} without explicit override: ${blockers.invoicedSchedulesCount} invoiced/linked installment(s), ${blockers.inFlightVisitsCount} active/completed/verified visit(s), ${blockers.uninvoicedSparesCount} uninvoiced spare(s), ${blockers.openTicketsCount} open ticket(s).`,
          409,
        );
      }

      const cancelledVisits = await this.repo.cancelFutureScheduledVisits(
        principal.companyId,
        contractId,
        parsed.reason,
        parsed.forceCancel,
        tx,
      );
      const cancelledSchedules = await this.repo.cancelPendingBillingSchedules(
        principal.companyId,
        contractId,
        tx,
      );

      const updated = await this.repo.updateContract(
        principal.companyId,
        contractId,
        {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancellationReason: parsed.reason,
        },
        contract.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent AMC modification detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.contract_cancelled',
          targetType: 'amc_contract',
          targetId: contractId,
          requestId,
          metadata: {
            amcNumber: contract.amcNumber,
            previousStatus: contract.status,
            reason: parsed.reason,
            forceCancel: parsed.forceCancel,
            cancelledVisitsCount: cancelledVisits.length,
            cancelledSchedulesCount: cancelledSchedules.length,
          },
        },
        tx,
      );
    });

    return this.repo.findContractDetail(principal.companyId, contractId);
  }

  async activateContract(
    principal: AuthenticatedPrincipal,
    contractId: string,
    payload: unknown = {},
    requestId = 'amc-activate',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = activateAmcContractSchema.parse(payload ?? {});
    const todayIso = getBusinessDayString(new Date());

    await this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
        true,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      if (contract.status !== 'draft') {
        throw new ConflictError(`AMC contract is already ${contract.status}.`);
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== contract.rowVersion
      ) {
        throw new ConflictError('AMC contract was modified concurrently.');
      }

      const assets = await this.repo.listAssets(
        principal.companyId,
        contractId,
        tx,
      );
      if (assets.filter((a) => a.status === 'active').length === 0) {
        throw new AppError(
          'AMC_REQUIRES_ASSETS',
          'Add at least one active installed asset before activating the AMC contract.',
          422,
        );
      }

      const { administratorOverride: isSelfActivationOverride } =
        assertNonSelfAmcAction(
          principal,
          contract.createdByUserId,
          'activate',
        );
      let countersignId: string | null = null;
      if (isSelfActivationOverride) {
        const dualApproval = await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'amc_contract',
          entityId: contract.id,
          action: 'amc.contract_activated',
          amount: contract.contractValue,
          currency: contract.currency,
          payload: {
            contractId: contract.id,
            rowVersion: contract.rowVersion,
            contractValue: contract.contractValue,
          },
          requestId,
        });
        countersignId = dualApproval.countersignId;
      }

      const visitStepMonths =
        contract.visitFrequency === 'monthly'
          ? 1
          : contract.visitFrequency === 'quarterly'
            ? 3
            : 6;
      const visitDates = generateScheduleDates(
        contract.startDate,
        contract.endDate,
        visitStepMonths,
      );

      const visitInserts = [];
      for (const scheduledDate of visitDates) {
        const visitNumber = await this.repo.allocateDocumentNumber(
          principal.companyId,
          'AMC_VISIT',
          'AMCV',
          5,
          tx,
        );
        visitInserts.push({
          visitNumber,
          companyId: principal.companyId,
          amcContractId: contract.id,
          scheduledDate,
          assignedTechnicianUserId: contract.defaultTechnicianUserId ?? null,
          status: 'scheduled' as const,
        });
      }
      await this.repo.insertVisits(visitInserts, tx);

      const billingDates =
        contract.billingFrequency === 'upfront'
          ? [contract.startDate]
          : generateScheduleDates(
              contract.startDate,
              contract.endDate,
              contract.billingFrequency === 'quarterly' ? 3 : 6,
            );

      const totalValue = new Decimal(contract.contractValue);
      const count = billingDates.length;
      const baseInstallment = totalValue
        .div(count)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      let runningSum = new Decimal(0);

      const scheduleInserts = billingDates.map((dueDate, idx) => {
        const isLast = idx === count - 1;
        const amount = isLast
          ? totalValue.minus(runningSum).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          : baseInstallment;
        runningSum = runningSum.plus(amount);

        return {
          companyId: principal.companyId,
          amcContractId: contract.id,
          installmentNumber: idx + 1,
          dueDate,
          amount: amount.toFixed(2),
          billingStatus:
            dueDate <= todayIso
              ? ('ready_for_invoicing' as const)
              : ('pending' as const),
        };
      });
      await this.repo.insertBillingSchedules(scheduleInserts, tx);

      const updated = await this.repo.updateContract(
        principal.companyId,
        contract.id,
        { status: 'active' },
        contract.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent AMC modification detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.contract_activated',
          targetType: 'amc_contract',
          targetId: contract.id,
          requestId,
          metadata: {
            amcNumber: contract.amcNumber,
            visitsGenerated: visitInserts.length,
            installmentsGenerated: scheduleInserts.length,
            ...(isSelfActivationOverride ? { administratorOverride: true, countersignId } : {}),
          },
        },
        tx,
      );
    });

    return this.repo.findContractDetail(principal.companyId, contractId);
  }

  async renewContract(
    principal: AuthenticatedPrincipal,
    contractId: string,
    payload: unknown = {},
    requestId = 'amc-renew',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = renewAmcContractSchema.parse(payload ?? {});

    const newContractId = await this.repo.withTransaction(async (tx) => {
      const existing = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
        true,
      );
      if (!existing) throw new NotFoundError('AMC contract not found.');
      if (existing.status === 'draft' || existing.status === 'cancelled') {
        throw new ConflictError(
          `Cannot renew an AMC contract with status ${existing.status}.`,
        );
      }

      const defaultStart = addOneDayUtc(existing.endDate);
      const startDate = parsed.startDate ?? defaultStart;
      const endDate = parsed.endDate ?? addYearsMinusOneDayUtc(startDate);
      if (endDate <= startDate) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Renewal end date must be strictly after renewal start date.',
          422,
        );
      }

      const activeManager = existing.assignedManagerUserId
        ? await this.repo.findActiveUser(
            principal.companyId,
            existing.assignedManagerUserId,
            tx,
          )
        : null;
      const activeDefaultTech = existing.defaultTechnicianUserId
        ? await this.repo.findActiveUser(
            principal.companyId,
            existing.defaultTechnicianUserId,
            tx,
          )
        : null;

      const amcNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'AMC_CONTRACT',
        'AMC',
        5,
        tx,
      );

      const renewed = await this.repo.createContract(
        {
          amcNumber,
          companyId: principal.companyId,
          customerId: existing.customerId,
          siteId: existing.siteId,
          sourceProjectId: existing.sourceProjectId,
          renewedFromAmcId: existing.id,
          contractType: parsed.contractType ?? existing.contractType,
          status: 'draft',
          startDate,
          endDate,
          visitFrequency: parsed.visitFrequency ?? existing.visitFrequency,
          billingFrequency: parsed.billingFrequency ?? existing.billingFrequency,
          contractValue:
            parsed.contractValue !== undefined
              ? new Decimal(parsed.contractValue).toFixed(2)
              : existing.contractValue,
          currency: existing.currency,
          assignedManagerUserId: activeManager?.id ?? principal.userId,
          defaultTechnicianUserId: activeDefaultTech?.id ?? null,
          termsNotes:
            parsed.termsNotes !== undefined ? parsed.termsNotes : existing.termsNotes,
          createdByUserId: principal.userId,
        },
        tx,
      );

      const oldAssets = await this.repo.listAssets(
        principal.companyId,
        existing.id,
        tx,
      );
      const activeAssets = oldAssets.filter((a) => a.status === 'active');
      if (activeAssets.length > 0) {
        await this.repo.createAssets(
          activeAssets.map((asset) => ({
            companyId: principal.companyId,
            amcContractId: renewed.id,
            siteId: renewed.siteId,
            itemId: asset.itemId,
            assetName: asset.assetName,
            assetCategory: asset.assetCategory,
            brandMake: asset.brandMake,
            modelSerialNo: asset.modelSerialNo,
            locationTag: asset.locationTag,
            quantity: asset.quantity,
            warrantyEndDate: asset.warrantyEndDate,
            nextRefillOrHydrotestDate: asset.nextRefillOrHydrotestDate,
            status: 'active',
          })),
          tx,
        );
      }

      if (existing.status === 'active' || existing.status === 'expired') {
        await this.repo.updateContract(
          principal.companyId,
          existing.id,
          { status: 'renewed' },
          existing.rowVersion,
          tx,
        );
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.contract_renewed',
          targetType: 'amc_contract',
          targetId: renewed.id,
          requestId,
          metadata: {
            previousContractId: existing.id,
            previousAmcNumber: existing.amcNumber,
            newAmcNumber: renewed.amcNumber,
            copiedAssets: activeAssets.length,
          },
        },
        tx,
      );

      return renewed.id;
    });

    return this.repo.findContractDetail(principal.companyId, newContractId);
  }

  async createRenewalLead(
    principal: AuthenticatedPrincipal,
    contractId: string,
    payload: unknown = {},
    requestId = 'amc-renewal-lead',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = createRenewalLeadSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        contractId,
        tx,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');

      const defaults = await this.repo.findRenewalLeadDefaults(
        principal.companyId,
        contract.customerId,
        contract.siteId,
        tx,
      );
      if (!defaults.customer || !defaults.site) {
        throw new NotFoundError('Linked AMC customer or site not found.');
      }

      const serviceCategoryId =
        parsed.serviceCategoryId ?? defaults.defaultCategory?.id;
      const purposeId = parsed.purposeId ?? defaults.renewalPurpose?.id;
      const sectorId = parsed.sectorId ?? defaults.defaultSector?.id;
      if (!serviceCategoryId || !purposeId || !sectorId) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Active CRM classifications (service category, purpose, market sector) are required.',
          422,
        );
      }

      const rawPhone = parsed.phone ?? defaults.contact?.phone ?? null;
      const rawEmail = parsed.email ?? defaults.contact?.email ?? null;
      const phoneNormalized = normalizePhone(rawPhone);
      const emailNormalized = normalizeEmail(rawEmail);
      if (!phoneNormalized && !emailNormalized) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Customer contact lacks a phone number or email; pass phone or email to create a CRM renewal lead.',
          422,
        );
      }

      const ownerUserId = parsed.ownerUserId ?? contract.assignedManagerUserId;
      const crmRepo = createCrmRepository(tx as any);
      const leadNumber = await crmRepo.allocateLeadNumber(
        principal.companyId,
        new Date(),
      );
      const inquiryName =
        parsed.inquiryName ??
        `AMC Renewal: ${contract.amcNumber} (${defaults.site.name})`.slice(0, 160);

      const lead = await crmRepo.createLead({
        companyId: principal.companyId,
        leadNumber,
        inquiryName,
        companyName:
          defaults.customer.legalName ?? defaults.customer.displayName,
        contactName: defaults.contact?.name ?? defaults.customer.displayName,
        phone: rawPhone,
        phoneNormalized,
        email: rawEmail,
        emailNormalized,
        address: [
          defaults.site.addressLine1,
          defaults.site.city,
          defaults.site.state,
        ]
          .filter(Boolean)
          .join(', '),
        source: 'AMC Renewal',
        serviceCategoryId,
        purposeId,
        sectorId,
        ownerUserId,
        customerId: defaults.customer.id,
        primaryContactId: defaults.contact?.id ?? null,
        siteId: defaults.site.id,
        qualificationNotes:
          parsed.notes ??
          `AMC Renewal follow-up for ${contract.amcNumber} expiring ${contract.endDate} (current contract value INR ${contract.contractValue}).`,
        createdByUserId: principal.userId,
        updatedByUserId: principal.userId,
      });

      const memberIds = Array.from(new Set([principal.userId, ownerUserId]));
      await crmRepo.addLeadMembers(
        memberIds.map((userId) => ({
          companyId: principal.companyId,
          leadId: lead!.id,
          userId,
          role: userId === ownerUserId ? 'owner' : 'collaborator',
        })),
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.renewal_lead_created',
          targetType: 'amc_contract',
          targetId: contract.id,
          requestId,
          metadata: {
            amcNumber: contract.amcNumber,
            leadId: lead!.id,
            leadNumber: lead!.leadNumber,
          },
        },
        tx,
      );

      await this.repo.insertNotification(
        {
          companyId: principal.companyId,
          recipientUserId: ownerUserId,
          type: 'amc.renewal_lead_created',
          severity: 'info',
          title: `AMC Renewal Lead Created: ${lead!.leadNumber}`,
          message: `Renewal lead ${lead!.leadNumber} created from AMC ${contract.amcNumber} (${defaults.customer.displayName}).`,
          link: `/crm/leads?selectedId=${lead!.id}`,
          targetType: 'lead',
          targetId: lead!.id,
          dedupKey: `amc-renewal-lead:${lead!.id}`,
        },
        tx,
      );

      return lead!;
    });
  }
}
