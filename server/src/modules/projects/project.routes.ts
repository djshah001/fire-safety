import { Router } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { createPrivateUpload } from '../../infrastructure/storage/localFileStorage.js';
import { requireAuthentication, requireCsrf, requirePermission } from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  addProjectMemberSchema,
  cancellationSettlementSchema,
  closeDlpSchema,
  createReviewDelegateSchema,
  parseProjectDocumentsTreeQuery,
  parseProjectListQuery,
  projectBoqStatusHistoryParamsSchema,
  projectBoqStatusHistoryQuerySchema,
  projectBoqStatusQuerySchema,
  projectFileListQuerySchema,
  projectFileParamsSchema,
  projectFileUploadQuerySchema,
  projectMemberParamsSchema,
  projectParamsSchema,
  projectStartOptionsParamsSchema,
  releaseReservedStockSchema,
  removeMemberOptionsSchema,
  reopenDlpSchema,
  reviewDelegateListQuerySchema,
  reviewDelegateParamsSchema,
  startProjectSchema,
  transferPmSchema,
  updateCommercialTermsSchema,
  updateProjectStatusSchema,
} from './project.schemas.js';
import { projectFilesService } from './projectFiles.service.js';
import { projectService } from './project.service.js';
import { projectLocationsService } from './projectLocations.service.js';
import { reviewDelegationService } from './reviewDelegation.js';
import { documentTreeService } from '../platform/documentTree.service.js';
import { boqStatusService } from '../inventory/boqStatus.service.js';

