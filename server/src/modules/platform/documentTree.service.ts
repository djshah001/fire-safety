import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type Database } from '../../infrastructure/database/db.js';
import {
  amcContracts,
  amcVisits,
  creditNotes,
  dailyProgressReports,
  dailyReportRevisions,
  deliveryChallans,
  designJobs,
  designPackageRevisions,
  designRevisionFiles,
  invoices,
  leadAttachments,
  opportunities,
  opportunityAttachments,
  projectExpenses,
  projectHandoverRecords,
  projectPrivateFiles,
  projectPunchItems,
  projects,
  purchaseOrderRevisions,
  purchaseOrders,
  qualityTestReports,
  quotationIssueDocuments,
  quotationRevisions,
  quotations,
  receipts,
  supplierReturns,
  surveyRevisionFiles,
  surveyRevisions,
  users,
  vendorBills,
} from '../../infrastructure/database/schema/index.js';
import {
  sanitizeEntityFolderSlug,
  type DocumentSubfolder,
} from '../../infrastructure/storage/folderResolver.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createCrmRepository } from '../crm/crm.repository.js';
import { createProjectRepository } from '../projects/project.repository.js';
import type { ProjectDocumentFolderFilter } from '../projects/project.schemas.js';

export type DocumentTreeEntry = {
  id: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number | null;
  createdAt: string;
  uploadedBy: string | null;
  downloadUrl: string;
  subfolder?: DocumentSubfolder;
  folderLabel?: string;
  documentScope?: 'quality' | 'handover';
};

export type DocumentTreeFolder = {
  subfolder: DocumentSubfolder;
  label: string;
  count: number;
  files: DocumentTreeEntry[];
};

export type DocumentTreeResponse = {
  entityType: 'project' | 'customer';
  entityId: string;
  entityName: string;
  entitySlug: string;
  folders: DocumentTreeFolder[];
  activeFolder?: ProjectDocumentFolderFilter | null;
  items?: DocumentTreeEntry[];
  totalCount?: number;
  page?: number;
  pageSize?: number;
};

const FOLDER_LABELS: Record<DocumentSubfolder, string> = {
  leads: 'Leads',
  opportunities: 'Opportunities',
  design: 'Design Packages',
  surveys: 'Site Surveys',
  quotations: 'Quotations',
  boq_imports: 'BOQ Excel Imports',
  procurement: 'Procurement (PO & RTV)',
  store_challans: 'Store & Delivery Challans',
  execution: 'Execution (DPR & Expenses)',
  quality_handover: 'Quality & Statutory Handover',
  finance: 'Finance (Invoices, Receipts & Bills)',
  amc: 'AMC & Maintenance',
  hr_kyc: 'HR KYC Documents',
  hr_attendance: 'HR Attendance Photos',
  hr_leave: 'HR Leave Attachments',
  hr_payslips: 'HR Payslips',
};

function canAny(principal: AuthenticatedPrincipal, permissions: string[]): boolean {
  if (isAdministrator(principal)) return true;
  return permissions.some((p) => hasPermission(principal, p));
}

function guessMimeFromUrl(url: string): string {
  const lower = url.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/pdf';
}

export class DocumentTreeService {
  constructor(private readonly database: Database = db) {}

