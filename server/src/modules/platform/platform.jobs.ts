import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../infrastructure/database/db.js';
import {
  amcVisits,
} from '../../infrastructure/database/schema/amc.js';
import {
  crmImportBatches,
} from '../../infrastructure/database/schema/crm.js';
import {
  boqRevisions,
  designJobs,
  designPackageRevisions,
  quotationRevisions,
  quotations,
} from '../../infrastructure/database/schema/engineering.js';
import {
  dailyProgressReports,
  projectDelays,
  projectExpenses,
  projectVariations,
} from '../../infrastructure/database/schema/execution.js';
import { invoices, vendorBills } from '../../infrastructure/database/schema/finance.js';
import {
  roles,
  userRoleAssignments,
} from '../../infrastructure/database/schema/authorization.js';
import { users } from '../../infrastructure/database/schema/identity.js';
import { masterImportBatches } from '../../infrastructure/database/schema/masters.js';
import { companies } from '../../infrastructure/database/schema/organizations.js';
import {
  approvalEscalationLogs,
  companyCommercialSettings,
} from '../../infrastructure/database/schema/platform.js';
import { purchaseOrders } from '../../infrastructure/database/schema/procurement.js';
import { notifications } from '../../infrastructure/database/schema/shared.js';
import { countBusinessDaysBetween } from './platform.repository.js';

type EscalationCandidate = {
  companyId: string;
  entityType: string;
  entityId: string;
  title: string;
  link: string;
  submittedAt: Date;
  assigneeUserId: string | null;
  submittedByUserId: string | null;
};

