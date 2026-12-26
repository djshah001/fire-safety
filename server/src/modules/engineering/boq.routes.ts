import { Router } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { createPrivateUpload } from '../../infrastructure/storage/localFileStorage.js';
import { requireAuthentication, requireCsrf, requirePermission } from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  boqImportCommitSchema,
  boqImportParamsSchema,
  boqImportRemapSchema,
  boqImportResolveLineParamsSchema,
  boqImportSessionParamsSchema,
  resolveDraftItemSchema,
} from './boqImport.schemas.js';
import { boqImportService } from './boq-import/boqImport.service.js';
import {
  boqAddLinesSchema,
  boqApplyTemplateSchema,
  boqBatchQuantitiesSchema,
  boqBulkDeleteLinesSchema,
  boqBulkDuplicateLinesSchema,
  boqBulkUpdateLinesSchema,
  boqLineParamsSchema,
  boqParamsSchema,
  boqQuantityInputSchema,
  boqReorderLinesSchema,
  boqReviewSchema,
  boqRevisionLineParamsSchema,
  boqRevisionParamsSchema,
  boqRevisionSyncLinesSchema,
  boqTemplateCloneSchema,
  boqTemplateInputSchema,
  boqTemplateListQuerySchema,
  boqTemplateParamsSchema,
  boqTemplateStatusSchema,
  boqTemplateSyncItemsSchema,
  createBoqSchema,
  itemCatalogQuerySchema,
  versionInputSchema,
} from './boq.schemas.js';
import { boqService } from './boq.service.js';
import { designJobParamsSchema } from './engineering.schemas.js';
import { parseOptionalPdfTemplateParam } from './quotation.schemas.js';

