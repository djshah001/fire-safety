import { Router } from 'express';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { sendPrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { requireAuthentication, requireCsrf, requirePermission } from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { designJobParamsSchema } from './engineering.schemas.js';
import {
  createQuotationRevisionSchema,
  parseOptionalPdfTemplateParam,
  paymentPlanSchema,
  quotationApplyPreferredSchema,
  quotationBulkMarkupSchema,
  quotationCustomerDecisionSchema,
  quotationDocumentParamsSchema,
  quotationDocumentDetailsSchema,
  quotationHeaderSchema,
  quotationLineParamsSchema,
  quotationLineSchema,
  quotationLinesBatchPricingSchema,
  quotationListQuerySchema,
  quotationParamsSchema,
  quotationReviewSchema,
  quotationSectionOrderSchema,
  quotationMiscVisibilitySchema,
  quotationMarkupBasisSchema,
  quotationVersionSchema,
} from './quotation.schemas.js';
import { quotationService } from './quotation.service.js';

export function createQuotationRouter() {
  const router = Router();
  router.use(requireAuthentication);

  router.get('/quotations', requirePermission('engineering.quotation.read'), async (request, response) => {
    sendData(request, response, await quotationService.listQueue(getPrincipal(request), quotationListQuerySchema.parse(request.query)));
  });

  router.get('/quotations/export.xlsx', requirePermission('engineering.quotation.read'), async (request, response) => {
    const query = quotationListQuerySchema.parse(request.query);
    const result = await quotationService.exportQueueExcel(getPrincipal(request), query);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/document-details', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    sendData(request, response, { revision: await quotationService.updateDocumentDetails(getPrincipal(request), jobId, revisionId, quotationDocumentDetailsSchema.parse(request.body), getRequestId(request)) });
  });

  router.get('/design-jobs/:jobId/quotations/:revisionId/preview.pdf', requirePermission('engineering.quotation.read'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const template = parseOptionalPdfTemplateParam(request.query.template);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'; sandbox");
    response.type('application/pdf').send(await quotationService.previewPdf(getPrincipal(request), jobId, revisionId, template));
  });

  router.get('/design-jobs/:jobId/quotations', requirePermission('engineering.quotation.read'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    sendData(request, response, await quotationService.getWorkspace(getPrincipal(request), jobId));
  });

  router.post('/design-jobs/:jobId/quotations', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const result = await quotationService.createRevision(getPrincipal(request), jobId, createQuotationRevisionSchema.parse(request.body), getRequestId(request));
    sendData(request, response, result, 201);
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const revision = await quotationService.updateHeader(getPrincipal(request), jobId, revisionId, quotationHeaderSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/section-order', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const revision = await quotationService.updateSectionOrder(getPrincipal(request), jobId, revisionId, quotationSectionOrderSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/miscellaneous-visibility', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const revision = await quotationService.updateMiscVisibility(getPrincipal(request), jobId, revisionId, quotationMiscVisibilitySchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/markup-basis', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const result = await quotationService.updateMarkupBasis(getPrincipal(request), jobId, revisionId, quotationMarkupBasisSchema.parse(request.body), getRequestId(request));
    sendData(request, response, result);
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/lines/pricing', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const result = await quotationService.updateLinesPricingBatch(getPrincipal(request), jobId, revisionId, quotationLinesBatchPricingSchema.parse(request.body), getRequestId(request));
    sendData(request, response, result);
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/bulk-markup', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const result = await quotationService.bulkMarkup(getPrincipal(request), jobId, revisionId, quotationBulkMarkupSchema.parse(request.body), getRequestId(request));
    sendData(request, response, result);
  });

  router.patch('/quotations/:revisionId/bulk-markup', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(request.params);
    const jobId = await quotationService.resolveJobIdForRevision(principal, revisionId, 'engineering.quotation.write');
    const result = await quotationService.bulkMarkup(principal, jobId, revisionId, quotationBulkMarkupSchema.parse(request.body), getRequestId(request));
    sendData(request, response, result);
  });

  router.post('/design-jobs/:jobId/quotations/:revisionId/lines/apply-preferred', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const result = await quotationService.applyPreferredOfferings(
      getPrincipal(request),
      jobId,
      revisionId,
      quotationApplyPreferredSchema.parse(request.body),
      getRequestId(request),
    );
    sendData(request, response, result);
  });

  router.post('/quotations/:revisionId/lines/apply-preferred', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(request.params);
    const jobId = await quotationService.resolveJobIdForRevision(principal, revisionId, 'engineering.quotation.write');
    const result = await quotationService.applyPreferredOfferings(
      principal,
      jobId,
      revisionId,
      quotationApplyPreferredSchema.parse(request.body),
      getRequestId(request),
    );
    sendData(request, response, result);
  });

  router.get('/quotations/:revisionId', requirePermission('engineering.quotation.read'), async (request, response) => {
    const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(request.params);
    sendData(request, response, await quotationService.getRevisionDetail(getPrincipal(request), revisionId));
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/lines/:lineId', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId, lineId } = quotationLineParamsSchema.parse(request.params);
    const line = await quotationService.updateLine(getPrincipal(request), jobId, revisionId, lineId, quotationLineSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { line });
  });

  router.patch('/design-jobs/:jobId/quotations/:revisionId/payment-plan', requireCsrf, requirePermission('engineering.payment_plan.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const revision = await quotationService.updatePaymentPlan(getPrincipal(request), jobId, revisionId, paymentPlanSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/quotations/:revisionId/submit', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const revision = await quotationService.submit(getPrincipal(request), jobId, revisionId, quotationVersionSchema.parse(request.body).expectedVersion, getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/quotations/:revisionId/review', requireCsrf, requirePermission('engineering.quotation.approve'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const revision = await quotationService.review(getPrincipal(request), jobId, revisionId, quotationReviewSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/quotations/:revisionId/issue', requireCsrf, requirePermission('engineering.quotation.issue'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const bodyTemplate =
      request.body && typeof request.body === 'object'
        ? (request.body as Record<string, unknown>).template
        : undefined;
    const template = parseOptionalPdfTemplateParam(bodyTemplate ?? request.query.template);
    const result = await quotationService.issue(
      getPrincipal(request),
      jobId,
      revisionId,
      quotationVersionSchema.parse(request.body).expectedVersion,
      getRequestId(request),
      template,
    );
    sendData(request, response, result);
  });

  router.post('/design-jobs/:jobId/quotations/:revisionId/customer-decision', requireCsrf, requirePermission('engineering.quotation.customer_decision'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const revision = await quotationService.recordCustomerDecision(getPrincipal(request), jobId, revisionId, quotationCustomerDecisionSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.get('/design-jobs/:jobId/quotations/:revisionId/export.xlsx', requirePermission('engineering.quotation.read'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const result = await quotationService.exportExcel(getPrincipal(request), jobId, revisionId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  router.get('/design-jobs/:jobId/quotations/:revisionId/export/customer-excel', requirePermission('engineering.quotation.read'), async (request, response) => {
    const { jobId, revisionId } = quotationParamsSchema.parse(request.params);
    const result = await quotationService.exportCustomerExcel(getPrincipal(request), jobId, revisionId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  router.get('/design-jobs/:jobId/quotations/:revisionId/documents/:documentId', requirePermission('engineering.quotation.read'), async (request, response) => {
    const { jobId, revisionId, documentId } = quotationDocumentParamsSchema.parse(request.params);
    parseOptionalPdfTemplateParam(request.query.template);
    const document = await quotationService.getDocument(getPrincipal(request), jobId, revisionId, documentId);
    await sendPrivateFile(request, response, {
      storageName: document.storageName,
      mimeType: 'application/pdf',
      originalName: document.originalName,
      inline: true,
    });
  });

  return router;
}

/** Root `/api/v1/quotations/:revisionId*` aliases owned by the quotation router (mounted under requireEnabledModule('engineering')). */
export function createQuotationAliasRouter() {
  const router = Router();
  router.use(requireAuthentication);

  router.get('/:revisionId', requirePermission('engineering.quotation.read'), async (request, response) => {
    const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(request.params);
    sendData(request, response, await quotationService.getRevisionDetail(getPrincipal(request), revisionId));
  });

  router.get('/:revisionId/export/customer-excel', requirePermission('engineering.quotation.read'), async (request, response) => {
    const principal = getPrincipal(request);
    const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(request.params);
    const jobId = await quotationService.resolveJobIdForRevision(principal, revisionId, 'engineering.quotation.read');
    const result = await quotationService.exportCustomerExcel(principal, jobId, revisionId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });

  router.patch('/:revisionId/bulk-markup', requireCsrf, requirePermission('engineering.quotation.write'), async (request, response) => {
    const principal = getPrincipal(request);
    const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(request.params);
    const jobId = await quotationService.resolveJobIdForRevision(principal, revisionId, 'engineering.quotation.write');
    const result = await quotationService.bulkMarkup(principal, jobId, revisionId, quotationBulkMarkupSchema.parse(request.body), getRequestId(request));
    sendData(request, response, result);
  });

  return router;
}