export function createProjectRouter() {
  const router = Router();
  const projectFileUpload = createPrivateUpload({
    policy: 'projectEvidence',
    preValidate: async (request) => {
      const { projectId } = projectParamsSchema.parse(request.params);
      await projectFilesService.assertReadableProject(getPrincipal(request), projectId);
    },
  });

  router.use(requireAuthentication);
  router.get('/', requirePermission('project.read'), async (request, response) => sendData(request, response, await projectService.list(getPrincipal(request), parseProjectListQuery(request.query))));
  router.get('/:projectId/workspace-summary', requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.getWorkspaceSummary(getPrincipal(request), projectId));
  });
  router.get('/:projectId/boq-status', requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    const query = projectBoqStatusQuerySchema.parse(request.query);
    sendData(request, response, await boqStatusService.getProjectBoqStatus(getPrincipal(request), projectId, query));
  });
  router.get('/:projectId/boq-status/export.xlsx', requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    const query = projectBoqStatusQuerySchema.parse(request.query);
    const result = await boqStatusService.exportProjectBoqStatusExcel(getPrincipal(request), projectId, query);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
    response.send(result.buffer);
  });
  router.get('/:projectId/boq-status/:itemId/history', requirePermission('project.read'), async (request, response) => {
    const { projectId, itemId } = projectBoqStatusHistoryParamsSchema.parse(request.params);
    const query = projectBoqStatusHistoryQuerySchema.parse(request.query);
    sendData(request, response, await boqStatusService.getProjectBoqItemHistory(getPrincipal(request), projectId, itemId, query));
  });
  router.get('/review-delegates', requirePermission('project.read'), async (request, response) => {
    const query = reviewDelegateListQuerySchema.parse(request.query);
    sendData(request, response, { delegates: await reviewDelegationService.list(getPrincipal(request), query) });
  });
  router.post('/review-delegates', requireCsrf, requirePermission('project.read'), async (request, response) => {
    const created = await reviewDelegationService.create(
      getPrincipal(request),
      createReviewDelegateSchema.parse(request.body),
      getRequestId(request),
    );
    sendData(request, response, { delegate: created }, 201);
  });
  router.delete('/review-delegates/:delegationId', requireCsrf, requirePermission('project.read'), async (request, response) => {
    const { delegationId } = reviewDelegateParamsSchema.parse(request.params);
    const revoked = await reviewDelegationService.revoke(getPrincipal(request), delegationId, getRequestId(request));
    sendData(request, response, { delegate: revoked });
  });
  router.get('/start-options/:jobId', requirePermission('project.start'), async (request, response) => { const { jobId } = projectStartOptionsParamsSchema.parse(request.params); sendData(request, response, await projectService.startOptions(getPrincipal(request), jobId)); });
  router.post('/from-design/:jobId/packs/preview', requireCsrf, requirePermission('project.start'), async (request, response) => { const { jobId } = projectStartOptionsParamsSchema.parse(request.params); sendData(request, response, { preview: await projectService.previewPacksForDesignJob(getPrincipal(request), jobId, request.body) }); });
  router.post('/from-design/:jobId', requireCsrf, requirePermission('project.start'), async (request, response) => { const { jobId } = projectStartOptionsParamsSchema.parse(request.params); sendData(request, response, await projectService.start(getPrincipal(request), jobId, startProjectSchema.parse(request.body), getRequestId(request)), 201); });
  router.get('/:projectId', requirePermission('project.read'), async (request, response) => { const { projectId } = projectParamsSchema.parse(request.params); sendData(request, response, await projectService.get(getPrincipal(request), projectId)); });
  router.get('/:projectId/locations', requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectLocationsService.getProjectLocations(getPrincipal(request), projectId));
  });
  router.post('/:projectId/locations/sync', requireCsrf, requirePermission('project.scope.manage'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    const body = (request.body ?? {}) as { inScopeStructureIds?: string[]; inScopeFloorIds?: string[] };
    sendData(
      request,
      response,
      await projectLocationsService.syncProjectLocations(
        getPrincipal(request),
        projectId,
        {
          inScopeStructureIds: Array.isArray(body.inScopeStructureIds) ? body.inScopeStructureIds : undefined,
          inScopeFloorIds: Array.isArray(body.inScopeFloorIds) ? body.inScopeFloorIds : undefined,
        },
        getRequestId(request),
      ),
    );
  });
  router.post('/:projectId/status', requireCsrf, requirePermission('project.status.manage'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.updateProjectStatus(getPrincipal(request), projectId, updateProjectStatusSchema.parse(request.body), getRequestId(request)));
  });
  router.post('/:projectId/release-reserved-stock', requireCsrf, requirePermission('project.status.manage'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.releaseReservedStock(getPrincipal(request), projectId, releaseReservedStockSchema.parse(request.body), getRequestId(request)));
  });
  router.post('/:projectId/cancellation-settlement', requireCsrf, requirePermission('project.status.manage'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.cancellationSettlement(getPrincipal(request), projectId, cancellationSettlementSchema.parse(request.body), getRequestId(request)), 201);
  });
  router.patch('/:projectId/commercial-terms', requireCsrf, requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.updateCommercialTerms(getPrincipal(request), projectId, updateCommercialTermsSchema.parse(request.body), getRequestId(request)));
  });
  router.post('/:projectId/reopen-dlp', requireCsrf, requirePermission('project.reopen'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.reopenDlp(getPrincipal(request), projectId, reopenDlpSchema.parse(request.body), getRequestId(request)));
  });
  router.post('/:projectId/close-dlp', requireCsrf, requirePermission('project.reopen'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.closeDlp(getPrincipal(request), projectId, closeDlpSchema.parse(request.body), getRequestId(request)));
  });
  router.get('/:projectId/files', requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    const { category } = projectFileListQuerySchema.parse(request.query);
    sendData(request, response, { items: await projectFilesService.listPrivateFiles(getPrincipal(request), projectId, category) });
  });
  router.post(
    '/:projectId/files',
    requireCsrf,
    requirePermission('project.read'),
    projectFileUpload.single('file'),
    async (request, response) => {
      const { projectId } = projectParamsSchema.parse(request.params);
      const queryInput = projectFileUploadQuerySchema.parse({
        category: request.body?.category ?? request.query.category,
      });
      if (!request.file) {
        throw new AppError('VALIDATION_ERROR', 'Upload a file in the "file" multipart field.', 422);
      }
      const created = await projectFilesService.uploadPrivateFile(
        getPrincipal(request),
        projectId,
        queryInput.category,
        request.file,
        getRequestId(request),
      );
      sendData(request, response, { file: created }, 201);
    },
  );
  router.get('/:projectId/files/:fileId', requirePermission('project.read'), async (request, response) => {
    const { projectId, fileId } = projectFileParamsSchema.parse(request.params);
    await projectFilesService.streamPrivateFile(request, response, getPrincipal(request), projectId, fileId);
  });
  router.get('/:projectId/documents-tree', requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    const query = parseProjectDocumentsTreeQuery(request.query);
    await projectService.assertStrictMemberOrAdminAccess(getPrincipal(request), projectId);
    sendData(request, response, await documentTreeService.getProjectDocumentsTree(getPrincipal(request), projectId, query));
  });
  router.get('/:projectId/eligible-members', requirePermission('project.read'), async (request, response) => { const { projectId } = projectParamsSchema.parse(request.params); sendData(request, response, await projectService.getEligibleMembers(getPrincipal(request), projectId)); });
  router.post('/:projectId/members', requireCsrf, requirePermission('project.read'), async (request, response) => { const { projectId } = projectParamsSchema.parse(request.params); sendData(request, response, await projectService.addMember(getPrincipal(request), projectId, addProjectMemberSchema.parse(request.body), getRequestId(request)), 201); });
  router.post('/:projectId/transfer-pm', requireCsrf, requirePermission('project.read'), async (request, response) => {
    const { projectId } = projectParamsSchema.parse(request.params);
    sendData(request, response, await projectService.transferPm(getPrincipal(request), projectId, transferPmSchema.parse(request.body), getRequestId(request)));
  });
  router.delete('/:projectId/members/:userId', requireCsrf, requirePermission('project.read'), async (request, response) => {
    const { projectId, userId } = projectMemberParamsSchema.parse(request.params);
    const options = removeMemberOptionsSchema.parse({
      reassignToUserId:
        (request.body as { reassignToUserId?: string } | undefined)?.reassignToUserId ??
        request.query.reassignToUserId,
    });
    sendData(request, response, await projectService.removeMember(getPrincipal(request), projectId, userId, options, getRequestId(request)));
  });
  return router;
}
