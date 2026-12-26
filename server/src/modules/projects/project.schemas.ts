import { z } from 'zod';
import { AppError } from '../../core/errors/appError.js';
import { paymentScheduleStartRowSchema } from '../finance/paymentSchedule.service.js';

const uuid = z.uuid();
const date = z.iso.date();

export const projectParamsSchema = z.object({ projectId: uuid });
export const projectStartOptionsParamsSchema = z.object({ jobId: uuid });
export const projectMemberParamsSchema = z.object({ projectId: uuid, userId: uuid });

export const projectMemberRoleEnum = z.enum([
  'project_manager',
  'sales',
  'design',
  'purchase',
  'site_engineer',
  'member',
  'viewer',
]);

export const addProjectMemberSchema = z.object({
  userId: uuid,
  role: projectMemberRoleEnum.default('member'),
});

export type CanonicalProjectSortField =
  | 'projectNumber'
  | 'title'
  | 'status'
  | 'startDate'
  | 'targetCompletionDate'
  | 'createdAt';

const PROJECT_SORT_FIELD_MAP: Record<string, CanonicalProjectSortField> = {
  projectNumber: 'projectNumber',
  project_number: 'projectNumber',
  title: 'title',
  status: 'status',
  startDate: 'startDate',
  start_date: 'startDate',
  targetCompletionDate: 'targetCompletionDate',
  target_completion_date: 'targetCompletionDate',
  createdAt: 'createdAt',
  created_at: 'createdAt',
};

export const projectListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(['started', 'on_hold', 'completed', 'dlp_reopened', 'commercial_closed', 'cancelled']).optional(),
  commercialState: z.enum(['unawarded', 'quoted', 'awarded', 'lost', 'on_hold']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z
    .enum([
      'projectNumber',
      'project_number',
      'title',
      'status',
      'startDate',
      'start_date',
      'targetCompletionDate',
      'target_completion_date',
      'createdAt',
      'created_at',
    ])
    .default('startDate')
    .transform((value) => PROJECT_SORT_FIELD_MAP[value] ?? 'startDate'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});

export function parseProjectListQuery(rawQuery: unknown) {
  if (rawQuery && typeof rawQuery === 'object' && 'sort' in rawQuery) {
    const rawSort = (rawQuery as { sort?: unknown }).sort;
    if (rawSort !== undefined && rawSort !== '' && (typeof rawSort !== 'string' || !(rawSort in PROJECT_SORT_FIELD_MAP))) {
      throw new AppError(
        'INVALID_SORT_FIELD',
        `Unsupported project sort field "${String(rawSort)}".`,
        422,
        { sort: rawSort, allowed: Object.keys(PROJECT_SORT_FIELD_MAP) },
      );
    }
  }
  return projectListQuerySchema.parse(rawQuery);
}

export const PROJECT_DOCUMENT_FOLDER_ALLOWLIST = [
  'leads',
  'opportunities',
  'surveys',
  'design',
  'quotations',
  'procurement',
  'store_challans',
  'materials',
  'execution',
  'quality',
  'handover',
  'quality_handover',
  'finance',
  'amc',
] as const;

export type ProjectDocumentFolderFilter = (typeof PROJECT_DOCUMENT_FOLDER_ALLOWLIST)[number];

const PROJECT_DOCUMENT_FOLDER_SET = new Set<string>(PROJECT_DOCUMENT_FOLDER_ALLOWLIST);