async function collectSupervisorUserIds(companyId: string): Promise<string[]> {
  const [settingsRow] = await db
    .select({ defaultSupervisorUserId: companyCommercialSettings.defaultSupervisorUserId })
    .from(companyCommercialSettings)
    .where(eq(companyCommercialSettings.companyId, companyId))
    .limit(1);

  const ids = new Set<string>();
  if (settingsRow?.defaultSupervisorUserId) {
    ids.add(settingsRow.defaultSupervisorUserId);
  }

  const mgmtRows = await db
    .select({ userId: users.id })
    .from(users)
    .innerJoin(userRoleAssignments, eq(userRoleAssignments.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
    .where(
      and(
        eq(users.companyId, companyId),
        eq(users.status, 'active'),
        inArray(roles.code, ['management', 'system_admin']),
      ),
    );
  for (const r of mgmtRows) ids.add(r.userId);
  return [...ids];
}

export async function processApprovalEscalations(now = new Date()): Promise<{
  remindersSent: number;
  escalationsSent: number;
}> {
  let remindersSent = 0;
  let escalationsSent = 0;

  const companyRows = await db.select({ id: companies.id }).from(companies);

  for (const company of companyRows) {
    const companyId = company.id;
    const candidates: EscalationCandidate[] = [];

    const [designRows, boqDhRows, boqPrRows, boqAdminRows, quoteRows, poRows, dprRows, delayRows, varRows, expRows, invRows, billRows, visitRows] =
      await Promise.all([
        db
          .select({
            id: designPackageRevisions.id,
            designJobId: designPackageRevisions.designJobId,
            title: designPackageRevisions.title,
            submittedAt: designPackageRevisions.submittedAt,
            createdAt: designPackageRevisions.createdAt,
            submittedByUserId: designPackageRevisions.submittedByUserId,
            assigneeUserId: designJobs.designHeadUserId,
          })
          .from(designPackageRevisions)
          .innerJoin(designJobs, eq(designJobs.id, designPackageRevisions.designJobId))
          .where(
            and(
              eq(designPackageRevisions.companyId, companyId),
              eq(designPackageRevisions.status, 'submitted'),
            ),
          ),
        db
          .select({
            id: boqRevisions.id,
            designJobId: boqRevisions.designJobId,
            title: boqRevisions.title,
            submittedAt: boqRevisions.submittedAt,
            createdAt: boqRevisions.createdAt,
            submittedByUserId: boqRevisions.submittedByUserId,
            assigneeUserId: designJobs.designHeadUserId,
          })
          .from(boqRevisions)
          .innerJoin(designJobs, eq(designJobs.id, boqRevisions.designJobId))
          .where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.status, 'design_head_review'))),
        db
          .select({
            id: boqRevisions.id,
            designJobId: boqRevisions.designJobId,
            title: boqRevisions.title,
            submittedAt: boqRevisions.submittedAt,
            createdAt: boqRevisions.createdAt,
            submittedByUserId: boqRevisions.submittedByUserId,
            assigneeUserId: boqRevisions.purchaseHeadUserId,
          })
          .from(boqRevisions)
          .where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.status, 'purchase_review'))),
        db
          .select({
            id: boqRevisions.id,
            designJobId: boqRevisions.designJobId,
            title: boqRevisions.title,
            submittedAt: boqRevisions.submittedAt,
            createdAt: boqRevisions.createdAt,
            submittedByUserId: boqRevisions.submittedByUserId,
            assigneeUserId: boqRevisions.adminApproverUserId,
          })
          .from(boqRevisions)
          .where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.status, 'admin_review'))),
        db
          .select({
            id: quotationRevisions.id,
            designJobId: quotations.designJobId,
            quotationNumber: quotations.quotationNumber,
            title: quotationRevisions.title,
            submittedAt: quotationRevisions.submittedAt,
            createdAt: quotationRevisions.createdAt,
            submittedByUserId: quotationRevisions.submittedByUserId,
          })
          .from(quotationRevisions)
          .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
          .where(and(eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.status, 'submitted'))),
        db
          .select({
            id: purchaseOrders.id,
            poNumber: purchaseOrders.poNumber,
            title: purchaseOrders.title,
            updatedAt: purchaseOrders.updatedAt,
            createdByUserId: purchaseOrders.createdByUserId,
          })
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.status, 'pending_approval'))),
        db
          .select({
            id: dailyProgressReports.id,
            projectId: dailyProgressReports.projectId,
            reportNumber: dailyProgressReports.reportNumber,
            submittedAt: dailyProgressReports.submittedAt,
            createdAt: dailyProgressReports.createdAt,
            siteEngineerUserId: dailyProgressReports.siteEngineerUserId,
          })
          .from(dailyProgressReports)
          .where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.status, 'submitted'))),
        db
          .select({
            id: projectDelays.id,
            projectId: projectDelays.projectId,
            delayNumber: projectDelays.delayNumber,
            createdAt: projectDelays.createdAt,
            reportedByUserId: projectDelays.reportedByUserId,
          })
          .from(projectDelays)
          .where(and(eq(projectDelays.companyId, companyId), inArray(projectDelays.status, ['reported', 'under_review']))),
        db
          .select({
            id: projectVariations.id,
            projectId: projectVariations.projectId,
            variationNumber: projectVariations.variationNumber,
            title: projectVariations.title,
            createdAt: projectVariations.createdAt,
            initiatorUserId: projectVariations.initiatorUserId,
          })
          .from(projectVariations)
          .where(
            and(
              eq(projectVariations.companyId, companyId),
              inArray(projectVariations.status, ['under_review', 'approved_internal', 'submitted_to_customer']),
            ),
          ),
        db
          .select({
            id: projectExpenses.id,
            projectId: projectExpenses.projectId,
            expenseNumber: projectExpenses.expenseNumber,
            createdAt: projectExpenses.createdAt,
            submittedByUserId: projectExpenses.submittedByUserId,
          })
          .from(projectExpenses)
          .where(and(eq(projectExpenses.companyId, companyId), eq(projectExpenses.status, 'submitted'))),
        db
          .select({
            id: invoices.id,
            invoiceNumber: invoices.invoiceNumber,
            updatedAt: invoices.updatedAt,
            createdByUserId: invoices.createdByUserId,
          })
          .from(invoices)
          .where(and(eq(invoices.companyId, companyId), eq(invoices.status, 'pending_approval'))),
        db
          .select({
            id: vendorBills.id,
            billEntryNumber: vendorBills.billEntryNumber,
            updatedAt: vendorBills.updatedAt,
            createdByUserId: vendorBills.createdByUserId,
          })
          .from(vendorBills)
          .where(and(eq(vendorBills.companyId, companyId), eq(vendorBills.status, 'pending_approval'))),
        db
          .select({
            id: amcVisits.id,
            amcContractId: amcVisits.amcContractId,
            visitNumber: amcVisits.visitNumber,
            completedAt: amcVisits.completedAt,
            updatedAt: amcVisits.updatedAt,
            completedByUserId: amcVisits.completedByUserId,
          })
          .from(amcVisits)
          .where(and(eq(amcVisits.companyId, companyId), eq(amcVisits.status, 'completed'))),
      ]);

    for (const r of designRows) {
      candidates.push({
        companyId,
        entityType: 'design_package',
        entityId: r.id,
        title: `Design review pending: ${r.title}`,
        link: `/engineering/design-jobs/${r.designJobId}`,
        submittedAt: r.submittedAt ?? r.createdAt,
        assigneeUserId: r.assigneeUserId,
        submittedByUserId: r.submittedByUserId,
      });
    }
    for (const r of boqDhRows) {
      candidates.push({
        companyId,
        entityType: 'boq_design_head_review',
        entityId: r.id,
        title: `BOQ Design Head review pending: ${r.title}`,
        link: `/engineering/design-jobs/${r.designJobId}/boq`,
        submittedAt: r.submittedAt ?? r.createdAt,
        assigneeUserId: r.assigneeUserId,
        submittedByUserId: r.submittedByUserId,
      });
    }
    for (const r of boqPrRows) {
      candidates.push({
        companyId,
        entityType: 'boq_purchase_review',
        entityId: r.id,
        title: `BOQ Purchase review pending: ${r.title}`,
        link: `/engineering/design-jobs/${r.designJobId}/boq`,
        submittedAt: r.submittedAt ?? r.createdAt,
        assigneeUserId: r.assigneeUserId,
        submittedByUserId: r.submittedByUserId,
      });
    }
    for (const r of boqAdminRows) {
      candidates.push({
        companyId,
        entityType: 'boq_admin_review',
        entityId: r.id,
        title: `BOQ Admin final review pending: ${r.title}`,
        link: `/engineering/design-jobs/${r.designJobId}/boq`,
        submittedAt: r.submittedAt ?? r.createdAt,
        assigneeUserId: r.assigneeUserId,
        submittedByUserId: r.submittedByUserId,
      });
    }
    for (const r of quoteRows) {
      candidates.push({
        companyId,
        entityType: 'quotation_revision',
        entityId: r.id,
        title: `Quotation approval pending: ${r.quotationNumber}`,
        link: `/engineering/design-jobs/${r.designJobId}/quotations`,
        submittedAt: r.submittedAt ?? r.createdAt,
        assigneeUserId: null,
        submittedByUserId: r.submittedByUserId,
      });
    }
    for (const r of poRows) {
      candidates.push({
        companyId,
        entityType: 'purchase_order',
        entityId: r.id,
        title: `PO approval pending: ${r.poNumber} (${r.title})`,
        link: `/procurement/purchase-orders/${r.id}`,
        submittedAt: r.updatedAt,
        assigneeUserId: null,
        submittedByUserId: r.createdByUserId,
      });
    }
    for (const r of dprRows) {
      candidates.push({
        companyId,
        entityType: 'daily_progress_report',
        entityId: r.id,
        title: `DPR review pending: ${r.reportNumber}`,
        link: `/projects/${r.projectId}?tab=dpr`,
        submittedAt: r.submittedAt ?? r.createdAt,
        assigneeUserId: null,
        submittedByUserId: r.siteEngineerUserId,
      });
    }
    for (const r of delayRows) {
      candidates.push({
        companyId,
        entityType: 'project_delay',
        entityId: r.id,
        title: `Delay review pending: ${r.delayNumber}`,
        link: `/projects/${r.projectId}?tab=delays`,
        submittedAt: r.createdAt,
        assigneeUserId: null,
        submittedByUserId: r.reportedByUserId,
      });
    }
    for (const r of varRows) {
      candidates.push({
        companyId,
        entityType: 'project_variation',
        entityId: r.id,
        title: `Variation pending: ${r.variationNumber} (${r.title})`,
        link: `/projects/${r.projectId}?tab=variations`,
        submittedAt: r.createdAt,
        assigneeUserId: null,
        submittedByUserId: r.initiatorUserId,
      });
    }
    for (const r of expRows) {
      candidates.push({
        companyId,
        entityType: 'project_expense',
        entityId: r.id,
        title: `Petty expense approval pending: ${r.expenseNumber}`,
        link: `/projects/${r.projectId}?tab=expenses`,
        submittedAt: r.createdAt,
        assigneeUserId: null,
        submittedByUserId: r.submittedByUserId,
      });
    }
    for (const r of invRows) {
      candidates.push({
        companyId,
        entityType: 'customer_invoice',
        entityId: r.id,
        title: `Invoice approval pending: ${r.invoiceNumber}`,
        link: `/finance/invoices?search=${encodeURIComponent(r.invoiceNumber)}`,
        submittedAt: r.updatedAt,
        assigneeUserId: null,
        submittedByUserId: r.createdByUserId,
      });
    }
    for (const r of billRows) {
      candidates.push({
        companyId,
        entityType: 'vendor_bill',
        entityId: r.id,
        title: `Vendor bill approval pending: ${r.billEntryNumber}`,
        link: `/finance/vendor-bills?search=${encodeURIComponent(r.billEntryNumber)}`,
        submittedAt: r.updatedAt,
        assigneeUserId: null,
        submittedByUserId: r.createdByUserId,
      });
    }
    for (const r of visitRows) {
      candidates.push({
        companyId,
        entityType: 'amc_visit',
        entityId: r.id,
        title: `AMC PM visit verification pending: ${r.visitNumber}`,
        link: `/amc/contracts/${r.amcContractId}`,
        submittedAt: r.completedAt ?? r.updatedAt,
        assigneeUserId: null,
        submittedByUserId: r.completedByUserId,
      });
    }

    if (candidates.length === 0) continue;

    const existingLogs = await db
      .select()
      .from(approvalEscalationLogs)
      .where(eq(approvalEscalationLogs.companyId, companyId));
    const logMap = new Map(existingLogs.map((l) => [`${l.entityType}:${l.entityId}`, l]));
    const supervisors = await collectSupervisorUserIds(companyId);

    for (const c of candidates) {
      const age = countBusinessDaysBetween(c.submittedAt, now);
      if (age < 1) continue;

      const existing = logMap.get(`${c.entityType}:${c.entityId}`);
      if (!existing?.reminderSentAt) {
        const recipients = c.assigneeUserId
          ? [c.assigneeUserId]
          : supervisors.filter((uid) => uid !== c.submittedByUserId);
        for (const recipientUserId of recipients) {
          await db
            .insert(notifications)
            .values({
              companyId,
              recipientUserId,
              type: 'platform.approval_reminder',
              severity: 'info',
              title: c.title.slice(0, 160),
              message: `Pending approval for ${age} business day(s). Review in Approvals Inbox.`,
              link: c.link,
              targetType: c.entityType,
              targetId: c.entityId,
              dedupKey: `approval-reminder:${c.entityType}:${c.entityId}`,
            })
            .onConflictDoNothing();
        }
        await db
          .insert(approvalEscalationLogs)
          .values({
            companyId,
            entityType: c.entityType,
            entityId: c.entityId,
            pendingApproverUserId: c.assigneeUserId,
            reminderSentAt: now,
          })
          .onConflictDoUpdate({
            target: [
              approvalEscalationLogs.companyId,
              approvalEscalationLogs.entityType,
              approvalEscalationLogs.entityId,
            ],
            set: { reminderSentAt: now, updatedAt: now },
          });
        remindersSent++;
      }

      if (age >= 2 && !existing?.escalatedAt && supervisors.length > 0) {
        const primarySupervisor = supervisors[0] ?? null;
        for (const supervisorUserId of supervisors) {
          await db
            .insert(notifications)
            .values({
              companyId,
              recipientUserId: supervisorUserId,
              type: 'platform.approval_escalation',
              severity: 'warning',
              title: `Escalated (${age}d): ${c.title}`.slice(0, 160),
              message: `Approval has been pending for ${age} business days without decision.`,
              link: c.link,
              targetType: c.entityType,
              targetId: c.entityId,
              dedupKey: `approval-escalation:${c.entityType}:${c.entityId}`,
            })
            .onConflictDoNothing();
        }
        await db
          .insert(approvalEscalationLogs)
          .values({
            companyId,
            entityType: c.entityType,
            entityId: c.entityId,
            pendingApproverUserId: c.assigneeUserId,
            reminderSentAt: existing?.reminderSentAt ?? now,
            escalatedAt: now,
            escalatedToUserId: primarySupervisor,
          })
          .onConflictDoUpdate({
            target: [
              approvalEscalationLogs.companyId,
              approvalEscalationLogs.entityType,
              approvalEscalationLogs.entityId,
            ],
            set: {
              escalatedAt: now,
              escalatedToUserId: primarySupervisor,
              updatedAt: now,
            },
          });
        escalationsSent++;
      }
    }
  }

  return { remindersSent, escalationsSent };
}

