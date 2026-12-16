import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './core/security/password.js';
import { closeDatabase, pool } from './infrastructure/database/db.js';
import { ensureUploadRoot, removePrivateFile } from './infrastructure/storage/localFileStorage.js';
import { cleanupTestAuditEvents } from './test-helpers/cleanupAuditEvents.js';

const origin = 'http://localhost:5173';
const password = 'EnhancementsTest123!';
const emails = {
  sales: 'enh-sales@example.test',
  outsider: 'enh-outsider@example.test',
  head1: 'enh-dh1@example.test',
  head2: 'enh-dh2@example.test',
  designer: 'enh-designer@example.test',
  purchaser: 'enh-purchaser@example.test',
  admin: 'enh-admin@example.test',
};

const VALID_DWG = Buffer.concat([Buffer.from('AC1032'), Buffer.alloc(64, 0)]);
const VALID_DXF = Buffer.from(
  '0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n',
  'utf8',
);
const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

function csrfFrom(response: request.Response) {
  const setCookie = response.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const csrfCookie = cookies.find((cookie) => cookie.startsWith('fs_csrf='));
  if (!csrfCookie) throw new Error('CSRF cookie was not returned.');
  return decodeURIComponent(csrfCookie.split(';', 1)[0]!.slice('fs_csrf='.length));
}

async function login(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').set('Origin', origin).send({ email, password });
  expect(res.status).toBe(200);
  return { agent, csrf: csrfFrom(res), userId: res.body.data.user.id as string };
}

let primaryCompanyId = '';
let secondaryCompanyId = '';

async function cleanFixtures() {
  for (const table of ['opportunity_attachments', 'design_revision_files', 'survey_revision_files']) {
    const res = await pool.query<{ storageName: string }>(`select storage_name as "storageName" from ${table}`);
    await Promise.all(res.rows.map((r) => removePrivateFile(r.storageName)));
  }
  for (const table of [
    'quotation_customer_decisions',
    'quotation_issue_documents',
    'quotation_review_actions',
    'quotation_revision_contributors',
    'quotation_lines',
    'quotation_revisions',
    'quotations',
    'design_customer_decisions',
    'design_review_actions',
    'design_revision_files',
    'survey_revision_files',
    'survey_revisions',
    'boq_review_actions',
    'boq_revision_contributors',
    'estimate_cost_lines',
    'boq_lines',
    'boq_revisions',
    'boq_template_items',
    'boq_templates',
    'design_package_revisions',
    'design_jobs',
    'opportunity_attachments',
    'opportunity_members',
    'opportunities',
    'lead_service_categories',
    'lead_members',
    'leads',
    'customer_members',
    'customer_addresses',
    'customer_contacts',
    'sites',
    'customers',
    'service_categories',
    'item_rate_versions',
    'item_brands',
    'items',
    'item_family_specifications',
    'item_families',
    'brands',
    'item_categories',
    'units',
    'outbox_jobs',
    'notifications',
    'auth_sessions',
  ]) {
    await pool.query(`delete from ${table}`);
  }
  await pool.query("delete from document_counters where document_type in ('LEAD', 'QUOTATION')");
  await cleanupTestAuditEvents(pool);
  await pool.query('delete from users where email_normalized = any($1)', [Object.values(emails)]);
  if (secondaryCompanyId) {
    await pool.query('delete from companies where id = $1', [secondaryCompanyId]);
    secondaryCompanyId = '';
  }
}

