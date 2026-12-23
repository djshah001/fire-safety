import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { BoqService } from './boq.service.js';
import { EngineeringService } from './engineering.service.js';

const companyId = 'b0000000-0000-4000-8000-000000000001';
const jobId = 'c0000000-0000-4000-8000-000000000001';
const revId = 'd0000000-0000-4000-8000-000000000001';
const boqId = 'e0000000-0000-4000-8000-000000000001';
const headId = 'a0000000-0000-4000-8000-000000000001';
const peerHeadId = 'a0000000-0000-4000-8000-000000000002';
const sectorId = '10000000-0000-4000-8000-000000000001';
const item1Id = '20000000-0000-4000-8000-000000000001';
const templateId = '30000000-0000-4000-8000-000000000001';

const headPrincipal: AuthenticatedPrincipal = {
  sessionId: 'sess-dh1',
  userId: headId,
  companyId,
  name: 'Design Head 1',
  email: 'dh1@test',
  mustChangePassword: false,
  grants: [
    { permissionCode: 'engineering.design.write', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'engineering.design.assign_engineer', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'engineering.design.review', scopeKind: 'company', scopeId: null, source: 'role' },
    { permissionCode: 'engineering.boq.template.manage', scopeKind: 'company', scopeId: null, source: 'role' },
  ],
};

const peerHeadPrincipal: AuthenticatedPrincipal = {
  sessionId: 'sess-dh2',
  userId: peerHeadId,
  companyId,
  name: 'Design Head 2',
  email: 'dh2@test',
  mustChangePassword: false,
  grants: [
    { permissionCode: 'engineering.design.review', scopeKind: 'company', scopeId: null, source: 'role' },
  ],
};

