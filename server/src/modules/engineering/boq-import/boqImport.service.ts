import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { Decimal } from 'decimal.js';
import { and, eq, sql } from 'drizzle-orm';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../../core/errors/appError.js';
import { logger } from '../../../core/logger/logger.js';
import { isAdministrator } from '../../../core/security/administrator.js';
import { normalizeName } from '../../../core/text/normalize.js';
import { db, type Database } from '../../../infrastructure/database/db.js';
import { boqLines, boqRevisions, itemCategories, units } from '../../../infrastructure/database/schema/index.js';
import { relocatePrivateUploadToSubfolder } from '../../../infrastructure/storage/folderResolver.js';
import { resolvePrivateFile } from '../../../infrastructure/storage/localFileStorage.js';
import { createAuthRepository } from '../../auth/auth.repository.js';
import type { AuthenticatedPrincipal } from '../../auth/auth.types.js';
import { createBoqRepository } from '../boq.repository.js';
import { createEngineeringRepository } from '../engineering.repository.js';
import { parseBoqWorkbookInWorker } from './excel-worker.js';
import {
  evaluateBoqImportRows,
  isForbiddenUnitAliasToken,
  normalizeUnitToken,
} from './matching.engine.js';
import { createBoqImportRepository } from './boqImport.repository.js';
import type {
  BoqImportColumnMapping,
  BoqImportDuplicateInfo,
  BoqImportParsedRow,
} from './boqImport.types.js';
import { prescanBoqWorkbookFile } from './zip-prescan.js';

function validationError(message: string) {
  return new AppError('VALIDATION_ERROR', message, 422);
}

function parseSafeDecimal(raw: string | undefined, rowIndex: number): Decimal {
  const cleaned = (raw ?? '').trim().replace(/,/g, '');
  if (!cleaned) {
    throw validationError(`Row ${rowIndex}: quantity cannot be empty unless marked as Rate Only.`);
  }
  try {
    const dec = new Decimal(cleaned);
    if (!dec.isFinite()) {
      throw new Error('non-finite');
    }
    return dec;
  } catch {
    throw validationError(`Row ${rowIndex}: invalid quantity "${raw ?? ''}". Enter a valid number or mark as Rate Only.`);
  }
}

function buildDuplicateInfo(
  priorRows: Awaited<ReturnType<ReturnType<typeof createBoqImportRepository>['findCommittedImportsBySha256']>>,
  currentJobId: string,
  currentBoqId: string,
): BoqImportDuplicateInfo {
  return {
    isDuplicate: priorRows.length > 0,
    priorImports: priorRows.map((row) => ({
      id: row.id,
      designJobId: row.designJobId,
      boqRevisionId: row.boqRevisionId,
      sameBoqRevision: row.boqRevisionId === currentBoqId,
      sameDesignJob: row.designJobId === currentJobId,
      originalFilename: row.originalFilename,
      committedAt: row.committedAt ? row.committedAt.toISOString() : null,
      committedByUserId: row.committedByUserId ?? null,
    })),
  };
}

