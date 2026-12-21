import { Decimal } from 'decimal.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
} from '../../core/errors/appError.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { db } from '../../infrastructure/database/db.js';
import { InventoryRepository } from '../inventory/inventory.repository.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { AmcRepository } from './amc.repository.js';
import {
  assignTicketSchema,
  cancelTicketSchema,
  closeTicketSchema,
  consumeSpareSchema,
  createTicketFromVisitSchema,
  createTicketSchema,
  listTicketsQuerySchema,
  resolveTicketSchema,
  returnSpareSchema,
  startTicketSchema,
  stockAvailabilityQuerySchema,
} from './amc.schemas.js';
import {
  assertAmcContractScope,
  assertAmcPermission,
  assertNonSelfAmcAction,
  hasCompanyAmcVisibility,
} from './amcScope.js';

const SLA_HOURS_BY_PRIORITY: Record<
  'critical' | 'high' | 'medium' | 'low',
  { responseHours: number; resolutionHours: number }
> = {
  critical: { responseHours: 2, resolutionHours: 8 },
  high: { responseHours: 4, resolutionHours: 24 },
  medium: { responseHours: 8, resolutionHours: 48 },
  low: { responseHours: 24, resolutionHours: 96 },
};

function computeSlaDeadlines(
  priority: 'critical' | 'high' | 'medium' | 'low',
  baseDate: Date = new Date(),
) {
  const cfg = SLA_HOURS_BY_PRIORITY[priority];
  return {
    slaResponseDueAt: new Date(baseDate.getTime() + cfg.responseHours * 3_600_000),
    slaResolutionDueAt: new Date(baseDate.getTime() + cfg.resolutionHours * 3_600_000),
  };
}

export class AmcTicketService {
  constructor(
    private readonly repo = new AmcRepository(),
    private readonly inventoryService = new InventoryService(
      new InventoryRepository(db as any),
    ),
  ) {}

  async listTickets(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertAmcPermission(principal, 'amc.ticket.read');
    const query = listTicketsQuerySchema.parse(rawQuery ?? {});
    const allowedIds = hasCompanyAmcVisibility(principal)
      ? null
      : await this.repo.listAllowedContractIds(
          principal.companyId,
          principal.userId,
        );
    const offset = (query.page - 1) * query.limit;

    const { items, total } = await this.repo.listTickets(principal.companyId, {
      amcContractId: query.amcContractId,
      status: query.status,
      priority: query.priority,
      search: query.search,
      allowedContractIds: allowedIds,
      limit: query.limit,
      offset,
      sort: query.sort ?? 'reportedAt',
      direction: query.direction,
    });

    return { items, total, page: query.page, limit: query.limit };
  }