export const projectDocumentsTreeQuerySchema = z.object({
  folder: z.enum(PROJECT_DOCUMENT_FOLDER_ALLOWLIST).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export function parseProjectDocumentsTreeQuery(rawQuery: unknown) {
  if (rawQuery && typeof rawQuery === 'object' && 'folder' in rawQuery) {
    const rawFolder = (rawQuery as { folder?: unknown }).folder;
    if (rawFolder !== undefined && rawFolder !== '' && (typeof rawFolder !== 'string' || !PROJECT_DOCUMENT_FOLDER_SET.has(rawFolder))) {
      throw new AppError(
        'INVALID_DOCUMENT_FOLDER',
        `Unsupported document folder "${String(rawFolder)}".`,
        422,
        { folder: rawFolder, allowed: PROJECT_DOCUMENT_FOLDER_ALLOWLIST },
      );
    }
    if (rawFolder === '') {
      const normalized = { ...(rawQuery as Record<string, unknown>) };
      delete normalized.folder;
      return projectDocumentsTreeQuerySchema.parse(normalized);
    }
  }
  return projectDocumentsTreeQuerySchema.parse(rawQuery);
}

export const startProjectSchema = z.object({
  title: z.string().trim().min(3).max(200),
  designRevisionId: uuid,
  boqRevisionId: uuid.optional(),
  manualFulfillmentPlan: z.boolean().optional().default(false),
  projectManagerUserId: uuid,
  memberUserIds: z.array(uuid).max(25).default([]),
  startDate: date,
  targetCompletionDate: date,
  contractualCompletionDate: date.optional(),
  ldEnabled: z.boolean().optional().default(false),
  ldRatePercentPerWeek: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().default('0.50'),
  ldCapPercent: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().default('5.00'),
  retentionPercent: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().default('0.00'),
  startReason: z.string().trim().min(5).max(1_000),
  allowBackdateOverride: z.boolean().optional().default(false),
  backdateOverrideReason: z.string().trim().min(5).max(1_000).optional(),
  billingMode: z.enum(['payment_schedule', 'legacy_milestone']).optional(),
  selectedPackIds: z.array(uuid).max(20).optional(),
  paceFactor: z.coerce.number().min(0.5).max(3.0).optional().default(1.0),
  paymentScheduleRows: z.array(paymentScheduleStartRowSchema).max(30).optional(),
  scopedSiteStructureIds: z.array(uuid).max(50).optional(),
  scopedSiteFloorIds: z.array(uuid).max(500).optional(),
  markSingleArea: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(1).max(100),
}).superRefine((value, context) => {
  if (value.targetCompletionDate < value.startDate) {
    context.addIssue({ code: 'custom', path: ['targetCompletionDate'], message: 'Target completion cannot be before the start date.' });
  }
  if (!value.boqRevisionId && !value.manualFulfillmentPlan) {
    context.addIssue({
      code: 'custom',
      path: ['boqRevisionId'],
      message: 'Select an approved BOQ revision or explicitly enable manualFulfillmentPlan.',
    });
  }
  if (value.allowBackdateOverride && !value.backdateOverrideReason) {
    context.addIssue({
      code: 'custom',
      path: ['backdateOverrideReason'],
      message: 'A reason is required when overriding the start backdate limit.',
    });
  }
  if (new Set(value.memberUserIds).size !== value.memberUserIds.length) {
    context.addIssue({ code: 'custom', path: ['memberUserIds'], message: 'Project members must be unique.' });
  }
});

export const updateProjectStatusSchema = z.object({
  status: z.enum(['on_hold', 'started', 'cancelled']),
  reason: z.string().trim().min(5).max(1_000),
  expectedVersion: z.coerce.number().int().min(1),
});

export const reopenDlpSchema = z.object({
  reason: z.string().trim().min(5).max(1_000),
  expectedVersion: z.coerce.number().int().min(1),
});

export const closeDlpSchema = z.object({
  notes: z.string().trim().max(1_000).optional(),
  expectedVersion: z.coerce.number().int().min(1),
});

export const projectFileCategorySchema = z.enum([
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
]);

export const reviewDelegatePermissionSchema = z.enum([
  'project.task.manage',
  'project.daily_report.review',
  'project.delay.review',
  'project.expense.review',
  'project.quality.review',
  'project.variation.review',
  'project.variation.approve',
]);

export const reviewDelegateListQuerySchema = z.object({
  projectId: uuid.optional(),
  includeInactive: z.coerce.boolean().optional().default(false),
});

export const reviewDelegateParamsSchema = z.object({
  delegationId: uuid,
});

export const createReviewDelegateSchema = z.object({
  projectId: uuid.nullable().optional(),
  delegatorUserId: uuid,
  delegateUserId: uuid,
  permissionCode: reviewDelegatePermissionSchema,
  validFrom: z.coerce.date(),
  validTo: z.coerce.date(),
  reason: z.string().trim().max(500).optional(),
});

export const releaseReservedStockSchema = z.object({
  expectedVersion: z.coerce.number().int().min(1),
  reason: z.string().trim().min(5).max(1_000),
});

const settlementLineSchema = z.object({
  description: z.string().trim().min(2).max(500),
  hsnSacCode: z.string().trim().max(30).optional(),
  taxableAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  gstRatePercent: z.string().regex(/^\d+(\.\d{1,2})?$/).default('18.00'),
});

export const cancellationSettlementSchema = z.object({
  expectedVersion: z.coerce.number().int().min(1),
  reason: z.string().trim().min(5).max(1_000),
  cancellationDate: date.optional(),
  workDoneLines: z.array(settlementLineSchema).max(100).default([]),
  cancellationChargeLines: z.array(settlementLineSchema).max(50).default([]),
  notes: z.string().trim().max(2_000).optional(),
});

export const removeMemberOptionsSchema = z.object({
  reassignToUserId: uuid.optional(),
});

export const transferPmSchema = z.object({
  newPmUserId: uuid,
  fromUserId: uuid.optional(),
  reason: z.string().trim().min(5).max(500),
});

export const updateCommercialTermsSchema = z.object({
  contractualCompletionDate: date.optional(),
  ldEnabled: z.boolean().optional(),
  ldRatePercentPerWeek: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  ldCapPercent: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  retentionPercent: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
});

export const projectFileUploadQuerySchema = z.object({
  category: projectFileCategorySchema.default('general'),
});

export const projectFileListQuerySchema = z.object({
  category: projectFileCategorySchema.optional(),
});

export const projectFileParamsSchema = z.object({
  projectId: uuid,
  fileId: uuid,
});

const brandFilterValue = z.union([uuid, z.literal('null'), z.literal('none')]);

export const projectBoqStatusQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum([
    'complete',
    'disputed',
    'pending_delivery',
    'available',
    'partial',
    'awaiting_purchase',
  ]).optional(),
  section: z.string().trim().max(120).optional(),
  hideComplete: z.coerce.boolean().optional(),
  actionableOnly: z.coerce.boolean().optional(),
  sort: z.enum([
    'default',
    'itemCode',
    'itemName',
    'section',
    'approved',
    'requested',
    'inTransit',
    'delivered',
    'consumed',
    'onSite',
    'onOrder',
    'storeAvailable',
    'requestable',
    'shortage',
    'remaining',
    'deliveryPct',
    'status',
  ]).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
});

export const projectBoqStatusHistoryParamsSchema = z.object({
  projectId: uuid,
  itemId: uuid,
});

export const projectBoqStatusHistoryQuerySchema = z.object({
  brandId: brandFilterValue.optional(),
  brandOfferingId: brandFilterValue.optional(),
});
