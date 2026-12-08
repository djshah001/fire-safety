import { Router } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import {
  createPrivateUpload,
  removePrivateFile,
  sendPrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import { requireAuthentication, requireCsrf, requirePermission } from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  assignDesignerSchema,
  createRevisionSchema,
  createSurveyRevisionSchema,
  customerDecisionSchema,
  designFileParamsSchema,
  designJobListQuerySchema,
  designJobParamsSchema,
  reassignDesignJobSchema,
  revisionParamsSchema,
  reviewRevisionSchema,
  sendToCustomerSchema,
  finalizeSurveyRevisionSchema,
  submitRevisionSchema,
  surveyFileParamsSchema,
  surveyRevisionParamsSchema,
  useDesignBufferSchema,
} from './engineering.schemas.js';
import { engineeringService } from './engineering.service.js';

const cadUpload = createPrivateUpload({
  policy: 'engineeringCad',
  preValidate: async (request) => {
    const { jobId, revisionId } = revisionParamsSchema.parse(request.params);
    await engineeringService.assertDesignFileUploadAllowed(getPrincipal(request), jobId, revisionId);
  },
});
const pdfUpload = createPrivateUpload({
  policy: 'engineeringPdf',
  preValidate: async (request) => {
    const { jobId, revisionId } = revisionParamsSchema.parse(request.params);
    await engineeringService.assertDesignFileUploadAllowed(getPrincipal(request), jobId, revisionId);
  },
});
const surveyUpload = createPrivateUpload({
  policy: 'engineeringSurvey',
  preValidate: async (request) => {
    const { jobId, surveyRevisionId } = surveyRevisionParamsSchema.parse(request.params);
    await engineeringService.assertSurveyFileUploadAllowed(getPrincipal(request), jobId, surveyRevisionId);
  },
});