async function setupFixtures() {
  await cleanFixtures();
  const passwordHash = await hashPassword(password);
  const compRow = await pool.query<{ id: string }>('select id from companies order by created_at limit 1');
  if (!compRow.rows[0]) throw new Error('Integration company missing.');
  primaryCompanyId = compRow.rows[0].id;

  const secondaryRow = await pool.query<{ id: string }>(
    `insert into companies (name) values ($1) returning id`,
    ['Cross Silo Fire Co'],
  );
  secondaryCompanyId = secondaryRow.rows[0]!.id;

  const usersToSeed = [
    [emails.sales, 'Enh Sales Manager', 'ENH-SM', 'sales_manager'],
    [emails.outsider, 'Enh Outsider', 'ENH-OUT', 'sales_executive'],
    [emails.head1, 'Enh Design Head 1', 'ENH-DH1', 'design_head'],
    [emails.head2, 'Enh Design Head 2', 'ENH-DH2', 'design_head'],
    [emails.designer, 'Enh Designer', 'ENH-DE', 'design_engineer'],
    [emails.purchaser, 'Enh Purchase Mgr', 'ENH-PM', 'purchase_manager'],
    [emails.admin, 'Enh Admin', 'ENH-ADM', 'system_admin'],
  ];

  for (const [email, name, code, role] of usersToSeed) {
    const inserted = await pool.query<{ id: string }>(
      `insert into users (company_id, employee_code, name, email, email_normalized, password_hash, status, must_change_password)
       values ($1, $2, $3, $4, $4, $5, 'active', false) returning id`,
      [primaryCompanyId, code, name, email, passwordHash],
    );
    await pool.query(
      `insert into user_role_assignments (company_id, user_id, role_id)
       select $1, $2, id from roles where company_id = $1 and code = $3`,
      [primaryCompanyId, inserted.rows[0]!.id, role],
    );
  }
}