describe('Design Head Self-Assignment & BOQ Template Service Logic', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows assigned Design Head self-assignment with 2-day clock and selfAssigned audit metadata', async () => {
    const appendAuditEvent = vi.fn().mockResolvedValue({});
    const assignDesigner = vi.fn().mockResolvedValue({
      id: jobId,
      designHeadUserId: headId,
      designerUserId: headId,
      status: 'authorized',
      rowVersion: 2,
    });
    const enqueueDeadline = vi.fn().mockResolvedValue(undefined);
    const notifyCreate = vi.fn().mockResolvedValue({});

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({
        id: jobId,
        title: 'Plant Hydrant',
        status: 'awaiting_designer',
        designHeadUserId: headId,
        designerUserId: null,
        rowVersion: 1,
      }),
      assignDesigner,
      enqueueDeadline,
    } as never);
    vi.spyOn(await import('../crm/crm.repository.js'), 'createCrmRepository').mockReturnValue({
      listEligibleUsers: vi.fn().mockResolvedValue([
        { id: headId, name: 'Design Head 1', email: 'dh1@test', isOnLeave: false },
      ]),
      findEligibleUser: vi.fn().mockResolvedValue({ id: headId, name: 'Design Head 1', email: 'dh1@test' }),
    } as never);
    vi.spyOn(await import('../notifications/notification.repository.js'), 'createNotificationRepository').mockReturnValue({
      create: notifyCreate,
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent,
    } as never);

    const service = new EngineeringService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
    } as never);

    const eligible = await service.listEligibleDesigners(headPrincipal, jobId);
    expect(eligible[0]).toMatchObject({ id: headId, isAssignedDesignHead: true });

    const assigned = await service.assignDesigner(
      headPrincipal,
      jobId,
      { designerUserId: headId, expectedVersion: 1 },
      'req-self-assign',
    );
    expect(assigned.designerUserId).toBe(headId);
    expect(enqueueDeadline).toHaveBeenCalledTimes(1);
    expect(notifyCreate).not.toHaveBeenCalled();
    expect(appendAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'engineering.design_engineer_assigned',
        metadata: { designerUserId: headId, selfAssigned: true },
      }),
    );
  });

  it('preserves B-09 anti-self-approval while allowing another engineering.design.review user to approve self-submitted work', async () => {
    const transitionDesign = vi.fn().mockResolvedValue({ id: revId, status: 'internally_approved' });
    const updateJobStatus = vi.fn().mockResolvedValue(true);

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({
        id: jobId,
        title: 'Self-Assigned Design',
        status: 'submitted',
        designHeadUserId: headId,
        designerUserId: headId,
        rowVersion: 3,
      }),
      findRevision: vi.fn().mockResolvedValue({
        id: revId,
        status: 'submitted',
        createdByUserId: headId,
        submittedByUserId: headId,
        rowVersion: 1,
      }),
      transitionRevision: transitionDesign,
      updateJobStatus,
      createReviewAction: vi.fn().mockResolvedValue({}),
    } as never);
    vi.spyOn(await import('../notifications/notification.repository.js'), 'createNotificationRepository').mockReturnValue({
      create: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue([]),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const engService = new EngineeringService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
    } as never);

    await expect(
      engService.reviewRevision(
        headPrincipal,
        jobId,
        revId,
        { decision: 'approved', expectedVersion: 1 },
        'req-self-approve-fail',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const approved = await engService.reviewRevision(
      peerHeadPrincipal,
      jobId,
      revId,
      { decision: 'approved', expectedVersion: 1 },
      'req-peer-approve-ok',
    );
    expect(approved.status).toBe('internally_approved');

    // BOQ Design Head Review anti-self-approval + peer approval
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findRevision: vi.fn().mockResolvedValue({
        id: boqId,
        status: 'design_head_review',
        createdByUserId: headId,
        submittedByUserId: headId,
        templateId,
        rowVersion: 2,
      }),
      hasContributor: vi.fn().mockResolvedValue(false),
      transitionRevision: vi.fn().mockResolvedValue({ id: boqId, status: 'approved' }),
      createReview: vi.fn().mockResolvedValue({}),
    } as never);

    const boqService = new BoqService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
    } as never);

    await expect(
      boqService.reviewBoq(
        headPrincipal,
        jobId,
        boqId,
        { decision: 'approved', expectedVersion: 2 },
        'req-boq-self-fail',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const boqApproved = await boqService.reviewBoq(
      peerHeadPrincipal,
      jobId,
      boqId,
      { decision: 'approved', expectedVersion: 2 },
      'req-boq-peer-ok',
    );
    expect(boqApproved.status).toBe('approved');
  });

  it('rejects fractional defaultQuantity on whole-number units and clones templates as draft without rates', async () => {
    const createTemplate = vi.fn().mockResolvedValue({
      id: '30000000-0000-4000-8000-000000000002',
      sectorId,
      code: 'TPL-COPY',
      name: 'Industrial Standard (Copy)',
      status: 'draft',
    });
    const replaceTemplateItems = vi.fn().mockResolvedValue(undefined);

    vi.spyOn(await import('../crm/crm.repository.js'), 'createCrmRepository').mockReturnValue({
      findMarketSector: vi.fn().mockResolvedValue({ id: sectorId, status: 'active' }),
      findLeadPurpose: vi.fn().mockResolvedValue(undefined),
    } as never);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      findActiveItem: vi.fn().mockResolvedValue({
        id: item1Id,
        name: 'Hydrant Valve',
        unitName: 'Numbers',
        allowFractional: false,
      }),
      findTemplate: vi.fn().mockResolvedValue({
        id: templateId,
        sectorId,
        purposeId: null,
        code: 'TPL-IND',
        name: 'Industrial Standard',
        description: 'Tech scope',
        costingUserId: null,
        purchaseHeadUserId: null,
        adminApproverUserId: null,
        status: 'active',
      }),
      findTemplateByCode: vi.fn().mockResolvedValue(undefined),
      listTemplateItems: vi.fn().mockResolvedValue([
        {
          id: 'line-1',
          itemId: item1Id,
          section: 'Hydrant',
          sortOrder: 1,
          defaultQuantity: '4.0000',
          notes: 'PN16 flanged',
          itemCode: 'VAL-01',
          itemName: 'Hydrant Valve',
          unitId: 'u-1',
          unitSymbol: 'Nos',
          allowFractional: false,
        },
      ]),
      createTemplate,
      replaceTemplateItems,
      findTemplateDetail: vi.fn().mockResolvedValue({
        id: '30000000-0000-4000-8000-000000000002',
        name: 'Industrial Standard (Copy)',
        status: 'draft',
      }),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const boqService = new BoqService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
    } as never);

    await expect(
      boqService.saveTemplate(
        headPrincipal,
        undefined,
        {
          sectorId,
          name: 'Bad Fractional',
          items: [{ itemId: item1Id, section: 'Hydrant', defaultQuantity: '1.5', notes: null }],
        },
        'req-bad-qty',
      ),
    ).rejects.toMatchObject({ statusCode: 422 });

    const cloned = await boqService.cloneTemplate(headPrincipal, templateId, {}, 'req-clone');
    expect(cloned.status).toBe('draft');
    expect(createTemplate).toHaveBeenCalledWith(expect.objectContaining({ status: 'draft' }));
    expect(replaceTemplateItems).toHaveBeenCalledWith(
      companyId,
      '30000000-0000-4000-8000-000000000002',
      [{ itemId: item1Id, section: 'Hydrant', defaultQuantity: '4.0000', notes: 'PN16 flanged' }],
    );
  });

  it('blocks creating another BOQ revision once a BOQ is approved (including for system_admin)', async () => {
    const adminPrincipal: AuthenticatedPrincipal = {
      sessionId: 'sess-admin',
      userId: 'a0000000-0000-4000-8000-000000000099',
      companyId,
      name: 'Admin',
      email: 'admin@test',
      mustChangePassword: false,
      grants: [{ permissionCode: 'system.access.all', scopeKind: 'company', scopeId: null, source: 'role' }],
    };

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({
        id: jobId,
        title: 'Approved BOQ Job',
        status: 'customer_approved',
        designerUserId: headId,
        designHeadUserId: headId,
        rowVersion: 4,
      }),
      findRevision: vi.fn().mockResolvedValue({ id: revId, status: 'customer_approved' }),
    } as never);
    vi.spyOn(await import('./boq.repository.js'), 'createBoqRepository').mockReturnValue({
      listRevisions: vi.fn().mockResolvedValue([
        {
          id: boqId,
          designJobId: jobId,
          designRevisionId: revId,
          revisionNumber: 1,
          status: 'approved',
          templateId,
          createdByUserId: headId,
          submittedByUserId: headId,
        },
      ]),
      listActiveTemplatesSummary: vi.fn().mockResolvedValue([]),
      listEligibleDesignRevisions: vi.fn().mockResolvedValue([
        { id: revId, revisionNumber: 1, title: 'R1', status: 'customer_approved' },
      ]),
      listLines: vi.fn().mockResolvedValue([]),
      listLineMeta: vi.fn().mockResolvedValue([]),
      listReviews: vi.fn().mockResolvedValue([]),
      findActiveTemplateForJob: vi.fn().mockResolvedValue({ template: { id: templateId, name: 'Std' } }),
      listTemplateItems: vi.fn().mockResolvedValue([
        { itemId: item1Id, itemStatus: 'active', unitStatus: 'active' },
      ]),
    } as never);

    const boqService = new BoqService({} as never);
    const wsAdmin = await boqService.getWorkspace(adminPrincipal, jobId);
    expect(wsAdmin.canCreateBoq).toBe(false);

    await expect(
      boqService.createRevision(
        adminPrincipal,
        jobId,
        { designRevisionId: revId, title: 'BOQ R2', changeSummary: 'Should fail' },
        'req-boq-dup-admin',
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    await expect(
      boqService.createRevision(
        headPrincipal,
        jobId,
        { designRevisionId: revId, title: 'BOQ R2', changeSummary: 'Should fail' },
        'req-boq-dup-des',
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('allows design revision submission with PDF-only or CAD-only, and rejects when neither is attached', async () => {
    const appendAuditEvent = vi.fn().mockResolvedValue({});
    const transitionRevision = vi.fn().mockResolvedValue({ id: revId, revisionNumber: 1, status: 'submitted' });
    const submitJobForReview = vi.fn().mockResolvedValue(true);
    const listFiles = vi.fn();

    vi.spyOn(await import('./engineering.repository.js'), 'createEngineeringRepository').mockReturnValue({
      findJob: vi.fn().mockResolvedValue({
        id: jobId,
        title: 'Plant Hydrant',
        status: 'in_progress',
        designHeadUserId: peerHeadId,
        designerUserId: headId,
        rowVersion: 1,
      }),
      findRevision: vi.fn().mockResolvedValue({ id: revId, revisionNumber: 1, status: 'draft' }),
      listFiles,
      transitionRevision,
      submitJobForReview,
    } as never);
    vi.spyOn(await import('../notifications/notification.repository.js'), 'createNotificationRepository').mockReturnValue({
      create: vi.fn().mockResolvedValue({}),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent,
    } as never);

    const fakeDb = {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeDb),
    };
    const engService = new EngineeringService(fakeDb as never);

    // 0 files -> 422
    listFiles.mockResolvedValueOnce([]);
    await expect(engService.submitRevision(headPrincipal, jobId, revId, 1, 'req-empty')).rejects.toMatchObject({
      statusCode: 422,
    });

    // PDF only -> passes
    listFiles.mockResolvedValueOnce([{ id: 'f-pdf', kind: 'pdf' }]);
    const pdfOnly = await engService.submitRevision(headPrincipal, jobId, revId, 1, 'req-pdf-only');
    expect(pdfOnly.status).toBe('submitted');

    // CAD only -> passes
    listFiles.mockResolvedValueOnce([{ id: 'f-cad', kind: 'cad' }]);
    const cadOnly = await engService.submitRevision(headPrincipal, jobId, revId, 1, 'req-cad-only');
    expect(cadOnly.status).toBe('submitted');
  });
});
