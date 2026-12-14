import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Response } from 'express';
import { AppError, ForbiddenError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type Database } from '../../infrastructure/database/db.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createDataExchangeRepository } from './dataExchange.repository.js';
import { MAX_EXPORT_ROWS } from './dataExchange.schema.js';
import type {
  CommitResult,
  DataExchangeModuleKey,
  DryRunResult,
  PreparedImportAction,
  ValidationErrorEntry,
} from './dataExchange.types.js';
import { getDataExchangeModule, type RuntimeModuleDefinition } from './registry/index.js';
import {
  buildErrorReportWorkbook,
  buildTemplateWorkbook,
  streamExportWorkbook,
} from './utils/excel-builder.js';
import { parseImportWorkbook } from './utils/excel-parser.js';

const COMMIT_CHUNK_SIZE = 50;

function safeFileName(originalName: string): string {
  return Array.from(path.basename(originalName || 'upload.xlsx'))
    .map((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return cp <= 31 || cp === 127 ? '_' : ch;
    })
    .join('')
    .slice(0, 255);
}

export class DataExchangeService {
  constructor(private readonly database: Database = db) {}

  private assertExportOrTemplatePermission(
    principal: AuthenticatedPrincipal,
    def: RuntimeModuleDefinition,
  ) {
    if (def.requireAdministrator && !isAdministrator(principal)) {
      throw new ForbiddenError(`System administrator access is required for ${def.displayName}.`);
    }
    if (
      !hasPermission(principal, def.exportPermission) &&
      !hasPermission(principal, def.importPermission)
    ) {
      throw new ForbiddenError(`Missing permission for ${def.displayName} template.`);
    }
  }

  private assertImportPermission(principal: AuthenticatedPrincipal, def: RuntimeModuleDefinition) {
    if (def.requireAdministrator && !isAdministrator(principal)) {
      throw new ForbiddenError(`System administrator access is required to import ${def.displayName}.`);
    }
    if (!hasPermission(principal, def.importPermission)) {
      throw new ForbiddenError(`Missing permission (${def.importPermission}) to import ${def.displayName}.`);
    }
    if (
      def.moduleKey === 'hr-leave-balances' &&
      !hasPermission(principal, 'hr.leave.manage') &&
      !isAdministrator(principal)
    ) {
      throw new ForbiddenError(
        'Importing leave balances requires both hr.leave.import and hr.leave.manage permissions.',
      );
    }
  }

  private assertExportPermission(principal: AuthenticatedPrincipal, def: RuntimeModuleDefinition) {
    if (def.requireAdministrator && !isAdministrator(principal)) {
      throw new ForbiddenError(`System administrator access is required to export ${def.displayName}.`);
    }
    if (!hasPermission(principal, def.exportPermission)) {
      throw new ForbiddenError(`Missing permission (${def.exportPermission}) to export ${def.displayName}.`);
    }
  }

  private async validateUploadedWorkbook(
    executor: Parameters<RuntimeModuleDefinition['validateBatch']>[0],
    principal: AuthenticatedPrincipal,
    def: RuntimeModuleDefinition,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    options: { confirmAdminGrant?: boolean; isDryRun?: boolean } = {},
  ): Promise<{
    includePricing: boolean;
    totalRows: number;
    rows: Array<{ rowNumber: number; rawValues: Record<string, string | null> }>;
    errors: ValidationErrorEntry[];
    prepared: Array<PreparedImportAction<Record<string, unknown>>>;
    meta?: { adminGrantCount?: number; adminGrantCodes?: string[] };
  }> {
    const includePricing = def.hasPricingGrant(principal);
    const { rows, cellErrors } = await parseImportWorkbook(file, def as never, includePricing);

    const rowsWithCellErrors = new Set(cellErrors.map((e) => e.rowNumber));
    const cleanRows = rows.filter((r) => !rowsWithCellErrors.has(r.rowNumber));

    const batchValidation = await def.validateBatch(executor, principal, cleanRows, {
      includePricing,
      confirmAdminGrant: options.confirmAdminGrant,
      isDryRun: options.isDryRun,
    });

    const errors = [...cellErrors, ...batchValidation.errors]
      .sort((a, b) => a.rowNumber - b.rowNumber)
      .map((entry) => (def.sanitizeErrorEntry ? def.sanitizeErrorEntry(entry) : entry));

    return {
      includePricing,
      totalRows: rows.length,
      rows,
      errors,
      prepared: batchValidation.prepared,
      meta: batchValidation.meta,
    };
  }

  async getTemplate(principal: AuthenticatedPrincipal, moduleKey: DataExchangeModuleKey) {
    const def = getDataExchangeModule(moduleKey);
    if (def.supportsImport === false) {
      throw new AppError(
        'METHOD_NOT_ALLOWED',
        `${def.displayName} is export-only and does not support templates or imports.`,
        405,
      );
    }
    this.assertExportOrTemplatePermission(principal, def);

    const includePricing = def.hasPricingGrant(principal);
    const lookups = await def.loadLookups(this.database, principal.companyId, principal);
    const buffer = await buildTemplateWorkbook(def as never, lookups, includePricing);

    return {
      buffer,
      fileName: `${def.fileNamePrefix}-template.xlsx`,
    };
  }

