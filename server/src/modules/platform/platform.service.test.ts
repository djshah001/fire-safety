import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createApp } from '../../app.js';
import { env } from '../../config/env.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { countBusinessDaysBetween, platformRepository } from './platform.repository.js';
import { approvalsQuerySchema, searchQuerySchema } from './platform.schemas.js';
import { platformService } from './platform.service.js';
import { crmLifecycleService } from '../crm/crmLifecycle.service.js';
import { adminOpsService } from '../admin/adminOps.service.js';
import { buildQuotationHtml, quotationFooter } from '../engineering/quotation.template.js';
import { buildInvoiceHtml, invoiceFooter } from '../../infrastructure/documents/invoice.template.js';
import { buildAmcReportHtml, amcReportFooter } from '../../infrastructure/documents/amcReport.template.js';

function makePrincipal(
  overrides: Partial<AuthenticatedPrincipal> = {},
  permissions: string[] = ['crm.lead.read', 'project.read'],
): AuthenticatedPrincipal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    companyId: '22222222-2222-4222-8222-222222222222',
    name: 'Test User',
    email: 'test@example.test',
    mustChangePassword: false,
    sessionId: '33333333-3333-4333-8333-333333333333',
    grants: permissions.map((code) => ({
      permissionCode: code,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
    ...overrides,
  };
}

describe('Platform Finalization — Unit & Security Invariants', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('computes business days in Asia/Kolkata accurately skipping weekends', () => {
    const fridayMorning = new Date('2026-11-27T04:30:00.000Z'); // Fri 10:00 IST
    const fridayEvening = new Date('2026-11-27T12:00:00.000Z'); // Fri 17:30 IST
    const mondayMorning = new Date('2026-11-30T04:30:00.000Z'); // Mon 10:00 IST
    const wednesdayMorning = new Date('2026-12-02T04:30:00.000Z'); // Wed 10:00 IST

    expect(countBusinessDaysBetween(fridayMorning, fridayEvening)).toBe(0);
    expect(countBusinessDaysBetween(fridayMorning, mondayMorning)).toBe(1);
    expect(countBusinessDaysBetween(mondayMorning, wednesdayMorning)).toBe(2);
  });

  it('validates searchQuerySchema & approvalsQuerySchema filters strictly', () => {
    expect(() => searchQuerySchema.parse({ q: '   ' })).toThrow();
    const parsedSearch = searchQuerySchema.parse({ q: 'hydrant', types: 'leads,invoices,invalid_type' });
    expect(parsedSearch.types).toEqual(['leads', 'invoices']);

    const parsedInbox = approvalsQuerySchema.parse({ module: 'finance', limit: '50' });
    expect(parsedInbox).toEqual({ module: 'finance', limit: 50 });
  });

  it('passes strict ScopeContext from Principal into platformRepository.globalSearch', async () => {
    const spy = vi.spyOn(platformRepository, 'globalSearch').mockResolvedValue({
      groups: [],
      total: 0,
    });

    const nonAdmin = makePrincipal({}, ['crm.lead.read', 'project.read']);
    await platformService.search(nonAdmin, 'pump', ['leads', 'invoices']);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: nonAdmin.companyId,
        userId: nonAdmin.userId,
        isAdmin: false,
      }),
      'pump',
      ['leads', 'invoices'],
    );

    const admin = makePrincipal({}, ['system.access.all']);
    await platformService.search(admin, 'pump', ['invoices']);
    expect(spy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isAdmin: true }),
      'pump',
      ['invoices'],
    );
  });

  it('rejects customer self-merge and enforces authorizeDesign permission for direct opportunities', async () => {
    const salesUser = makePrincipal({}, ['crm.customer.merge', 'crm.lead.qualify']);
    const sameId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    await expect(
      crmLifecycleService.previewCustomerMerge(salesUser, sameId, sameId),
    ).rejects.toThrow('different');

    await expect(
      crmLifecycleService.mergeCustomers(
        salesUser,
        {
          sourceCustomerId: sameId,
          targetCustomerId: sameId,
          expectedTargetVersion: 1,
          reason: 'Duplicate merge attempt',
        },
        'req-1',
      ),
    ).rejects.toThrow('different');

    await expect(
      crmLifecycleService.createCustomerOpportunity(
        salesUser,
        sameId,
        {
          title: 'Phase 2 Expansion',
          authorizeDesign: true,
          designHeadUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          surveyRequested: false,
        },
        'req-2',
      ),
    ).rejects.toThrow('permission');
  });

  it('blocks self-disable, self-handover, and unauthorized forceUnassign in AdminOpsService', async () => {
    const admin = makePrincipal({}, ['system.access.all', 'identity.users.manage']);
    const nonAdminMgr = makePrincipal(
      { userId: '99999999-9999-4999-8999-999999999999' },
      ['identity.users.manage'],
    );

    await expect(
      adminOpsService.deactivateEmployeeWithHandover(
        admin,
        admin.userId,
        { rowVersion: 1, reason: 'Cannot disable self' },
        'req-3',
      ),
    ).rejects.toThrow('own signed-in');

    await expect(
      adminOpsService.deactivateEmployeeWithHandover(
        admin,
        '88888888-8888-4888-8888-888888888888',
        {
          rowVersion: 1,
          reason: 'Exit',
          reassignToUserId: '88888888-8888-4888-8888-888888888888',
        },
        'req-4',
      ),
    ).rejects.toThrow('different active employee');

    await expect(
      adminOpsService.deactivateEmployeeWithHandover(
        nonAdminMgr,
        '88888888-8888-4888-8888-888888888888',
        {
          rowVersion: 1,
          reason: 'Exit',
          forceUnassign: true,
        },
        'req-5',
      ),
    ).rejects.toThrow('System Administrator');
  });

  it('toggles DEMO banners vs official letterhead output cleanly via isProductionCommercialEnabled', () => {
    const sampleLine = {
      lineNumber: 1,
      itemCode: 'HYD-01',
      itemName: 'Hydrant Valve',
      specification: 'SS 63mm',
      brandName: 'Standard',
      quantity: '2',
      unitSymbol: 'Nos',
      unitRate: '1000',
      supplyRate: '1000',
      labourRate: '0',
      miscellaneousRate: '0',
      markupPercent: '0',
      markupAmount: '0',
      quotedUnitRate: '1000',
      discountAmount: '0',
      lineTotal: '2000',
    };

    const qDemo = buildQuotationHtml({
      quotationNumber: 'QTN-001',
      revisionNumber: 1,
      customerName: 'Acme Corp',
      title: 'Hydrant',
      currency: 'INR',
      validityDays: 30,
      exclusions: '',
      deliveryTerms: '7 days',
      paymentTerms: '100%',
      subtotal: '2000',
      lineDiscountTotal: '0',
      additionalDiscount: '0',
      taxLabel: 'GST',
      taxAmount: '360',
      roundingAdjustment: '0',
      grandTotal: '2360',
      lines: [sampleLine],
      isProductionCommercialEnabled: false,
    });
    expect(qDemo).toContain('DEMO / NOT FOR PRODUCTION');

    const qProd = buildQuotationHtml({
      quotationNumber: 'QTN-001',
      revisionNumber: 1,
      customerName: 'Acme Corp',
      title: 'Hydrant',
      currency: 'INR',
      validityDays: 30,
      exclusions: '',
      deliveryTerms: '7 days',
      paymentTerms: '100%',
      subtotal: '2000',
      lineDiscountTotal: '0',
      additionalDiscount: '0',
      taxLabel: 'GST',
      taxAmount: '360',
      roundingAdjustment: '0',
      grandTotal: '2360',
      lines: [sampleLine],
      details: { senderName: 'Fire Safety India Pvt Ltd', senderGstin: '24AAAAA0000A1Z5' },
      isProductionCommercialEnabled: true,
    });
    expect(qProd).not.toContain('DEMO / NOT FOR PRODUCTION');
    expect(quotationFooter({
      quotationNumber: 'QTN-001',
      revisionNumber: 1,
      customerName: 'Acme Corp',
      title: 'Hydrant',
      currency: 'INR',
      validityDays: 30,
      exclusions: '',
      deliveryTerms: '7 days',
      paymentTerms: '100%',
      subtotal: '2000',
      lineDiscountTotal: '0',
      additionalDiscount: '0',
      taxLabel: 'GST',
      taxAmount: '360',
      roundingAdjustment: '0',
      grandTotal: '2360',
      lines: [],
      details: { senderGstin: '24AAAAA0000A1Z5' },
      isProductionCommercialEnabled: true,
    })).toContain('24AAAAA0000A1Z5');

    const invBase = {
      invoiceNumber: 'INV-2026-00001',
      status: 'issued',
      invoiceDate: '2026-11-29',
      dueDate: '2026-12-15',
      currency: 'INR',
      companyName: 'Fire Safety India Pvt Ltd',
      companyGstin: '24AAAAA0000A1Z5',
      projectNumber: 'PRJ-001',
      projectTitle: 'Plant Hydrant',
      customer: { displayName: 'Acme Corp' },
      subtotal: '1000.00',
      discountAmount: '0.00',
      taxAmount: '180.00',
      retentionAmount: '0.00',
      roundingAdjustment: '0.00',
      grandTotal: '1180.00',
      taxBreakdown: [],
      lines: [],
    };
    expect(buildInvoiceHtml({ ...invBase, isProductionCommercialEnabled: false })).toContain('Provisional / Demo Invoice');
    expect(buildInvoiceHtml({ ...invBase, isProductionCommercialEnabled: true })).not.toContain('Provisional / Demo Invoice');
    expect(invoiceFooter({ ...invBase, isProductionCommercialEnabled: true })).toContain('24AAAAA0000A1Z5');

    const amcBase = {
      visitNumber: 'AMCV-001',
      amcNumber: 'AMC-001',
      contractType: 'comprehensive' as const,
      status: 'verified',
      scheduledDate: '2026-11-29',
      actualVisitDate: '2026-11-29',
      companyName: 'Fire Safety India Pvt Ltd',
      customer: { displayName: 'Acme Corp' },
      site: { name: 'Main Plant', address: 'GIDC' },
      technicianName: 'Tech',
      checklistResults: [],
      sparesConsumed: [],
    };
    expect(buildAmcReportHtml({ ...amcBase, isProductionCommercialEnabled: false })).toContain('Demonstration / Local Development Output');
    expect(buildAmcReportHtml({ ...amcBase, isProductionCommercialEnabled: true })).not.toContain('Demonstration / Local Development Output');
    expect(amcReportFooter({ ...amcBase, isProductionCommercialEnabled: true })).not.toContain('PROVISIONAL DEMO');
  });

  it('redacts sensitive company fields on unauthenticated bootstrap and exposes capabilities when authenticated', async () => {
    vi.spyOn(platformRepository, 'getBootstrapBranding').mockResolvedValue({
      company: { id: '22222222-2222-4222-8222-222222222222', name: 'Kanha Fire Safety' },
      settings: {
        legalName: 'Kanha Fire Safety Pvt Ltd',
        tradeName: 'Kanha Fire Safety',
        tagline: 'Industrial Fire Protection',
        logoStorageName: 'private/kanha/logo.png',
        updatedAt: new Date('2026-12-20T05:00:00.000Z'),
        isProductionCommercialEnabled: true,
      },
    });

    const anonBootstrap = await platformService.getBootstrap(null);
    expect(anonBootstrap).toEqual({
      companyName: 'Kanha Fire Safety Pvt Ltd',
      tradeName: 'Kanha Fire Safety',
      tagline: 'Industrial Fire Protection',
      profileKey: 'fire_relief',
      themeKey: 'default',
      hasLogo: true,
      logoUrl: `/api/v1/platform/logo?v=${new Date('2026-12-20T05:00:00.000Z').getTime()}`,
      csrfCookieName: 'fs_csrf',
    });
    expect('sessionCookieName' in anonBootstrap).toBe(false);
    expect('enabledModules' in anonBootstrap).toBe(false);
    expect('workWeekDays' in anonBootstrap).toBe(false);
    expect('capabilities' in anonBootstrap).toBe(false);
    expect('logoStorageName' in anonBootstrap).toBe(false);
    expect('gstin' in anonBootstrap).toBe(false);
    expect('bankAccountDetailsJson' in anonBootstrap).toBe(false);
    expect(JSON.stringify(anonBootstrap)).not.toContain('private/kanha/logo.png');

    const authPrincipal = makePrincipal();
    const authBootstrap = await platformService.getBootstrap(authPrincipal);
    expect(authBootstrap).toMatchObject({
      companyName: 'Kanha Fire Safety Pvt Ltd',
      tradeName: 'Kanha Fire Safety',
      hasLogo: true,
      logoUrl: `/api/v1/platform/logo?v=${new Date('2026-12-20T05:00:00.000Z').getTime()}`,
      csrfCookieName: 'fs_csrf',
      capabilities: {
        hasLogo: true,
        isProductionCommercialEnabled: true,
      },
    });
    expect('enabledModules' in authBootstrap && authBootstrap.enabledModules).toMatchObject({
      crm: true,
      finance: true,
    });
    expect('workWeekDays' in authBootstrap && authBootstrap.workWeekDays).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
    ]);
    expect('sessionCookieName' in authBootstrap).toBe(false);
    expect(JSON.stringify(authBootstrap)).not.toContain('private/kanha/logo.png');
  });

  it('serves GET /api/v1/platform/logo publicly with image/webp, nosniff, cache headers, and 404 when absent', async () => {
    const app = createApp({ checkReadiness: async () => undefined });

    // 404 when no logo is uploaded
    vi.spyOn(platformRepository, 'getBootstrapBranding').mockResolvedValue({
      company: { id: '22222222-2222-4222-8222-222222222222', name: 'Fire Relief' },
      settings: {
        legalName: 'Fire Relief',
        tradeName: 'Fire Relief',
        tagline: null,
        logoStorageName: null,
        updatedAt: new Date(),
        isProductionCommercialEnabled: false,
      },
    });
    const missingRes = await request(app).get('/api/v1/platform/logo');
    expect(missingRes.status).toBe(404);

    // 200 WebP when logo exists in private storage
    const storageName = `${randomUUID()}.webp`;
    const root = path.resolve(env.UPLOAD_ROOT);
    await mkdir(root, { recursive: true });
    const absPath = path.join(root, storageName);
    const webpBuf = await sharp({
      create: { width: 120, height: 40, channels: 4, background: { r: 220, g: 38, b: 38, alpha: 1 } },
    })
      .webp()
      .toBuffer();
    await writeFile(absPath, webpBuf);

    try {
      vi.spyOn(platformRepository, 'getBootstrapBranding').mockResolvedValue({
        company: { id: '22222222-2222-4222-8222-222222222222', name: 'Fire Relief' },
        settings: {
          legalName: 'Fire Relief',
          tradeName: 'Fire Relief',
          tagline: null,
          logoStorageName: storageName,
          updatedAt: new Date(),
          isProductionCommercialEnabled: false,
        },
      });

      const unversionedRes = await request(app).get('/api/v1/platform/logo');
      expect(unversionedRes.status).toBe(200);
      expect(unversionedRes.headers['content-type']).toBe('image/webp');
      expect(unversionedRes.headers['x-content-type-options']).toBe('nosniff');
      expect(unversionedRes.headers['cache-control']).toBe('public, max-age=300');

      const versionedRes = await request(app).get('/api/v1/platform/logo?v=1734672000000');
      expect(versionedRes.status).toBe(200);
      expect(versionedRes.headers['content-type']).toBe('image/webp');
      expect(versionedRes.headers['x-content-type-options']).toBe('nosniff');
      expect(versionedRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    } finally {
      await rm(absPath, { force: true }).catch(() => undefined);
    }
  });
});