export async function cleanupAbandonedStagingFiles(maxAgeDays = 7): Promise<{
  cancelledBatches: number;
  deletedFiles: number;
}> {
  const cutoff = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000);
  let cancelledBatches = 0;

  const [crmExpired, masterExpired] = await Promise.all([
    db
      .update(crmImportBatches)
      .set({ status: 'cancelled' })
      .where(and(eq(crmImportBatches.status, 'staged'), lt(crmImportBatches.createdAt, cutoff)))
      .returning({ id: crmImportBatches.id }),
    db
      .update(masterImportBatches)
      .set({ status: 'cancelled' })
      .where(and(eq(masterImportBatches.status, 'staged'), lt(masterImportBatches.createdAt, cutoff)))
      .returning({ id: masterImportBatches.id }),
  ]);
  cancelledBatches = crmExpired.length + masterExpired.length;

  const refQuery = await db.execute<{ ref: string | null }>(sql`
    select logo_storage_name as ref from company_commercial_settings where logo_storage_name is not null
    union all select storage_name as ref from lead_attachments
    union all select storage_name as ref from opportunity_attachments
    union all select storage_name as ref from design_revision_files
    union all select storage_name as ref from survey_revision_files
    union all select storage_name as ref from quotation_issue_documents
    union all select storage_name as ref from vendor_documents
    union all select issued_pdf_storage_id as ref from purchase_order_revisions where issued_pdf_storage_id is not null
    union all select pdf_storage_name as ref from supplier_returns where pdf_storage_name is not null
    union all select pdf_storage_name as ref from delivery_challans where pdf_storage_name is not null
    union all select pod_photo_storage_name as ref from delivery_challans where pod_photo_storage_name is not null
    union all select pdf_storage_name as ref from invoices where pdf_storage_name is not null
    union all select pdf_storage_name as ref from credit_notes where pdf_storage_name is not null
    union all select evidence_storage_name as ref from receipts where evidence_storage_name is not null
    union all select attachment_storage_name as ref from vendor_bills where attachment_storage_name is not null
    union all select file_storage_name as ref from accounting_export_runs
    union all select report_pdf_storage_name as ref from amc_visits where report_pdf_storage_name is not null
    union all select storage_name as ref from crm_import_batches where status in ('committing', 'completed')
    union all select storage_name as ref from master_import_batches where status in ('committing', 'completed')
    union all select elem->>'storageName' as ref from amc_visits, jsonb_array_elements(photo_storage_names_json) as elem where elem->>'storageName' is not null
    union all select receipt_file_url as ref from project_expenses where receipt_file_url is not null
    union all select photo_url as ref from project_punch_items where photo_url is not null
    union all select rectification_photo_url as ref from project_punch_items where rectification_photo_url is not null
    union all select clearance_certificate_file_url as ref from project_handover_records where clearance_certificate_file_url is not null
    union all select noc_file_url as ref from project_handover_records where noc_file_url is not null
    union all select completion_document_file_url as ref from project_handover_records where completion_document_file_url is not null
    union all select certificate_url as ref from quality_test_reports where certificate_url is not null
  `);

  const activeNames = new Set<string>();
  for (const row of refQuery.rows) {
    if (!row.ref) continue;
    activeNames.add(row.ref);
    activeNames.add(path.basename(row.ref));
  }

  const uploadRoot = path.resolve(env.UPLOAD_ROOT);
  let deletedFiles = 0;
  try {
    const entries = await readdir(uploadRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (activeNames.has(entry.name)) continue;
      const fullPath = path.join(uploadRoot, entry.name);
      const info = await stat(fullPath);
      if (info.mtimeMs < cutoff.getTime()) {
        await rm(fullPath, { force: true });
        deletedFiles++;
      }
    }
  } catch {
    // Upload root may not exist yet in fresh environments
  }

  return { cancelledBatches, deletedFiles };
}
