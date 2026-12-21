import { ConflictError, NotFoundError } from '../../core/errors/appError.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { AmcRepository } from './amc.repository.js';
import {
  amcChecklistTemplateItemInputSchema,
  createAmcChecklistTemplateSchema,
  listChecklistTemplatesQuerySchema,
  toggleAmcChecklistTemplateStatusSchema,
  updateAmcChecklistTemplateSchema,
} from './amc.schemas.js';
import { assertAmcPermission } from './amcScope.js';
import type { z } from 'zod';

type NormalizedTemplateItem = {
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

function normalizeTemplateItems(
  rawItems: Array<z.infer<typeof amcChecklistTemplateItemInputSchema>>,
): NormalizedTemplateItem[] {
  return rawItems.map((it) => {
    const itemType = it.itemType ?? 'boolean_status';
    const base: NormalizedTemplateItem = {
      itemKey: it.itemKey.trim(),
      sectionKey: it.sectionKey.trim(),
      sectionTitle: it.sectionTitle.trim(),
      itemType,
      title: it.title.trim(),
      acceptanceCriteria: it.acceptanceCriteria.trim(),
      isMandatory: Boolean(it.isMandatory),
      requirePhotoOnFail: Boolean(it.requirePhotoOnFail),
    };
    if (it.description?.trim()) {
      base.description = it.description.trim();
    }
    if (itemType === 'numeric_reading') {
      if (it.unit?.trim()) base.unit = it.unit.trim();
      if (it.minValue !== undefined && it.minValue !== null) {
        base.minValue = Number(it.minValue);
      }
      if (it.maxValue !== undefined && it.maxValue !== null) {
        base.maxValue = Number(it.maxValue);
      }
    }
    if (itemType === 'select') {
      base.options = (it.options ?? []).map((o) => o.trim()).filter(Boolean);
    }
    return base;
  });
}

export class AmcTemplateService {
  constructor(private readonly repo = new AmcRepository()) {}

  async listTemplates(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertAmcPermission(principal, 'amc.contract.read');
    const query = listChecklistTemplatesQuerySchema.parse(rawQuery ?? {});
    return this.repo.listChecklistTemplates(principal.companyId, query);
  }

  async getTemplate(principal: AuthenticatedPrincipal, templateId: string) {
    assertAmcPermission(principal, 'amc.contract.read');
    const template = await this.repo.findChecklistTemplateById(
      principal.companyId,
      templateId,
    );
    if (!template) {
      throw new NotFoundError('AMC checklist template not found.');
    }
    const usageCount = await this.repo.countVisitsUsingChecklistTemplate(
      principal.companyId,
      templateId,
    );
    return {
      ...template,
      usageCount,
    };
  }

  async createTemplate(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'unknown',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = createAmcChecklistTemplateSchema.parse(payload);
    const normalizedItems = normalizeTemplateItems(parsed.items);

    return this.repo.withTransaction(async (tx) => {
      let code = parsed.code?.trim().toUpperCase();
      if (!code) {
        code = await this.repo.allocateDocumentNumber(
          principal.companyId,
          'amc_checklist_template',
          'AMC-TPL',
          4,
          tx,
        );
      } else {
        const existingCode = await this.repo.findChecklistTemplateByCode(
          principal.companyId,
          code,
          tx,
        );
        if (existingCode) {
          throw new ConflictError(
            `Checklist template code "${code}" already exists.`,
            'CHECKLIST_TEMPLATE_CODE_EXISTS',
          );
        }
      }

      const created = await this.repo.insertChecklistTemplate(
        {
          companyId: principal.companyId,
          code,
          title: parsed.title,
          category: parsed.category,
          moduleScope: parsed.moduleScope,
          version: 1,
          description: parsed.description?.trim() ? parsed.description.trim() : null,
          items: normalizedItems,
          isActive: parsed.isActive,
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.checklist_template.created',
          targetType: 'quality_checklist_template',
          targetId: created.id,
          requestId,
          metadata: {
            code: created.code,
            title: created.title,
            category: created.category,
            moduleScope: created.moduleScope,
            itemCount: normalizedItems.length,
          },
        },
        tx,
      );

      return { ...created, usageCount: 0 };
    });
  }

  async updateTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string,
    payload: unknown,
    requestId = 'unknown',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = updateAmcChecklistTemplateSchema.parse(payload);

    return this.repo.withTransaction(async (tx) => {
      const existing = await this.repo.findChecklistTemplateById(
        principal.companyId,
        templateId,
        tx,
      );
      if (!existing) {
        throw new NotFoundError('AMC checklist template not found.');
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== existing.rowVersion
      ) {
        throw new ConflictError(
          'Checklist template was modified concurrently. Refresh and retry.',
        );
      }

      const nextCode = parsed.code?.trim().toUpperCase();
      if (nextCode && nextCode !== existing.code) {
        const collision = await this.repo.findChecklistTemplateByCode(
          principal.companyId,
          nextCode,
          tx,
        );
        if (collision && collision.id !== existing.id) {
          throw new ConflictError(
            `Checklist template code "${nextCode}" already exists.`,
            'CHECKLIST_TEMPLATE_CODE_EXISTS',
          );
        }
      }

      const nextItems = parsed.items
        ? normalizeTemplateItems(parsed.items)
        : undefined;

      const updated = await this.repo.updateChecklistTemplate(
        principal.companyId,
        templateId,
        {
          ...(nextCode ? { code: nextCode } : {}),
          ...(parsed.title !== undefined ? { title: parsed.title } : {}),
          ...(parsed.category !== undefined
            ? { category: parsed.category }
            : {}),
          ...(parsed.moduleScope !== undefined
            ? { moduleScope: parsed.moduleScope }
            : {}),
          ...(parsed.description !== undefined
            ? {
                description: parsed.description?.trim()
                  ? parsed.description.trim()
                  : null,
              }
            : {}),
          ...(parsed.isActive !== undefined
            ? { isActive: parsed.isActive }
            : {}),
          ...(nextItems !== undefined
            ? {
                items: nextItems,
                version: existing.version + 1,
              }
            : {}),
        },
        tx,
        parsed.expectedVersion,
      );

      if (!updated) {
        throw new ConflictError(
          'Checklist template was modified concurrently. Refresh and retry.',
        );
      }

      const usageCount = await this.repo.countVisitsUsingChecklistTemplate(
        principal.companyId,
        templateId,
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.checklist_template.updated',
          targetType: 'quality_checklist_template',
          targetId: updated.id,
          requestId,
          metadata: {
            code: updated.code,
            version: updated.version,
            itemCount: Array.isArray(updated.items) ? updated.items.length : 0,
            isActive: updated.isActive,
          },
        },
        tx,
      );

      return { ...updated, usageCount };
    });
  }

  async setTemplateStatus(
    principal: AuthenticatedPrincipal,
    templateId: string,
    payload: unknown,
    requestId = 'unknown',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');
    const parsed = toggleAmcChecklistTemplateStatusSchema.parse(payload);

    return this.repo.withTransaction(async (tx) => {
      const existing = await this.repo.findChecklistTemplateById(
        principal.companyId,
        templateId,
        tx,
      );
      if (!existing) {
        throw new NotFoundError('AMC checklist template not found.');
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== existing.rowVersion
      ) {
        throw new ConflictError(
          'Checklist template was modified concurrently. Refresh and retry.',
        );
      }

      const updated = await this.repo.updateChecklistTemplate(
        principal.companyId,
        templateId,
        { isActive: parsed.isActive },
        tx,
        parsed.expectedVersion,
      );
      if (!updated) {
        throw new ConflictError(
          'Checklist template was modified concurrently. Refresh and retry.',
        );
      }

      const usageCount = await this.repo.countVisitsUsingChecklistTemplate(
        principal.companyId,
        templateId,
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.checklist_template.status_updated',
          targetType: 'quality_checklist_template',
          targetId: updated.id,
          requestId,
          metadata: {
            code: updated.code,
            isActive: updated.isActive,
          },
        },
        tx,
      );

      return { ...updated, usageCount };
    });
  }

  async cloneTemplate(
    principal: AuthenticatedPrincipal,
    templateId: string,
    requestId = 'unknown',
  ) {
    assertAmcPermission(principal, 'amc.contract.manage');

    return this.repo.withTransaction(async (tx) => {
      const source = await this.repo.findChecklistTemplateById(
        principal.companyId,
        templateId,
        tx,
      );
      if (!source) {
        throw new NotFoundError('AMC checklist template not found.');
      }

      const baseCandidate = `${source.code}-COPY`.slice(0, 50);
      const existingCandidate = await this.repo.findChecklistTemplateByCode(
        principal.companyId,
        baseCandidate,
        tx,
      );
      const nextCode = existingCandidate
        ? await this.repo.allocateDocumentNumber(
            principal.companyId,
            'amc_checklist_template',
            'AMC-TPL',
            4,
            tx,
          )
        : baseCandidate;

      const cloned = await this.repo.insertChecklistTemplate(
        {
          companyId: principal.companyId,
          code: nextCode,
          title: `${source.title} (Copy)`.slice(0, 200),
          category: source.category,
          moduleScope: source.moduleScope === 'quality_inspection' ? 'amc_pm' : source.moduleScope,
          version: 1,
          description: source.description,
          items: Array.isArray(source.items) ? source.items : [],
          isActive: true,
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.checklist_template.cloned',
          targetType: 'quality_checklist_template',
          targetId: cloned.id,
          requestId,
          metadata: {
            sourceTemplateId: source.id,
            sourceCode: source.code,
            code: cloned.code,
          },
        },
        tx,
      );

      return { ...cloned, usageCount: 0 };
    });
  }
}
