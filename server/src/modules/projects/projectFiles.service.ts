import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { AppError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import { projectPrivateFiles, projects } from '../../infrastructure/database/schema/index.js';
import {
  removePrivateFile,
  removeStagedFile,
  sendPrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import {
  relocatePrivateUploadToSubfolder,
  type DocumentSubfolder,
} from '../../infrastructure/storage/folderResolver.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { projectAccessCondition } from './project.repository.js';

export const PROJECT_PRIVATE_FILE_CATEGORIES = [
  'expense_receipt',
  'inspection_photo',
  'test_certificate',
  'punch_photo',
  'handover_clearance',
  'handover_noc',
  'handover_completion',
  'pod_photo',
  'eot_evidence',
  'variation_evidence',
  'general',
] as const;

export type ProjectPrivateFileCategory = (typeof PROJECT_PRIVATE_FILE_CATEGORIES)[number];

const EXTERNAL_OR_UNSAFE_URL_PREFIX = /^\s*(https?:\/\/|\/\/|data:|javascript:|vbscript:)/i;

/**
 * Enforces zero external/raw URLs across all project evidence inputs.
 */
export function rejectExternalUrl(value: string | null | undefined, fieldLabel: string): void {
  if (!value) return;
  if (EXTERNAL_OR_UNSAFE_URL_PREFIX.test(value)) {
    throw new AppError(
      'INVALID_PRIVATE_FILE_ID',
      `${fieldLabel} must reference a private uploaded fileId rather than an external URL.`,
      422,
    );
  }
}

export function buildProjectPrivateFileDownloadUrl(projectId: string, fileId: string): string {
  return `/api/v1/projects/${projectId}/files/${fileId}`;
}

function categoryToSubfolder(category: ProjectPrivateFileCategory): DocumentSubfolder {
  switch (category) {
    case 'expense_receipt':
    case 'eot_evidence':
    case 'variation_evidence':
    case 'general':
      return 'execution';
    case 'pod_photo':
      return 'store_challans';
    case 'inspection_photo':
    case 'test_certificate':
    case 'punch_photo':
    case 'handover_clearance':
    case 'handover_noc':
    case 'handover_completion':
      return 'quality_handover';
  }
}

async function computeSha256(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}

export async function validateProjectFileId(
  executor: DatabaseExecutor,
  companyId: string,
  projectId: string,
  fileId: string,
  allowedCategories?: readonly ProjectPrivateFileCategory[],
) {
  const conditions = [
    eq(projectPrivateFiles.companyId, companyId),
    eq(projectPrivateFiles.projectId, projectId),
    eq(projectPrivateFiles.id, fileId),
  ];
  if (allowedCategories && allowedCategories.length > 0) {
    conditions.push(inArray(projectPrivateFiles.category, [...allowedCategories]));
  }
  const [row] = await executor
    .select()
    .from(projectPrivateFiles)
    .where(and(...conditions))
    .limit(1);
  if (!row) {
    throw new AppError(
      'INVALID_PRIVATE_FILE_ID',
      'Referenced private project file was not found for this project/category.',
      422,
    );
  }
  return row;
}

export class ProjectFilesService {
  constructor(private readonly database: Database = db) {}

  async assertReadableProject(
    principal: AuthenticatedPrincipal,
    projectId: string,
    executor: DatabaseExecutor = this.database,
  ) {
    if (principal.mustChangePassword) {
      throw new ForbiddenError('Change the temporary password before using this feature.');
    }
    if (!hasPermission(principal, 'project.read')) {
      throw new ForbiddenError();
    }
    const [project] = await executor
      .select({
        id: projects.id,
        projectNumber: projects.projectNumber,
        status: projects.status,
      })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, principal.companyId),
          eq(projects.id, projectId),
          projectAccessCondition(principal.companyId, principal.userId),
        ),
      )
      .limit(1);
    if (!project) {
      throw new NotFoundError('Project not found.');
    }
    return project;
  }

  async uploadPrivateFile(
    principal: AuthenticatedPrincipal,
    projectId: string,
    category: ProjectPrivateFileCategory,
    stagedFile: Express.Multer.File,
    requestId: string,
  ) {
    const project = await this.assertReadableProject(principal, projectId);
    if (project.status === 'cancelled' || project.status === 'commercial_closed') {
      await removeStagedFile(stagedFile.filename).catch(() => undefined);
      throw new AppError(
        'PROJECT_NOT_WRITABLE',
        `Project is in "${project.status}" state and cannot accept new uploads.`,
        409,
      );
    }

    const checksumSha256 = await computeSha256(stagedFile.path);
    const subfolder = categoryToSubfolder(category);
    const relocated = await relocatePrivateUploadToSubfolder(stagedFile.filename, {
      entityName: project.projectNumber,
      subfolder,
    });

    try {
      const created = await this.database.transaction(async (tx) => {
        const [row] = await tx
          .insert(projectPrivateFiles)
          .values({
            companyId: principal.companyId,
            projectId,
            category,
            originalName: stagedFile.originalname,
            storageName: relocated.storageName,
            mimeType: stagedFile.mimetype,
            sizeBytes: stagedFile.size,
            checksumSha256,
            uploadedByUserId: principal.userId,
          })
          .returning();
        if (!row) {
          throw new AppError('UPLOAD_FAILED', 'Failed to persist project file metadata.', 500);
        }

        await createAuthRepository(tx).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'project.file_uploaded',
          targetType: 'project',
          targetId: projectId,
          requestId,
          metadata: {
            fileId: row.id,
            category,
            originalName: row.originalName,
            mimeType: row.mimeType,
            sizeBytes: row.sizeBytes,
          },
        });

        return row;
      });

      return {
        ...created,
        downloadUrl: buildProjectPrivateFileDownloadUrl(projectId, created.id),
      };
    } catch (error) {
      await removePrivateFile(relocated.storageName).catch(() => undefined);
      throw error;
    }
  }

  async listPrivateFiles(
    principal: AuthenticatedPrincipal,
    projectId: string,
    category?: ProjectPrivateFileCategory,
  ) {
    await this.assertReadableProject(principal, projectId);
    const rows = await this.database
      .select()
      .from(projectPrivateFiles)
      .where(
        and(
          eq(projectPrivateFiles.companyId, principal.companyId),
          eq(projectPrivateFiles.projectId, projectId),
          ...(category ? [eq(projectPrivateFiles.category, category)] : []),
        ),
      )
      .orderBy(desc(projectPrivateFiles.createdAt));

    return rows.map((row) => ({
      ...row,
      downloadUrl: buildProjectPrivateFileDownloadUrl(projectId, row.id),
    }));
  }

  async streamPrivateFile(
    request: Request,
    response: Response,
    principal: AuthenticatedPrincipal,
    projectId: string,
    fileId: string,
  ): Promise<void> {
    await this.assertReadableProject(principal, projectId);
    const [fileRow] = await this.database
      .select()
      .from(projectPrivateFiles)
      .where(
        and(
          eq(projectPrivateFiles.companyId, principal.companyId),
          eq(projectPrivateFiles.projectId, projectId),
          eq(projectPrivateFiles.id, fileId),
        ),
      )
      .limit(1);

    if (!fileRow) {
      throw new NotFoundError('Project file not found.');
    }

    await sendPrivateFile(request, response, {
      storageName: fileRow.storageName,
      mimeType: fileRow.mimeType,
      originalName: fileRow.originalName,
      inline: true,
    });
  }
}

export const projectFilesService = new ProjectFilesService();