describe('Multi-service Leads, Opportunity CAD Uploads, Design Head Self-Assignment & BOQ Template Builder', () => {
  beforeAll(async () => {
    await ensureUploadRoot();
    await setupFixtures();
  });

  afterAll(async () => {
    await cleanFixtures();
    await closeDatabase();
  });

  it('handles multi-service Lead create/update/filter/conversion and rejects cross-company or inactive services', async () => {
    const app = createApp();
    const sales = await login(app, emails.sales);

    const createSvc = async (code: string, name: string) => {
      const res = await sales.agent
        .post('/api/v1/crm/service-categories')
        .set('Origin', origin)
        .set('X-CSRF-Token', sales.csrf)
        .send({ code, name });
      expect(res.status).toBe(201);
      return res.body.data.category.id as string;
    };

    const s1 = await createSvc('HYD-SVC', 'Hydrant System');
    const s2 = await createSvc('SPR-SVC', 'Sprinkler System');
    const s3 = await createSvc('FAS-SVC', 'Fire Alarm System');
    const sInactive = await createSvc('OLD-SVC', 'Legacy Halon');
    await pool.query(`update service_categories set status = 'inactive' where id = $1`, [sInactive]);

    const crossSvcRow = await pool.query<{ id: string }>(
      `insert into service_categories (company_id, code, name, name_normalized, status, created_by_user_id) values ($1, 'CROSS', 'Other Co Service', 'other co service', 'active', $2) returning id`,
      [secondaryCompanyId, sales.userId],
    );
    const crossSvcId = crossSvcRow.rows[0]!.id;

    const purposeId = (await sales.agent.get('/api/v1/crm/classifications/lead-purposes')).body.data.items.find(
      (p: { code: string }) => p.code === 'NEW_PROJECT',
    ).id as string;
    const sectorId = (await sales.agent.get('/api/v1/crm/classifications/market-sectors')).body.data.items.find(
      (s: { code: string }) => s.code === 'INDUSTRIAL',
    ).id as string;

    // Reject inactive and cross-company service IDs
    const badInactive = await sales.agent
      .post('/api/v1/crm/leads')
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        inquiryName: 'Rejected Inactive',
        contactName: 'Kiran',
        phone: '9876500001',
        source: 'Website',
        sectorId,
        purposeId,
        serviceCategoryIds: [s1, sInactive],
      });
    expect(badInactive.status).toBe(422);

    const badCross = await sales.agent
      .post('/api/v1/crm/leads')
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        inquiryName: 'Rejected Cross Co',
        contactName: 'Kiran',
        phone: '9876500001',
        source: 'Website',
        sectorId,
        purposeId,
        serviceCategoryIds: [crossSvcId],
      });
    expect(badCross.status).toBe(422);

    // Create lead with 3 services [s1, s2, s3]
    const createdRes = await sales.agent
      .post('/api/v1/crm/leads')
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        inquiryName: 'Multi-Service Plant Inquiry',
        contactName: 'Deepak Jain',
        phone: '9876500010',
        source: 'Website',
        sectorId,
        purposeId,
        serviceCategoryIds: [s1, s2, s3],
      });
    expect(createdRes.status).toBe(201);
    const createdLead = createdRes.body.data.lead;
    expect(createdLead.serviceCategoryId).toBe(s1);
    expect(createdLead.serviceCategoryIds).toEqual([s1, s2, s3]);
    expect(createdLead.serviceCategories.map((c: { id: string }) => c.id)).toEqual([s1, s2, s3]);

    // Update lead services to [s3, s2]
    const updatedRes = await sales.agent
      .patch(`/api/v1/crm/leads/${createdLead.id}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        expectedVersion: createdLead.rowVersion,
        serviceCategoryIds: [s3, s2],
      });
    expect(updatedRes.status).toBe(200);
    expect(updatedRes.body.data.lead.serviceCategoryId).toBe(s3);
    expect(updatedRes.body.data.lead.serviceCategoryIds).toEqual([s3, s2]);

    // Filter leads by the 2nd service (s2)
    const filtered = await sales.agent.get(`/api/v1/crm/leads?serviceCategoryId=${s2}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.items.some((l: { id: string }) => l.id === createdLead.id)).toBe(true);

    // Convert Lead -> Opportunity & verify all services carry over
    const qualRes = await sales.agent
      .post(`/api/v1/crm/leads/${createdLead.id}/qualify`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        expectedVersion: updatedRes.body.data.lead.rowVersion,
        title: 'Multi-Service Plant Opportunity',
        qualificationNotes: 'All three scopes combined into one inquiry.',
        newCustomer: {
          displayName: 'Alpha Industrial Works',
          customerType: 'business',
          contact: { name: 'Deepak Jain', phone: '9876500010', isPrimary: true },
        },
      });
    expect(qualRes.status).toBe(201);
    const oppId = qualRes.body.data.opportunity.id as string;
    const oppsList = await sales.agent.get('/api/v1/crm/opportunities');
    const oppRow = oppsList.body.data.items.find((o: { id: string }) => o.id === oppId);
    expect(oppRow.serviceCategoryIds).toEqual([s3, s2]);
    expect(oppRow.serviceCategories.map((c: { id: string }) => c.id)).toEqual([s3, s2]);
  });

  it('accepts .dwg/.dxf CAD uploads on Opportunities up to 100 MiB, keeps PDF 20 MiB cap, forces attachment disposition, grants Engineering read access & keeps raw Lead upload 409', async () => {
    const app = createApp();
    const sales = await login(app, emails.sales);
    const head1 = await login(app, emails.head1);
    const designer = await login(app, emails.designer);
    const outsider = await login(app, emails.outsider);

    // Check public policy reflects per-type caps
    const policyRes = await sales.agent.get('/api/v1/uploads/policy');
    expect(policyRes.status).toBe(200);
    expect(policyRes.body.data.policies.crmAttachment).toMatchObject({
      maxFileBytes: 20971520,
      maxFileBytesByExtension: {
        '.pdf': 20971520,
        '.dwg': 104857600,
        '.dxf': 104857600,
      },
    });

    const svcRes = await sales.agent
      .post('/api/v1/crm/service-categories')
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({ code: 'CAD-SVC', name: 'CAD Opportunity Service' });
    const svcId = svcRes.body.data.category.id as string;
    const purposeId = (await sales.agent.get('/api/v1/crm/classifications/lead-purposes')).body.data.items.find(
      (p: { code: string }) => p.code === 'NEW_PROJECT',
    ).id as string;
    const sectorId = (await sales.agent.get('/api/v1/crm/classifications/market-sectors')).body.data.items.find(
      (s: { code: string }) => s.code === 'INDUSTRIAL',
    ).id as string;

    const leadRes = await sales.agent
      .post('/api/v1/crm/leads')
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        inquiryName: 'CAD Ref Upload Lead',
        contactName: 'Ritu Shah',
        phone: '9876500020',
        source: 'Referral',
        sectorId,
        purposeId,
        serviceCategoryIds: [svcId],
      });
    const lead = leadRes.body.data.lead;

    // Raw Lead attachment stays disabled (409 LEAD_ATTACHMENTS_DISABLED)
    const rawLeadAtt = await sales.agent
      .post(`/api/v1/crm/leads/${lead.id}/attachments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .attach('files', VALID_PDF, 'site.pdf');
    expect(rawLeadAtt.status).toBe(409);
    expect(rawLeadAtt.body.error.code).toBe('LEAD_ATTACHMENTS_DISABLED');

    // Convert to Opportunity and Authorize Design so head1 & designer are assigned
    const qualRes = await sales.agent
      .post(`/api/v1/crm/leads/${lead.id}/qualify`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        expectedVersion: lead.rowVersion,
        title: 'CAD Ref Opportunity',
        qualificationNotes: 'Customer provided AutoCAD reference drawings.',
        newCustomer: {
          displayName: 'Beta Logistics Ltd',
          customerType: 'business',
          contact: { name: 'Ritu Shah', phone: '9876500020', isPrimary: true },
        },
      });
    expect(qualRes.status).toBe(201);
    const oppId = qualRes.body.data.opportunity.id as string;

    const qualifiedLead = (await sales.agent.get(`/api/v1/crm/leads/${lead.id}`)).body.data.lead;
    const authDesign = await sales.agent
      .post(`/api/v1/crm/leads/${lead.id}/authorize-design`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        expectedVersion: qualifiedLead.rowVersion,
        title: 'Beta Design Job',
        designHeadUserId: head1.userId,
        surveyRequested: false,
        authorizationNotes: 'Refer to attached AutoCAD baseline.',
      });
    expect(authDesign.status).toBe(201);
    const assignRes = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${authDesign.body.data.designJob.id}/assign-designer`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ designerUserId: designer.userId, expectedVersion: authDesign.body.data.designJob.rowVersion });
    expect(assignRes.status).toBe(200);

    // Valid .dwg & .dxf uploads succeed (201)
    const upDwg = await sales.agent
      .post(`/api/v1/crm/opportunities/${oppId}/attachments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .attach('files', VALID_DWG, { filename: 'floor-plan.dwg', contentType: 'application/octet-stream' });
    expect(upDwg.status).toBe(201);
    const dwgId = upDwg.body.data.items[0].id as string;

    const upDxf = await sales.agent
      .post(`/api/v1/crm/opportunities/${oppId}/attachments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .attach('files', VALID_DXF, { filename: 'riser-scheme.dxf', contentType: 'application/dxf' });
    expect(upDxf.status).toBe(201);

    // Forged .dwg rejected with 415
    const forgedDwg = await sales.agent
      .post(`/api/v1/crm/opportunities/${oppId}/attachments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .attach('files', Buffer.from('NOT-AN-AUTOCAD-FILE-ZZZZZZZZ'), {
        filename: 'forged.dwg',
        contentType: 'application/octet-stream',
      });
    expect(forgedDwg.status).toBe(415);

    // PDF exceeding 20 MiB cap rejected with 413
    const overPdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(21 * 1024 * 1024, 0x20)]);
    const overPdfRes = await sales.agent
      .post(`/api/v1/crm/opportunities/${oppId}/attachments`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .attach('files', overPdf, { filename: 'huge-doc.pdf', contentType: 'application/pdf' });
    expect(overPdfRes.status).toBe(413);

    // Download forces Content-Disposition: attachment even with ?inline=1
    const dhDl = await head1.agent.get(
      `/api/v1/crm/opportunities/${oppId}/attachments/${dwgId}/download?inline=1`,
    );
    expect(dhDl.status).toBe(200);
    expect(String(dhDl.headers['content-disposition'])).toMatch(/^attachment;/i);

    const engList = await designer.agent.get(`/api/v1/crm/opportunities/${oppId}/attachments`);
    expect(engList.status).toBe(200);
    expect(engList.body.data.items).toHaveLength(2);

    const outsiderDl = await outsider.agent.get(`/api/v1/crm/opportunities/${oppId}/attachments/${dwgId}/download`);
    expect(outsiderDl.status).toBe(403);
  });

  it('allows Design Head self-assignment while enforcing B-09 anti-self-approval and peer /approvals/pending review, and runs full BOQ Template Builder lifecycle without pricing', async () => {
    const app = createApp();
    const sales = await login(app, emails.sales);
    const head1 = await login(app, emails.head1);
    const head2 = await login(app, emails.head2);
    const purchaser = await login(app, emails.purchaser);

    // Seed Unit, Category, Family, Items & BOQ Template through APIs
    const unitRes = await purchaser.agent
      .post('/api/v1/masters/units')
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({ code: 'NOS-E', name: 'Numbers', symbol: 'No.' });
    expect(unitRes.status).toBe(201);
    const unitId = unitRes.body.data.unit.id as string;

    const catRes = await purchaser.agent
      .post('/api/v1/masters/item-categories')
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({ code: 'CAT-HYD', name: 'Hydrant Equipment' });
    expect(catRes.status).toBe(201);
    const categoryId = catRes.body.data.category.id as string;

    const famRes = await purchaser.agent
      .post('/api/v1/masters/item-families')
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({
        code: 'FAM-VAL',
        name: 'Landing Valves',
        categoryId,
        scopeDescription: 'Supply and installation of hydrant valves.',
        specifications: [],
      });
    expect(famRes.status).toBe(201);
    const familyId = famRes.body.data.family.id as string;

    const brandRes = await purchaser.agent
      .post('/api/v1/masters/brands')
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({ code: 'BRD-HYD', name: 'Newage' });
    const brandId = brandRes.body.data.brand.id as string;

    const itemRes = await purchaser.agent
      .post('/api/v1/masters/items')
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({
        code: 'LV-63',
        name: '63mm Gunmetal Landing Valve',
        specification: 'IS 5290 Type A',
        categoryId,
        familyId,
        unitId,
        brandIds: [brandId],
      });
    expect(itemRes.status).toBe(201);
    const itemId = itemRes.body.data.item.id as string;

    // Verify GET /masters/items supports categoryId, familyId, isActive, limit without commercial prices
    const mastersFilterRes = await purchaser.agent.get(
      `/api/v1/masters/items?categoryId=${categoryId}&familyId=${familyId}&isActive=true&limit=10`,
    );
    expect(mastersFilterRes.status).toBe(200);
    expect(mastersFilterRes.body.data.items).toHaveLength(1);
    expect(JSON.stringify(mastersFilterRes.body.data.items[0])).not.toMatch(/supplyRate|labourRate|unitRate/);

    const purposeId = (await sales.agent.get('/api/v1/crm/classifications/lead-purposes')).body.data.items.find(
      (p: { code: string }) => p.code === 'NEW_PROJECT',
    ).id as string;
    const sectorId = (await sales.agent.get('/api/v1/crm/classifications/market-sectors')).body.data.items.find(
      (s: { code: string }) => s.code === 'INDUSTRIAL',
    ).id as string;

    // Feature 4: Create -> Update -> Filter -> Clone BOQ Template
    const tplCreate = await purchaser.agent
      .post('/api/v1/engineering/boq-templates')
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({
        name: 'Industrial Hydrant Scope',
        code: 'TPL-IND-HYD',
        sectorId,
        purposeId,
        description: 'Multi-section technical hydrant checklist',
        status: 'active',
        items: [
          { itemId, section: 'Ground Floor Riser', defaultQuantity: '4', notes: 'Staircase 1' },
          { itemId, section: 'Basement Riser', defaultQuantity: '2', notes: 'Lobby B1' },
        ],
      });
    expect(tplCreate.status).toBe(201);
    const tplId = tplCreate.body.data.template.id as string;
    expect(tplCreate.body.data.template.items).toHaveLength(2);
    expect(JSON.stringify(tplCreate.body.data.template)).not.toMatch(/supplyRate|labourRate|unitRate/);

    const tplUpdate = await purchaser.agent
      .patch(`/api/v1/engineering/boq-templates/${tplId}`)
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({
        name: 'Industrial Hydrant Scope v2',
        code: 'TPL-IND-HYD',
        sectorId,
        purposeId,
        description: 'Updated sections and notes',
        status: 'active',
        expectedVersion: tplCreate.body.data.template.rowVersion,
        items: [
          { itemId, section: 'Basement Riser', defaultQuantity: '3', notes: 'Lobby B1 & B2' },
          { itemId, section: 'Ground Floor Riser', defaultQuantity: '5', notes: 'Core A' },
        ],
      });
    expect(tplUpdate.status).toBe(200);
    expect(tplUpdate.body.data.template.rowVersion).toBe(2);

    const tplList = await purchaser.agent.get(
      `/api/v1/engineering/boq-templates?search=Hydrant&sectorId=${sectorId}&purposeId=${purposeId}&status=active`,
    );
    expect(tplList.status).toBe(200);
    expect(tplList.body.data.items).toHaveLength(1);
    expect(tplList.body.data.items[0]).toMatchObject({ itemCount: 2, sectionCount: 2 });

    const tplClone = await purchaser.agent
      .post(`/api/v1/engineering/boq-templates/${tplId}/clone`)
      .set('Origin', origin)
      .set('X-CSRF-Token', purchaser.csrf)
      .send({});
    expect(tplClone.status).toBe(201);
    expect(tplClone.body.data.template).toMatchObject({
      name: 'Industrial Hydrant Scope v2 (Copy)',
      status: 'draft',
    });
    expect(tplClone.body.data.template.items).toHaveLength(2);

    // Feature 3: Design Head Self-Assignment + B-09 Peer Approval
    const svcRes = await sales.agent
      .post('/api/v1/crm/service-categories')
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({ code: 'SA-SVC', name: 'Self Assign Service' });
    const leadRes = await sales.agent
      .post('/api/v1/crm/leads')
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        inquiryName: 'Self Assigned Design Lead',
        contactName: 'Manoj Desai',
        phone: '9876500030',
        source: 'Direct',
        sectorId,
        purposeId,
        serviceCategoryIds: [svcRes.body.data.category.id],
      });
    const lead = leadRes.body.data.lead;
    await sales.agent
      .post(`/api/v1/crm/leads/${lead.id}/qualify`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        expectedVersion: lead.rowVersion,
        title: 'Self Assign Opportunity',
        qualificationNotes: 'Ready for design.',
        newCustomer: {
          displayName: 'Gamma Factory',
          customerType: 'business',
          contact: { name: 'Manoj Desai', phone: '9876500030', isPrimary: true },
        },
      });
    const qualLead = (await sales.agent.get(`/api/v1/crm/leads/${lead.id}`)).body.data.lead;
    const authRes = await sales.agent
      .post(`/api/v1/crm/leads/${lead.id}/authorize-design`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        expectedVersion: qualLead.rowVersion,
        title: 'Gamma Fire Design',
        designHeadUserId: head1.userId,
        surveyRequested: false,
        authorizationNotes: 'Design head will execute directly.',
      });
    const jobId = authRes.body.data.designJob.id as string;

    const eligRes = await head1.agent.get(`/api/v1/engineering/design-jobs/${jobId}/eligible-designers`);
    expect(eligRes.status).toBe(200);
    const selfOpt = eligRes.body.data.items.find((u: { id: string }) => u.id === head1.userId);
    expect(selfOpt).toMatchObject({ id: head1.userId, isAssignedDesignHead: true });

    const selfAssignRes = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/assign-designer`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ designerUserId: head1.userId, expectedVersion: authRes.body.data.designJob.rowVersion });
    expect(selfAssignRes.status).toBe(200);
    expect(selfAssignRes.body.data.job.designerUserId).toBe(head1.userId);
    expect(selfAssignRes.body.data.job.designDueAt).toBeTruthy();

    // DH1 creates revision, uploads CAD + PDF, submits
    const revCreate = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/revisions`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ title: 'Self Rev 1', changeSummary: 'Initial layout', expectedJobVersion: selfAssignRes.body.data.job.rowVersion });
    expect(revCreate.status).toBe(201);
    const revId = revCreate.body.data.revision.id as string;

    expect(
      (
        await head1.agent
          .post(`/api/v1/engineering/design-jobs/${jobId}/revisions/${revId}/files/cad`)
          .set('Origin', origin)
          .set('X-CSRF-Token', head1.csrf)
          .attach('file', VALID_DWG, 'self-layout.dwg')
      ).status,
    ).toBe(201);
    expect(
      (
        await head1.agent
          .post(`/api/v1/engineering/design-jobs/${jobId}/revisions/${revId}/files/pdf`)
          .set('Origin', origin)
          .set('X-CSRF-Token', head1.csrf)
          .attach('file', VALID_PDF, 'self-layout.pdf')
      ).status,
    ).toBe(201);

    const revSub = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/revisions/${revId}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ expectedVersion: revCreate.body.data.revision.rowVersion });
    expect(revSub.status).toBe(200);

    // Non-admin DH1 cannot self-approve own design revision (403)
    const dh1SelfRevApprove = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/revisions/${revId}/review`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ decision: 'approved', expectedVersion: revSub.body.data.revision.rowVersion });
    expect(dh1SelfRevApprove.status).toBe(403);

    // Peer DH2 sees design revision in /api/v1/approvals/pending and approves it (200)
    const dh2PendingDesign = await head2.agent.get('/api/v1/approvals/pending?module=engineering');
    expect(dh2PendingDesign.status).toBe(200);
    expect(
      dh2PendingDesign.body.data.items.some(
        (item: { id: string; entityType: string }) =>
          item.id === revId && item.entityType === 'design_package',
      ),
    ).toBe(true);

    const dh2ApproveRev = await head2.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/revisions/${revId}/review`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head2.csrf)
      .send({ decision: 'approved', reason: 'Peer reviewed layout', expectedVersion: revSub.body.data.revision.rowVersion });
    expect(dh2ApproveRev.status).toBe(200);

    // Send internally approved revision to customer before recording customer approval
    const sentCust = await sales.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/revisions/${revId}/send-to-customer`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({ expectedVersion: dh2ApproveRev.body.data.revision.rowVersion });
    expect(sentCust.status).toBe(200);

    // Record customer approval so BOQ can be authored by self-assigned DH1
    const custApp = await sales.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/revisions/${revId}/customer-decision`)
      .set('Origin', origin)
      .set('X-CSRF-Token', sales.csrf)
      .send({
        decision: 'approved',
        evidenceReference: 'Customer email sign-off 2026-12-16',
        expectedVersion: sentCust.body.data.revision.rowVersion,
      });
    expect(custApp.status).toBe(200);

    // DH1 creates BOQ from template & submits for Design Head review
    const boqCreate = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/boqs`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ designRevisionId: revId, title: 'Self BOQ R1', changeSummary: 'Technical quantities' });
    expect(boqCreate.status).toBe(201);
    const boqId = boqCreate.body.data.revision.id as string;

    const boqSub = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/boqs/${boqId}/submit`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ expectedVersion: boqCreate.body.data.revision.rowVersion });
    expect(boqSub.status).toBe(200);

    // Non-admin DH1 cannot self-approve own BOQ (403)
    const dh1SelfBoqApprove = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/boqs/${boqId}/design-head-review`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ decision: 'approved', expectedVersion: boqSub.body.data.revision.rowVersion });
    expect(dh1SelfBoqApprove.status).toBe(403);

    // Peer DH2 sees BOQ in /approvals/pending and approves (200)
    const dh2PendingBoq = await head2.agent.get('/api/v1/approvals/pending?module=engineering');
    expect(
      dh2PendingBoq.body.data.items.some(
        (item: { id: string; entityType: string }) =>
          item.id === boqId && item.entityType === 'boq_design_head_review',
      ),
    ).toBe(true);

    const dh2ApproveBoq = await head2.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/boqs/${boqId}/design-head-review`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head2.csrf)
      .send({ decision: 'approved', reason: 'Peer reviewed BOQ', expectedVersion: boqSub.body.data.revision.rowVersion });
    expect(dh2ApproveBoq.status).toBe(200);
    expect(dh2ApproveBoq.body.data.revision.status).toBe('approved');

    // Once BOQ is approved, neither the designer nor system_admin can create another BOQ revision
    const admin = await login(app, emails.admin);
    const adminWsAfterApproval = await admin.agent.get(`/api/v1/engineering/design-jobs/${jobId}/boqs`);
    expect(adminWsAfterApproval.status).toBe(200);
    expect(adminWsAfterApproval.body.data.canCreateBoq).toBe(false);

    const adminSecondBoq = await admin.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/boqs`)
      .set('Origin', origin)
      .set('X-CSRF-Token', admin.csrf)
      .send({ designRevisionId: revId, title: 'Extra BOQ R2', changeSummary: 'Should be blocked' });
    expect(adminSecondBoq.status).toBe(409);

    const dh1SecondBoq = await head1.agent
      .post(`/api/v1/engineering/design-jobs/${jobId}/boqs`)
      .set('Origin', origin)
      .set('X-CSRF-Token', head1.csrf)
      .send({ designRevisionId: revId, title: 'Extra BOQ R2', changeSummary: 'Should be blocked' });
    expect(dh1SecondBoq.status).toBe(409);
  });
});