  private async collectFolders(params: {
    principal: AuthenticatedPrincipal;
    companyId: string;
    leadIds: string[];
    opportunityIds: string[];
    designJobIds: string[];
    projectIds: string[];
    amcContractIds: string[];
    isProjectContext: boolean;
  }): Promise<DocumentTreeFolder[]> {
    const {
      principal,
      companyId,
      leadIds,
      opportunityIds,
      designJobIds,
      projectIds,
      amcContractIds,
      isProjectContext,
    } = params;

    const folders: DocumentTreeFolder[] = [];

    // 1. Leads (legacy attachments)
    if (leadIds.length > 0 && canAny(principal, ['crm.lead.read'])) {
      const rows = await this.database
        .select({
          id: leadAttachments.id,
          leadId: leadAttachments.leadId,
          originalName: leadAttachments.originalName,
          mimeType: leadAttachments.mimeType,
          sizeBytes: leadAttachments.sizeBytes,
          createdAt: leadAttachments.createdAt,
          uploadedBy: users.name,
        })
        .from(leadAttachments)
        .leftJoin(users, eq(users.id, leadAttachments.createdByUserId))
        .where(and(eq(leadAttachments.companyId, companyId), inArray(leadAttachments.leadId, leadIds)))
        .orderBy(desc(leadAttachments.createdAt));

      folders.push({
        subfolder: 'leads',
        label: FOLDER_LABELS.leads,
        count: rows.length,
        files: rows.map((r) => ({
          id: r.id,
          displayName: r.originalName,
          mimeType: r.mimeType,
          sizeBytes: r.sizeBytes,
          createdAt: r.createdAt.toISOString(),
          uploadedBy: r.uploadedBy ?? null,
          downloadUrl: `/api/v1/crm/leads/${r.leadId}/attachments/${r.id}/download`,
        })),
      });
    }

    // 2. Opportunities
    if (
      opportunityIds.length > 0 &&
      canAny(
        principal,
        isProjectContext
          ? ['crm.opportunity.read', 'crm.lead.read', 'engineering.design.read', 'engineering.design.write', 'project.read']
          : ['crm.opportunity.read', 'crm.lead.read'],
      )
    ) {
      const rows = await this.database
        .select({
          id: opportunityAttachments.id,
          opportunityId: opportunityAttachments.opportunityId,
          originalName: opportunityAttachments.originalName,
          mimeType: opportunityAttachments.mimeType,
          sizeBytes: opportunityAttachments.sizeBytes,
          createdAt: opportunityAttachments.createdAt,
          uploadedBy: users.name,
        })
        .from(opportunityAttachments)
        .leftJoin(users, eq(users.id, opportunityAttachments.uploadedByUserId))
        .where(
          and(
            eq(opportunityAttachments.companyId, companyId),
            inArray(opportunityAttachments.opportunityId, opportunityIds),
          ),
        )
        .orderBy(desc(opportunityAttachments.createdAt));

      folders.push({
        subfolder: 'opportunities',
        label: FOLDER_LABELS.opportunities,
        count: rows.length,
        files: rows.map((r) => ({
          id: r.id,
          displayName: r.originalName,
          mimeType: r.mimeType,
          sizeBytes: r.sizeBytes,
          createdAt: r.createdAt.toISOString(),
          uploadedBy: r.uploadedBy ?? null,
          downloadUrl: `/api/v1/crm/opportunities/${r.opportunityId}/attachments/${r.id}/download`,
        })),
      });
    }

    // 3. Design & 4. Surveys
    if (
      designJobIds.length > 0 &&
      canAny(
        principal,
        isProjectContext
          ? ['engineering.design.read', 'engineering.design.write', 'engineering.design.review', 'project.read']
          : ['engineering.design.read', 'engineering.design.write', 'engineering.design.review'],
      )
    ) {
      const [designRows, surveyRows] = await Promise.all([
        this.database
          .select({
            id: designRevisionFiles.id,
            jobId: designPackageRevisions.designJobId,
            revisionId: designRevisionFiles.revisionId,
            originalName: designRevisionFiles.originalName,
            mimeType: designRevisionFiles.mimeType,
            sizeBytes: designRevisionFiles.sizeBytes,
            createdAt: designRevisionFiles.createdAt,
            uploadedBy: users.name,
          })
          .from(designRevisionFiles)
          .innerJoin(designPackageRevisions, eq(designPackageRevisions.id, designRevisionFiles.revisionId))
          .leftJoin(users, eq(users.id, designRevisionFiles.createdByUserId))
          .where(
            and(
              eq(designRevisionFiles.companyId, companyId),
              inArray(designPackageRevisions.designJobId, designJobIds),
            ),
          )
          .orderBy(desc(designRevisionFiles.createdAt)),
        this.database
          .select({
            id: surveyRevisionFiles.id,
            jobId: surveyRevisions.designJobId,
            surveyRevisionId: surveyRevisionFiles.surveyRevisionId,
            originalName: surveyRevisionFiles.originalName,
            mimeType: surveyRevisionFiles.mimeType,
            sizeBytes: surveyRevisionFiles.sizeBytes,
            createdAt: surveyRevisionFiles.createdAt,
            uploadedBy: users.name,
          })
          .from(surveyRevisionFiles)
          .innerJoin(surveyRevisions, eq(surveyRevisions.id, surveyRevisionFiles.surveyRevisionId))
          .leftJoin(users, eq(users.id, surveyRevisionFiles.createdByUserId))
          .where(
            and(
              eq(surveyRevisionFiles.companyId, companyId),
              inArray(surveyRevisions.designJobId, designJobIds),
            ),
          )
          .orderBy(desc(surveyRevisionFiles.createdAt)),
      ]);

      folders.push({
        subfolder: 'design',
        label: FOLDER_LABELS.design,
        count: designRows.length,
        files: designRows.map((r) => ({
          id: r.id,
          displayName: r.originalName,
          mimeType: r.mimeType,
          sizeBytes: r.sizeBytes,
          createdAt: r.createdAt.toISOString(),
          uploadedBy: r.uploadedBy ?? null,
          downloadUrl: `/api/v1/engineering/design-jobs/${r.jobId}/revisions/${r.revisionId}/files/${r.id}`,
        })),
      });

      folders.push({
        subfolder: 'surveys',
        label: FOLDER_LABELS.surveys,
        count: surveyRows.length,
        files: surveyRows.map((r) => ({
          id: r.id,
          displayName: r.originalName,
          mimeType: r.mimeType,
          sizeBytes: r.sizeBytes,
          createdAt: r.createdAt.toISOString(),
          uploadedBy: r.uploadedBy ?? null,
          downloadUrl: `/api/v1/engineering/design-jobs/${r.jobId}/surveys/${r.surveyRevisionId}/files/${r.id}`,
        })),
      });
    }

    // 5. Quotations
    if (designJobIds.length > 0 && canAny(principal, ['engineering.quotation.read'])) {
      const qRows = await this.database
        .select({
          id: quotationIssueDocuments.id,
          jobId: quotations.designJobId,
          revisionId: quotationIssueDocuments.quotationRevisionId,
          originalName: quotationIssueDocuments.originalName,
          mimeType: quotationIssueDocuments.mimeType,
          sizeBytes: quotationIssueDocuments.sizeBytes,
          createdAt: quotationIssueDocuments.createdAt,
          uploadedBy: users.name,
        })
        .from(quotationIssueDocuments)
        .innerJoin(quotationRevisions, eq(quotationRevisions.id, quotationIssueDocuments.quotationRevisionId))
        .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
        .leftJoin(users, eq(users.id, quotationIssueDocuments.createdByUserId))
        .where(
          and(
            eq(quotationIssueDocuments.companyId, companyId),
            inArray(quotations.designJobId, designJobIds),
          ),
        )
        .orderBy(desc(quotationIssueDocuments.createdAt));

      folders.push({
        subfolder: 'quotations',
        label: FOLDER_LABELS.quotations,
        count: qRows.length,
        files: qRows.map((r) => ({
          id: r.id,
          displayName: r.originalName,
          mimeType: r.mimeType,
          sizeBytes: r.sizeBytes,
          createdAt: r.createdAt.toISOString(),
          uploadedBy: r.uploadedBy ?? null,
          downloadUrl: `/api/v1/engineering/design-jobs/${r.jobId}/quotations/${r.revisionId}/documents/${r.id}`,
        })),
      });
    }

    // 6. Procurement (PO & RTV PDFs)
    if (projectIds.length > 0 && canAny(principal, ['procurement.po.read'])) {
      const [poRows, rtvRows] = await Promise.all([
        this.database
          .select({
            id: purchaseOrderRevisions.id,
            poId: purchaseOrders.id,
            poNumber: purchaseOrders.poNumber,
            revisionNumber: purchaseOrderRevisions.revisionNumber,
            createdAt: purchaseOrderRevisions.issuedAt,
            fallbackAt: purchaseOrderRevisions.createdAt,
            uploadedBy: users.name,
          })
          .from(purchaseOrderRevisions)
          .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderRevisions.purchaseOrderId))
          .leftJoin(users, eq(users.id, purchaseOrders.createdByUserId))
          .where(
            and(
              eq(purchaseOrders.companyId, companyId),
              inArray(purchaseOrders.projectId, projectIds),
              isNotNull(purchaseOrderRevisions.issuedPdfStorageId),
            ),
          )
          .orderBy(desc(purchaseOrderRevisions.createdAt)),
        this.database
          .select({
            id: supplierReturns.id,
            rtvNumber: supplierReturns.rtvNumber,
            createdAt: supplierReturns.createdAt,
            uploadedBy: users.name,
          })
          .from(supplierReturns)
          .leftJoin(users, eq(users.id, supplierReturns.createdByUserId))
          .where(
            and(
              eq(supplierReturns.companyId, companyId),
              inArray(supplierReturns.projectId, projectIds),
              isNotNull(supplierReturns.pdfStorageName),
            ),
          )
          .orderBy(desc(supplierReturns.createdAt)),
      ]);

