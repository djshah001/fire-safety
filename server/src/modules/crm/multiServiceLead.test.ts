import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { leadInputSchema, leadUpdateSchema } from './crm.schemas.js';
import { CrmService } from './crm.service.js';

describe('Multi-Service Leads & Update Validation', () => {
  const companyId = 'b0000000-0000-4000-8000-000000000001';
  const userId = 'a0000000-0000-4000-8000-000000000010';
  const leadId = 'c0000000-0000-4000-8000-000000000001';
  const sectorId = 'd0000000-0000-4000-8000-000000000001';
  const purposeId = 'e0000000-0000-4000-8000-000000000001';
  const svc1 = 'f0000000-0000-4000-8000-000000000001';
  const svc2 = 'f0000000-0000-4000-8000-000000000002';
  const svc3 = 'f0000000-0000-4000-8000-000000000003';
  const svcInactive = 'f0000000-0000-4000-8000-000000000099';

  const principal: AuthenticatedPrincipal = {
    sessionId: 'sess-1',
    userId,
    companyId,
    name: 'Sales Exec',
    email: 'sales@test',
    mustChangePassword: false,
    grants: [
      { permissionCode: 'crm.lead.read', scopeKind: 'company', scopeId: null, source: 'role' },
      { permissionCode: 'crm.lead.write', scopeKind: 'company', scopeId: null, source: 'role' },
    ],
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deduplicates serviceCategoryIds preserving order and maintains backward compat with single serviceCategoryId', () => {
    const base = {
      inquiryName: 'Multi Service Inquiry',
      contactName: 'Ramesh Mehta',
      phone: '9876543210',
      source: 'Website',
      sectorId,
      purposeId,
    };

    const withArray = leadInputSchema.parse({
      ...base,
      serviceCategoryId: svc3,
      serviceCategoryIds: [svc1, svc2, svc1, svc3],
    });
    expect(withArray.serviceCategoryIds).toEqual([svc1, svc2, svc3]);

    const legacySingle = leadInputSchema.parse({
      ...base,
      serviceCategoryId: svc2,
    });
    expect(legacySingle.serviceCategoryId).toBe(svc2);
    expect(legacySingle.serviceCategoryIds).toBeUndefined();

    expect(() =>
      leadUpdateSchema.parse({
        expectedVersion: 1,
        serviceCategoryIds: [],
      }),
    ).toThrow(/at least one service/i);
  });

  it('validates company ownership + active status and syncs primary service_category_id on create and update', async () => {
    const replaceLeadServiceCategories = vi.fn().mockResolvedValue(undefined);
    const updateLead = vi.fn().mockResolvedValue({
      id: leadId,
      companyId,
      serviceCategoryId: svc2,
      rowVersion: 2,
    });
    const findLead = vi.fn().mockResolvedValue({
      id: leadId,
      companyId,
      leadNumber: 'FS-LD-001',
      phone: '9876543210',
      email: null,
      serviceCategoryId: svc1,
      serviceCategoryIds: [svc1, svcInactive],
      serviceCategories: [
        { id: svc1, code: 'HYD', name: 'Hydrant', isActive: true },
        { id: svcInactive, code: 'OLD', name: 'Legacy', isActive: false },
      ],
      rowVersion: 1,
      sectorId,
      purposeId,
    });

    vi.spyOn(await import('./crm.repository.js'), 'createCrmRepository').mockReturnValue({
      findMarketSector: vi.fn().mockResolvedValue({ id: sectorId, status: 'active' }),
      findLeadPurpose: vi.fn().mockResolvedValue({ id: purposeId, status: 'active' }),
      findActiveUser: vi.fn().mockResolvedValue({ id: userId, name: 'Sales Exec', status: 'active' }),
      findDuplicateHints: vi.fn().mockResolvedValue([]),
      findServiceCategoriesByIds: vi.fn().mockImplementation(async (_cid: string, ids: string[]) =>
        ids.map((id) => ({
          id,
          code: id === svcInactive ? 'OLD' : 'ACT',
          name: id === svcInactive ? 'Legacy' : 'Active',
          status: id === svcInactive ? 'inactive' : 'active',
        })),
      ),
      findLead,
      updateLead,
      replaceLeadServiceCategories,
      listLeadMembers: vi.fn().mockResolvedValue([]),
      addLeadMembers: vi.fn().mockResolvedValue(undefined),
      allocateLeadNumber: vi.fn().mockResolvedValue('FS-LD-009'),
      createLead: vi.fn().mockResolvedValue({ id: leadId, companyId, serviceCategoryId: svc1 }),
    } as never);
    vi.spyOn(await import('../auth/auth.repository.js'), 'createAuthRepository').mockReturnValue({
      appendAuditEvent: vi.fn().mockResolvedValue({}),
    } as never);

    const service = new CrmService({
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
    } as never);

    // Reject newly adding an inactive service on create
    await expect(
      service.createLead(
        principal,
        leadInputSchema.parse({
          inquiryName: 'Test Lead',
          contactName: 'Amit',
          phone: '9876543210',
          source: 'Website',
          sectorId,
          purposeId,
          serviceCategoryIds: [svcInactive],
        }),
        'req-create-bad',
      ),
    ).rejects.toMatchObject({ statusCode: 422 });

    // Create with active [svc1, svc2] syncs primary svc1
    await service.createLead(
      principal,
      leadInputSchema.parse({
        inquiryName: 'Test Lead',
        contactName: 'Amit',
        phone: '9876543210',
        source: 'Website',
        sectorId,
        purposeId,
        serviceCategoryIds: [svc1, svc2],
      }),
      'req-create-ok',
    );
    expect(replaceLeadServiceCategories).toHaveBeenCalledWith(companyId, leadId, [svc1, svc2]);

    // Update keeping previously attached inactive service passes and updates primary to svc2
    await service.updateLead(
      principal,
      leadId,
      leadUpdateSchema.parse({ expectedVersion: 1, serviceCategoryIds: [svc2, svcInactive] }),
      'req-upd-ok',
    );
    expect(updateLead).toHaveBeenCalledWith(
      companyId,
      leadId,
      1,
      expect.objectContaining({ serviceCategoryId: svc2, updatedByUserId: userId }),
      expect.any(Date),
    );
    expect(replaceLeadServiceCategories).toHaveBeenLastCalledWith(companyId, leadId, [svc2, svcInactive]);
  });
});