export function createEngineeringRouter() {
  const router = Router();
  router.use(requireAuthentication);

  router.get('/design-jobs', async (request, response) => {
    sendData(request, response, await engineeringService.listJobs(getPrincipal(request), designJobListQuerySchema.parse(request.query)));
  });

  router.get('/design-jobs/filter-options', async (request, response) => {
    sendData(request, response, await engineeringService.listFilterOptions(getPrincipal(request)));
  });

  router.get('/design-jobs/:jobId', async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    sendData(request, response, await engineeringService.getJob(getPrincipal(request), jobId));
  });

  router.get('/design-jobs/:jobId/eligible-designers', requirePermission('engineering.design.assign_engineer'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    sendData(request, response, { items: await engineeringService.listEligibleDesigners(getPrincipal(request), jobId) });
  });

  router.post('/design-jobs/:jobId/assign-designer', requireCsrf, requirePermission('engineering.design.assign_engineer'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const job = await engineeringService.assignDesigner(
      getPrincipal(request), jobId, assignDesignerSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { job });
  });

  router.get('/design-jobs/:jobId/eligible-assignees', requirePermission('system.access.all'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    sendData(request, response, await engineeringService.listEligibleAssignees(getPrincipal(request), jobId));
  });

  router.post('/design-jobs/:jobId/reassign', requireCsrf, requirePermission('system.access.all'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const job = await engineeringService.reassignJob(
      getPrincipal(request), jobId, reassignDesignJobSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { job });
  });

  router.post('/design-jobs/:jobId/use-buffer', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const job = await engineeringService.useDeadlineBuffer(
      getPrincipal(request), jobId, useDesignBufferSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { job });
  });

  router.post('/design-jobs/:jobId/revisions', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const revision = await engineeringService.createRevision(getPrincipal(request), jobId, createRevisionSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision }, 201);
  });

  const uploadRoute = (kind: 'cad' | 'pdf') => [
    requireCsrf,
    requirePermission('engineering.design.write'),
    (kind === 'cad' ? cadUpload : pdfUpload).single('file'),
    async (request: Parameters<Parameters<typeof router.post>[1]>[0], response: Parameters<Parameters<typeof router.post>[1]>[1]) => {
      const { jobId, revisionId } = revisionParamsSchema.parse(request.params);
      if (!request.file) throw new AppError('VALIDATION_ERROR', 'Choose a file to upload.', 422);
      try {
        const file = await engineeringService.uploadFile(getPrincipal(request), jobId, revisionId, kind, request.file, getRequestId(request));
        sendData(request, response, { file }, 201);
      } catch (error) {
        await removePrivateFile(request.file.filename).catch(() => undefined);
        throw error;
      }
    },
  ] as const;

  router.post('/design-jobs/:jobId/revisions/:revisionId/files/cad', ...uploadRoute('cad'));
  router.post('/design-jobs/:jobId/revisions/:revisionId/files/pdf', ...uploadRoute('pdf'));

  router.post('/design-jobs/:jobId/surveys', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId } = designJobParamsSchema.parse(request.params);
    const revision = await engineeringService.createSurveyRevision(
      getPrincipal(request), jobId, createSurveyRevisionSchema.parse(request.body), getRequestId(request),
    );
    sendData(request, response, { revision }, 201);
  });

  router.post(
    '/design-jobs/:jobId/surveys/:surveyRevisionId/files',
    requireCsrf,
    requirePermission('engineering.design.write'),
    surveyUpload.single('file'),
    async (request, response) => {
      const { jobId, surveyRevisionId } = surveyRevisionParamsSchema.parse(request.params);
      if (!request.file) throw new AppError('VALIDATION_ERROR', 'Choose a survey file to upload.', 422);
      try {
        const file = await engineeringService.uploadSurveyFile(
          getPrincipal(request), jobId, surveyRevisionId, request.file, getRequestId(request),
        );
        sendData(request, response, { file }, 201);
      } catch (error) {
        await removePrivateFile(request.file.filename).catch(() => undefined);
        throw error;
      }
    },
  );

  router.post('/design-jobs/:jobId/surveys/:surveyRevisionId/finalize', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, surveyRevisionId } = surveyRevisionParamsSchema.parse(request.params);
    const revision = await engineeringService.finalizeSurveyRevision(
      getPrincipal(request), jobId, surveyRevisionId,
      finalizeSurveyRevisionSchema.parse(request.body).expectedVersion,
      getRequestId(request),
    );
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/revisions/:revisionId/submit', requireCsrf, requirePermission('engineering.design.write'), async (request, response) => {
    const { jobId, revisionId } = revisionParamsSchema.parse(request.params);
    const revision = await engineeringService.submitRevision(getPrincipal(request), jobId, revisionId, submitRevisionSchema.parse(request.body).expectedVersion, getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/revisions/:revisionId/review', requireCsrf, requirePermission('engineering.design.review'), async (request, response) => {
    const { jobId, revisionId } = revisionParamsSchema.parse(request.params);
    const revision = await engineeringService.reviewRevision(getPrincipal(request), jobId, revisionId, reviewRevisionSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/revisions/:revisionId/send-to-customer', requireCsrf, requirePermission('engineering.design.customer_decision'), async (request, response) => {
    const { jobId, revisionId } = revisionParamsSchema.parse(request.params);
    const revision = await engineeringService.sendToCustomer(getPrincipal(request), jobId, revisionId, sendToCustomerSchema.parse(request.body).expectedVersion, getRequestId(request));
    sendData(request, response, { revision });
  });

  router.post('/design-jobs/:jobId/revisions/:revisionId/customer-decision', requireCsrf, requirePermission('engineering.design.customer_decision'), async (request, response) => {
    const { jobId, revisionId } = revisionParamsSchema.parse(request.params);
    const revision = await engineeringService.recordCustomerDecision(getPrincipal(request), jobId, revisionId, customerDecisionSchema.parse(request.body), getRequestId(request));
    sendData(request, response, { revision });
  });

  router.get('/design-jobs/:jobId/revisions/:revisionId/files/:fileId', async (request, response) => {
    const { jobId, revisionId, fileId } = designFileParamsSchema.parse(request.params);
    const file = await engineeringService.getFile(getPrincipal(request), jobId, revisionId, fileId);
    await sendPrivateFile(request, response, {
      storageName: file.storageName,
      mimeType: file.kind === 'pdf' ? 'application/pdf' : file.mimeType,
      originalName: file.originalName,
      inline: file.kind === 'pdf',
    });
  });

  router.get('/design-jobs/:jobId/surveys/:surveyRevisionId/files/:fileId', async (request, response) => {
    const { jobId, surveyRevisionId, fileId } = surveyFileParamsSchema.parse(request.params);
    const file = await engineeringService.getSurveyFile(getPrincipal(request), jobId, surveyRevisionId, fileId);
    await sendPrivateFile(request, response, {
      storageName: file.storageName,
      mimeType: file.mimeType,
      originalName: file.originalName,
      inline: true,
    });
  });

  return router;
}