  async createTicket(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'amc-ticket-create',
  ) {
    assertAmcPermission(principal, 'amc.ticket.manage');
    const parsed = createTicketSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        parsed.amcContractId,
        tx,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      await assertAmcContractScope(this.repo, principal, contract.id, tx);

      if (contract.status !== 'active') {
        throw new ConflictError(
          `Breakdown tickets can only be logged against active AMC contracts (current status: ${contract.status}).`,
        );
      }

      const techId =
        parsed.assignedTechnicianUserId ??
        contract.defaultTechnicianUserId ??
        null;
      if (techId) {
        const tech = await this.repo.findActiveUser(principal.companyId, techId, tx);
        if (!tech) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Assigned technician must be an active employee.',
            422,
          );
        }
      }

      const now = new Date();
      const sla = computeSlaDeadlines(parsed.priority, now);
      const ticketNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'AMC_TICKET',
        'TKT',
        5,
        tx,
      );

      const ticket = await this.repo.createTicket(
        {
          ticketNumber,
          companyId: principal.companyId,
          amcContractId: contract.id,
          assetId: parsed.assetId ?? null,
          priority: parsed.priority,
          reportedByName: parsed.reportedByName,
          reportedAt: now,
          slaResponseDueAt: sla.slaResponseDueAt,
          slaResolutionDueAt: sla.slaResolutionDueAt,
          issueDescription: parsed.issueDescription,
          assignedTechnicianUserId: techId,
          status: techId ? 'assigned' : 'open',
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.ticket_created',
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          requestId,
          metadata: {
            ticketNumber,
            amcContractId: contract.id,
            priority: ticket.priority,
          },
        },
        tx,
      );

      if (techId) {
        await this.repo.insertNotification(
          {
            companyId: principal.companyId,
            recipientUserId: techId,
            type: 'amc.ticket_assigned',
            severity: parsed.priority === 'critical' ? 'warning' : 'info',
            title: `AMC Breakdown Ticket Assigned: ${ticketNumber}`,
            message: `${parsed.priority.toUpperCase()} priority ticket logged by ${parsed.reportedByName}: ${parsed.issueDescription.slice(0, 120)}`,
            link: `/amc/contracts/${contract.id}?tab=tickets`,
            targetType: 'amc_service_ticket',
            targetId: ticket.id,
            dedupKey: `amc-ticket-assigned:${ticket.id}:${techId}`,
          },
          tx,
        );
      }

      return ticket;
    });
  }

  async createTicketFromVisit(
    principal: AuthenticatedPrincipal,
    visitId: string,
    payload: unknown = {},
    requestId = 'amc-ticket-from-visit',
  ) {
    assertAmcPermission(principal, 'amc.ticket.manage');
    const parsed = createTicketFromVisitSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const visit = await this.repo.findVisitById(
        principal.companyId,
        visitId,
        tx,
      );
      if (!visit) throw new NotFoundError('AMC PM visit not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        visit.amcContractId,
        tx,
      );
      if (visit.status !== 'verified') {
        throw new ConflictError(
          `Breakdown tickets can only be auto-created from verified PM visits (current status: ${visit.status}).`,
        );
      }

      const contract = await this.repo.findContractById(
        principal.companyId,
        visit.amcContractId,
        tx,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      if (contract.status !== 'active') {
        throw new ConflictError(
          `Breakdown tickets require an active AMC contract (current status: ${contract.status}).`,
        );
      }

      const failedItems = (visit.checklistResultsJson ?? []).filter(
        (item: { status: string }) => item.status === 'fail',
      );
      if (failedItems.length === 0 && !parsed.issueDescription) {
        throw new AppError(
          'NO_FAILED_CHECKLIST_ITEMS',
          `PM visit ${visit.visitNumber} has no failed checklist items to escalate.`,
          422,
        );
      }

      const autoIssue =
        parsed.issueDescription ??
        `Follow-up from PM Visit ${visit.visitNumber}: ${failedItems
          .map(
            (item: {
              title: string;
              numericValue?: number | null;
              unit?: string | null;
              outOfRange?: boolean;
              selectedOption?: string | null;
              remarks?: string | null;
            }) => {
              const detail =
                item.numericValue !== undefined && item.numericValue !== null
                  ? ` (${item.numericValue}${item.unit ? ` ${item.unit}` : ''}${item.outOfRange ? ' — OUT OF RANGE' : ''})`
                  : item.selectedOption
                    ? ` (${item.selectedOption})`
                    : '';
              const rem = item.remarks ? ` — ${item.remarks}` : '';
              return `${item.title}${detail}${rem}`;
            },
          )
          .join('; ')}`.slice(0, 4000);

      const techId =
        parsed.assignedTechnicianUserId ??
        visit.assignedTechnicianUserId ??
        contract.defaultTechnicianUserId ??
        null;
      if (techId) {
        const tech = await this.repo.findActiveUser(principal.companyId, techId, tx);
        if (!tech) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Assigned technician must be an active employee.',
            422,
          );
        }
      }

      const now = new Date();
      const sla = computeSlaDeadlines(parsed.priority, now);
      const ticketNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'AMC_TICKET',
        'TKT',
        5,
        tx,
      );

      const ticket = await this.repo.createTicket(
        {
          ticketNumber,
          companyId: principal.companyId,
          amcContractId: contract.id,
          assetId: parsed.assetId ?? null,
          sourceVisitId: visit.id,
          priority: parsed.priority,
          reportedByName:
            parsed.reportedByName ??
            visit.clientSignatoryName ??
            `PM Visit ${visit.visitNumber}`,
          reportedAt: now,
          slaResponseDueAt: sla.slaResponseDueAt,
          slaResolutionDueAt: sla.slaResolutionDueAt,
          issueDescription: autoIssue,
          assignedTechnicianUserId: techId,
          status: techId ? 'assigned' : 'open',
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.ticket_created_from_visit',
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          requestId,
          metadata: {
            ticketNumber,
            sourceVisitId: visit.id,
            sourceVisitNumber: visit.visitNumber,
            failedItemsCount: failedItems.length,
          },
        },
        tx,
      );

      if (techId) {
        await this.repo.insertNotification(
          {
            companyId: principal.companyId,
            recipientUserId: techId,
            type: 'amc.ticket_assigned',
            severity: parsed.priority === 'critical' ? 'warning' : 'info',
            title: `PM Follow-Up Ticket Assigned: ${ticketNumber}`,
            message: `Auto-created from failed items on ${visit.visitNumber}: ${autoIssue.slice(0, 120)}`,
            link: `/amc/contracts/${contract.id}?tab=tickets`,
            targetType: 'amc_service_ticket',
            targetId: ticket.id,
            dedupKey: `amc-ticket-assigned:${ticket.id}:${techId}`,
          },
          tx,
        );
      }

      return ticket;
    });
  }

  async assignTicket(
    principal: AuthenticatedPrincipal,
    ticketId: string,
    payload: unknown,
    requestId = 'amc-ticket-assign',
  ) {
    assertAmcPermission(principal, 'amc.ticket.manage');
    const parsed = assignTicketSchema.parse(payload ?? {});

    const tech = await this.repo.findActiveUser(
      principal.companyId,
      parsed.assignedTechnicianUserId,
    );
    if (!tech) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Assigned technician must be an active employee.',
        422,
      );
    }

    return this.repo.withTransaction(async (tx) => {
      const ticket = await this.repo.findTicketById(
        principal.companyId,
        ticketId,
        tx,
        true,
      );
      if (!ticket) throw new NotFoundError('AMC breakdown ticket not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        ticket.amcContractId,
        tx,
      );

      if (ticket.status === 'closed' || ticket.status === 'cancelled') {
        throw new ConflictError(`Cannot assign a ${ticket.status} ticket.`);
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== ticket.rowVersion
      ) {
        throw new ConflictError('Ticket was modified concurrently.');
      }

      const nextStatus =
        ticket.status === 'open' ? ('assigned' as const) : ticket.status;
      const updated = await this.repo.updateTicket(
        principal.companyId,
        ticketId,
        {
          assignedTechnicianUserId: parsed.assignedTechnicianUserId,
          status: nextStatus,
        },
        ticket.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent ticket update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.ticket_assigned',
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          requestId,
          metadata: {
            ticketNumber: ticket.ticketNumber,
            technicianUserId: parsed.assignedTechnicianUserId,
          },
        },
        tx,
      );

      await this.repo.insertNotification(
        {
          companyId: principal.companyId,
          recipientUserId: parsed.assignedTechnicianUserId,
          type: 'amc.ticket_assigned',
          severity: ticket.priority === 'critical' ? 'warning' : 'info',
          title: `AMC Breakdown Ticket Assigned: ${ticket.ticketNumber}`,
          message: `You have been assigned ${ticket.priority.toUpperCase()} ticket ${ticket.ticketNumber}: ${ticket.issueDescription.slice(0, 120)}`,
          link: `/amc/contracts/${ticket.amcContractId}?tab=tickets`,
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          dedupKey: `amc-ticket-assigned:${ticket.id}:${parsed.assignedTechnicianUserId}:${updated.rowVersion}`,
        },
        tx,
      );

      return updated;
    });
  }

  async startTicket(
    principal: AuthenticatedPrincipal,
    ticketId: string,
    payload: unknown = {},
    requestId = 'amc-ticket-start',
  ) {
    assertAmcPermission(principal, 'amc.ticket.manage');
    const parsed = startTicketSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const ticket = await this.repo.findTicketById(
        principal.companyId,
        ticketId,
        tx,
        true,
      );
      if (!ticket) throw new NotFoundError('AMC breakdown ticket not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        ticket.amcContractId,
        tx,
      );

      if (ticket.status !== 'assigned') {
        throw new ConflictError(
          `Only assigned tickets can be started (current status: ${ticket.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== ticket.rowVersion
      ) {
        throw new ConflictError('Ticket was modified concurrently.');
      }

      const updated = await this.repo.updateTicket(
        principal.companyId,
        ticketId,
        {
          status: 'in_progress',
          respondedAt: ticket.respondedAt ?? new Date(),
        },
        ticket.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent ticket update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.ticket_started',
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          requestId,
          metadata: { ticketNumber: ticket.ticketNumber },
        },
        tx,
      );

      return updated;
    });
  }

  async cancelTicket(
    principal: AuthenticatedPrincipal,
    ticketId: string,
    payload: unknown,
    requestId = 'amc-ticket-cancel',
  ) {
    assertAmcPermission(principal, 'amc.ticket.manage');
    const parsed = cancelTicketSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const ticket = await this.repo.findTicketById(
        principal.companyId,
        ticketId,
        tx,
        true,
      );
      if (!ticket) throw new NotFoundError('AMC breakdown ticket not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        ticket.amcContractId,
        tx,
      );

      if (
        ticket.status !== 'open' &&
        ticket.status !== 'assigned' &&
        ticket.status !== 'in_progress'
      ) {
        throw new ConflictError(
          `Only open, assigned, or in-progress tickets can be cancelled (current status: ${ticket.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== ticket.rowVersion
      ) {
        throw new ConflictError('Ticket was modified concurrently.');
      }

      const updated = await this.repo.updateTicket(
        principal.companyId,
        ticketId,
        {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancellationReason: parsed.reason,
        },
        ticket.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent ticket update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.ticket_cancelled',
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          requestId,
          metadata: {
            ticketNumber: ticket.ticketNumber,
            reason: parsed.reason,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async resolveTicket(
    principal: AuthenticatedPrincipal,
    ticketId: string,
    payload: unknown,
    requestId = 'amc-ticket-resolve',
  ) {
    assertAmcPermission(principal, 'amc.ticket.manage');
    const parsed = resolveTicketSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const ticket = await this.repo.findTicketById(
        principal.companyId,
        ticketId,
        tx,
        true,
      );
      if (!ticket) throw new NotFoundError('AMC breakdown ticket not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        ticket.amcContractId,
        tx,
      );

      if (ticket.status === 'closed' || ticket.status === 'cancelled') {
        throw new ConflictError(`Cannot resolve a ${ticket.status} ticket.`);
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== ticket.rowVersion
      ) {
        throw new ConflictError('Ticket was modified concurrently.');
      }

      const now = new Date();
      const updated = await this.repo.updateTicket(
        principal.companyId,
        ticketId,
        {
          rootCause: parsed.rootCause,
          resolutionNotes: parsed.resolutionNotes,
          clientSignatoryName:
            parsed.clientSignatoryName ?? ticket.clientSignatoryName,
          status: 'resolved',
          respondedAt: ticket.respondedAt ?? now,
          resolvedByUserId: principal.userId,
          resolvedAt: now,
        },
        ticket.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent ticket update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.ticket_resolved',
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          requestId,
          metadata: { ticketNumber: ticket.ticketNumber },
        },
        tx,
      );

      return updated;
    });
  }

  async closeTicket(
    principal: AuthenticatedPrincipal,
    ticketId: string,
    payload: unknown = {},
    requestId = 'amc-ticket-close',
  ) {
    assertAmcPermission(principal, 'amc.ticket.manage');
    const parsed = closeTicketSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const ticket = await this.repo.findTicketById(
        principal.companyId,
        ticketId,
        tx,
        true,
      );
      if (!ticket) throw new NotFoundError('AMC breakdown ticket not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        ticket.amcContractId,
        tx,
      );

      if (ticket.status !== 'resolved') {
        throw new ConflictError(
          `Only resolved tickets can be closed (current status: ${ticket.status}).`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== ticket.rowVersion
      ) {
        throw new ConflictError('Ticket was modified concurrently.');
      }

      const resolverId =
        ticket.resolvedByUserId ?? ticket.assignedTechnicianUserId;
      const { administratorOverride } = resolverId
        ? assertNonSelfAmcAction(principal, resolverId, 'close')
        : { administratorOverride: false };

      const updated = await this.repo.updateTicket(
        principal.companyId,
        ticketId,
        {
          status: 'closed',
          closedByUserId: principal.userId,
          closedAt: new Date(),
        },
        ticket.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent ticket update detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.ticket_closed',
          targetType: 'amc_service_ticket',
          targetId: ticket.id,
          requestId,
          metadata: {
            ticketNumber: ticket.ticketNumber,
            administratorOverride,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async getStockAvailability(
    principal: AuthenticatedPrincipal,
    rawQuery: unknown,
  ) {
    assertAmcPermission(principal, 'amc.contract.read');
    const query = stockAvailabilityQuerySchema.parse(rawQuery ?? {});

    const whCtx = await this.repo.findWarehouseAndMainLocation(
      principal.companyId,
      query.warehouseId,
    );
    if (!whCtx) throw new NotFoundError('Active warehouse not found.');

    const offerings = await this.repo.listMainStockBalancesForItem(
      principal.companyId,
      whCtx.warehouse.id,
      whCtx.mainLocation.id,
      query.itemId,
    );
    return {
      warehouseId: whCtx.warehouse.id,
      warehouseName: whCtx.warehouse.name,
      itemId: query.itemId,
      offerings,
    };
  }

  async consumeSparePart(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'amc-spare-consume',
  ) {
    assertAmcPermission(principal, 'amc.spares.consume');
    const parsed = consumeSpareSchema.parse(payload ?? {});
    const qty = new Decimal(parsed.quantity);

    return this.repo.withTransaction(async (tx) => {
      const contract = await this.repo.findContractById(
        principal.companyId,
        parsed.amcContractId,
        tx,
      );
      if (!contract) throw new NotFoundError('AMC contract not found.');
      await assertAmcContractScope(this.repo, principal, contract.id, tx);

      if (contract.status !== 'active') {
        throw new ConflictError(
          'Spare parts can only be consumed against an active AMC contract.',
        );
      }

      let sourceRef = `AMC ${contract.amcNumber}`;
      let sourceId = contract.id;
      if (parsed.visitId) {
        const visit = await this.repo.findVisitById(
          principal.companyId,
          parsed.visitId,
          tx,
          true,
        );
        if (!visit || visit.amcContractId !== contract.id) {
          throw new NotFoundError('Referenced AMC visit not found on this contract.');
        }
        if (visit.status === 'verified' || visit.status === 'cancelled') {
          throw new AppError(
            'AMC_VISIT_LOCKED',
            `Cannot consume spare parts on a ${visit.status} PM visit (${visit.visitNumber}).`,
            409,
          );
        }
        sourceRef = `AMC Visit ${visit.visitNumber}`;
        sourceId = visit.id;
      }
      if (parsed.ticketId) {
        const ticket = await this.repo.findTicketById(
          principal.companyId,
          parsed.ticketId,
          tx,
          true,
        );
        if (!ticket || ticket.amcContractId !== contract.id) {
          throw new NotFoundError('Referenced AMC ticket not found on this contract.');
        }
        if (ticket.status === 'closed' || ticket.status === 'cancelled') {
          throw new AppError(
            'AMC_TICKET_LOCKED',
            `Cannot consume spare parts on a ${ticket.status} ticket (${ticket.ticketNumber}).`,
            409,
          );
        }
        sourceRef = `AMC Ticket ${ticket.ticketNumber}`;
        sourceId = ticket.id;
      }

      const whCtx = await this.repo.findWarehouseAndMainLocation(
        principal.companyId,
        parsed.warehouseId,
        tx,
      );
      if (!whCtx) throw new NotFoundError('Active warehouse not found.');

      const itemCtx = await this.repo.findActiveItemAndRate(
        principal.companyId,
        parsed.itemId,
        parsed.brandOfferingId ?? null,
        tx,
        contract.currency,
      );
      if (!itemCtx) throw new NotFoundError('Active catalogue item not found.');

      let offeringId: string | null = parsed.brandOfferingId ?? null;
      let balance = null;

      if (offeringId !== null) {
        // Explicit brand offering requested — lock that exact row
        balance = await this.repo.lockMainStockBalance(
          principal.companyId,
          whCtx.warehouse.id,
          whCtx.mainLocation.id,
          itemCtx.item.id,
          offeringId,
          tx,
        );
      } else {
        // Omitted brandOfferingId: check NULL first, then preferred offering only if sufficient,
        // otherwise throw 422 BRAND_SELECTION_REQUIRED when stock exists under other brands.
        const nullBalance = await this.repo.lockMainStockBalance(
          principal.companyId,
          whCtx.warehouse.id,
          whCtx.mainLocation.id,
          itemCtx.item.id,
          null,
          tx,
        );
        const nullFree = nullBalance
          ? new Decimal(nullBalance.quantityOnHand).minus(
              nullBalance.quantityReserved,
            )
          : new Decimal(0);

        if (nullBalance && nullFree.gte(qty)) {
          balance = nullBalance;
          offeringId = null;
        } else if (itemCtx.resolvedOfferingId) {
          const prefBalance = await this.repo.lockMainStockBalance(
            principal.companyId,
            whCtx.warehouse.id,
            whCtx.mainLocation.id,
            itemCtx.item.id,
            itemCtx.resolvedOfferingId,
            tx,
          );
          const prefFree = prefBalance
            ? new Decimal(prefBalance.quantityOnHand).minus(
                prefBalance.quantityReserved,
              )
            : new Decimal(0);
          if (prefBalance && prefFree.gte(qty)) {
            balance = prefBalance;
            offeringId = itemCtx.resolvedOfferingId;
          } else {
            const availableOfferings =
              typeof this.repo.listMainStockBalancesForItem === 'function'
                ? await this.repo.listMainStockBalancesForItem(
                    principal.companyId,
                    whCtx.warehouse.id,
                    whCtx.mainLocation.id,
                    itemCtx.item.id,
                    tx,
                    contract.currency,
                  )
                : [];
            if (availableOfferings.length > 0) {
              throw new AppError(
                'BRAND_SELECTION_REQUIRED',
                `Stock for ${itemCtx.item.code} is held under specific brand offering(s). Select an explicit brand offering before issuing.`,
                422,
              );
            }
            balance = prefBalance ?? nullBalance;
            offeringId = itemCtx.resolvedOfferingId;
          }
        } else {
          const availableOfferings =
            typeof this.repo.listMainStockBalancesForItem === 'function'
              ? await this.repo.listMainStockBalancesForItem(
                  principal.companyId,
                  whCtx.warehouse.id,
                  whCtx.mainLocation.id,
                  itemCtx.item.id,
                  tx,
                  contract.currency,
                )
              : [];
          if (availableOfferings.length > 0) {
            throw new AppError(
              'BRAND_SELECTION_REQUIRED',
              `Stock for ${itemCtx.item.code} is held under specific brand offering(s). Select an explicit brand offering before issuing.`,
              422,
            );
          }
          balance = nullBalance;
          offeringId = null;
        }
      }

      const onHand = new Decimal(balance?.quantityOnHand ?? '0');
      const reserved = new Decimal(balance?.quantityReserved ?? '0');
      const freeAvailable = onHand.minus(reserved);
      if (!balance || onHand.lt(qty) || freeAvailable.lt(qty)) {
        throw new ConflictError(
          `Insufficient main warehouse stock for ${itemCtx.item.code} (${itemCtx.item.name}): need ${qty.toFixed(4)}, on-hand free ${freeAvailable.toFixed(4)}.`,
        );
      }

      const newQtyOnHand = onHand.minus(qty).toDecimalPlaces(4);
      await this.repo.updateStockBalanceOnHand(
        balance.id,
        newQtyOnHand.toFixed(4),
        tx,
      );

      const unitRate = new Decimal(
        parsed.unitRate ?? itemCtx.defaultRate,
      ).toDecimalPlaces(2);
      const entryNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'STOCK_LEDGER',
        'SLE',
        5,
        tx,
      );
      const ledgerEntry = await this.repo.insertStockLedgerEntry(
        {
          companyId: principal.companyId,
          entryNumber,
          sourceType: 'amc_spare_issue',
          sourceId,
          sourceReference: sourceRef,
          warehouseId: whCtx.warehouse.id,
          locationId: whCtx.mainLocation.id,
          itemId: itemCtx.item.id,
          brandOfferingId: offeringId,
          direction: 'out',
          quantity: qty.toFixed(4),
          balanceBefore: onHand.toFixed(4),
          balanceAfter: newQtyOnHand.toFixed(4),
          unitCost: unitRate.toFixed(2),
          notes: `Issued as AMC spare (${contract.contractType === 'non_comprehensive' ? 'billable extra' : 'covered under comprehensive AMC'}).`,
          postedByUserId: principal.userId,
        },
        tx,
      );

      if (typeof this.inventoryService.evaluateLowStockThresholds === 'function') {
        await this.inventoryService.evaluateLowStockThresholds(
          tx as any,
          principal.companyId,
          whCtx.warehouse.id,
          [{ itemId: itemCtx.item.id, brandOfferingId: offeringId }],
        );
      }

      const isBillable = contract.contractType === 'non_comprehensive';
      const consumption = await this.repo.insertSpareConsumption(
        {
          companyId: principal.companyId,
          amcContractId: contract.id,
          visitId: parsed.visitId ?? null,
          ticketId: parsed.ticketId ?? null,
          warehouseId: whCtx.warehouse.id,
          itemId: itemCtx.item.id,
          brandOfferingId: offeringId,
          quantity: qty.toFixed(4),
          unitRate: unitRate.toFixed(2),
          isBillable,
          billingStatus: isBillable ? 'ready_for_invoicing' : 'not_billable',
          stockLedgerEntryId: ledgerEntry.id,
          consumedByUserId: principal.userId,
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.spare_consumed',
          targetType: 'amc_spare_consumption',
          targetId: consumption.id,
          requestId,
          metadata: {
            amcNumber: contract.amcNumber,
            itemCode: itemCtx.item.code,
            brandOfferingId: offeringId,
            quantity: qty.toFixed(4),
            isBillable,
            stockLedgerEntryId: ledgerEntry.id,
          },
        },
        tx,
      );

      return consumption;
    });
  }

  async returnSparePart(
    principal: AuthenticatedPrincipal,
    consumptionId: string,
    payload: unknown,
    requestId = 'amc-spare-return',
  ) {
    assertAmcPermission(principal, 'amc.spares.consume');
    const parsed = returnSpareSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const consumption = await this.repo.findSpareConsumptionById(
        principal.companyId,
        consumptionId,
        tx,
        true,
      );
      if (!consumption) throw new NotFoundError('Spare consumption record not found.');
      await assertAmcContractScope(
        this.repo,
        principal,
        consumption.amcContractId,
        tx,
      );

      if (consumption.returnedAt) {
        throw new ConflictError('This spare part consumption has already been returned.');
      }
      if (
        consumption.billingStatus === 'invoiced' ||
        consumption.linkedInvoiceId
      ) {
        throw new AppError(
          'AMC_SPARE_INVOICED',
          'Cannot return a spare part that has already been linked or invoiced.',
          409,
        );
      }

      let sourceRef = `AMC Spare Return`;
      let sourceId = consumption.amcContractId;
      if (consumption.visitId) {
        const visit = await this.repo.findVisitById(
          principal.companyId,
          consumption.visitId,
          tx,
          true,
        );
        if (visit && visit.status === 'verified') {
          throw new AppError(
            'AMC_VISIT_LOCKED',
            `Cannot return spare parts from a verified PM visit (${visit.visitNumber}).`,
            409,
          );
        }
        if (visit) {
          sourceRef = `AMC Visit ${visit.visitNumber} Return`;
          sourceId = visit.id;
        }
      }
      if (consumption.ticketId) {
        const ticket = await this.repo.findTicketById(
          principal.companyId,
          consumption.ticketId,
          tx,
          true,
        );
        if (ticket && ticket.status === 'closed') {
          throw new AppError(
            'AMC_TICKET_LOCKED',
            `Cannot return spare parts from a closed ticket (${ticket.ticketNumber}).`,
            409,
          );
        }
        if (ticket) {
          sourceRef = `AMC Ticket ${ticket.ticketNumber} Return`;
          sourceId = ticket.id;
        }
      }

      const whCtx = await this.repo.findWarehouseAndMainLocation(
        principal.companyId,
        consumption.warehouseId,
        tx,
      );
      if (!whCtx) throw new NotFoundError('Active warehouse not found.');

      const balance = await this.repo.lockMainStockBalance(
        principal.companyId,
        whCtx.warehouse.id,
        whCtx.mainLocation.id,
        consumption.itemId,
        consumption.brandOfferingId ?? null,
        tx,
      );
      if (!balance) {
        throw new ConflictError(
          'Matching MAIN warehouse stock balance row not found to return stock.',
        );
      }

      const qty = new Decimal(consumption.quantity);
      const onHand = new Decimal(balance.quantityOnHand);
      const newQtyOnHand = onHand.plus(qty).toDecimalPlaces(4);

      await this.repo.updateStockBalanceOnHand(
        balance.id,
        newQtyOnHand.toFixed(4),
        tx,
      );

      const entryNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'STOCK_LEDGER',
        'SLE',
        5,
        tx,
      );
      const ledgerEntry = await this.repo.insertStockLedgerEntry(
        {
          companyId: principal.companyId,
          entryNumber,
          sourceType: 'amc_spare_return',
          sourceId,
          sourceReference: sourceRef,
          warehouseId: whCtx.warehouse.id,
          locationId: whCtx.mainLocation.id,
          itemId: consumption.itemId,
          brandOfferingId: consumption.brandOfferingId ?? null,
          direction: 'in',
          quantity: qty.toFixed(4),
          balanceBefore: onHand.toFixed(4),
          balanceAfter: newQtyOnHand.toFixed(4),
          unitCost: new Decimal(consumption.unitRate).toFixed(2),
          notes: `Returned unused AMC spare: ${parsed.reason}`,
          postedByUserId: principal.userId,
        },
        tx,
      );

      const updated = await this.repo.updateSpareConsumption(
        principal.companyId,
        consumptionId,
        {
          returnedAt: new Date(),
          returnedByUserId: principal.userId,
          returnLedgerEntryId: ledgerEntry.id,
          returnReason: parsed.reason,
          billingStatus: 'not_billable',
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'amc.spare_returned',
          targetType: 'amc_spare_consumption',
          targetId: consumptionId,
          requestId,
          metadata: {
            amcContractId: consumption.amcContractId,
            quantity: qty.toFixed(4),
            reason: parsed.reason,
            returnLedgerEntryId: ledgerEntry.id,
          },
        },
        tx,
      );

      return updated!;
    });
  }
}
