import { isAdministrator } from '../../core/security/administrator.js';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { db, type Database } from '../../infrastructure/database/db.js';
import { relocateUploadedFileIfPresent } from '../../infrastructure/storage/folderResolver.js';
import { removePrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createCrmRepository } from '../crm/crm.repository.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { createEngineeringRepository } from './engineering.repository.js';
import { createQuotationRepository } from './quotation.repository.js';

type ListInput = {
  search?: string;
  status?: string;
  boqStatus?: 'no_boq' | 'draft' | 'submitted' | 'returned' | 'approved';
  designerUserId?: string;
  designHeadUserId?: string;
  surveyRequested?: 'yes' | 'no';
  deadlineState?: 'overdue' | 'due_soon' | 'on_track' | 'completed' | 'unassigned';
  sectorId?: string;
  serviceCategoryId?: string;
  updatedByUserId?: string;
  authorizedFrom?: string;
  authorizedTo?: string;
  updatedFrom?: string;
  updatedTo?: string;
  page: number;
  pageSize: number;
  sort: 'title' | 'status' | 'updatedAt' | 'authorizedAt' | 'designDueAt' | 'customerName' | 'boqStatus' | 'boqUpdatedAt';
  direction: 'asc' | 'desc';
};

async function sha256File(filePath: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function safeName(value: string) {
  return Array.from(path.basename(value)).map((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127 ? '_' : character;
  }).join('').slice(0, 255);
}

function addCalendarDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60 * 1_000);
}

function canOpenEngineering(principal: AuthenticatedPrincipal) {
  return ['engineering.design.write', 'engineering.design.assign_engineer', 'engineering.design.review', 'engineering.design.customer_decision', 'engineering.estimate.read', 'engineering.boq.purchase_review', 'engineering.boq.final_review', 'engineering.quotation.read', 'project.start']
    .some((permission) => hasPermission(principal, permission));
}

function designFileDto(file: {
  id: string; kind: 'cad' | 'pdf'; originalName: string; mimeType: string; sizeBytes: number;
  checksumSha256: string; createdByUserId: string; createdAt: Date;
}) {
  return {
    id: file.id, kind: file.kind, originalName: file.originalName, mimeType: file.mimeType,
    sizeBytes: file.sizeBytes, checksumSha256: file.checksumSha256,
    createdByUserId: file.createdByUserId, createdAt: file.createdAt,
  };
}

function surveyFileDto(file: {
  id: string; originalName: string; mimeType: string; sizeBytes: number;
  checksumSha256: string; createdByUserId: string; createdAt: Date;
}) {
  return {
    id: file.id, originalName: file.originalName, mimeType: file.mimeType,
    sizeBytes: file.sizeBytes, checksumSha256: file.checksumSha256,
    createdByUserId: file.createdByUserId, createdAt: file.createdAt,
  };
}

const FROZEN_JOB_STATUSES = new Set(['paused', 'cancelled', 'abandoned']);

function assertJobNotFrozen(job: { status: string; closedReason?: string | null }) {
  if (FROZEN_JOB_STATUSES.has(job.status)) {
    const suffix = job.closedReason ? ` (${job.closedReason})` : '';
    throw new ConflictError(`Design job is ${job.status}${suffix} and cannot be modified.`);
  }
}

export class EngineeringService {
  constructor(private readonly database: Database = db) {}

  private assertFeature(principal: AuthenticatedPrincipal) {
    if (principal.mustChangePassword) throw new ForbiddenError('Change the temporary password before using this feature.');
    if (!canOpenEngineering(principal)) throw new ForbiddenError();
  }

  private async job(principal: AuthenticatedPrincipal, jobId: string) {
    this.assertFeature(principal);
    const job = await createEngineeringRepository(this.database).findJob({ companyId: principal.companyId, userId: principal.userId }, jobId);
    if (!job) throw new NotFoundError('Design job not found.');
    return job;
  }

  listFilterOptions(principal: AuthenticatedPrincipal) {
    this.assertFeature(principal);
    return createEngineeringRepository(this.database).listFilterOptions({
      companyId: principal.companyId,
      userId: principal.userId,
    });
  }

  async listJobs(principal: AuthenticatedPrincipal, input: ListInput) {
    this.assertFeature(principal);
    const result = await createEngineeringRepository(this.database).listJobs(
      { companyId: principal.companyId, userId: principal.userId },
      { ...input, limit: input.pageSize, offset: (input.page - 1) * input.pageSize },
    );
    return { ...result, page: input.page, pageSize: input.pageSize };
  }