function buildUniqueDraftSku(): string {
  return `IMP-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
}

export class BoqImportService {
  constructor(private readonly database: Database = db) {}

  private async authorizeEditableBoq(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    options: { allowNonDraftIfBeforeAccept?: boolean } = {},
  ) {
    const job = await createEngineeringRepository(this.database).findJob(principal, jobId);
    if (!job) throw new NotFoundError('Design job not found.');

    const assignedDesignerOrHead =
      job.designerUserId === principal.userId || job.designHeadUserId === principal.userId;
    if (!isAdministrator(principal) && !assignedDesignerOrHead) {
      throw new ForbiddenError('Only the assigned Design Engineer or Design Head can modify this BOQ.');
    }

    const revision = await createBoqRepository(this.database).findRevision(principal.companyId, jobId, boqId);
    if (!revision) throw new NotFoundError('BOQ revision not found.');

    if (!options.allowNonDraftIfBeforeAccept && !['draft', 'returned'].includes(revision.status)) {
      throw new ConflictError('BOQ Excel import is only allowed while the BOQ is in draft or returned status.');
    }

    return { job, revision };
  }

  async previewUpload(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    file: { path: string; filename: string; originalname: string },
    requestId: string,
  ) {
    let stagedPathToClean: string | null = file.path;
    let relocatedPathToClean: string | null = null;
    try {
      await this.authorizeEditableBoq(principal, jobId, boqId);
      const repo = createBoqImportRepository(this.database);

      // Zero-ExcelJS ZIP & OOXML structural security pre-scan
      const prescan = await prescanBoqWorkbookFile(file.path, file.originalname);

      const jobContext = await repo.findJobContext(principal.companyId, jobId);
      const relocated = await relocatePrivateUploadToSubfolder(file.filename, {
        entityName: jobContext?.customerName ?? 'BOQ_Imports',
        subfolder: 'boq_imports',
      });
      stagedPathToClean = null;
      relocatedPathToClean = relocated.absolutePath;

      // Worker-threaded parse with 256 MiB heap cap, dedicated MessageChannel & 15s timeout
      const parsed = await parseBoqWorkbookInWorker({
        filePath: relocated.absolutePath,
        buffer: prescan.sanitizedBuffer,
      });
      const context = await repo.loadMatchingContext(principal.companyId);

      const evaluated = evaluateBoqImportRows({
        extractedRows: parsed.rows,
        totalRawRows: parsed.totalRawRows,
        headerRowIndex: parsed.headerRowIndex,
        masterItems: context.masterItems,
        companyUnits: context.companyUnits,
        aliases: context.aliases,
      });

      const priorCommitted = await repo.findCommittedImportsBySha256(
        principal.companyId,
        prescan.fileSha256,
      );
      const duplicateInfo = buildDuplicateInfo(priorCommitted, jobId, boqId);

      const session = await repo.createImportSession({
        companyId: principal.companyId,
        designJobId: jobId,
        boqRevisionId: boqId,
        storageKey: relocated.storageName,
        originalFilename: file.originalname.slice(0, 255),
        fileSha256: prescan.fileSha256,
        byteSize: prescan.byteSize,
        sheetName: parsed.selectedSheetName,
        headerRowIndex: parsed.headerRowIndex,
        columnMappingJson: parsed.columnMapping,
        parseSummaryJson: evaluated.summary,
        parsedRowsJson: evaluated.rows,
        status: 'staged',
        createdByUserId: principal.userId,
      });

      relocatedPathToClean = null;

      await createAuthRepository(this.database).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_import_previewed',
        targetType: 'boq_excel_import',
        targetId: session.id,
        requestId,
        metadata: {
          designJobId: jobId,
          boqRevisionId: boqId,
          fileSha256: prescan.fileSha256,
          lineItems: evaluated.summary.lineItemCount,
          exactMatches: evaluated.summary.exactMatchCount,
          fuzzyMatches: evaluated.summary.fuzzyMatchCount,
          unmatched: evaluated.summary.unmatchedCount,
          isDuplicate: duplicateInfo.isDuplicate,
        },
      });

      return {
        importId: session.id,
        status: session.status,
        originalFilename: session.originalFilename,
        fileSha256: session.fileSha256,
        byteSize: session.byteSize,
        selectedSheetName: parsed.selectedSheetName,
        headerRowIndex: parsed.headerRowIndex,
        columnMapping: parsed.columnMapping,
        sheets: parsed.sheets,
        summary: evaluated.summary,
        rows: evaluated.rows,
        duplicateInfo,
        availableUnits: context.companyUnits.map((u) => ({
          id: u.id,
          code: u.code,
          name: u.name,
          symbol: u.symbol,
          allowFractional: u.allowFractional,
        })),
        availableCategories: context.categories,
      };
    } catch (error) {
      logger.error(
        {
          err: error,
          errMessage: error instanceof Error ? error.message : String(error),
          errStack: error instanceof Error ? error.stack : undefined,
          jobId,
          boqId,
          originalFilename: file.originalname,
          requestId,
        },
        'BOQ Excel import preview failed',
      );
      if (stagedPathToClean) await rm(stagedPathToClean, { force: true }).catch(() => undefined);
      if (relocatedPathToClean) await rm(relocatedPathToClean, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async remapImport(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    importId: string,
    input: {
      sheetName: string;
      headerRowIndex: number;
      columnMapping: BoqImportColumnMapping;
    },
    requestId: string,
  ) {
    await this.authorizeEditableBoq(principal, jobId, boqId);
    const repo = createBoqImportRepository(this.database);
    const session = await repo.findImportSession(principal.companyId, jobId, boqId, importId);
    if (!session) throw new NotFoundError('BOQ Excel import session not found.');
    if (session.status !== 'staged') {
      throw new ConflictError('Only staged BOQ Excel import sessions can be remapped.');
    }

    const filePath = resolvePrivateFile(session.storageKey);
    const parsed = await parseBoqWorkbookInWorker({
      filePath,
      sheetName: input.sheetName,
      headerRowIndex: input.headerRowIndex,
      columnMapping: input.columnMapping,
    });

    const context = await repo.loadMatchingContext(principal.companyId);
    const evaluated = evaluateBoqImportRows({
      extractedRows: parsed.rows,
      totalRawRows: parsed.totalRawRows,
      headerRowIndex: parsed.headerRowIndex,
      masterItems: context.masterItems,
      companyUnits: context.companyUnits,
      aliases: context.aliases,
    });

    const priorCommitted = await repo.findCommittedImportsBySha256(
      principal.companyId,
      session.fileSha256,
    );
    const duplicateInfo = buildDuplicateInfo(priorCommitted, jobId, boqId);

    await repo.updateImportSession(principal.companyId, session.id, {
      sheetName: parsed.selectedSheetName,
      headerRowIndex: parsed.headerRowIndex,
      columnMappingJson: parsed.columnMapping,
      parseSummaryJson: evaluated.summary,
      parsedRowsJson: evaluated.rows,
    });

    await createAuthRepository(this.database).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: 'engineering.boq_import_remapped',
      targetType: 'boq_excel_import',
      targetId: session.id,
      requestId,
      metadata: {
        designJobId: jobId,
        boqRevisionId: boqId,
        sheetName: parsed.selectedSheetName,
        headerRowIndex: parsed.headerRowIndex,
        lineItems: evaluated.summary.lineItemCount,
      },
    });

    return {
      importId: session.id,
      status: session.status,
      originalFilename: session.originalFilename,
      fileSha256: session.fileSha256,
      byteSize: session.byteSize,
      selectedSheetName: parsed.selectedSheetName,
      headerRowIndex: parsed.headerRowIndex,
      columnMapping: parsed.columnMapping,
      sheets: parsed.sheets,
      summary: evaluated.summary,
      rows: evaluated.rows,
      duplicateInfo,
    };
  }

  async commitImport(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    importId: string,
    input: {
      expectedVersion: number;
      mode: 'append' | 'replace';
      createDraftCustomForUnmatched: boolean;
      acknowledgeDuplicate: boolean;
      fallbackCategoryId?: string;
      rowOverrides: Array<{
        sourceRowIndex: number;
        skip?: boolean;
        itemId?: string | null;
        createDraftCustom?: boolean;
        unitId?: string | null;
        rememberAlias?: boolean;
        quantity?: string;
        isRateOnly?: boolean;
        tenderSectionPath?: string;
        tenderDescription?: string;
        tenderItemCode?: string | null;
        notes?: string | null;
      }>;
    },
    requestId: string,
  ) {
    await this.authorizeEditableBoq(principal, jobId, boqId);
    const repo = createBoqImportRepository(this.database);
    const session = await repo.findImportSession(principal.companyId, jobId, boqId, importId);
    if (!session) throw new NotFoundError('BOQ Excel import session not found.');
    if (session.status !== 'staged') {
      throw new ConflictError('This BOQ Excel import session is no longer staged for commit.');
    }

    // Rule 1: Duplicate SHA-256 check strictly against committed imports
    const priorCommitted = await repo.findCommittedImportsBySha256(
      principal.companyId,
      session.fileSha256,
    );
    const duplicateInfo = buildDuplicateInfo(priorCommitted, jobId, boqId);
    if (duplicateInfo.isDuplicate && !input.acknowledgeDuplicate) {
      throw new AppError(
        'DUPLICATE_IMPORT_CONFIRMATION_REQUIRED',
        'This workbook was already committed previously. Acknowledge the duplicate import to proceed.',
        409,
        { duplicateInfo },
      );
    }

    const parsedRows = (session.parsedRowsJson ?? []) as BoqImportParsedRow[];
    const lineRows = parsedRows.filter((r) => r.rowKind === 'line_item');
    if (lineRows.length === 0) {
      throw validationError('No importable BOQ line items were found in the mapped sheet.');
    }

    const overridesByRow = new Map(input.rowOverrides.map((o) => [o.sourceRowIndex, o]));
    const context = await repo.loadMatchingContext(principal.companyId);
    const unitById = new Map(context.companyUnits.map((u) => [u.id, u]));
    const categoryById = new Map(context.categories.map((c) => [c.id, c]));

    const fallbackCategory =
      (input.fallbackCategoryId ? categoryById.get(input.fallbackCategoryId) : undefined) ??
      context.categories.find((c) => c.code === 'HARDWARE') ??
      context.categories[0];

    if (!fallbackCategory) {
      throw validationError('At least one active Item Category is required before importing BOQ items.');
    }

    const explicitItemIds = new Set<string>();
    for (const row of lineRows) {
      const ov = overridesByRow.get(row.sourceRowIndex);
      if (ov?.skip) continue;
      const itemId = ov && 'itemId' in ov ? ov.itemId : row.matchedItemId;
      if (itemId) explicitItemIds.add(itemId);
    }

    const activeMasterItems = await repo.findMasterItemsByIds(
      principal.companyId,
      [...explicitItemIds],
    );
    const masterItemMap = new Map(activeMasterItems.map((m) => [m.id, m]));

    // Pre-validate every non-skipped row and collect persistent aliases + lines to insert
    const aliasesToRemember: Array<{
      aliasNormalized: string;
      unitId: string;
      createdByUserId: string;
    }> = [];

    type PreparedInsert = {
      sourceRowIndex: number;
      tenderSectionPath: string;
      tenderItemCode: string | null;
      tenderDescription: string;
      isRateOnly: boolean;
      quantity: string;
      notes: string | null;
      unitId: string;
      unitSymbol: string;
      matchedItemId: string | null;
      matchedVia: 'exact_code' | 'alias' | 'fuzzy' | 'manual' | 'draft_custom';
    };

    const prepared: PreparedInsert[] = [];

    for (const row of lineRows) {
      const ov = overridesByRow.get(row.sourceRowIndex);
      if (ov?.skip) continue;

      const tenderDescription = (ov?.tenderDescription ?? row.tenderDescription).trim().slice(0, 2_000);
      if (!tenderDescription) {
        throw validationError(`Row ${row.sourceRowIndex}: description cannot be blank.`);
      }
      const tenderSectionPath = (ov?.tenderSectionPath ?? row.tenderSectionPath).trim().slice(0, 400) || 'General';
      const tenderItemCode = ov && 'tenderItemCode' in ov
        ? (ov.tenderItemCode?.trim().slice(0, 64) || null)
        : row.tenderItemCode;
      const notes = ov && 'notes' in ov ? (ov.notes?.trim().slice(0, 1_000) || null) : row.notes;

      const isRateOnly = ov?.isRateOnly !== undefined ? ov.isRateOnly : row.isRateOnly;
      const quantityDec = isRateOnly
        ? new Decimal(0)
        : parseSafeDecimal(ov?.quantity ?? row.quantity, row.sourceRowIndex);

      if (!isRateOnly && quantityDec.lte(0)) {
        throw validationError(
          `Row ${row.sourceRowIndex} ("${tenderDescription.slice(0, 50)}"): enter a quantity greater than zero or mark as Rate Only.`,
        );
      }

      const selectedItemId = ov && 'itemId' in ov ? ov.itemId : row.matchedItemId;
      const masterItem = selectedItemId ? masterItemMap.get(selectedItemId) : undefined;
      if (selectedItemId && !masterItem) {
        throw validationError(
          `Row ${row.sourceRowIndex}: selected catalog item is inactive, missing, or not a Master item.`,
        );
      }

      const requestedUnitId = ov?.unitId ?? row.resolvedUnitId ?? masterItem?.unitId ?? null;
      if (!requestedUnitId) {
        throw validationError(
          `Row ${row.sourceRowIndex} ("${tenderDescription.slice(0, 50)}"): unit "${row.rawUnit ?? ''}" is unknown or ambiguous — select a unit before committing.`,
        );
      }
      const resolvedUnit = unitById.get(requestedUnitId);
      if (!resolvedUnit) {
        throw validationError(`Row ${row.sourceRowIndex}: selected unit is invalid or inactive.`);
      }

      if (!isRateOnly && !resolvedUnit.allowFractional && !quantityDec.isInteger()) {
        throw validationError(
          `Row ${row.sourceRowIndex}: unit "${resolvedUnit.symbol}" requires a whole-number quantity.`,
        );
      }

      // Rule 2: Explicit opt-in "Remember alias for company" validation & reserved token rejection
      if (ov?.rememberAlias) {
        const rawTok = normalizeUnitToken(row.normalizedUnitToken ?? row.rawUnit);
        if (!rawTok || rawTok.length > 60) {
          throw validationError(
            `Row ${row.sourceRowIndex}: cannot save an empty or overly long unit token as a company alias.`,
          );
        }
        if (isForbiddenUnitAliasToken(rawTok)) {
          throw validationError(
            `Row ${row.sourceRowIndex}: "${rawTok.toUpperCase()}" is a reserved or ambiguous token and cannot be saved as a persistent company unit alias.`,
          );
        }
        aliasesToRemember.push({
          aliasNormalized: rawTok,
          unitId: resolvedUnit.id,
          createdByUserId: principal.userId,
        });
      }

      if (masterItem) {
        const matchedVia: PreparedInsert['matchedVia'] =
          ov && ov.itemId && ov.itemId !== row.matchedItemId
            ? 'manual'
            : row.matchedVia === 'exact_code'
              ? 'exact_code'
              : row.matchedVia === 'fuzzy'
                ? 'fuzzy'
                : 'manual';
        prepared.push({
          sourceRowIndex: row.sourceRowIndex,
          tenderSectionPath,
          tenderItemCode,
          tenderDescription,
          isRateOnly,
          quantity: quantityDec.toFixed(4),
          notes,
          unitId: resolvedUnit.id,
          unitSymbol: resolvedUnit.symbol,
          matchedItemId: masterItem.id,
          matchedVia,
        });
      } else {
        const allowDraftCustom = ov?.createDraftCustom ?? input.createDraftCustomForUnmatched;
        if (!allowDraftCustom) {
          throw validationError(
            `Row ${row.sourceRowIndex} ("${tenderDescription.slice(0, 50)}") is unmatched. Select a Master item or enable Draft Custom item creation.`,
          );
        }
        prepared.push({
          sourceRowIndex: row.sourceRowIndex,
          tenderSectionPath,
          tenderItemCode,
          tenderDescription,
          isRateOnly,
          quantity: quantityDec.toFixed(4),
          notes,
          unitId: resolvedUnit.id,
          unitSymbol: resolvedUnit.symbol,
          matchedItemId: null,
          matchedVia: 'draft_custom',
        });
      }
    }

    if (prepared.length === 0) {
      throw validationError('At least one non-skipped line item is required to commit a BOQ import.');
    }

    return this.database.transaction(async (transaction) => {
      const txBoq = createBoqRepository(transaction);
      const txImport = createBoqImportRepository(transaction);

      if (input.mode === 'replace') {
        const hasQuotes = await txImport.hasQuotationReferencesForBoq(principal.companyId, boqId);
        if (hasQuotes) {
          throw new ConflictError(
            'Cannot replace BOQ lines because quotation revisions already reference existing lines on this BOQ. Use Append mode or create a new BOQ revision.',
          );
        }
      }

      const existingLines = await txBoq.listLines(principal.companyId, boqId);
      const previousItemIds =
        input.mode === 'replace' ? Array.from(new Set(existingLines.map((l) => l.itemId))) : [];
      const existingTopSections =
        input.mode === 'replace'
          ? []
          : existingLines.map((l) => l.section.trim()).filter(Boolean);

      const importedSections = prepared.map((p) => p.tenderSectionPath.slice(0, 120) || 'General');
      const mergedSections: string[] = [];
      const seenSections = new Set<string>();
      for (const sec of [...existingTopSections, ...importedSections]) {
        const key = sec.toLowerCase();
        if (seenSections.has(key)) continue;
        seenSections.add(key);
        mergedSections.push(sec);
      }

      const bumped = await txBoq.bumpRevisionForSync(
        principal.companyId,
        boqId,
        input.expectedVersion,
        mergedSections,
      );
      if (!bumped) {
        throw new ConflictError('The BOQ changed or is no longer editable. Refresh and try again.');
      }

      if (input.mode === 'replace') {
        await txBoq.deleteAllLines(principal.companyId, boqId);
        for (const prevItemId of previousItemIds) {
          await txImport.deactivateOrphanDraftCustomItemIfUnused(principal.companyId, prevItemId);
        }
      }

      // Persist explicit opt-in aliases (ON CONFLICT DO NOTHING)
      await txImport.saveCompanyUnitAliasesNoOverwrite(principal.companyId, aliasesToRemember);

      // Deduplicate newly created draft_custom items within this import batch by normalized text + unit
      const draftCache = new Map<
        string,
        { id: string; code: string; name: string; specification: string }
      >();

      let nextOrder = input.mode === 'replace' ? 1 : await txBoq.nextLineNumber(principal.companyId, boqId);
      let createdDraftCustomCount = 0;
      let rateOnlyLinesCount = 0;
      const insertedLineIds: string[] = [];

      for (const entry of prepared) {
        let resolvedItem: {
          id: string;
          code: string;
          name: string;
          specification: string;
        };

        if (entry.matchedItemId) {
          const master = masterItemMap.get(entry.matchedItemId)!;
          resolvedItem = {
            id: master.id,
            code: master.code,
            name: master.name,
            specification: master.specification ?? entry.tenderDescription,
          };
        } else {
          const cacheKey = `${normalizeName(entry.tenderDescription)}::${entry.unitId}`;
          let cached = draftCache.get(cacheKey);
          if (!cached) {
            const sku = buildUniqueDraftSku();
            const itemName = entry.tenderDescription.slice(0, 160);
            const createdItem = await txImport.insertDraftCustomItem({
              companyId: principal.companyId,
              code: sku,
              name: itemName,
              nameNormalized: normalizeName(itemName).slice(0, 160),
              specification: entry.tenderDescription.slice(0, 2_000),
              categoryId: fallbackCategory.id,
              unitId: entry.unitId,
              createdByUserId: principal.userId,
            });
            cached = {
              id: createdItem.id,
              code: createdItem.code,
              name: createdItem.name,
              specification: createdItem.specification ?? entry.tenderDescription,
            };
            draftCache.set(cacheKey, cached);
            createdDraftCustomCount += 1;
          }
          resolvedItem = cached;
        }

        if (entry.isRateOnly) rateOnlyLinesCount += 1;

        const createdLine = await txBoq.createLine({
          companyId: principal.companyId,
          boqRevisionId: boqId,
          parentLineId: null,
          lineVisibility: 'customer',
          lineNumber: nextOrder,
          sortOrder: nextOrder,
          section: entry.tenderSectionPath.slice(0, 120) || 'General',
          itemId: resolvedItem.id,
          itemCodeSnapshot: resolvedItem.code,
          itemNameSnapshot: resolvedItem.name,
          specificationSnapshot: entry.tenderDescription.slice(0, 2_000),
          unitId: entry.unitId,
          unitSymbolSnapshot: entry.unitSymbol,
          quantity: entry.quantity,
          notes: entry.notes,
          sourceRowIndex: entry.sourceRowIndex,
          tenderSectionPath: entry.tenderSectionPath,
          tenderItemCode: entry.tenderItemCode,
          tenderDescription: entry.tenderDescription,
          isRateOnly: entry.isRateOnly,
          matchedVia: entry.matchedVia,
        });
        insertedLineIds.push(createdLine.id);
        nextOrder += 1;
      }

      const [updatedSession] = await transaction
        .update(boqRevisions)
        .set({ updatedAt: new Date() })
        .where(and(eq(boqRevisions.companyId, principal.companyId), eq(boqRevisions.id, boqId)))
        .returning();

      await txImport.updateImportSession(principal.companyId, session.id, {
        status: 'committed',
        committedByUserId: principal.userId,
        committedAt: new Date(),
      });

      await txBoq.addContributor(principal.companyId, boqId, principal.userId, 'quantity');

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_import_committed',
        targetType: 'boq_excel_import',
        targetId: session.id,
        requestId,
        metadata: {
          designJobId: jobId,
          boqRevisionId: boqId,
          mode: input.mode,
          insertedCount: insertedLineIds.length,
          createdDraftCustomCount,
          rateOnlyLinesCount,
          savedAliasesCount: aliasesToRemember.length,
          acknowledgeDuplicate: input.acknowledgeDuplicate,
          rowVersion: bumped.rowVersion,
        },
      });

      return {
        importId: session.id,
        boqRevisionId: boqId,
        rowVersion: bumped.rowVersion,
        updatedAt: updatedSession?.updatedAt ?? new Date(),
        insertedCount: insertedLineIds.length,
        createdDraftCustomCount,
        rateOnlyLinesCount,
        savedAliasesCount: aliasesToRemember.length,
      };
    });
  }

  async resolveDraftItem(
    principal: AuthenticatedPrincipal,
    jobId: string,
    boqId: string,
    lineId: string,
    input:
      | { mode: 'remap_master'; masterItemId: string; expectedBoqVersion?: number }
      | {
          mode: 'promote_to_master';
          code: string;
          name: string;
          categoryId: string;
          familyId?: string;
          unitId?: string;
          specification?: string;
          expectedBoqVersion?: number;
        },
    requestId: string,
  ) {
    const { job, revision } = await this.authorizeEditableBoq(principal, jobId, boqId, {
      allowNonDraftIfBeforeAccept: true,
    });
    const repo = createBoqImportRepository(this.database);

    const isLockedByProjectOrAcceptance = await repo.hasAcceptedQuotationOrStartedProjectForBoq(
      principal.companyId,
      boqId,
      job.opportunityId,
    );
    if (isLockedByProjectOrAcceptance) {
      throw new ConflictError(
        'Cannot resolve draft items on a BOQ linked to an accepted quotation or started project.',
      );
    }

    const lineBundle = await repo.findBoqLineWithItem(principal.companyId, boqId, lineId);
    if (!lineBundle) throw new NotFoundError('BOQ line not found.');
    if (lineBundle.item.catalogScope !== 'draft_custom') {
      throw new ConflictError('This BOQ line is already linked to a Master Catalog item.');
    }

    if (input.expectedBoqVersion !== undefined && revision.rowVersion !== input.expectedBoqVersion) {
      throw new ConflictError('The BOQ changed. Refresh and try again.');
    }

    return this.database.transaction(async (transaction) => {
      const txImport = createBoqImportRepository(transaction);

      if (input.mode === 'remap_master') {
        const [targetMaster] = await txImport.findMasterItemsByIds(principal.companyId, [
          input.masterItemId,
        ]);
        if (!targetMaster) {
          throw validationError('Selected Master item was not found or is inactive.');
        }

        if (!lineBundle.line.isRateOnly && !targetMaster.allowFractional && !new Decimal(lineBundle.line.quantity).isInteger()) {
          throw validationError(
            `Cannot remap to "${targetMaster.name}" because unit "${targetMaster.unitSymbol}" requires a whole-number quantity.`,
          );
        }

        await transaction
          .update(boqLines)
          .set({
            itemId: targetMaster.id,
            itemCodeSnapshot: targetMaster.code,
            itemNameSnapshot: targetMaster.name,
            specificationSnapshot:
              lineBundle.line.tenderDescription ?? targetMaster.specification ?? lineBundle.line.specificationSnapshot,
            unitId: targetMaster.unitId,
            unitSymbolSnapshot: targetMaster.unitSymbol,
            matchedVia: 'manual',
            rowVersion: sql`${boqLines.rowVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(boqLines.companyId, principal.companyId), eq(boqLines.id, lineId)));

        await txImport.syncOpenQuotationSnapshotsForBoqLines(principal.companyId, [lineId], {
          itemCodeSnapshot: targetMaster.code,
          itemNameSnapshot: targetMaster.name,
          specificationSnapshot:
            lineBundle.line.tenderDescription ?? targetMaster.specification ?? lineBundle.line.specificationSnapshot,
          unitSymbolSnapshot: targetMaster.unitSymbol,
        });

        await txImport.deactivateOrphanDraftCustomItemIfUnused(
          principal.companyId,
          lineBundle.item.id,
        );
      } else {
        const codeUpper = input.code.trim().toUpperCase();
        const conflicting = await txImport.findItemByCodeAnyScope(principal.companyId, codeUpper);
        if (conflicting && conflicting.id !== lineBundle.item.id) {
          throw new ConflictError(`Item code "${codeUpper}" already exists in the catalog.`);
        }

        const [category] = await transaction
          .select()
          .from(itemCategories)
          .where(
            and(
              eq(itemCategories.companyId, principal.companyId),
              eq(itemCategories.id, input.categoryId),
              eq(itemCategories.status, 'active'),
            ),
          )
          .limit(1);
        if (!category) throw validationError('Selected Item Category was not found or is inactive.');

        const targetUnitId = input.unitId ?? lineBundle.line.unitId;
        const [unit] = await transaction
          .select()
          .from(units)
          .where(
            and(
              eq(units.companyId, principal.companyId),
              eq(units.id, targetUnitId),
              eq(units.status, 'active'),
            ),
          )
          .limit(1);
        if (!unit) throw validationError('Selected Unit was not found or is inactive.');

        const spec = input.specification?.trim() ?? lineBundle.item.specification ?? lineBundle.line.specificationSnapshot;
        const promoted = await txImport.promoteDraftCustomItemToMaster(
          principal.companyId,
          lineBundle.item.id,
          {
            code: codeUpper,
            name: input.name.trim(),
            nameNormalized: normalizeName(input.name).slice(0, 160),
            categoryId: category.id,
            familyId: input.familyId ?? null,
            unitId: unit.id,
            specification: spec,
          },
        );
        if (!promoted) throw new NotFoundError('Draft item could not be promoted.');

        const matchingBoqLineRows = await transaction
          .select({ id: boqLines.id, tenderDescription: boqLines.tenderDescription })
          .from(boqLines)
          .where(
            and(
              eq(boqLines.companyId, principal.companyId),
              eq(boqLines.boqRevisionId, boqId),
              eq(boqLines.itemId, promoted.id),
            ),
          );

        for (const bRow of matchingBoqLineRows) {
          await transaction
            .update(boqLines)
            .set({
              itemCodeSnapshot: promoted.code,
              itemNameSnapshot: promoted.name,
              unitId: unit.id,
              unitSymbolSnapshot: unit.symbol,
              matchedVia: 'manual',
              rowVersion: sql`${boqLines.rowVersion} + 1`,
              updatedAt: new Date(),
            })
            .where(and(eq(boqLines.companyId, principal.companyId), eq(boqLines.id, bRow.id)));

          await txImport.syncOpenQuotationSnapshotsForBoqLines(principal.companyId, [bRow.id], {
            itemCodeSnapshot: promoted.code,
            itemNameSnapshot: promoted.name,
            specificationSnapshot: bRow.tenderDescription ?? spec ?? promoted.name,
            unitSymbolSnapshot: unit.symbol,
          });
        }
      }

      const [bumpedRev] = await transaction
        .update(boqRevisions)
        .set({ rowVersion: sql`${boqRevisions.rowVersion} + 1`, updatedAt: new Date() })
        .where(and(eq(boqRevisions.companyId, principal.companyId), eq(boqRevisions.id, boqId)))
        .returning();

      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.boq_draft_item_resolved',
        targetType: 'boq_line',
        targetId: lineId,
        requestId,
        metadata: {
          designJobId: jobId,
          boqRevisionId: boqId,
          mode: input.mode,
          previousItemId: lineBundle.item.id,
        },
      });

      return {
        resolvedLineId: lineId,
        boqRevisionRowVersion: bumpedRev?.rowVersion ?? revision.rowVersion + 1,
      };
    });
  }
}

export const boqImportService = new BoqImportService();