      const procFiles: DocumentTreeEntry[] = [
        ...poRows.map((r) => ({
          id: r.id,
          displayName: `${r.poNumber}-R${r.revisionNumber}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: null,
          createdAt: (r.createdAt ?? r.fallbackAt).toISOString(),
          uploadedBy: r.uploadedBy ?? null,
          downloadUrl: `/api/v1/procurement/purchase-orders/${r.poId}/pdf`,
        })),
        ...rtvRows.map((r) => ({
          id: r.id,
          displayName: `${r.rtvNumber}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: null,
          createdAt: r.createdAt.toISOString(),
          uploadedBy: r.uploadedBy ?? null,
          downloadUrl: `/api/v1/procurement/supplier-returns/${r.id}/pdf`,
        })),
      ];

      folders.push({
        subfolder: 'procurement',
        label: FOLDER_LABELS.procurement,
        count: procFiles.length,
        files: procFiles,
      });
    }

    // 7. Store & Delivery Challans
    if (
      projectIds.length > 0 &&
      canAny(
        principal,
        isProjectContext
          ? ['inventory.stock.read', 'project.read']
          : ['inventory.stock.read'],
      )
    ) {
      const dcRows = await this.database
        .select({
          id: deliveryChallans.id,
          dcNumber: deliveryChallans.dcNumber,
          pdfStorageName: deliveryChallans.pdfStorageName,
          podPhotoStorageName: deliveryChallans.podPhotoStorageName,
          dispatchedAt: deliveryChallans.dispatchedAt,
          verifiedAt: deliveryChallans.verifiedAt,
          dispatchedBy: users.name,
        })
        .from(deliveryChallans)
        .leftJoin(users, eq(users.id, deliveryChallans.dispatchedByUserId))
        .where(
          and(
            eq(deliveryChallans.companyId, companyId),
            inArray(deliveryChallans.projectId, projectIds),
          ),
        )
        .orderBy(desc(deliveryChallans.dispatchedAt));

      const dcFiles: DocumentTreeEntry[] = [];
      for (const r of dcRows) {
        if (r.pdfStorageName) {
          dcFiles.push({
            id: `${r.id}-pdf`,
            displayName: `${r.dcNumber}.pdf`,
            mimeType: 'application/pdf',
            sizeBytes: null,
            createdAt: r.dispatchedAt.toISOString(),
            uploadedBy: r.dispatchedBy ?? null,
            downloadUrl: `/api/v1/inventory/delivery-challans/${r.id}/pdf`,
          });
        }
        if (r.podPhotoStorageName) {
          dcFiles.push({
            id: `${r.id}-pod`,
            displayName: `${r.dcNumber}-POD`,
            mimeType: guessMimeFromUrl(r.podPhotoStorageName),
            sizeBytes: null,
            createdAt: (r.verifiedAt ?? r.dispatchedAt).toISOString(),
            uploadedBy: null,
            downloadUrl: `/api/v1/inventory/delivery-challans/${r.id}/pod-photo`,
          });
        }
      }

      folders.push({
        subfolder: 'store_challans',
        label: FOLDER_LABELS.store_challans,
        count: dcFiles.length,
        files: dcFiles,
      });
    }

    // 8. Execution
    if (projectIds.length > 0 && canAny(principal, ['project.execution.read', 'project.read'])) {
      const [expRows, dprRevRows, execPrivateFiles] = await Promise.all([
        this.database
          .select({
            id: projectExpenses.id,
            expenseNumber: projectExpenses.expenseNumber,
            receiptFileUrl: projectExpenses.receiptFileUrl,
            createdAt: projectExpenses.createdAt,
            submittedBy: users.name,
          })
          .from(projectExpenses)
          .leftJoin(users, eq(users.id, projectExpenses.submittedByUserId))
          .where(
            and(
              eq(projectExpenses.companyId, companyId),
              inArray(projectExpenses.projectId, projectIds),
              isNotNull(projectExpenses.receiptFileUrl),
            ),
          )
          .orderBy(desc(projectExpenses.createdAt)),
        this.database
          .select({
            revId: dailyReportRevisions.id,
            reportNumber: dailyProgressReports.reportNumber,
            sitePhotos: dailyReportRevisions.sitePhotos,
            createdAt: dailyReportRevisions.createdAt,
          })
          .from(dailyReportRevisions)
          .innerJoin(dailyProgressReports, eq(dailyProgressReports.id, dailyReportRevisions.dailyReportId))
          .where(
            and(
              eq(dailyReportRevisions.companyId, companyId),
              inArray(dailyProgressReports.projectId, projectIds),
            ),
          )
          .orderBy(desc(dailyReportRevisions.createdAt)),
        this.database
          .select({
            id: projectPrivateFiles.id,
            projectId: projectPrivateFiles.projectId,
            category: projectPrivateFiles.category,
            originalName: projectPrivateFiles.originalName,
            mimeType: projectPrivateFiles.mimeType,
            sizeBytes: projectPrivateFiles.sizeBytes,
            createdAt: projectPrivateFiles.createdAt,
            uploadedBy: users.name,
          })
          .from(projectPrivateFiles)
          .leftJoin(users, eq(users.id, projectPrivateFiles.uploadedByUserId))
          .where(
            and(
              eq(projectPrivateFiles.companyId, companyId),
              inArray(projectPrivateFiles.projectId, projectIds),
              inArray(projectPrivateFiles.category, ['expense_receipt', 'general']),
            ),
          )
          .orderBy(desc(projectPrivateFiles.createdAt)),
      ]);

      const execFiles: DocumentTreeEntry[] = [];
      for (const pf of execPrivateFiles) {
        execFiles.push({
          id: pf.id,
          displayName: pf.originalName,
          mimeType: pf.mimeType,
          sizeBytes: pf.sizeBytes,
          createdAt: pf.createdAt.toISOString(),
          uploadedBy: pf.uploadedBy ?? null,
          downloadUrl: `/api/v1/projects/${pf.projectId}/files/${pf.id}`,
        });
      }
      for (const e of expRows) {
        if (!e.receiptFileUrl) continue;
        execFiles.push({
          id: `exp-${e.id}`,
          displayName: `${e.expenseNumber}-receipt`,
          mimeType: guessMimeFromUrl(e.receiptFileUrl),
          sizeBytes: null,
          createdAt: e.createdAt.toISOString(),
          uploadedBy: e.submittedBy ?? null,
          downloadUrl: e.receiptFileUrl,
        });
      }
      for (const dpr of dprRevRows) {
        const photos = Array.isArray(dpr.sitePhotos) ? (dpr.sitePhotos as Array<{ url?: string; caption?: string }>) : [];
        photos.forEach((photo, idx) => {
          if (!photo?.url) return;
          execFiles.push({
            id: `dpr-${dpr.revId}-${idx}`,
            displayName: photo.caption || `${dpr.reportNumber}-Photo-${idx + 1}`,
            mimeType: guessMimeFromUrl(photo.url),
            sizeBytes: null,
            createdAt: dpr.createdAt.toISOString(),
            uploadedBy: null,
            downloadUrl: photo.url,
          });
        });
      }

      folders.push({
        subfolder: 'execution',
        label: FOLDER_LABELS.execution,
        count: execFiles.length,
        files: execFiles,
      });
    }

    // 9. Quality & Statutory Handover
    if (
      projectIds.length > 0 &&
      canAny(principal, ['project.quality.read', 'project.handover.manage', 'project.handover.certify', 'project.read'])
    ) {
      const [testRows, punchRows, handoverRows, qualityPrivateFiles] = await Promise.all([
        this.database
          .select({
            id: qualityTestReports.id,
            reportNumber: qualityTestReports.reportNumber,
            certificateUrl: qualityTestReports.certificateUrl,
            createdAt: qualityTestReports.createdAt,
          })
          .from(qualityTestReports)
          .where(
            and(
              eq(qualityTestReports.companyId, companyId),
              inArray(qualityTestReports.projectId, projectIds),
              isNotNull(qualityTestReports.certificateUrl),
            ),
          ),
        this.database
          .select({
            id: projectPunchItems.id,
            itemNumber: projectPunchItems.itemNumber,
            photoUrl: projectPunchItems.photoUrl,
            rectificationPhotoUrl: projectPunchItems.rectificationPhotoUrl,
            createdAt: projectPunchItems.createdAt,
          })
          .from(projectPunchItems)
          .where(
            and(
              eq(projectPunchItems.companyId, companyId),
              inArray(projectPunchItems.projectId, projectIds),
            ),
          ),
        this.database
          .select({
            id: projectHandoverRecords.id,
            clearanceCertificateNumber: projectHandoverRecords.clearanceCertificateNumber,
            clearanceCertificateFileUrl: projectHandoverRecords.clearanceCertificateFileUrl,
            nocNumber: projectHandoverRecords.nocNumber,
            nocFileUrl: projectHandoverRecords.nocFileUrl,
            completionDocumentNumber: projectHandoverRecords.completionDocumentNumber,
            completionDocumentFileUrl: projectHandoverRecords.completionDocumentFileUrl,
            updatedAt: projectHandoverRecords.updatedAt,
          })
          .from(projectHandoverRecords)
          .where(
            and(
              eq(projectHandoverRecords.companyId, companyId),
              inArray(projectHandoverRecords.projectId, projectIds),
            ),
          ),
        this.database
          .select({
            id: projectPrivateFiles.id,
            projectId: projectPrivateFiles.projectId,
            category: projectPrivateFiles.category,
            originalName: projectPrivateFiles.originalName,
            mimeType: projectPrivateFiles.mimeType,
            sizeBytes: projectPrivateFiles.sizeBytes,
            createdAt: projectPrivateFiles.createdAt,
            uploadedBy: users.name,
          })
          .from(projectPrivateFiles)
          .leftJoin(users, eq(users.id, projectPrivateFiles.uploadedByUserId))
          .where(
            and(
              eq(projectPrivateFiles.companyId, companyId),
              inArray(projectPrivateFiles.projectId, projectIds),
              inArray(projectPrivateFiles.category, [
                'inspection_photo',
                'test_certificate',
                'punch_photo',
                'handover_clearance',
                'handover_noc',
                'handover_completion',
              ]),
            ),
          )
          .orderBy(desc(projectPrivateFiles.createdAt)),
      ]);

      const handoverCategories = new Set([
        'handover_clearance',
        'handover_noc',
        'handover_completion',
      ]);
      const qualityFiles: DocumentTreeEntry[] = [];
      for (const pf of qualityPrivateFiles) {
        qualityFiles.push({
          id: pf.id,
          displayName: pf.originalName,
          mimeType: pf.mimeType,
          sizeBytes: pf.sizeBytes,
          createdAt: pf.createdAt.toISOString(),
          uploadedBy: pf.uploadedBy ?? null,
          downloadUrl: `/api/v1/projects/${pf.projectId}/files/${pf.id}`,
          documentScope: handoverCategories.has(pf.category) ? 'handover' : 'quality',
        });
      }
      for (const tr of testRows) {
        if (!tr.certificateUrl) continue;
        qualityFiles.push({
          id: `tr-${tr.id}`,
          displayName: `${tr.reportNumber}-certificate`,
          mimeType: guessMimeFromUrl(tr.certificateUrl),
          sizeBytes: null,
          createdAt: tr.createdAt.toISOString(),
          uploadedBy: null,
          downloadUrl: tr.certificateUrl,
          documentScope: 'quality',
        });
      }
      for (const pch of punchRows) {
        if (pch.photoUrl) {
          qualityFiles.push({
            id: `pch-photo-${pch.id}`,
            displayName: `${pch.itemNumber}-defect`,
            mimeType: guessMimeFromUrl(pch.photoUrl),
            sizeBytes: null,
            createdAt: pch.createdAt.toISOString(),
            uploadedBy: null,
            downloadUrl: pch.photoUrl,
            documentScope: 'quality',
          });
        }
        if (pch.rectificationPhotoUrl) {
          qualityFiles.push({
            id: `pch-rect-${pch.id}`,
            displayName: `${pch.itemNumber}-rectified`,
            mimeType: guessMimeFromUrl(pch.rectificationPhotoUrl),
            sizeBytes: null,
            createdAt: pch.createdAt.toISOString(),
            uploadedBy: null,
            downloadUrl: pch.rectificationPhotoUrl,
            documentScope: 'quality',
          });
        }
      }
      for (const hr of handoverRows) {
        if (hr.clearanceCertificateFileUrl) {
          qualityFiles.push({
            id: `ho-clr-${hr.id}`,
            displayName: `Fire Clearance Certificate (${hr.clearanceCertificateNumber ?? 'Uploaded'})`,
            mimeType: guessMimeFromUrl(hr.clearanceCertificateFileUrl),
            sizeBytes: null,
            createdAt: hr.updatedAt.toISOString(),
            uploadedBy: null,
            downloadUrl: hr.clearanceCertificateFileUrl,
            documentScope: 'handover',
          });
        }
        if (hr.nocFileUrl) {
          qualityFiles.push({
            id: `ho-noc-${hr.id}`,
            displayName: `Fire Department NOC (${hr.nocNumber ?? 'Uploaded'})`,
            mimeType: guessMimeFromUrl(hr.nocFileUrl),
            sizeBytes: null,
            createdAt: hr.updatedAt.toISOString(),
            uploadedBy: null,
            downloadUrl: hr.nocFileUrl,
            documentScope: 'handover',
          });
        }
        if (hr.completionDocumentFileUrl) {
          qualityFiles.push({
            id: `ho-cmp-${hr.id}`,
            displayName: `Practical Completion Document (${hr.completionDocumentNumber ?? 'Uploaded'})`,
            mimeType: guessMimeFromUrl(hr.completionDocumentFileUrl),
            sizeBytes: null,
            createdAt: hr.updatedAt.toISOString(),
            uploadedBy: null,
            downloadUrl: hr.completionDocumentFileUrl,
            documentScope: 'handover',
          });
        }
      }

      folders.push({
        subfolder: 'quality_handover',
        label: FOLDER_LABELS.quality_handover,
        count: qualityFiles.length,
        files: qualityFiles,
      });
    }

    // 10. Finance (Strictly Permission-Filtered)
    if (
      (projectIds.length > 0 || amcContractIds.length > 0) &&
      canAny(principal, ['finance.invoice.read', 'finance.receipt.read', 'finance.vendor_bill.read'])
    ) {
      const finFiles: DocumentTreeEntry[] = [];

      if (projectIds.length > 0 && canAny(principal, ['finance.invoice.read'])) {
        const [invRows, cnRows] = await Promise.all([
          this.database
            .select({
              id: invoices.id,
              invoiceNumber: invoices.invoiceNumber,
              createdAt: invoices.issuedAt,
              fallbackAt: invoices.createdAt,
            })
            .from(invoices)
            .where(
              and(
                eq(invoices.companyId, companyId),
                inArray(invoices.projectId, projectIds),
                isNotNull(invoices.pdfStorageName),
              ),
            ),
          this.database
            .select({
              id: creditNotes.id,
              creditNoteNumber: creditNotes.creditNoteNumber,
              createdAt: creditNotes.issuedAt,
              fallbackAt: creditNotes.createdAt,
            })
            .from(creditNotes)
            .where(
              and(
                eq(creditNotes.companyId, companyId),
                inArray(creditNotes.projectId, projectIds),
                isNotNull(creditNotes.pdfStorageName),
              ),
            ),
        ]);
        for (const r of invRows) {
          finFiles.push({
            id: `inv-${r.id}`,
            displayName: `${r.invoiceNumber}.pdf`,
            mimeType: 'application/pdf',
            sizeBytes: null,
            createdAt: (r.createdAt ?? r.fallbackAt).toISOString(),
            uploadedBy: null,
            downloadUrl: `/api/v1/finance/invoices/${r.id}/pdf`,
          });
        }
        for (const r of cnRows) {
          finFiles.push({
            id: `cn-${r.id}`,
            displayName: `${r.creditNoteNumber}.pdf`,
            mimeType: 'application/pdf',
            sizeBytes: null,
            createdAt: (r.createdAt ?? r.fallbackAt).toISOString(),
            uploadedBy: null,
            downloadUrl: `/api/v1/finance/credit-notes/${r.id}/pdf`,
          });
        }
      }

      if (projectIds.length > 0 && canAny(principal, ['finance.receipt.read'])) {
        const rcpRows = await this.database
          .select({
            id: receipts.id,
            receiptNumber: receipts.receiptNumber,
            originalName: receipts.evidenceOriginalName,
            mimeType: receipts.evidenceMimeType,
            createdAt: receipts.createdAt,
          })
          .from(receipts)
          .where(
            and(
              eq(receipts.companyId, companyId),
              inArray(receipts.projectId, projectIds),
              isNotNull(receipts.evidenceStorageName),
            ),
          );
        for (const r of rcpRows) {
          finFiles.push({
            id: `rcp-${r.id}`,
            displayName: r.originalName || `${r.receiptNumber}-evidence`,
            mimeType: r.mimeType || 'application/pdf',
            sizeBytes: null,
            createdAt: r.createdAt.toISOString(),
            uploadedBy: null,
            downloadUrl: `/api/v1/finance/receipts/${r.id}/evidence`,
          });
        }
      }

      if (projectIds.length > 0 && canAny(principal, ['finance.vendor_bill.read'])) {
        const vbRows = await this.database
          .select({
            id: vendorBills.id,
            billEntryNumber: vendorBills.billEntryNumber,
            originalName: vendorBills.attachmentOriginalName,
            mimeType: vendorBills.attachmentMimeType,
            createdAt: vendorBills.createdAt,
          })
          .from(vendorBills)
          .where(
            and(
              eq(vendorBills.companyId, companyId),
              inArray(vendorBills.projectId, projectIds),
              isNotNull(vendorBills.attachmentStorageName),
            ),
          );
        for (const r of vbRows) {
          finFiles.push({
            id: `vb-${r.id}`,
            displayName: r.originalName || `${r.billEntryNumber}-bill`,
            mimeType: r.mimeType || 'application/pdf',
            sizeBytes: null,
            createdAt: r.createdAt.toISOString(),
            uploadedBy: null,
            downloadUrl: `/api/v1/finance/vendor-bills/${r.id}/attachment`,
          });
        }
      }

      folders.push({
        subfolder: 'finance',
        label: FOLDER_LABELS.finance,
        count: finFiles.length,
        files: finFiles,
      });
    }

    // 11. AMC
    if (amcContractIds.length > 0 && canAny(principal, ['amc.contract.read', 'amc.visit.read'])) {
      const visitRows = await this.database
        .select({
          id: amcVisits.id,
          visitNumber: amcVisits.visitNumber,
          reportPdfStorageName: amcVisits.reportPdfStorageName,
          photoStorageNamesJson: amcVisits.photoStorageNamesJson,
          verifiedAt: amcVisits.verifiedAt,
          updatedAt: amcVisits.updatedAt,
        })
        .from(amcVisits)
        .where(
          and(
            eq(amcVisits.companyId, companyId),
            inArray(amcVisits.amcContractId, amcContractIds),
          ),
        )
        .orderBy(desc(amcVisits.updatedAt));

      const amcFiles: DocumentTreeEntry[] = [];
      for (const v of visitRows) {
        if (v.reportPdfStorageName) {
          amcFiles.push({
            id: `amc-pdf-${v.id}`,
            displayName: `${v.visitNumber}-service-report.pdf`,
            mimeType: 'application/pdf',
            sizeBytes: null,
            createdAt: (v.verifiedAt ?? v.updatedAt).toISOString(),
            uploadedBy: null,
            downloadUrl: `/api/v1/amc/visits/${v.id}/pdf`,
          });
        }
        const photos = Array.isArray(v.photoStorageNamesJson) ? v.photoStorageNamesJson : [];
        photos.forEach((p, idx) => {
          amcFiles.push({
            id: `amc-photo-${v.id}-${idx}`,
            displayName: p.originalName || `${v.visitNumber}-photo-${idx + 1}`,
            mimeType: p.mimeType || 'image/jpeg',
            sizeBytes: p.sizeBytes ?? null,
            createdAt: (v.verifiedAt ?? v.updatedAt).toISOString(),
            uploadedBy: null,
            downloadUrl: `/api/v1/amc/visits/${v.id}/photos/${idx}`,
          });
        });
      }

      folders.push({
        subfolder: 'amc',
        label: FOLDER_LABELS.amc,
        count: amcFiles.length,
        files: amcFiles,
      });
    }

    return folders;
  }

  async getProjectDocumentsTree(
    principal: AuthenticatedPrincipal,
    projectId: string,
    options?: {
      folder?: ProjectDocumentFolderFilter;
      page?: number;
      pageSize?: number;
    },
  ): Promise<DocumentTreeResponse> {
    if (principal.mustChangePassword) {
      throw new ForbiddenError('Change the temporary password before using this feature.');
    }
    if (!canAny(principal, ['project.read'])) {
      throw new ForbiddenError();
    }

    const projectRepo = createProjectRepository(this.database);
    const found = await projectRepo.find(
      principal.companyId,
      principal.userId,
      projectId,
    );
    if (!found) throw new NotFoundError('Project not found.');

    const [projectRow, oppRow, djRow, amcRows] = await Promise.all([
      this.database
        .select({
          id: projects.id,
          title: projects.title,
          opportunityId: projects.opportunityId,
          customerId: projects.customerId,
        })
        .from(projects)
        .where(and(eq(projects.companyId, principal.companyId), eq(projects.id, projectId)))
        .limit(1)
        .then((r) => r[0]),
      this.database
        .select({ id: opportunities.id, leadId: opportunities.leadId })
        .from(opportunities)
        .where(
          and(
            eq(opportunities.companyId, principal.companyId),
            eq(opportunities.id, found.opportunityId),
          ),
        )
        .limit(1)
        .then((r) => r[0]),
      this.database
        .select({ id: designJobs.id })
        .from(designJobs)
        .where(
          and(
            eq(designJobs.companyId, principal.companyId),
            eq(designJobs.opportunityId, found.opportunityId),
          ),
        )
        .limit(1)
        .then((r) => r[0]),
      this.database
        .select({ id: amcContracts.id })
        .from(amcContracts)
        .where(
          and(
            eq(amcContracts.companyId, principal.companyId),
            eq(amcContracts.sourceProjectId, projectId),
          ),
        ),
    ]);

    if (!projectRow) throw new NotFoundError('Project not found.');

    const folders = await this.collectFolders({
      principal,
      companyId: principal.companyId,
      leadIds: oppRow?.leadId ? [oppRow.leadId] : [],
      opportunityIds: [projectRow.opportunityId],
      designJobIds: djRow?.id ? [djRow.id] : [],
      projectIds: [projectRow.id],
      amcContractIds: amcRows.map((a) => a.id),
      isProjectContext: true,
    });

    const page = Math.max(1, options?.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, options?.pageSize ?? 50));
    const folderFilter = options?.folder ?? null;

    const flattened: DocumentTreeEntry[] = [];
    for (const folder of folders) {
      for (const file of folder.files) {
        if (folderFilter) {
          if (folderFilter === 'materials') {
            if (folder.subfolder !== 'procurement' && folder.subfolder !== 'store_challans') continue;
          } else if (folderFilter === 'quality') {
            if (folder.subfolder !== 'quality_handover' || file.documentScope !== 'quality') continue;
          } else if (folderFilter === 'handover') {
            if (folder.subfolder !== 'quality_handover' || file.documentScope !== 'handover') continue;
          } else if (folder.subfolder !== folderFilter) {
            continue;
          }
        }
        flattened.push({
          ...file,
          subfolder: folder.subfolder,
          folderLabel: folder.label,
        });
      }
    }

    flattened.sort((a, b) => {
      const timeB = Date.parse(b.createdAt);
      const timeA = Date.parse(a.createdAt);
      if (timeB !== timeA) return timeB - timeA;
      return b.id.localeCompare(a.id);
    });

    const totalCount = flattened.length;
    const offset = (page - 1) * pageSize;
    const items = flattened.slice(offset, offset + pageSize);

    return {
      entityType: 'project',
      entityId: projectRow.id,
      entityName: projectRow.title,
      entitySlug: sanitizeEntityFolderSlug(projectRow.title),
      folders,
      activeFolder: folderFilter,
      items,
      totalCount,
      page,
      pageSize,
    };
  }

  async getCustomerDocumentsTree(
    principal: AuthenticatedPrincipal,
    customerId: string,
  ): Promise<DocumentTreeResponse> {
    if (principal.mustChangePassword) {
      throw new ForbiddenError('Change the temporary password before using this feature.');
    }
    if (!canAny(principal, ['crm.customer.read'])) {
      throw new ForbiddenError();
    }

    const crmRepo = createCrmRepository(this.database);
    const access = {
      companyId: principal.companyId,
      userId: principal.userId,
      unrestrictedCustomers:
        isAdministrator(principal) || hasPermission(principal, 'crm.customer.read_all'),
      unrestrictedLeads: isAdministrator(principal),
      unrestrictedOpportunities: isAdministrator(principal),
    };
    const customer = await crmRepo.findCustomer(access, customerId);
    if (!customer) throw new NotFoundError('Customer not found.');

    const [oppRows, projectRows, amcRows] = await Promise.all([
      this.database
        .select({ id: opportunities.id, leadId: opportunities.leadId })
        .from(opportunities)
        .where(
          and(
            eq(opportunities.companyId, principal.companyId),
            eq(opportunities.customerId, customerId),
          ),
        ),
      this.database
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, principal.companyId),
            eq(projects.customerId, customerId),
          ),
        ),
      this.database
        .select({ id: amcContracts.id })
        .from(amcContracts)
        .where(
          and(
            eq(amcContracts.companyId, principal.companyId),
            eq(amcContracts.customerId, customerId),
          ),
        ),
    ]);

    const opportunityIds = oppRows.map((o) => o.id);
    const leadIds = [...new Set(oppRows.map((o) => o.leadId))];
    const djRows =
      opportunityIds.length > 0
        ? await this.database
            .select({ id: designJobs.id })
            .from(designJobs)
            .where(
              and(
                eq(designJobs.companyId, principal.companyId),
                inArray(designJobs.opportunityId, opportunityIds),
              ),
            )
        : [];

    const folders = await this.collectFolders({
      principal,
      companyId: principal.companyId,
      leadIds,
      opportunityIds,
      designJobIds: djRows.map((d) => d.id),
      projectIds: projectRows.map((p) => p.id),
      amcContractIds: amcRows.map((a) => a.id),
      isProjectContext: false,
    });

    return {
      entityType: 'customer',
      entityId: customer.id,
      entityName: customer.displayName,
      entitySlug: sanitizeEntityFolderSlug(customer.displayName),
      folders,
    };
  }
}

export const documentTreeService = new DocumentTreeService();