  async getJob(principal: AuthenticatedPrincipal, jobId: string) {
    const job = await this.job(principal, jobId);
    const repository = createEngineeringRepository(this.database);
    const revisions = await repository.listRevisions(principal.companyId, jobId);
    const surveyRevisions = await repository.listSurveyRevisions(principal.companyId, jobId);
    return {
      job,
      deadlineExtensions: await repository.listDeadlineExtensions(principal.companyId, jobId),
      surveyRevisions: await Promise.all(surveyRevisions.map(async (revision) => ({
        ...revision,
        files: (await repository.listSurveyFiles(principal.companyId, revision.id)).map(surveyFileDto),
      }))),
      revisions: await Promise.all(revisions.map(async (revision) => ({
        ...revision,
        files: (await repository.listFiles(principal.companyId, revision.id)).map(designFileDto),
        review: await repository.findReview(principal.companyId, revision.id) ?? null,
        customerDecision: await repository.findCustomerDecision(principal.companyId, revision.id) ?? null,
      }))),
    };
  }

  async listEligibleDesigners(principal: AuthenticatedPrincipal, jobId: string) {
    const job = await this.job(principal, jobId);
    if (!hasPermission(principal, 'engineering.design.assign_engineer') || (!isAdministrator(principal) && job.designHeadUserId !== principal.userId)) {
      throw new ForbiddenError('Only the assigned design head can choose the design engineer.');
    }
    const eligible = await createCrmRepository(this.database).listEligibleUsers(principal.companyId, 'engineering.design.write');
    return eligible.map((u) => ({
      ...u,
      isAssignedDesignHead: u.id === job.designHeadUserId,
    }));
  }

