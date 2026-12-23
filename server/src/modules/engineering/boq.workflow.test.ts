import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { BoqService } from './boq.service.js';

const companyId = 'b0000000-0000-4000-8000-000000000001';
const jobId = 'c0000000-0000-4000-8000-000000000001';
const boqId = 'd0000000-0000-4000-8000-000000000001';
const designerId = 'a0000000-0000-4000-8000-000000000011';
const adminApproverId = 'a0000000-0000-4000-8000-000000000014';
const line1Id = 'e0000000-0000-4000-8000-000000000001';
const line2Id = 'e0000000-0000-4000-8000-000000000002';
const unitNosId = 'f0000000-0000-4000-8000-000000000001';
const item1Id = '10000000-0000-4000-8000-000000000001';
const item2Id = '10000000-0000-4000-8000-000000000002';
const template2Id = '20000000-0000-4000-8000-000000000002';

const designerPrincipal: AuthenticatedPrincipal = {
  sessionId: 'sess-design',
  userId: designerId,
  companyId,
  name: 'Designer',
  email: 'designer@test',
  mustChangePassword: false,
  grants: [{ permissionCode: 'engineering.design.write', scopeKind: 'company', scopeId: null, source: 'role' }],
};

function makeLine(id: string, num: number, itemId: string, quantity = '2.0000', section = 'Pump house') {
  return {
    id,
    companyId,
    boqRevisionId: boqId,
    lineNumber: num,
    sortOrder: num,
    section,
    itemId,
    itemCodeSnapshot: `ITEM-${num}`,
    itemNameSnapshot: `Fire Item ${num}`,
    specificationSnapshot: 'IS spec',
    brand: null,
    model: null,
    unitId: unitNosId,
    unitSymbolSnapshot: 'Nos',
    quantity,
    drawingReference: null,
    notes: null,
    rowVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('BOQ inline quantity, template switch, reorder, bulk actions & stale-rate workflows', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockJob() {
    return {
      id: jobId,
      title: 'Plant Fire Protection',
      status: 'customer_approved',
      designerUserId: designerId,
      designHeadUserId: adminApproverId,
      leadId: 'e0000000-0000-4000-8000-000000000099',
      opportunityId: 'f0000000-0000-4000-8000-000000000099',
      rowVersion: 1,
    };
  }

  function makeService() {
    return new BoqService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
    } as never);
  }

  it('rejects fractional quantities for integer-only units and throws 409 on stale boq version', async () => {
    const line1 = makeLine(line1Id, 1, item1Id);
    const service = makeService();

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    const bumpRevision = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({ id: boqId, status: 'draft', rowVersion: 2 }),
      listLines: vi.fn().mockResolvedValue([line1]),
      listUnitsByIds: vi.fn().mockResolvedValue([{ id: unitNosId, name: 'Numbers', allowFractional: false }]),
      bumpRevision,
    } as never);

    await expect(
      service.saveQuantitiesBatch(designerPrincipal, jobId, boqId, {
        expectedVersion: 2,
        updates: [{ lineId: line1Id, quantity: '2.5' }],
      }, 'req-1'),
    ).rejects.toMatchObject({ statusCode: 422, code: 'VALIDATION_ERROR' });

    await expect(
      service.saveQuantitiesBatch(designerPrincipal, jobId, boqId, {
        expectedVersion: 1,
        updates: [{ lineId: line1Id, quantity: '5' }],
      }, 'req-2'),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(bumpRevision).toHaveBeenCalledOnce();
  });

  it('validates exact line IDs and renumbers lines on reorder', async () => {
    const line1 = makeLine(line1Id, 1, item1Id);
    const line2 = makeLine(line2Id, 2, item2Id);
    const service = makeService();

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    const renumberLines = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({ id: boqId, status: 'draft', rowVersion: 3 }),
      listLines: vi.fn().mockResolvedValue([line1, line2]),
      listLineMeta: vi.fn().mockResolvedValue([]),
      bumpRevision: vi.fn().mockResolvedValue({ id: boqId, rowVersion: 4 }),
      renumberLines,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    await expect(
      service.reorderLines(designerPrincipal, jobId, boqId, { expectedVersion: 3, orderedLineIds: [line1Id] }, 'req-3'),
    ).rejects.toMatchObject({ statusCode: 422 });

    const result = await service.reorderLines(
      designerPrincipal,
      jobId,
      boqId,
      { expectedVersion: 3, orderedLineIds: [line2Id, line1Id] },
      'req-4',
    );
    expect(renumberLines).toHaveBeenCalledWith(companyId, boqId, [line2Id, line1Id]);
    expect(result.rowVersion).toBe(4);
  });

  it('supports template append (skipping duplicates) and replace (clearing draft lines)', async () => {
    const line1 = makeLine(line1Id, 1, item1Id, '5.0000');
    const createLine = vi.fn().mockResolvedValue({});
    const deleteAllLines = vi.fn().mockResolvedValue(undefined);
    const updateRevisionMetadata = vi.fn().mockResolvedValue({ id: boqId, rowVersion: 5 });
    const service = makeService();

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({ id: boqId, status: 'draft', rowVersion: 4 }),
      findTemplate: vi.fn().mockResolvedValue({
        id: template2Id, name: 'Warehouse Template', status: 'active',
        costingUserId: null, purchaseHeadUserId: null, adminApproverUserId: adminApproverId,
      }),
      listTemplateItems: vi.fn().mockResolvedValue([
        { itemId: item1Id, section: 'Hydrant', itemCode: 'I1', itemName: 'Item 1', specification: 'S1', itemStatus: 'active', unitId: unitNosId, unitSymbol: 'Nos', unitStatus: 'active', sortOrder: 1 },
        { itemId: item2Id, section: 'Sprinkler', itemCode: 'I2', itemName: 'Item 2', specification: 'S2', itemStatus: 'active', unitId: unitNosId, unitSymbol: 'Nos', unitStatus: 'active', sortOrder: 2 },
      ]),
      listLines: vi.fn().mockResolvedValue([line1]),
      listLineMeta: vi.fn().mockResolvedValue([]),
      bumpRevision: vi.fn().mockResolvedValue({ id: boqId, rowVersion: 5 }),
      updateRevisionMetadata,
      deleteAllLines,
      createLine,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    await service.applyTemplate(designerPrincipal, jobId, boqId, { expectedVersion: 4, templateId: template2Id, mode: 'append' }, 'req-5');
    expect(deleteAllLines).not.toHaveBeenCalled();
    expect(createLine).toHaveBeenCalledOnce();
    expect(createLine).toHaveBeenCalledWith(expect.objectContaining({ itemId: item2Id, lineNumber: 2, sortOrder: 2, quantity: '0.0000' }));

    createLine.mockClear();
    await service.applyTemplate(designerPrincipal, jobId, boqId, { expectedVersion: 4, templateId: template2Id, mode: 'replace' }, 'req-6');
    expect(updateRevisionMetadata).toHaveBeenCalledOnce();
    expect(deleteAllLines).toHaveBeenCalledWith(companyId, boqId);
    expect(createLine).toHaveBeenCalledTimes(2);
  });

  it('adds items, removes a line, bulk deletes, and bulk updates sections', async () => {
    const line1 = makeLine(line1Id, 1, item1Id, '5.0000');
    const line2 = makeLine(line2Id, 2, item2Id, '3.0000');
    const createLine = vi.fn().mockResolvedValue({});
    const deleteLinesByIds = vi.fn().mockResolvedValue([line2]);
    const deleteLineById = vi.fn().mockResolvedValue(line1);
    const renumberLines = vi.fn().mockResolvedValue(undefined);
    const updateLineUnchecked = vi.fn().mockResolvedValue({});
    const service = makeService();

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({ id: boqId, status: 'draft', rowVersion: 2 }),
      findActiveItem: vi.fn().mockResolvedValue({
        id: item2Id, code: 'PIPE-80', name: 'GI Pipe 80mm', specification: 'IS 1239',
        categoryName: 'Piping', unitId: unitNosId, unitName: 'Numbers', unitSymbol: 'Nos', allowFractional: false,
      }),
      nextLineNumber: vi.fn().mockResolvedValue(3),
      createLine,
      deleteLineById,
      deleteLinesByIds,
      renumberLines,
      listLines: vi.fn().mockResolvedValue([line1, line2]),
      listLineMeta: vi.fn().mockResolvedValue([]),
      listUnitsByIds: vi.fn().mockResolvedValue([{ id: unitNosId, name: 'Numbers', allowFractional: false }]),
      updateLineUnchecked,
      bumpRevision: vi.fn().mockResolvedValue({ id: boqId, rowVersion: 3 }),
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    await service.addLines(designerPrincipal, jobId, boqId, {
      expectedVersion: 2,
      items: [{ itemId: item2Id, section: 'Hydrant', quantity: '4' }],
    }, 'req-7');
    expect(createLine).toHaveBeenCalledWith(expect.objectContaining({ itemId: item2Id, section: 'Hydrant', quantity: '4.0000', lineNumber: 3, sortOrder: 3 }));

    await service.removeLine(designerPrincipal, jobId, boqId, line1Id, 2, 'req-8');
    expect(deleteLineById).toHaveBeenCalledWith(companyId, boqId, line1Id);
    expect(renumberLines).toHaveBeenCalledWith(companyId, boqId);

    await service.bulkDeleteLines(designerPrincipal, jobId, boqId, { expectedVersion: 2, lineIds: [line2Id] }, 'req-9');
    expect(deleteLinesByIds).toHaveBeenCalledWith(companyId, boqId, [line2Id]);

    await service.bulkUpdateLines(designerPrincipal, jobId, boqId, {
      expectedVersion: 2,
      lineIds: [line1Id, line2Id],
      patch: { sectionName: 'Pump Room', quantity: '10' },
    }, 'req-10');
    expect(updateLineUnchecked).toHaveBeenCalledTimes(2);
    expect(updateLineUnchecked).toHaveBeenCalledWith(companyId, boqId, line1Id, { section: 'Pump Room', quantity: '10.0000' });
  });

  it('submits technical quantities directly to Design Head review without costing lines', async () => {
    const line1 = makeLine(line1Id, 1, item1Id, '12.0000');
    const transitionRevision = vi.fn().mockResolvedValue({
      id: boqId,
      status: 'design_head_review',
      rowVersion: 3,
    });
    const notifyCreate = vi.fn().mockResolvedValue({});
    const appendAuditEvent = vi.fn().mockResolvedValue({});
    const service = makeService();

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        id: boqId,
        title: 'BOQ R1',
        revisionNumber: 1,
        status: 'draft',
        rowVersion: 2,
      }),
      listLines: vi.fn().mockResolvedValue([line1]),
      transitionRevision,
      addContributor: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('../notifications/notification.repository.js'), 'createNotificationRepository').mockReturnValue({
      create: notifyCreate,
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent,
    } as never);

    const submitted = await service.submitQuantities(designerPrincipal, jobId, boqId, 2, 'req-submit');
    expect(submitted.status).toBe('design_head_review');
    expect(transitionRevision).toHaveBeenCalledWith(companyId, boqId, 2, 'draft', expect.objectContaining({
      status: 'design_head_review',
      calculationVersion: 'technical-only-v1',
    }));
    expect(notifyCreate).toHaveBeenCalledWith(expect.objectContaining({
      recipientUserId: adminApproverId,
      type: 'engineering.boq_ready_for_design_head_review',
    }));
    expect(appendAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'engineering.boq_quantities_submitted',
    }));
  });

  it('enforces Design Head approval, blocks non-admin self-approval, and allows audited admin override', async () => {
    const designHeadPrincipal: AuthenticatedPrincipal = {
      sessionId: 'sess-dh',
      userId: adminApproverId,
      companyId,
      name: 'Design Head',
      email: 'dh@test',
      mustChangePassword: false,
      grants: [
        { permissionCode: 'engineering.design.read', scopeKind: 'company', scopeId: null, source: 'role' },
        { permissionCode: 'engineering.design.review', scopeKind: 'company', scopeId: null, source: 'role' },
      ],
    };
    const adminPrincipal: AuthenticatedPrincipal = {
      sessionId: 'sess-admin',
      userId: adminApproverId,
      companyId,
      name: 'System Admin',
      email: 'admin@test',
      mustChangePassword: false,
      grants: [
        { permissionCode: 'system.access.all', scopeKind: 'company', scopeId: null, source: 'role' },
      ],
    };
    const transitionRevision = vi.fn().mockResolvedValue({ id: boqId, status: 'approved', rowVersion: 4 });
    const createReview = vi.fn().mockResolvedValue({});
    const appendAuditEvent = vi.fn().mockResolvedValue({});
    const service = makeService();

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    vi.spyOn(await import('../notifications/notification.repository.js'), 'createNotificationRepository').mockReturnValue({
      createMany: vi.fn().mockResolvedValue([]),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent,
    } as never);

    // Non-admin self-prepared BOQ is blocked from Design Head approval
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        id: boqId,
        title: 'BOQ R1',
        status: 'design_head_review',
        templateId: template2Id,
        createdByUserId: adminApproverId,
        submittedByUserId: adminApproverId,
        rowVersion: 3,
      }),
      hasContributor: vi.fn().mockResolvedValue(true),
      transitionRevision,
      createReview,
    } as never);

    await expect(
      service.reviewBoq(designHeadPrincipal, jobId, boqId, { decision: 'approved', expectedVersion: 3 }, 'req-self'),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Independent Design Head approves cleanly
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        id: boqId,
        title: 'BOQ R1',
        status: 'design_head_review',
        templateId: template2Id,
        createdByUserId: designerId,
        submittedByUserId: designerId,
        rowVersion: 3,
      }),
      hasContributor: vi.fn().mockResolvedValue(false),
      transitionRevision,
      createReview,
    } as never);

    const approved = await service.reviewBoq(designHeadPrincipal, jobId, boqId, {
      decision: 'approved',
      expectedVersion: 3,
    }, 'req-dh-approve');
    expect(approved.status).toBe('approved');
    expect(createReview).toHaveBeenCalledWith(expect.objectContaining({
      reviewStage: 'design_head',
      decision: 'approved',
      actorUserId: adminApproverId,
    }));

    // Admin override approves even own self-prepared BOQ with audit flag
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        id: boqId,
        title: 'BOQ R1',
        status: 'design_head_review',
        templateId: template2Id,
        createdByUserId: adminApproverId,
        submittedByUserId: adminApproverId,
        rowVersion: 3,
      }),
      hasContributor: vi.fn().mockResolvedValue(true),
      transitionRevision,
      createReview,
    } as never);

    await service.reviewBoq(adminPrincipal, jobId, boqId, {
      decision: 'approved',
      expectedVersion: 3,
    }, 'req-admin-override');
    expect(appendAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'engineering.boq_design_head_approved',
      metadata: expect.objectContaining({ administratorOverride: true }),
    }));
  });

  it('syncBoqLines enforces depth-1 nesting, whole-unit quantities, 409 stale rowVersion, and 2-pass upsert', async () => {
    const service = makeService();
    const childId = 'e0000000-0000-4000-8000-000000000009';
    const childClientId = 'child-cid-1';
    const parentClientId = 'parent-cid-1';

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);

    // Depth-2 nesting rejected with 422
    await expect(
      service.syncBoqLines(designerPrincipal, boqId, {
        rowVersion: 1,
        lines: [
          { clientId: parentClientId, parentClientId: null, lineVisibility: 'customer', itemId: item1Id, unitId: unitNosId, sectionName: 'Hydrant', quantity: '2', sortOrder: 1 },
          { clientId: childClientId, parentClientId, lineVisibility: 'internal_bundled', itemId: item2Id, unitId: unitNosId, sectionName: 'Hydrant', quantity: '4', sortOrder: 2 },
          { clientId: 'grandchild-cid', parentClientId: childClientId, lineVisibility: 'internal_bundled', itemId: item1Id, unitId: unitNosId, sectionName: 'Hydrant', quantity: '1', sortOrder: 3 },
        ],
      }, 'req-depth2'),
    ).rejects.toMatchObject({ statusCode: 422 });

    // Stale rowVersion -> 409 Conflict
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevisionById: vi.fn().mockResolvedValue({ id: boqId, designJobId: jobId, status: 'draft', rowVersion: 2 }),
      findActiveItemsByIds: vi.fn().mockResolvedValue([
        { id: item1Id, code: 'HYD-01', name: 'Hydrant Valve', specification: 'IS 5290', unitId: unitNosId, unitSymbol: 'Nos', allowFractional: false },
        { id: item2Id, code: 'ACC-01', name: 'Flange Nut Bolt Kit', specification: 'SS304', unitId: unitNosId, unitSymbol: 'Nos', allowFractional: true },
      ]),
      bumpRevisionForSync: vi.fn().mockResolvedValue(undefined),
    } as never);

    await expect(
      service.syncBoqLines(designerPrincipal, boqId, {
        rowVersion: 1,
        lines: [
          { clientId: parentClientId, parentClientId: null, lineVisibility: 'customer', itemId: item1Id, unitId: unitNosId, sectionName: 'Hydrant', quantity: '2', sortOrder: 1 },
        ],
      }, 'req-stale-sync'),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Successful 2-pass atomic sync (parent created first, child mapped to parent's persisted id)
    const offsetBoqLineOrders = vi.fn().mockResolvedValue(undefined);
    const createLine = vi.fn()
      .mockResolvedValueOnce({ id: line1Id, rowVersion: 1 })
      .mockResolvedValueOnce({ id: childId, rowVersion: 1 });
    const deleteBoqLinesNotIn = vi.fn().mockResolvedValue(undefined);
    const listLines = vi.fn().mockResolvedValue([
      { ...makeLine(line1Id, 1, item1Id, '2.0000', 'Hydrant'), parentLineId: null, lineVisibility: 'customer' },
      { ...makeLine(childId, 2, item2Id, '8.0000', 'Hydrant'), parentLineId: line1Id, lineVisibility: 'internal_bundled' },
    ]);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevisionById: vi.fn().mockResolvedValue({ id: boqId, designJobId: jobId, status: 'returned', rowVersion: 2 }),
      findActiveItemsByIds: vi.fn().mockResolvedValue([
        { id: item1Id, code: 'HYD-01', name: 'Hydrant Valve', specification: 'IS 5290', unitId: unitNosId, unitSymbol: 'Nos', allowFractional: false },
        { id: item2Id, code: 'ACC-01', name: 'Flange Nut Bolt Kit', specification: 'SS304', unitId: unitNosId, unitSymbol: 'Nos', allowFractional: true },
      ]),
      bumpRevisionForSync: vi.fn().mockResolvedValue({ id: boqId, rowVersion: 3 }),
      listLineIds: vi.fn().mockResolvedValue([]),
      offsetBoqLineOrders,
      createLine,
      updateLineRow: vi.fn().mockResolvedValue(undefined),
      deleteBoqLinesNotIn,
      addContributor: vi.fn().mockResolvedValue(undefined),
      listLines,
      listLineMeta: vi.fn().mockResolvedValue([]),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const synced = await service.syncBoqLines(designerPrincipal, boqId, {
      rowVersion: 2,
      lines: [
        { clientId: parentClientId, parentClientId: null, lineVisibility: 'customer', itemId: item1Id, unitId: unitNosId, sectionName: 'Hydrant', quantity: '2', sortOrder: 1 },
        { clientId: childClientId, parentClientId, lineVisibility: 'internal_bundled', itemId: item2Id, unitId: unitNosId, sectionName: 'Hydrant', quantity: '8', sortOrder: 2 },
      ],
    }, 'req-sync-ok');

    expect(synced.rowVersion).toBe(3);
    expect(offsetBoqLineOrders).toHaveBeenCalledTimes(1);
    expect(createLine).toHaveBeenNthCalledWith(2, expect.objectContaining({
      parentLineId: line1Id,
      lineVisibility: 'internal_bundled',
      lineNumber: 2,
    }));
    expect(deleteBoqLinesNotIn).toHaveBeenCalledWith(companyId, boqId, [line1Id, childId]);
    expect(synced.technicalLines).toHaveLength(2);
  });

  it('syncBoqLines clears stale estimate_cost_lines snapshots when itemId changes in draft/returned', async () => {
    const service = makeService();
    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    const clearEstimateSnapshotsForBoqLines = vi.fn().mockResolvedValue(1);
    const updateLineUnchecked = vi.fn().mockResolvedValue({ id: line1Id, rowVersion: 2 });
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevisionById: vi.fn().mockResolvedValue({ id: boqId, designJobId: jobId, status: 'draft', rowVersion: 1 }),
      findActiveItemsByIds: vi.fn().mockResolvedValue([
        { id: item2Id, code: 'PMP-ELCX-032', name: 'New Pump 75 HP', specification: 'Spec', categoryName: 'Pumps', unitId: unitNosId, unitSymbol: 'Nos', allowFractional: false },
      ]),
      bumpRevisionForSync: vi.fn().mockResolvedValue({ id: boqId, rowVersion: 2 }),
      listLines: vi.fn()
        .mockResolvedValueOnce([makeLine(line1Id, 1, item1Id, '1.0000', 'Pump House')])
        .mockResolvedValueOnce([makeLine(line1Id, 1, item2Id, '1.0000', 'Pump House')]),
      offsetBoqLineOrders: vi.fn().mockResolvedValue(undefined),
      updateLineUnchecked,
      clearEstimateSnapshotsForBoqLines,
      deleteBoqLinesNotIn: vi.fn().mockResolvedValue(undefined),
      addContributor: vi.fn().mockResolvedValue(undefined),
      listLineMeta: vi.fn().mockResolvedValue([]),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const res = await service.syncBoqLines(designerPrincipal, boqId, {
      rowVersion: 1,
      lines: [
        {
          id: line1Id,
          clientId: line1Id,
          parentClientId: null,
          lineVisibility: 'customer',
          itemId: item2Id,
          unitId: unitNosId,
          sectionName: 'Pump House',
          quantity: '1',
          sortOrder: 1,
        },
      ],
    }, 'req-swap-item');

    expect(res.rowVersion).toBe(2);
    expect(updateLineUnchecked).toHaveBeenCalledWith(companyId, boqId, line1Id, expect.objectContaining({
      itemId: item2Id,
      brand: null,
      model: null,
    }));
    expect(clearEstimateSnapshotsForBoqLines).toHaveBeenCalledWith(companyId, boqId, [line1Id]);
  });

  it('duplicateLines clones customer parent + bundled child rows sequentially and exportTechnicalExcel emits valid XLSX', async () => {
    const service = makeService();
    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue(mockJob()),
    } as never);
    const parentLine = makeLine(line1Id, 1, item1Id, '2.0000', 'Hydrant');
    const childLine = {
      ...makeLine(line2Id, 2, item2Id, '4.0000', 'Hydrant'),
      parentLineId: line1Id,
      lineVisibility: 'internal_bundled' as const,
    };
    const clonedParentId = '00000000-0000-4000-8000-000000000091';
    const clonedChildId = '00000000-0000-4000-8000-000000000092';
    const createLine = vi.fn()
      .mockResolvedValueOnce({ ...parentLine, id: clonedParentId })
      .mockResolvedValueOnce({ ...childLine, id: clonedChildId, parentLineId: clonedParentId });
    const renumberLines = vi.fn().mockResolvedValue(undefined);
    const repoMock = {
      findRevision: vi.fn().mockResolvedValue({
        id: boqId,
        designJobId: jobId,
        revisionNumber: 1,
        title: 'BOQ R1',
        status: 'draft',
        estimateCurrency: 'INR',
        sectionOrderJsonb: ['Hydrant'],
        rowVersion: 1,
      }),
      listRevisions: vi.fn().mockResolvedValue([{
        id: boqId,
        designJobId: jobId,
        revisionNumber: 1,
        title: 'BOQ R1',
        status: 'draft',
        estimateCurrency: 'INR',
        sectionOrderJsonb: ['Hydrant'],
        templateId: null,
        createdByUserId: designerPrincipal.userId,
        submittedByUserId: null,
        rowVersion: 2,
      }]),
      listActiveTemplatesSummary: vi.fn().mockResolvedValue([]),
      listEligibleDesignRevisions: vi.fn().mockResolvedValue([]),
      listActiveCategoriesAndFamilies: vi.fn().mockResolvedValue({ categories: [], families: [] }),
      listReviews: vi.fn().mockResolvedValue([]),
      bumpRevisionForSync: vi.fn().mockResolvedValue({ id: boqId, rowVersion: 2 }),
      listLines: vi.fn().mockResolvedValue([parentLine, childLine]),
      offsetBoqLineOrders: vi.fn().mockResolvedValue(undefined),
      createLine,
      renumberLines,
      addContributor: vi.fn().mockResolvedValue(undefined),
      listLineMeta: vi.fn().mockResolvedValue([]),
    };
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue(repoMock as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const dupResult = await service.duplicateLines(designerPrincipal, jobId, boqId, {
      expectedVersion: 1,
      lineIds: [line1Id],
    }, 'req-dup-lines');

    expect(dupResult.rowVersion).toBe(2);
    expect(createLine).toHaveBeenCalledTimes(2);
    expect(renumberLines).toHaveBeenCalledWith(companyId, boqId, [
      line1Id,
      childLine.id,
      clonedParentId,
      clonedChildId,
    ]);

    const xlsxResult = await service.exportTechnicalExcel(designerPrincipal, jobId, boqId);
    expect(xlsxResult.filename).toBe('BOQ-R1-Technical.xlsx');
    expect(xlsxResult.buffer.subarray(0, 2).toString('utf8')).toBe('PK');
  });
});