  async dryRunImport(
    principal: AuthenticatedPrincipal,
    moduleKey: DataExchangeModuleKey,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    options: { confirmAdminGrant?: boolean } = {},
  ): Promise<DryRunResult> {
    const def = getDataExchangeModule(moduleKey);
    if (def.supportsImport === false) {
      throw new AppError(
        'METHOD_NOT_ALLOWED',
        `${def.displayName} is export-only and does not support imports.`,
        405,
      );
    }
    this.assertImportPermission(principal, def);

    const { totalRows, errors, prepared, meta } = await this.validateUploadedWorkbook(
      this.database,
      principal,
      def,
      file,
      { ...options, isDryRun: true },
    );

    const errorRowSet = new Set(errors.map((e) => e.rowNumber));
    const validRows = totalRows - errorRowSet.size;
    const toCreate = prepared.filter((p) => p.action === 'create').length;
    const toUpdate = prepared.filter((p) => p.action === 'update').length;

    return {
      module: moduleKey,
      summary: {
        totalRows,
        validRows,
        errorRows: errorRowSet.size,
        toCreate,
        toUpdate,
        ...(moduleKey === 'employees'
          ? {
              adminGrantCount: meta?.adminGrantCount ?? 0,
              adminGrantCodes: meta?.adminGrantCodes ?? [],
            }
          : {}),
      },
      errors,
      preview: prepared.slice(0, 50).map((item) => ({
        rowNumber: item.rowNumber,
        action: item.action,
        key: item.key,
        summary: item.summary,
        data: def.sanitizePreviewValues ? def.sanitizePreviewValues(item.rawValues) : item.rawValues,
      })),
    };
  }

  async commitImport(
    principal: AuthenticatedPrincipal,
    moduleKey: DataExchangeModuleKey,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    requestId: string,
    options: { confirmAdminGrant?: boolean } = {},
  ): Promise<CommitResult> {
    const def = getDataExchangeModule(moduleKey);
    if (def.supportsImport === false) {
      throw new AppError(
        'METHOD_NOT_ALLOWED',
        `${def.displayName} is export-only and does not support imports.`,
        405,
      );
    }
    this.assertImportPermission(principal, def);

    const includePricing = def.hasPricingGrant(principal);
    const { rows, cellErrors } = await parseImportWorkbook(file, def as never, includePricing);
    if (cellErrors.length > 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Import contains ${cellErrors.length} cell error(s). Run dry-run validation and fix errors before committing.`,
        422,
        { errors: cellErrors },
      );
    }

    const fileHash = createHash('sha256').update(file.buffer).digest('hex');
    const fileName = safeFileName(file.originalname);

    return this.database.transaction(async (tx) => {
      const repo = createDataExchangeRepository(tx);
      await repo.acquireModuleImportLock(tx, principal.companyId, moduleKey);

      const batchValidation = await def.validateBatch(tx, principal, rows, {
        includePricing,
        confirmAdminGrant: options.confirmAdminGrant,
      });

      if (batchValidation.errors.length > 0) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Import validation failed with ${batchValidation.errors.length} error(s). Zero rows were committed.`,
          422,
          { errors: batchValidation.errors },
        );
      }

      let created = 0;
      let updated = 0;

      if (def.commitBatch) {
        const batchOutcome = await def.commitBatch(
          tx,
          principal,
          batchValidation.prepared,
          requestId,
        );
        created = batchOutcome.created;
        updated = batchOutcome.updated;
      } else {
        for (let i = 0; i < batchValidation.prepared.length; i += COMMIT_CHUNK_SIZE) {
          const chunk = batchValidation.prepared.slice(i, i + COMMIT_CHUNK_SIZE);
          for (const item of chunk) {
            const outcome = await def.commitRow(tx, principal, item, requestId);
            if (outcome === 'created') created += 1;
            else updated += 1;
          }
        }
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'data_exchange.import_committed',
        targetType: 'data_exchange',
        targetId: null,
        requestId,
        metadata: {
          module: moduleKey,
          fileName,
          fileHash,
          totalRows: rows.length,
          createdCount: created,
          updatedCount: updated,
          ...(options.confirmAdminGrant ? { confirmAdminGrant: true } : {}),
        },
      });

      return {
        module: moduleKey,
        summary: {
          totalRows: rows.length,
          created,
          updated,
        },
      };
    });
  }

  async generateErrorReport(
    principal: AuthenticatedPrincipal,
    moduleKey: DataExchangeModuleKey,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    options: { confirmAdminGrant?: boolean } = {},
  ) {
    const def = getDataExchangeModule(moduleKey);
    if (def.supportsImport === false) {
      throw new AppError(
        'METHOD_NOT_ALLOWED',
        `${def.displayName} is export-only and does not support error reports.`,
        405,
      );
    }
    this.assertImportPermission(principal, def);

    const { includePricing, rows, errors } = await this.validateUploadedWorkbook(
      this.database,
      principal,
      def,
      file,
      options,
    );

    const sanitizedRows = def.sanitizePreviewValues
      ? rows.map((row) => ({
          ...row,
          rawValues: def.sanitizePreviewValues!(row.rawValues),
        }))
      : rows;

    const buffer = await buildErrorReportWorkbook(def as never, includePricing, sanitizedRows, errors);
    return {
      buffer,
      fileName: `${def.fileNamePrefix}-error-report.xlsx`,
    };
  }

  async exportData(
    principal: AuthenticatedPrincipal,
    moduleKey: DataExchangeModuleKey,
    rawQuery: unknown,
    response: Response,
    requestId?: string,
  ): Promise<void> {
    const def = getDataExchangeModule(moduleKey);
    this.assertExportPermission(principal, def);

    const filters = def.exportFilterSchema.parse(rawQuery);
    const includePricing = def.hasPricingGrant(principal);
    if (def.streamCustomExport) {
      await def.streamCustomExport(this.database, principal, filters, response, requestId);
      return;
    }
    const rows = await def.exportRows(
      this.database,
      principal,
      filters,
      includePricing,
      MAX_EXPORT_ROWS,
      requestId,
    );

    await streamExportWorkbook(response, def as never, includePricing, rows);
  }
}

export const dataExchangeService = new DataExchangeService();