  async assignDesigner(
    principal: AuthenticatedPrincipal,
    jobId: string,
    input: { designerUserId: string; expectedVersion: number },
    requestId: string,
  ) {
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    if (!hasPermission(principal, 'engineering.design.assign_engineer') || (!isAdministrator(principal) && job.designHeadUserId !== principal.userId)) {
      throw new ForbiddenError('Only the assigned design head can choose the design engineer.');
    }
    const designer = await createCrmRepository(this.database).findEligibleUser(
      principal.companyId, input.designerUserId, 'engineering.design.write',
    );
    if (!designer) throw new AppError('VALIDATION_ERROR', 'Choose an active employee eligible for design work.', 422);
    const selfAssigned = input.designerUserId === principal.userId;
    return this.database.transaction(async (transaction) => {
      const now = new Date();
      const dueAt = addCalendarDays(now, 2);
      const updated = await createEngineeringRepository(transaction).assignDesigner(
        principal.companyId, jobId, input.expectedVersion, input.designerUserId, now, dueAt, principal.userId,
      );
      if (!updated) throw new ConflictError('The design job changed or already has a design engineer.');
      await createEngineeringRepository(transaction).enqueueDeadline(principal.companyId, jobId, dueAt);
      if (!selfAssigned) {
        await createNotificationRepository(transaction).create({
          companyId: principal.companyId,
          recipientUserId: input.designerUserId,
          type: 'engineering.design_assigned',
          severity: 'info',
          title: 'Design task assigned',
          message: `${job.title} is due in 2 calendar days.`,
          link: `/engineering/design-jobs/${jobId}`,
          targetType: 'design_job',
          targetId: jobId,
          dedupKey: `design-assigned:${jobId}`,
        });
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.design_engineer_assigned',
        targetType: 'design_job',
        targetId: jobId,
        requestId,
        metadata: { designerUserId: input.designerUserId, selfAssigned },
      });
      return updated;
    });
  }

  async listEligibleAssignees(principal: AuthenticatedPrincipal, jobId: string) {
    await this.job(principal, jobId);
    if (!isAdministrator(principal)) {
      throw new ForbiddenError('Only system administrators can reassign design heads or engineers.');
    }
    const crm = createCrmRepository(this.database);
    const [designHeads, designers] = await Promise.all([
      crm.listEligibleUsers(principal.companyId, 'engineering.design.review'),
      crm.listEligibleUsers(principal.companyId, 'engineering.design.write'),
    ]);
    return { designHeads, designers };
  }

  async reassignJob(
    principal: AuthenticatedPrincipal,
    jobId: string,
    input: { designHeadUserId?: string; designerUserId?: string; expectedVersion: number },
    requestId: string,
  ) {
    if (!isAdministrator(principal)) {
      throw new ForbiddenError('Only system administrators can reassign design job owners.');
    }
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    const crm = createCrmRepository(this.database);
    if (input.designHeadUserId) {
      const head = await crm.findEligibleUser(principal.companyId, input.designHeadUserId, 'engineering.design.review');
      if (!head) throw new AppError('VALIDATION_ERROR', 'Choose an active employee eligible for design head review.', 422);
    }
    if (input.designerUserId) {
      const designer = await crm.findEligibleUser(principal.companyId, input.designerUserId, 'engineering.design.write');
      if (!designer) throw new AppError('VALIDATION_ERROR', 'Choose an active employee eligible for design engineering.', 422);
    }
    return this.database.transaction(async (transaction) => {
      const now = new Date();
      const repo = createEngineeringRepository(transaction);
      const patch: Record<string, unknown> = { updatedByUserId: principal.userId };
      if (input.designHeadUserId) patch.designHeadUserId = input.designHeadUserId;
      let startedClockDueAt: Date | null = null;
      if (input.designerUserId) {
        patch.designerUserId = input.designerUserId;
        if (!job.designerUserId && job.status === 'awaiting_designer') {
          startedClockDueAt = addCalendarDays(now, 2);
          patch.designerAssignedAt = now;
          patch.designDueAt = startedClockDueAt;
          patch.bufferExtensionsUsed = 0;
          patch.designerCompletedAt = null;
          patch.status = 'authorized';
        }
      }
      const updated = await repo.reassignAssignees(principal.companyId, jobId, input.expectedVersion, patch, now);
      if (!updated) throw new ConflictError('The design job changed or is no longer active. Refresh and try again.');
      if (startedClockDueAt) await repo.enqueueDeadline(principal.companyId, jobId, startedClockDueAt);
      const notifyIds = [...new Set([
        input.designHeadUserId && input.designHeadUserId !== job.designHeadUserId ? input.designHeadUserId : null,
        input.designerUserId && input.designerUserId !== job.designerUserId ? input.designerUserId : null,
      ].filter((id): id is string => Boolean(id) && id !== principal.userId))];
      if (notifyIds.length > 0) {
        await createNotificationRepository(transaction).createMany(notifyIds.map((recipientUserId) => ({
          companyId: principal.companyId,
          recipientUserId,
          type: 'engineering.design_assigned',
          severity: 'info' as const,
          title: 'Design job assigned to you',
          message: `${job.title} was assigned to you by an administrator.`,
          link: `/engineering/design-jobs/${jobId}`,
          targetType: 'design_job',
          targetId: jobId,
          dedupKey: `design-reassign:${jobId}:${recipientUserId}:${updated.rowVersion}`,
        })));
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.design_job_reassigned',
        targetType: 'design_job',
        targetId: jobId,
        requestId,
        metadata: {
          administratorOverride: true,
          previousDesignHeadUserId: job.designHeadUserId,
          designHeadUserId: input.designHeadUserId ?? job.designHeadUserId,
          previousDesignerUserId: job.designerUserId,
          designerUserId: input.designerUserId ?? job.designerUserId,
        },
      });
      return updated;
    });
  }

  async useDeadlineBuffer(
    principal: AuthenticatedPrincipal,
    jobId: string,
    input: { reason: string; expectedVersion: number },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    if (!isAdministrator(principal) && job.designerUserId !== principal.userId) throw new ForbiddenError('Only the assigned designer can use this buffer.');
    if (job.designerCompletedAt) throw new ConflictError('The design completion clock stopped when the first revision was submitted.');
    if (!job.designDueAt || job.bufferExtensionsUsed >= 3) throw new ConflictError('No design buffer extensions remain.');
    const currentDueAt = job.designDueAt;

    return this.database.transaction(async (transaction) => {
      const repository = createEngineeringRepository(transaction);
      const updated = await repository.useDeadlineBuffer(
        principal.companyId, jobId, principal.userId, input.expectedVersion, new Date(),
      );
      if (!updated || !updated.designDueAt) throw new ConflictError('The design job changed or no buffer extensions remain.');
      const sequenceNumber = updated.bufferExtensionsUsed;
      await repository.createDeadlineExtension({
        companyId: principal.companyId,
        designJobId: jobId,
        sequenceNumber,
        previousDueAt: currentDueAt,
        newDueAt: updated.designDueAt,
        reason: input.reason,
        requestedByUserId: principal.userId,
      });
      await repository.enqueueDeadline(principal.companyId, jobId, updated.designDueAt);
      await createNotificationRepository(transaction).create({
        companyId: principal.companyId,
        recipientUserId: job.designHeadUserId,
        type: 'engineering.design_buffer_used',
        severity: 'warning',
        title: 'Designer used a 3-day buffer',
        message: `${job.title}: extension ${sequenceNumber} of 3. Reason: ${input.reason}`,
        link: `/engineering/design-jobs/${jobId}`,
        targetType: 'design_job',
        targetId: jobId,
        dedupKey: `design-buffer:${jobId}:${sequenceNumber}`,
      });
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.design_deadline_extended',
        targetType: 'design_job',
        targetId: jobId,
        requestId,
        metadata: { sequenceNumber, previousDueAt: currentDueAt.toISOString(), newDueAt: updated.designDueAt.toISOString(), reason: input.reason },
      });
      return updated;
    });
  }

  async createRevision(principal: AuthenticatedPrincipal, jobId: string, input: { title: string; changeSummary: string; expectedJobVersion: number }, requestId: string) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const current = await this.job(principal, jobId);
    if (!isAdministrator(principal) && current.designerUserId !== principal.userId) throw new ForbiddenError('Only the assigned designer can create a revision.');
    if (!['authorized', 'returned', 'changes_requested'].includes(current.status)) throw new ConflictError('A new revision cannot be created in the current design state.');
    if (current.rowVersion !== input.expectedJobVersion) throw new ConflictError('The design job changed. Refresh and try again.');

    return this.database.transaction(async (transaction) => {
      const repository = createEngineeringRepository(transaction);
      const revision = await repository.createRevision({
        companyId: principal.companyId,
        designJobId: jobId,
        revisionNumber: await repository.nextRevisionNumber(principal.companyId, jobId),
        title: input.title,
        changeSummary: input.changeSummary,
        createdByUserId: principal.userId,
      });
      const updatedJob = await repository.updateJobStatus(principal.companyId, jobId, input.expectedJobVersion, 'draft', new Date(), principal.userId);
      if (!updatedJob) throw new ConflictError('The design job changed. Refresh and try again.');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.revision_created',
        targetType: 'design_revision', targetId: revision!.id, requestId,
        metadata: { designJobId: jobId, revisionNumber: revision!.revisionNumber },
      });
      return revision!;
    });
  }

  async createSurveyRevision(
    principal: AuthenticatedPrincipal,
    jobId: string,
    input: { title: string; changeSummary: string; surveyedOn: string },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    if (!isAdministrator(principal) && job.designerUserId !== principal.userId && job.designHeadUserId !== principal.userId) {
      throw new ForbiddenError('Only the assigned designer or design head can create a survey revision.');
    }

    return this.database.transaction(async (transaction) => {
      const repository = createEngineeringRepository(transaction);
      if (!await repository.lockJob(principal.companyId, jobId)) throw new NotFoundError('Design job not found.');
      if (await repository.findDraftSurveyRevision(principal.companyId, jobId)) {
        throw new ConflictError('Finalize the current survey draft before creating another revision.');
      }
      const revisionNumber = await repository.nextSurveyRevisionNumber(principal.companyId, jobId);
      const revision = await repository.createSurveyRevision({
        companyId: principal.companyId,
        designJobId: jobId,
        revisionNumber,
        title: input.title,
        changeSummary: input.changeSummary,
        surveyedOn: input.surveyedOn,
        createdByUserId: principal.userId,
      });
      if (!revision) throw new ConflictError('A survey draft already exists. Refresh and try again.');
      await repository.touchJobUpdatedBy?.(principal.companyId, jobId, principal.userId, new Date());
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.survey_revision_created',
        targetType: 'survey_revision',
        targetId: revision.id,
        requestId,
        metadata: { designJobId: jobId, revisionNumber, surveyedOn: input.surveyedOn },
      });
      return revision;
    });
  }

  async assertSurveyFileUploadAllowed(
    principal: AuthenticatedPrincipal,
    jobId: string,
    surveyRevisionId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    if (!isAdministrator(principal) && job.designerUserId !== principal.userId && job.designHeadUserId !== principal.userId) {
      throw new ForbiddenError('Only the assigned designer or design head can upload survey files.');
    }
    const repository = createEngineeringRepository(this.database);
    const revision = await repository.findSurveyRevision(principal.companyId, jobId, surveyRevisionId);
    if (!revision) throw new NotFoundError('Survey revision not found.');
    if (revision.status !== 'draft') {
      throw new ConflictError('Finalized survey revisions are immutable. Create a new revision to add files.');
    }
    const files = await repository.listSurveyFiles(principal.companyId, surveyRevisionId);
    if (files.length >= 25) throw new AppError('VALIDATION_ERROR', 'A survey revision can contain at most 25 files.', 422);
  }

  async uploadSurveyFile(
    principal: AuthenticatedPrincipal,
    jobId: string,
    surveyRevisionId: string,
    file: Express.Multer.File,
    requestId: string,
  ) {
    let storedName = file.filename;
    try {
      if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
      const job = await this.job(principal, jobId);
      assertJobNotFrozen(job);
      if (!isAdministrator(principal) && job.designerUserId !== principal.userId && job.designHeadUserId !== principal.userId) {
        throw new ForbiddenError('Only the assigned designer or design head can upload survey files.');
      }
      const extension = path.extname(file.originalname).toLowerCase();
      if (!['.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(extension)) {
        throw new AppError('VALIDATION_ERROR', 'Survey files must be PDF, JPG, PNG, or WebP.', 422);
      }
      const originalName = safeName(file.originalname);
      if (!originalName) throw new AppError('VALIDATION_ERROR', 'The uploaded file must have a name.', 422);
      const checksumSha256 = await sha256File(file.path);
      const existingSurveyFiles = await createEngineeringRepository(this.database).listSurveyFiles(principal.companyId, surveyRevisionId);
      if (existingSurveyFiles.some((f) => f.checksumSha256 === checksumSha256)) {
        throw new AppError(
          'DUPLICATE_UPLOAD',
          `This exact file (${originalName}) has already been uploaded to this survey revision.`,
          409,
        );
      }
      const context = await createQuotationRepository(this.database).findContext(principal.companyId, jobId);
      storedName = await relocateUploadedFileIfPresent(file.filename, {
        entityName: context?.customerName || job.title,
        subfolder: 'surveys',
      });

      return await this.database.transaction(async (transaction) => {
        const repository = createEngineeringRepository(transaction);
        const revision = await repository.lockSurveyRevision(principal.companyId, jobId, surveyRevisionId);
        if (!revision) throw new NotFoundError('Survey revision not found.');
        if (revision.status !== 'draft') {
          throw new ConflictError('Finalized survey revisions are immutable. Create a new revision to add files.');
        }
        const files = await repository.listSurveyFiles(principal.companyId, surveyRevisionId);
        if (files.length >= 25) throw new AppError('VALIDATION_ERROR', 'A survey revision can contain at most 25 files.', 422);
        const created = await repository.createSurveyFile({
          companyId: principal.companyId,
          surveyRevisionId,
          originalName,
          storageName: storedName,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          checksumSha256,
          createdByUserId: principal.userId,
        });
        await repository.touchJobUpdatedBy?.(principal.companyId, jobId, principal.userId, new Date());
        await createAuthRepository(transaction).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'engineering.survey_file_uploaded',
          targetType: 'survey_revision_file',
          targetId: created!.id,
          requestId,
          metadata: { designJobId: jobId, surveyRevisionId, sizeBytes: file.size },
        });
        return surveyFileDto(created!);
      });
    } catch (error) {
      await removePrivateFile(storedName).catch(() => {});
      throw error;
    }
  }

  async finalizeSurveyRevision(
    principal: AuthenticatedPrincipal,
    jobId: string,
    surveyRevisionId: string,
    expectedVersion: number,
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    if (!isAdministrator(principal) && job.designerUserId !== principal.userId && job.designHeadUserId !== principal.userId) {
      throw new ForbiddenError('Only the assigned designer or design head can finalize this survey revision.');
    }

    return this.database.transaction(async (transaction) => {
      const repository = createEngineeringRepository(transaction);
      const revision = await repository.lockSurveyRevision(principal.companyId, jobId, surveyRevisionId);
      if (!revision) throw new NotFoundError('Survey revision not found.');
      if (revision.status !== 'draft' || revision.rowVersion !== expectedVersion) {
        throw new ConflictError('The survey revision changed or is already finalized.');
      }
      const files = await repository.listSurveyFiles(principal.companyId, surveyRevisionId);
      if (files.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'Upload at least one survey file before finalizing the revision.', 422);
      }
      const finalized = await repository.finalizeSurveyRevision(
        principal.companyId, surveyRevisionId, expectedVersion, principal.userId, new Date(),
      );
      if (!finalized) throw new ConflictError('The survey revision changed or is already finalized.');
      await repository.touchJobUpdatedBy?.(principal.companyId, jobId, principal.userId, new Date());
      await createNotificationRepository(transaction).create({
        companyId: principal.companyId,
        recipientUserId: job.designHeadUserId,
        type: 'engineering.survey_finalized',
        severity: 'info',
        title: 'Site survey revision finalized',
        message: `${job.title} survey S${revision.revisionNumber} is available.`,
        link: `/engineering/design-jobs/${jobId}`,
        targetType: 'survey_revision',
        targetId: surveyRevisionId,
        dedupKey: `survey-finalized:${surveyRevisionId}`,
      });
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'engineering.survey_revision_finalized',
        targetType: 'survey_revision',
        targetId: surveyRevisionId,
        requestId,
        metadata: { designJobId: jobId, revisionNumber: revision.revisionNumber, fileCount: files.length },
      });
      return finalized;
    });
  }

  async assertDesignFileUploadAllowed(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    if (!isAdministrator(principal) && job.designerUserId !== principal.userId) {
      throw new ForbiddenError('Only the assigned designer can upload design files.');
    }
    const revision = await createEngineeringRepository(this.database).findRevision(principal.companyId, jobId, revisionId);
    if (!revision) throw new NotFoundError('Design revision not found.');
    if (revision.status !== 'draft') {
      throw new ConflictError('Submitted revisions are immutable. Create a new revision to change files.');
    }
  }

  async uploadFile(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, kind: 'cad' | 'pdf', file: Express.Multer.File, requestId: string) {
    let storedName = file.filename;
    try {
      if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
      const job = await this.job(principal, jobId);
      assertJobNotFrozen(job);
      if (!isAdministrator(principal) && job.designerUserId !== principal.userId) throw new ForbiddenError('Only the assigned designer can upload design files.');
      const extension = path.extname(file.originalname).toLowerCase();
      if (kind === 'cad' && !['.dwg', '.dxf'].includes(extension)) throw new AppError('VALIDATION_ERROR', 'CAD files must use the .dwg or .dxf extension.', 422);
      if (kind === 'pdf' && extension !== '.pdf') throw new AppError('VALIDATION_ERROR', 'Preview files must use the .pdf extension.', 422);
      const repository = createEngineeringRepository(this.database);
      const revision = await repository.findRevision(principal.companyId, jobId, revisionId);
      if (!revision) throw new NotFoundError('Design revision not found.');
      if (revision.status !== 'draft') throw new ConflictError('Submitted revisions are immutable. Create a new revision to change files.');
      const originalName = safeName(file.originalname);
      if (!originalName) throw new AppError('VALIDATION_ERROR', 'The uploaded file must have a name.', 422);
      const checksumSha256 = await sha256File(file.path);
      const existingRevFiles = await repository.listFiles(principal.companyId, revisionId);
      if (existingRevFiles.some((f) => f.checksumSha256 === checksumSha256)) {
        throw new AppError(
          'DUPLICATE_UPLOAD',
          `This exact file (${originalName}) has already been uploaded to this design revision.`,
          409,
        );
      }
      const context = await createQuotationRepository(this.database).findContext(principal.companyId, jobId);
      storedName = await relocateUploadedFileIfPresent(file.filename, {
        entityName: context?.customerName || job.title,
        subfolder: 'design',
      });
      return await this.database.transaction(async (transaction) => {
        const created = await createEngineeringRepository(transaction).createFile({
          companyId: principal.companyId, revisionId, kind, originalName, storageName: storedName,
          mimeType: file.mimetype, sizeBytes: file.size, checksumSha256, createdByUserId: principal.userId,
        });
        await createEngineeringRepository(transaction).touchJobUpdatedBy?.(principal.companyId, jobId, principal.userId, new Date());
        await createAuthRepository(transaction).appendAuditEvent({
          companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.revision_file_uploaded',
          targetType: 'design_revision_file', targetId: created!.id, requestId,
          metadata: { designJobId: jobId, revisionId, kind, sizeBytes: file.size },
        });
        return designFileDto(created!);
      });
    } catch (error) {
      await removePrivateFile(storedName).catch(() => {});
      throw error;
    }
  }

  async submitRevision(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, expectedVersion: number, requestId: string) {
    if (!hasPermission(principal, 'engineering.design.write')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    if (!isAdministrator(principal) && job.designerUserId !== principal.userId) throw new ForbiddenError('Only the assigned designer can submit this revision.');
    const repository = createEngineeringRepository(this.database);
    const revision = await repository.findRevision(principal.companyId, jobId, revisionId);
    if (!revision) throw new NotFoundError('Design revision not found.');
    const files = await repository.listFiles(principal.companyId, revisionId);
    if (!files.some((file) => file.kind === 'cad' || file.kind === 'pdf')) {
      throw new AppError('VALIDATION_ERROR', 'Upload at least one CAD file (.dwg/.dxf) or one PDF preview before submission.', 422);
    }
    return this.database.transaction(async (transaction) => {
      const tx = createEngineeringRepository(transaction);
      const now = new Date();
      const updated = await tx.transitionRevision(principal.companyId, revisionId, expectedVersion, 'draft', { status: 'submitted', submittedByUserId: principal.userId, submittedAt: now });
      if (!updated) throw new ConflictError('The revision changed or is no longer a draft.');
      if (!await tx.submitJobForReview(principal.companyId, jobId, job.rowVersion, now, principal.userId)) throw new ConflictError('The design job changed. Refresh and try again.');
      if (job.designHeadUserId && job.designHeadUserId !== principal.userId) {
        await createNotificationRepository(transaction).create({
          companyId: principal.companyId, recipientUserId: job.designHeadUserId,
          type: 'engineering.design_submitted', severity: 'info', title: 'Design ready for review',
          message: `${job.title} revision R${revision.revisionNumber} was submitted.`, link: `/engineering/design-jobs/${jobId}`,
          targetType: 'design_job', targetId: jobId, dedupKey: `design-submitted:${revisionId}`,
        });
      } else {
        const peerReviewers = await createCrmRepository(transaction).listEligibleUsers(principal.companyId, 'engineering.design.review');
        for (const reviewer of peerReviewers) {
          if (reviewer.id === principal.userId || reviewer.isOnLeave) continue;
          await createNotificationRepository(transaction).create({
            companyId: principal.companyId, recipientUserId: reviewer.id,
            type: 'engineering.design_submitted', severity: 'info', title: 'Design ready for review',
            message: `${job.title} revision R${revision.revisionNumber} was self-submitted and requires peer review.`,
            link: `/engineering/design-jobs/${jobId}`,
            targetType: 'design_job', targetId: jobId, dedupKey: `design-submitted:${revisionId}:${reviewer.id}`,
          });
        }
      }
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.revision_submitted', targetType: 'design_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId, revisionNumber: revision.revisionNumber } });
      return updated;
    });
  }

  async reviewRevision(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, input: { decision: 'approved' | 'returned'; reason?: string; expectedVersion: number }, requestId: string) {
    if (!hasPermission(principal, 'engineering.design.review')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    const repository = createEngineeringRepository(this.database);
    const revision = await repository.findRevision(principal.companyId, jobId, revisionId);
    if (!revision) throw new NotFoundError('Design revision not found.');
    const isSelfSubmittedByHead =
      job.designerUserId === job.designHeadUserId ||
      revision.createdByUserId === job.designHeadUserId ||
      revision.submittedByUserId === job.designHeadUserId;
    if (!isAdministrator(principal) && job.designHeadUserId !== principal.userId && !isSelfSubmittedByHead) {
      throw new ForbiddenError('Only the assigned design head can review this revision.');
    }
    if (!isAdministrator(principal) && (revision.createdByUserId === principal.userId || revision.submittedByUserId === principal.userId)) throw new ForbiddenError('You cannot approve or return your own revision.');
    const target = input.decision === 'approved' ? 'internally_approved' : 'returned';
    return this.database.transaction(async (transaction) => {
      const tx = createEngineeringRepository(transaction);
      const updated = await tx.transitionRevision(principal.companyId, revisionId, input.expectedVersion, 'submitted', { status: target });
      if (!updated) throw new ConflictError('The revision changed or is no longer awaiting review.');
      if (!await tx.updateJobStatus(principal.companyId, jobId, job.rowVersion, target, new Date(), principal.userId)) throw new ConflictError('The design job changed. Refresh and try again.');
      await tx.createReviewAction({ companyId: principal.companyId, revisionId, decision: input.decision, reason: input.reason, actorUserId: principal.userId });
      if (job.designerUserId) await createNotificationRepository(transaction).create({
        companyId: principal.companyId, recipientUserId: job.designerUserId,
        type: `engineering.design_${input.decision}`, severity: input.decision === 'approved' ? 'success' : 'warning',
        title: input.decision === 'approved' ? 'Design approved internally' : 'Design returned for changes',
        message: input.decision === 'approved' ? `${job.title} passed design-head review.` : `${job.title}: ${input.reason}`,
        link: `/engineering/design-jobs/${jobId}`, targetType: 'design_job', targetId: jobId,
        dedupKey: `design-review:${revisionId}:${input.decision}`,
      });
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: `engineering.revision_${input.decision}`, targetType: 'design_revision', targetId: revisionId, requestId, metadata: { administratorOverride: isAdministrator(principal), designJobId: jobId, reason: input.reason } });
      return updated;
    });
  }

  async sendToCustomer(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, expectedVersion: number, requestId: string) {
    if (!hasPermission(principal, 'engineering.design.customer_decision')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    const revision = await createEngineeringRepository(this.database).findRevision(principal.companyId, jobId, revisionId);
    if (!revision) throw new NotFoundError('Design revision not found.');
    return this.database.transaction(async (transaction) => {
      const tx = createEngineeringRepository(transaction);
      const updated = await tx.transitionRevision(principal.companyId, revisionId, expectedVersion, 'internally_approved', { status: 'sent_to_customer' });
      if (!updated) throw new ConflictError('Only an internally approved revision can be sent to the customer.');
      if (!await tx.updateJobStatus(principal.companyId, jobId, job.rowVersion, 'sent_to_customer', new Date(), principal.userId)) throw new ConflictError('The design job changed. Refresh and try again.');
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: 'engineering.revision_sent_to_customer', targetType: 'design_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId } });
      return updated;
    });
  }

  async recordCustomerDecision(
    principal: AuthenticatedPrincipal,
    jobId: string,
    revisionId: string,
    input: {
      decision: 'approved' | 'changes_requested' | 'abandoned';
      evidenceReference: string;
      lossReason?: string;
      notes?: string;
      expectedVersion: number;
    },
    requestId: string,
  ) {
    if (!hasPermission(principal, 'engineering.design.customer_decision')) throw new ForbiddenError();
    const job = await this.job(principal, jobId);
    assertJobNotFrozen(job);
    const revision = await createEngineeringRepository(this.database).findRevision(principal.companyId, jobId, revisionId);
    if (!revision) throw new NotFoundError('Design revision not found.');
    const now = new Date();
    return this.database.transaction(async (transaction) => {
      const tx = createEngineeringRepository(transaction);
      if (input.decision === 'abandoned') {
        const updated = await tx.transitionRevision(
          principal.companyId,
          revisionId,
          input.expectedVersion,
          'sent_to_customer',
          { status: 'sent_to_customer' },
        );
        if (!updated) throw new ConflictError('The customer decision was already recorded or the revision changed.');
        if (!await tx.abandonJob(principal.companyId, jobId, job.rowVersion, input.lossReason!, now, principal.userId)) {
          throw new ConflictError('The design job changed. Refresh and try again.');
        }
        await tx.cancelPendingDeadlineJobs(principal.companyId, jobId, now);
        await tx.createCustomerDecision({
          companyId: principal.companyId,
          revisionId,
          decision: 'abandoned',
          evidenceReference: input.evidenceReference,
          notes: input.notes ?? input.lossReason,
          recordedByUserId: principal.userId,
        });
        await tx.markLeadAndOpportunityLost(principal.companyId, job.leadId, job.opportunityId, input.lossReason!, now, principal.userId);
        const salesMembers = await tx.listDesignAndSalesRecipients(principal.companyId, job.leadId, job.opportunityId);
        const recipients = [...new Set([
          job.designerUserId,
          job.designHeadUserId,
          ...salesMembers,
        ].filter((id): id is string => Boolean(id) && id !== principal.userId))];
        await createNotificationRepository(transaction).createMany(recipients.map((recipientUserId) => ({
          companyId: principal.companyId,
          recipientUserId,
          type: 'engineering.customer_abandoned',
          severity: 'warning' as const,
          title: 'Customer abandoned design & lead marked lost',
          message: `${job.title} was abandoned (${input.lossReason}).`,
          link: `/engineering/design-jobs/${jobId}`,
          targetType: 'design_job',
          targetId: jobId,
          dedupKey: `design-customer:${revisionId}:abandoned`,
        })));
        await createAuthRepository(transaction).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'engineering.customer_abandoned',
          targetType: 'design_revision',
          targetId: revisionId,
          requestId,
          metadata: {
            designJobId: jobId,
            leadId: job.leadId,
            opportunityId: job.opportunityId,
            evidenceReference: input.evidenceReference,
            lossReason: input.lossReason,
          },
        });
        return updated;
      }

      const target = input.decision === 'approved' ? 'customer_approved' : 'changes_requested';
      const updated = await tx.transitionRevision(principal.companyId, revisionId, input.expectedVersion, 'sent_to_customer', { status: target });
      if (!updated) throw new ConflictError('The customer decision was already recorded or the revision changed.');
      if (!await tx.updateJobStatus(principal.companyId, jobId, job.rowVersion, target, now, principal.userId)) throw new ConflictError('The design job changed. Refresh and try again.');
      await tx.createCustomerDecision({ companyId: principal.companyId, revisionId, decision: input.decision, evidenceReference: input.evidenceReference, notes: input.notes, recordedByUserId: principal.userId });
      const recipients = [...new Set([job.designerUserId, job.designHeadUserId].filter((id): id is string => Boolean(id) && id !== principal.userId))];
      await createNotificationRepository(transaction).createMany(recipients.map((recipientUserId) => ({
        companyId: principal.companyId, recipientUserId,
        type: `engineering.customer_${input.decision}`, severity: input.decision === 'approved' ? 'success' as const : 'warning' as const,
        title: input.decision === 'approved' ? 'Customer approved design' : 'Customer requested design changes',
        message: `${job.title} customer decision: ${input.decision.replace('_', ' ')}.`,
        link: `/engineering/design-jobs/${jobId}`, targetType: 'design_job', targetId: jobId,
        dedupKey: `design-customer:${revisionId}:${input.decision}`,
      })));
      await createAuthRepository(transaction).appendAuditEvent({ companyId: principal.companyId, actorUserId: principal.userId, action: `engineering.customer_${input.decision}`, targetType: 'design_revision', targetId: revisionId, requestId, metadata: { designJobId: jobId, evidenceReference: input.evidenceReference } });
      return updated;
    });
  }

  async getFile(principal: AuthenticatedPrincipal, jobId: string, revisionId: string, fileId: string) {
    await this.job(principal, jobId);
    const repository = createEngineeringRepository(this.database);
    if (!await repository.findRevision(principal.companyId, jobId, revisionId)) throw new NotFoundError('Design revision not found.');
    const file = await repository.findFile(principal.companyId, revisionId, fileId);
    if (!file) throw new NotFoundError('Design file not found.');
    return file;
  }

  async getSurveyFile(principal: AuthenticatedPrincipal, jobId: string, surveyRevisionId: string, fileId: string) {
    await this.job(principal, jobId);
    const repository = createEngineeringRepository(this.database);
    if (!await repository.findSurveyRevision(principal.companyId, jobId, surveyRevisionId)) {
      throw new NotFoundError('Survey revision not found.');
    }
    const file = await repository.findSurveyFile(principal.companyId, surveyRevisionId, fileId);
    if (!file) throw new NotFoundError('Survey file not found.');
    return file;
  }
}

export const engineeringService = new EngineeringService();
