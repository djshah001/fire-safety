import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { db } from '../../infrastructure/database/db.js';
import { amcContracts } from '../../infrastructure/database/schema/amc.js';
import {
  crmActivities,
  customerAddresses,
  customerContacts,
  customerMembers,
  customers,
  leadMembers,
  leadPurposes,
  leadServiceCategories,
  leads,
  marketSectors,
  opportunities,
  opportunityMembers,
  serviceCategories,
  sites,
} from '../../infrastructure/database/schema/crm.js';
import { designJobs } from '../../infrastructure/database/schema/engineering.js';
import { creditNotes, invoices, receipts } from '../../infrastructure/database/schema/finance.js';
import { projects } from '../../infrastructure/database/schema/projects.js';
import { outboxJobs } from '../../infrastructure/database/schema/shared.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { hasCompanyPermission, hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createCrmRepository, type CrmAccess } from './crm.repository.js';

function crmAccess(principal: AuthenticatedPrincipal): CrmAccess {
  const isAdmin = hasCompanyPermission(principal, 'system.access.all');
  return {
    companyId: principal.companyId,
    userId: principal.userId,
    unrestrictedCustomers: isAdmin || hasCompanyPermission(principal, 'crm.customer.read'),
    unrestrictedLeads: isAdmin || hasCompanyPermission(principal, 'crm.lead.read'),
    unrestrictedOpportunities: isAdmin || hasCompanyPermission(principal, 'crm.opportunity.read'),
  };
}