export function createBoqRouter() {
  const router = Router();
  const boqExcelUpload = createPrivateUpload({ policy: 'boqExcelImport' });
  router.use(requireAuthentication);

  router.get('/design-jobs/:jobId/boqs/:boqId/export.pdf', async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    const template = parseOptionalPdfTemplateParam(request.query.template);
    response.setHeader('Cache-Control', 'private, no-store');
    response.type('application/pdf').attachment(`BOQ-${boqId}.pdf`).send(await boqService.exportPdf(getPrincipal(request), jobId, boqId, template));
  });

  router.get('/design-jobs/:jobId/boqs/:boqId/export/customer-excel', async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    const result = await boqService.exportCustomerExcel(getPrincipal(request), jobId, boqId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  router.get('/design-jobs/:jobId/boqs/:boqId/export/technical-excel', async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    const result = await boqService.exportTechnicalExcel(getPrincipal(request), jobId, boqId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  router.get('/boq-templates/:templateId/export/excel', requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const { templateId } = boqTemplateParamsSchema.parse(request.params);
    const result = await boqService.exportTemplateExcel(getPrincipal(request), templateId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  router.get('/design-jobs/:jobId/boqs', async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    sendData(request, response, await boqService.getWorkspace(getPrincipal(request), jobId));
  });

  router.get('/boq-templates', requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const query = boqTemplateListQuerySchema.parse(request.query);
    sendData(request, response, await boqService.listTemplates(getPrincipal(request), query));
  });

  router.get('/boq-templates/options', requirePermission('engineering.boq.template.manage'), async (request, response) => {
    sendData(request, response, await boqService.templateOptions(getPrincipal(request)));
  });

  router.get('/boq-templates/catalog', requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const query = itemCatalogQuerySchema.parse(request.query);
    sendData(request, response, await boqService.listTemplateCatalog(getPrincipal(request), query));
  });

  router.get('/boq-templates/:templateId', requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const { templateId } = boqTemplateParamsSchema.parse(request.params);
    sendData(request, response, { template: await boqService.getTemplate(getPrincipal(request), templateId) });
  });

  router.post('/boq-templates', requireCsrf, requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const template = await boqService.saveTemplate(
      getPrincipal(request), undefined, boqTemplateInputSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { template }, 201);
  });

  router.patch('/boq-templates/:templateId', requireCsrf, requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const { templateId } = boqTemplateParamsSchema.parse(request.params);
    const template = await boqService.saveTemplate(
      getPrincipal(request), templateId, boqTemplateInputSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { template });
  });

  router.put('/boq-templates/:templateId/items', requireCsrf, requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const { templateId } = boqTemplateParamsSchema.parse(request.params);
    const result = await boqService.syncTemplateItems(
      getPrincipal(request), templateId, boqTemplateSyncItemsSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, result);
  });

  router.post('/boq-templates/:templateId/clone', requireCsrf, requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const { templateId } = boqTemplateParamsSchema.parse(request.params);
    const template = await boqService.cloneTemplate(
      getPrincipal(request), templateId, boqTemplateCloneSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { template }, 201);
  });

  router.patch('/boq-templates/:templateId/status', requireCsrf, requirePermission('engineering.boq.template.manage'), async (request, response) => {
    const { templateId } = boqTemplateParamsSchema.parse(request.params);
    const template = await boqService.updateTemplateStatus(
      getPrincipal(request), templateId, boqTemplateStatusSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { template });
  });

  router.get('/design-jobs/:jobId/boq-items', async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const { search } = itemCatalogQuerySchema.parse(request.query);
    sendData(request, response, { items: await boqService.listCatalog(getPrincipal(request), jobId, search) });
  });

  router.post('/design-jobs/:jobId/boqs', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const revision = await boqService.createRevision(getPrincipal(request), jobId, createBoqSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision }, 201);
  });

  router.patch('/design-jobs/:jobId/boqs/:boqId/lines/reorder', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.reorderLines(getPrincipal(request), jobId, boqId, boqReorderLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.patch('/boqs/:boqId/lines/reorder', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    sendData(request, response, await boqService.reorderLines(principal, jobId, boqId, boqReorderLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.patch('/design-jobs/:jobId/boqs/:boqId/lines/quantities', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.saveQuantitiesBatch(getPrincipal(request), jobId, boqId, boqBatchQuantitiesSchema.parse(request.body), getRequestId(request)));
  });

  router.patch('/boqs/:boqId/lines/quantities', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    sendData(request, response, await boqService.saveQuantitiesBatch(principal, jobId, boqId, boqBatchQuantitiesSchema.parse(request.body), getRequestId(request)));
  });

  router.post('/design-jobs/:jobId/boqs/:boqId/apply-template', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.applyTemplate(getPrincipal(request), jobId, boqId, boqApplyTemplateSchema.parse(request.body), getRequestId(request)));
  });

  router.post('/boqs/:boqId/apply-template', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    sendData(request, response, await boqService.applyTemplate(principal, jobId, boqId, boqApplyTemplateSchema.parse(request.body), getRequestId(request)));
  });

  router.post('/design-jobs/:jobId/boqs/:boqId/lines', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.addLines(getPrincipal(request), jobId, boqId, boqAddLinesSchema.parse(request.body), getRequestId(request)), 201);
  });

  router.post('/boqs/:boqId/lines', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    sendData(request, response, await boqService.addLines(principal, jobId, boqId, boqAddLinesSchema.parse(request.body), getRequestId(request)), 201);
  });

  router.put('/boqs/:boqId/lines', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    sendData(request, response, await boqService.syncBoqLines(getPrincipal(request), boqId, boqRevisionSyncLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.put('/design-jobs/:jobId/boqs/:boqId/lines', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.syncBoqLines(getPrincipal(request), boqId, boqRevisionSyncLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.post('/design-jobs/:jobId/boqs/:boqId/lines/bulk-delete', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.bulkDeleteLines(getPrincipal(request), jobId, boqId, boqBulkDeleteLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.post('/boqs/:boqId/lines/bulk-delete', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    sendData(request, response, await boqService.bulkDeleteLines(principal, jobId, boqId, boqBulkDeleteLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.post('/design-jobs/:jobId/boqs/:boqId/lines/duplicate', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.duplicateLines(getPrincipal(request), jobId, boqId, boqBulkDuplicateLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.post('/boqs/:boqId/lines/duplicate', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    sendData(request, response, await boqService.duplicateLines(principal, jobId, boqId, boqBulkDuplicateLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.patch('/design-jobs/:jobId/boqs/:boqId/lines/bulk-update', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    sendData(request, response, await boqService.bulkUpdateLines(getPrincipal(request), jobId, boqId, boqBulkUpdateLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.patch('/boqs/:boqId/lines/bulk-update', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    sendData(request, response, await boqService.bulkUpdateLines(principal, jobId, boqId, boqBulkUpdateLinesSchema.parse(request.body), getRequestId(request)));
  });

  router.patch('/design-jobs/:jobId/boqs/:boqId/lines/:lineId', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId, lineId } = boqLineParamsSchema.parse(request.params);
    const line = await boqService.saveQuantity(getPrincipal(request), jobId, boqId, lineId, boqQuantityInputSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { line });
  });

  router.delete('/design-jobs/:jobId/boqs/:boqId/lines/:lineId', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId, lineId } = boqLineParamsSchema.parse(request.params);
    const { expectedVersion } = versionInputSchema.parse(request.body?.expectedVersion !== undefined ? request.body : { expectedVersion: request.query.expectedVersion });
    sendData(request, response, await boqService.removeLine(getPrincipal(request), jobId, boqId, lineId, expectedVersion, getRequestId(request)));
  });

  router.delete('/boqs/:boqId/lines/:lineId', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId, lineId } = boqRevisionLineParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    const { expectedVersion } = versionInputSchema.parse(request.body?.expectedVersion !== undefined ? request.body : { expectedVersion: request.query.expectedVersion });
    sendData(request, response, await boqService.removeLine(principal, jobId, boqId, lineId, expectedVersion, getRequestId(request)));
  });

  router.post('/design-jobs/:jobId/boqs/:boqId/submit', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    const revision = await boqService.submitQuantities(getPrincipal(request), jobId, boqId, versionInputSchema.parse(request.body).expectedVersion, getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/boqs/:boqId/design-head-review', requireCsrf, requirePermission('engineering.design.review'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    const revision = await boqService.reviewBoq(getPrincipal(request), jobId, boqId, boqReviewSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/boqs/:boqId/review', requireCsrf, requirePermission('engineering.design.review'), async (request, response) => {
    const { jobId, boqId } = boqParamsSchema.parse(request.params);
    const revision = await boqService.reviewBoq(getPrincipal(request), jobId, boqId, boqReviewSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post(
    '/design-jobs/:jobId/boqs/:boqId/import-excel/preview',
    requireCsrf,
    requirePermission('engineering.boq.import'),
    boqExcelUpload.single('file'),
    async (request, response) => {
      const { jobId, boqId } = boqImportParamsSchema.parse(request.params);
      if (!request.file) {
        throw new AppError('VALIDATION_ERROR', 'Upload an .xlsx workbook file.', 422);
      }
      const data = await boqImportService.previewUpload(
        getPrincipal(request),
        jobId,
        boqId,
        request.file,
        getRequestId(request),
      );
      sendData(request, response, data, 201);
    },
  );

  router.post(
    '/design-jobs/:jobId/boqs/:boqId/import-excel/:importId/remap',
    requireCsrf,
    requirePermission('engineering.boq.import'),
    async (request, response) => {
      const { jobId, boqId, importId } = boqImportSessionParamsSchema.parse(request.params);
      const input = boqImportRemapSchema.parse(request.body);
      const data = await boqImportService.remapImport(
        getPrincipal(request),
        jobId,
        boqId,
        importId,
        input,
        getRequestId(request),
      );
      sendData(request, response, data);
    },
  );

  router.post(
    '/design-jobs/:jobId/boqs/:boqId/import-excel/:importId/commit',
    requireCsrf,
    requirePermission('engineering.boq.import'),
    async (request, response) => {
      const { jobId, boqId, importId } = boqImportSessionParamsSchema.parse(request.params);
      const input = boqImportCommitSchema.parse(request.body);
      const data = await boqImportService.commitImport(
        getPrincipal(request),
        jobId,
        boqId,
        importId,
        input,
        getRequestId(request),
      );
      sendData(request, response, data);
    },
  );

  router.post(
    '/design-jobs/:jobId/boqs/:boqId/lines/:lineId/resolve-draft-item',
    requireCsrf,
    requirePermission('engineering.boq.import'),
    async (request, response) => {
      const { jobId, boqId, lineId } = boqImportResolveLineParamsSchema.parse(request.params);
      const input = resolveDraftItemSchema.parse(request.body);
      const data = await boqImportService.resolveDraftItem(
        getPrincipal(request),
        jobId,
        boqId,
        lineId,
        input,
        getRequestId(request),
      );
      sendData(request, response, data);
    },
  );

  return router;
}

/** Root `/api/v1/boq/:boqId*` aliases owned by the BOQ router (mounted under requireEnabledModule('engineering')). */
export function createBoqAliasRouter() {
  const router = Router();
  router.use(requireAuthentication);

  router.get('/:boqId/export/customer-excel', async (request, response) => {
    const principal = getPrincipal(request);
    const { boqId } = boqRevisionParamsSchema.parse(request.params);
    const jobId = await boqService.resolveJobIdForBoq(principal, boqId);
    const result = await boqService.exportCustomerExcel(principal, jobId, boqId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  return router;
}
