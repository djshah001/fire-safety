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
  closeTicketSchema,
  consumeSpareSchema,
  createTicketSchema,
  listTicketsQuerySchema,
  resolveTicketSchema,
} from './amc.schemas.js';
import {
  assertAmcContractScope,
  assertAmcPermission,
  hasCompanyAmcVisibility,
} from './amcScope.js';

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

      if (contract.status === 'cancelled') {
        throw new ConflictError('Cannot log breakdown tickets on a cancelled AMC contract.');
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
            link: `/amc/contracts/${contract.id}`,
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

      const updated = await this.repo.updateTicket(
        principal.companyId,
        ticketId,
        {
          rootCause: parsed.rootCause,
          resolutionNotes: parsed.resolutionNotes,
          clientSignatoryName:
            parsed.clientSignatoryName ?? ticket.clientSignatoryName,
          status: 'resolved',
          resolvedAt: new Date(),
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
          metadata: { ticketNumber: ticket.ticketNumber },
        },
        tx,
      );

      return updated;
    });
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
        );
        if (!visit || visit.amcContractId !== contract.id) {
          throw new NotFoundError('Referenced AMC visit not found on this contract.');
        }
        sourceRef = `AMC Visit ${visit.visitNumber}`;
        sourceId = visit.id;
      }
      if (parsed.ticketId) {
        const ticket = await this.repo.findTicketById(
          principal.companyId,
          parsed.ticketId,
          tx,
        );
        if (!ticket || ticket.amcContractId !== contract.id) {
          throw new NotFoundError('Referenced AMC ticket not found on this contract.');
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
      );
      if (!itemCtx) throw new NotFoundError('Active catalogue item not found.');

      const offeringId = parsed.brandOfferingId ?? itemCtx.resolvedOfferingId ?? null;
      const balance = await this.repo.lockMainStockBalance(
        principal.companyId,
        whCtx.warehouse.id,
        whCtx.mainLocation.id,
        itemCtx.item.id,
        offeringId,
        tx,
      );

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

      const unitRate = new Decimal(parsed.unitRate ?? itemCtx.defaultRate).toDecimalPlaces(2);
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
}