export class CrmLifecycleService {
  async previewCustomerMerge(
    principal: AuthenticatedPrincipal,
    sourceCustomerId: string,
    targetCustomerId: string,
  ) {
    if (sourceCustomerId === targetCustomerId) {
      throw new AppError('VALIDATION_ERROR', 'Source and target customers must be different.', 422);
    }

    const [source, target] = await Promise.all([
      db
        .select()
        .from(customers)
        .where(and(eq(customers.companyId, principal.companyId), eq(customers.id, sourceCustomerId)))
        .limit(1)
        .then((r) => r[0]),
      db
        .select()
        .from(customers)
        .where(and(eq(customers.companyId, principal.companyId), eq(customers.id, targetCustomerId)))
        .limit(1)
        .then((r) => r[0]),
    ]);

    if (!source || !target) {
      throw new NotFoundError('One or both customer records were not found.');
    }
    if (source.mergedIntoCustomerId) {
      throw new ConflictError('Source customer has already been merged into another record.');
    }
    if (target.mergedIntoCustomerId || target.status !== 'active') {
      throw new ConflictError('Target surviving customer must be active and unmerged.');
    }

    const [
      leadsCnt,
      oppsCnt,
      contactsCnt,
      addressesCnt,
      sitesCnt,
      projectsCnt,
      invoicesCnt,
      receiptsCnt,
      creditNotesCnt,
      amcCnt,
    ] = await Promise.all([
      db.select({ v: count() }).from(leads).where(and(eq(leads.companyId, principal.companyId), eq(leads.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(opportunities).where(and(eq(opportunities.companyId, principal.companyId), eq(opportunities.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(customerContacts).where(and(eq(customerContacts.companyId, principal.companyId), eq(customerContacts.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(customerAddresses).where(and(eq(customerAddresses.companyId, principal.companyId), eq(customerAddresses.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(sites).where(and(eq(sites.companyId, principal.companyId), eq(sites.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(projects).where(and(eq(projects.companyId, principal.companyId), eq(projects.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(invoices).where(and(eq(invoices.companyId, principal.companyId), eq(invoices.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(receipts).where(and(eq(receipts.companyId, principal.companyId), eq(receipts.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(creditNotes).where(and(eq(creditNotes.companyId, principal.companyId), eq(creditNotes.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
      db.select({ v: count() }).from(amcContracts).where(and(eq(amcContracts.companyId, principal.companyId), eq(amcContracts.customerId, sourceCustomerId))).then((r) => Number(r[0]?.v ?? 0)),
    ]);

    return {
      source: {
        id: source.id,
        displayName: source.displayName,
        legalName: source.legalName,
        gstin: source.gstin,
        status: source.status,
        rowVersion: source.rowVersion,
      },
      target: {
        id: target.id,
        displayName: target.displayName,
        legalName: target.legalName,
        gstin: target.gstin,
        status: target.status,
        rowVersion: target.rowVersion,
      },
      countsToTransfer: {
        leads: leadsCnt,
        opportunities: oppsCnt,
        contacts: contactsCnt,
        addresses: addressesCnt,
        sites: sitesCnt,
        projects: projectsCnt,
        invoices: invoicesCnt,
        receipts: receiptsCnt,
        creditNotes: creditNotesCnt,
        amcContracts: amcCnt,
      },
    };
  }

  async mergeCustomers(
    principal: AuthenticatedPrincipal,
    input: {
      sourceCustomerId: string;
      targetCustomerId: string;
      expectedTargetVersion: number;
      reason: string;
    },
    requestId: string,
  ) {
    if (input.sourceCustomerId === input.targetCustomerId) {
      throw new AppError('VALIDATION_ERROR', 'Source and target customers must be different.', 422);
    }

    return db.transaction(async (tx) => {
      const now = new Date();
      const [source] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.companyId, principal.companyId),
            eq(customers.id, input.sourceCustomerId),
          ),
        )
        .for('update')
        .limit(1);
      const [target] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.companyId, principal.companyId),
            eq(customers.id, input.targetCustomerId),
          ),
        )
        .for('update')
        .limit(1);

      if (!source || !target) {
        throw new NotFoundError('One or both customer records were not found.');
      }
      if (source.mergedIntoCustomerId) {
        throw new ConflictError('Source customer has already been merged into another record.');
      }
      if (target.mergedIntoCustomerId || target.status !== 'active') {
        throw new ConflictError('Target surviving customer must be active and unmerged.');
      }
      if (target.rowVersion !== input.expectedTargetVersion) {
        throw new ConflictError('Target customer record changed concurrently. Refresh and retry merge.');
      }

      // 1. Check whether target already has an active primary contact to satisfy unique index
      const [targetPrimary] = await tx
        .select({ id: customerContacts.id })
        .from(customerContacts)
        .where(
          and(
            eq(customerContacts.customerId, target.id),
            eq(customerContacts.isPrimary, true),
            eq(customerContacts.status, 'active'),
          ),
        )
        .limit(1);

      if (targetPrimary) {
        await tx
          .update(customerContacts)
          .set({ isPrimary: false, updatedAt: now })
          .where(
            and(
              eq(customerContacts.companyId, principal.companyId),
              eq(customerContacts.customerId, source.id),
              eq(customerContacts.isPrimary, true),
            ),
          );
      }

      // 2. Deduplicate customerMembers PK before re-linking
      const existingTargetMemberUsers = await tx
        .select({ userId: customerMembers.userId })
        .from(customerMembers)
        .where(
          and(
            eq(customerMembers.companyId, principal.companyId),
            eq(customerMembers.customerId, target.id),
          ),
        );
      if (existingTargetMemberUsers.length > 0) {
        await tx
          .delete(customerMembers)
          .where(
            and(
              eq(customerMembers.companyId, principal.companyId),
              eq(customerMembers.customerId, source.id),
              inArray(
                customerMembers.userId,
                existingTargetMemberUsers.map((m) => m.userId),
              ),
            ),
          );
      }

      // 3. Re-link child & commercial records cleanly
      await tx
        .update(customerMembers)
        .set({ customerId: target.id })
        .where(and(eq(customerMembers.companyId, principal.companyId), eq(customerMembers.customerId, source.id)));

      const movedContacts = await tx
        .update(customerContacts)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(customerContacts.companyId, principal.companyId), eq(customerContacts.customerId, source.id)))
        .returning({ id: customerContacts.id });

      const movedAddresses = await tx
        .update(customerAddresses)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(customerAddresses.companyId, principal.companyId), eq(customerAddresses.customerId, source.id)))
        .returning({ id: customerAddresses.id });

      const movedSites = await tx
        .update(sites)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(sites.companyId, principal.companyId), eq(sites.customerId, source.id)))
        .returning({ id: sites.id });

      const movedLeads = await tx
        .update(leads)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(leads.companyId, principal.companyId), eq(leads.customerId, source.id)))
        .returning({ id: leads.id });

      const movedOpps = await tx
        .update(opportunities)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(opportunities.companyId, principal.companyId), eq(opportunities.customerId, source.id)))
        .returning({ id: opportunities.id });

      const movedProjects = await tx
        .update(projects)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(projects.companyId, principal.companyId), eq(projects.customerId, source.id)))
        .returning({ id: projects.id });

      const movedInvoices = await tx
        .update(invoices)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(invoices.companyId, principal.companyId), eq(invoices.customerId, source.id)))
        .returning({ id: invoices.id });

      const movedReceipts = await tx
        .update(receipts)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(receipts.companyId, principal.companyId), eq(receipts.customerId, source.id)))
        .returning({ id: receipts.id });

      const movedCreditNotes = await tx
        .update(creditNotes)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(creditNotes.companyId, principal.companyId), eq(creditNotes.customerId, source.id)))
        .returning({ id: creditNotes.id });

      const movedAmc = await tx
        .update(amcContracts)
        .set({ customerId: target.id, updatedAt: now })
        .where(and(eq(amcContracts.companyId, principal.companyId), eq(amcContracts.customerId, source.id)))
        .returning({ id: amcContracts.id });

      // 4. Fill missing tax fields on target from source when safe, bump target version
      const [updatedTarget] = await tx
        .update(customers)
        .set({
          gstin: target.gstin ?? source.gstin,
          pan: target.pan ?? source.pan,
          legalName: target.legalName ?? source.legalName,
          rowVersion: sql`${customers.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(and(eq(customers.companyId, principal.companyId), eq(customers.id, target.id)))
        .returning();

      // 5. Mark source inactive & linked via merged_into_customer_id (never hard-delete)
      await tx
        .update(customers)
        .set({
          status: 'inactive',
          mergedIntoCustomerId: target.id,
          mergedAt: now,
          gstin: null, // Free unique partial GSTIN index if copied to surviving customer
          rowVersion: sql`${customers.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(and(eq(customers.companyId, principal.companyId), eq(customers.id, source.id)));

      const transferCounts = {
        leads: movedLeads.length,
        opportunities: movedOpps.length,
        contacts: movedContacts.length,
        addresses: movedAddresses.length,
        sites: movedSites.length,
        projects: movedProjects.length,
        invoices: movedInvoices.length,
        receipts: movedReceipts.length,
        creditNotes: movedCreditNotes.length,
        amcContracts: movedAmc.length,
      };

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.customer.merged',
        targetType: 'customer',
        targetId: target.id,
        requestId,
        metadata: {
          sourceCustomerId: source.id,
          sourceDisplayName: source.displayName,
          targetCustomerId: target.id,
          targetDisplayName: target.displayName,
          reason: input.reason,
          transferCounts,
        },
      });

      return { target: updatedTarget!, transferCounts };
    });
  }

  async reopenLead(
    principal: AuthenticatedPrincipal,
    leadId: string,
    input: { expectedVersion: number; reason: string },
    requestId: string,
  ) {
    const access = crmAccess(principal);
    return db.transaction(async (tx) => {
      const repo = createCrmRepository(tx);
      const current = await repo.findLead(access, leadId);
      if (!current) throw new NotFoundError('Lead not found.');
      if (!['lost', 'on_hold'].includes(current.stage)) {
        throw new ConflictError('Only Lost or On Hold leads can be reopened.');
      }
      if (current.rowVersion !== input.expectedVersion) {
        throw new ConflictError('This lead was updated by another user. Refresh and try again.');
      }

      const opp = await repo.findOpportunityByLead(principal.companyId, leadId);
      const [dj] = await tx
        .select()
        .from(designJobs)
        .where(and(eq(designJobs.companyId, principal.companyId), eq(designJobs.leadId, leadId)))
        .limit(1);

      const fallbackStage =
        current.previousStage && !['lost', 'on_hold', 'won'].includes(current.previousStage)
          ? current.previousStage
          : opp
            ? dj
              ? 'design_authorized'
              : 'qualified'
            : 'contacted';

      const now = new Date();
      // Must explicitly null lostReason to satisfy leads_lost_reason_consistent check constraint
      const [updatedLead] = await tx
        .update(leads)
        .set({
          stage: fallbackStage,
          previousStage: null,
          lostReason: null,
          updatedByUserId: principal.userId,
          rowVersion: sql`${leads.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(leads.companyId, principal.companyId),
            eq(leads.id, leadId),
            eq(leads.rowVersion, input.expectedVersion),
          ),
        )
        .returning();

      if (!updatedLead) {
        throw new ConflictError('This lead changed concurrently. Refresh and try again.');
      }

      if (opp && ['lost', 'on_hold'].includes(opp.commercialState)) {
        await tx
          .update(opportunities)
          .set({
            commercialState:
              opp.previousCommercialState &&
              !['lost', 'on_hold'].includes(opp.previousCommercialState)
                ? opp.previousCommercialState
                : 'unawarded',
            previousCommercialState: null,
            rowVersion: sql`${opportunities.rowVersion} + 1`,
            updatedAt: now,
          })
          .where(and(eq(opportunities.companyId, principal.companyId), eq(opportunities.id, opp.id)));
      }

      if (dj && ['paused', 'cancelled'].includes(dj.status)) {
        const restoredStatus =
          dj.previousStatus && !['paused', 'cancelled', 'abandoned'].includes(dj.previousStatus)
            ? dj.previousStatus
            : dj.designerUserId
              ? 'draft'
              : 'authorized';
        await tx
          .update(designJobs)
          .set({
            status: restoredStatus,
            previousStatus: null,
            closedReason: null,
            closedAt: null,
            updatedByUserId: principal.userId,
            rowVersion: sql`${designJobs.rowVersion} + 1`,
            updatedAt: now,
          })
          .where(and(eq(designJobs.companyId, principal.companyId), eq(designJobs.id, dj.id)));

        if (!dj.designerCompletedAt && dj.designDueAt) {
          await tx
            .insert(outboxJobs)
            .values({
              companyId: principal.companyId,
              type: 'engineering.design_deadline',
              payload: { jobId: dj.id, dueAt: dj.designDueAt.toISOString() },
              dedupKey: `design-deadline:${dj.id}:${Math.floor(dj.designDueAt.getTime() / 1_000)}`,
              dueAt: dj.designDueAt,
            })
            .onConflictDoNothing();
        }
      }

      await tx.insert(crmActivities).values({
        companyId: principal.companyId,
        leadId,
        type: 'note',
        summary: `Lead reopened from ${current.stage} to ${fallbackStage}: ${input.reason}`,
        occurredAt: now,
        createdByUserId: principal.userId,
      });

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.lead.reopened',
        targetType: 'lead',
        targetId: leadId,
        requestId,
        metadata: {
          fromStage: current.stage,
          toStage: fallbackStage,
          reason: input.reason,
        },
      });

      return updatedLead;
    });
  }

  async createCustomerOpportunity(
    principal: AuthenticatedPrincipal,
    customerId: string,
    input: {
      title: string;
      siteId?: string;
      primaryContactId?: string;
      serviceCategoryId?: string;
      serviceCategoryIds?: string[];
      purposeId?: string;
      sectorId?: string;
      ownerUserId?: string;
      notes?: string;
      authorizeDesign: boolean;
      designHeadUserId?: string;
      surveyRequested: boolean;
      authorizationNotes?: string;
    },
    requestId: string,
  ) {
    if (input.authorizeDesign && !hasPermission(principal, 'crm.lead.authorize_design')) {
      throw new ForbiddenError('You do not have permission to authorize free design.');
    }
    if (input.authorizeDesign && !input.designHeadUserId) {
      throw new AppError('VALIDATION_ERROR', 'Select a Design Head to authorize design.', 422);
    }

    return db.transaction(async (tx) => {
      const repo = createCrmRepository(tx);
      const [customer] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.companyId, principal.companyId), eq(customers.id, customerId)))
        .limit(1);

      if (!customer) throw new NotFoundError('Customer not found.');
      if (customer.status !== 'active' || customer.mergedIntoCustomerId) {
        throw new ConflictError('Cannot create an opportunity for an inactive or merged customer.');
      }

      // Resolve primary contact
      const [contact] = input.primaryContactId
        ? await tx
            .select()
            .from(customerContacts)
            .where(
              and(
                eq(customerContacts.companyId, principal.companyId),
                eq(customerContacts.customerId, customer.id),
                eq(customerContacts.id, input.primaryContactId),
                eq(customerContacts.status, 'active'),
              ),
            )
            .limit(1)
        : await tx
            .select()
            .from(customerContacts)
            .where(
              and(
                eq(customerContacts.companyId, principal.companyId),
                eq(customerContacts.customerId, customer.id),
                eq(customerContacts.status, 'active'),
              ),
            )
            .orderBy(sql`${customerContacts.isPrimary} desc`, customerContacts.createdAt)
            .limit(1);

      if (!contact) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Add at least one active customer contact before creating a new opportunity.',
          422,
        );
      }

      // Resolve site (if passed, validate; else pick first active site if any)
      let resolvedSiteId: string | null = null;
      if (input.siteId) {
        const [site] = await tx
          .select({ id: sites.id })
          .from(sites)
          .where(
            and(
              eq(sites.companyId, principal.companyId),
              eq(sites.customerId, customer.id),
              eq(sites.id, input.siteId),
              eq(sites.status, 'active'),
            ),
          )
          .limit(1);
        if (!site) throw new NotFoundError('Selected site was not found for this customer.');
        resolvedSiteId = site.id;
      } else {
        const [firstSite] = await tx
          .select({ id: sites.id })
          .from(sites)
          .where(
            and(
              eq(sites.companyId, principal.companyId),
              eq(sites.customerId, customer.id),
              eq(sites.status, 'active'),
            ),
          )
          .limit(1);
        resolvedSiteId = firstSite?.id ?? null;
      }

      // Resolve master lookups (passed or first active default)
      const requestedServiceIds =
        input.serviceCategoryIds && input.serviceCategoryIds.length > 0
          ? input.serviceCategoryIds
          : input.serviceCategoryId
            ? [input.serviceCategoryId]
            : undefined;
      const [catRows, purposeRow, sectorRow] = await Promise.all([
        requestedServiceIds
          ? tx.select().from(serviceCategories).where(and(eq(serviceCategories.companyId, principal.companyId), inArray(serviceCategories.id, requestedServiceIds)))
          : tx.select().from(serviceCategories).where(and(eq(serviceCategories.companyId, principal.companyId), eq(serviceCategories.status, 'active'))).limit(1),
        input.purposeId
          ? tx.select().from(leadPurposes).where(and(eq(leadPurposes.companyId, principal.companyId), eq(leadPurposes.id, input.purposeId))).limit(1).then((r) => r[0])
          : tx.select().from(leadPurposes).where(and(eq(leadPurposes.companyId, principal.companyId), eq(leadPurposes.status, 'active'))).limit(1).then((r) => r[0]),
        input.sectorId
          ? tx.select().from(marketSectors).where(and(eq(marketSectors.companyId, principal.companyId), eq(marketSectors.id, input.sectorId))).limit(1).then((r) => r[0])
          : tx.select().from(marketSectors).where(and(eq(marketSectors.companyId, principal.companyId), eq(marketSectors.status, 'active'))).limit(1).then((r) => r[0]),
      ]);
      const catRow = requestedServiceIds
        ? catRows.find((c) => c.id === requestedServiceIds[0])
        : catRows[0];
      const orderedCatIds = requestedServiceIds
        ? requestedServiceIds.filter((id) => catRows.some((c) => c.id === id))
        : catRow
          ? [catRow.id]
          : [];

      if (!catRow || orderedCatIds.length === 0 || !purposeRow || !sectorRow) {
        throw new AppError(
          'CONFIGURATION_REQUIRED',
          'Active Service Category, Lead Purpose, and Market Sector masters are required.',
          422,
        );
      }

      const ownerUserId = input.ownerUserId ?? principal.userId;
      const now = new Date();
      const leadNumber = await repo.allocateLeadNumber(principal.companyId, now);
      const initialStage = input.authorizeDesign ? 'design_authorized' : 'qualified';

      const [createdLead] = await tx
        .insert(leads)
        .values({
          companyId: principal.companyId,
          leadNumber,
          inquiryName: input.title,
          companyName: customer.displayName,
          contactName: contact.name,
          phone: contact.phone,
          phoneNormalized: contact.phoneNormalized,
          email: contact.email,
          emailNormalized: contact.emailNormalized,
          source: 'Repeat Customer',
          serviceCategoryId: catRow.id,
          purposeId: purposeRow.id,
          sectorId: sectorRow.id,
          ownerUserId,
          customerId: customer.id,
          primaryContactId: contact.id,
          siteId: resolvedSiteId,
          stage: initialStage,
          qualificationNotes:
            input.notes ?? `Repeat business opportunity created from customer ${customer.displayName}`,
          createdByUserId: principal.userId,
          updatedByUserId: principal.userId,
        })
        .returning();

      await tx.insert(leadServiceCategories).values(
        orderedCatIds.map((serviceCategoryId, index) => ({
          companyId: principal.companyId,
          leadId: createdLead!.id,
          serviceCategoryId,
          sortOrder: index,
        })),
      );

      const memberIds = [...new Set([principal.userId, ownerUserId])];
      await tx.insert(leadMembers).values(
        memberIds.map((uid) => ({
          companyId: principal.companyId,
          leadId: createdLead!.id,
          userId: uid,
          role: uid === ownerUserId ? 'owner' : 'collaborator',
        })),
      );

      const [opp] = await tx
        .insert(opportunities)
        .values({
          companyId: principal.companyId,
          leadId: createdLead!.id,
          customerId: customer.id,
          primaryContactId: contact.id,
          siteId: resolvedSiteId,
          title: input.title,
          commercialState: 'unawarded',
          createdByUserId: principal.userId,
        })
        .returning();

      await tx.insert(opportunityMembers).values(
        memberIds.map((uid) => ({
          companyId: principal.companyId,
          opportunityId: opp!.id,
          userId: uid,
          role: uid === ownerUserId ? 'owner' : 'collaborator',
        })),
      );

      let designJob: typeof designJobs.$inferSelect | null = null;
      if (input.authorizeDesign && input.designHeadUserId) {
        const [dj] = await tx
          .insert(designJobs)
          .values({
            companyId: principal.companyId,
            leadId: createdLead!.id,
            opportunityId: opp!.id,
            title: input.title,
            status: 'authorized',
            designHeadUserId: input.designHeadUserId,
            surveyRequested: input.surveyRequested,
            authorizationNotes:
              input.authorizationNotes ??
              input.notes ??
              `Authorized directly for repeat customer ${customer.displayName}`,
            authorizedByUserId: principal.userId,
            updatedByUserId: principal.userId,
            authorizedAt: now,
          })
          .returning();
        designJob = dj ?? null;
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'crm.customer_opportunity.created',
        targetType: 'opportunity',
        targetId: opp!.id,
        requestId,
        metadata: {
          customerId: customer.id,
          leadId: createdLead!.id,
          leadNumber,
          designJobId: designJob?.id ?? null,
        },
      });

      return { lead: createdLead!, opportunity: opp!, designJob };
    });
  }
}

export const crmLifecycleService = new CrmLifecycleService();
