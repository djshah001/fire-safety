import { describe, expect, it } from 'vitest';
import { createRevisionSchema, createSurveyRevisionSchema, customerDecisionSchema, designJobListQuerySchema, finalizeSurveyRevisionSchema, reviewRevisionSchema, useDesignBufferSchema } from './engineering.schemas.js';

describe('engineering input validation', () => {
  it('bounds server pagination and allowlists sorting', () => {
    expect(designJobListQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 20, sort: 'updatedAt', direction: 'desc' });
    expect(() => designJobListQuerySchema.parse({ pageSize: 500 })).toThrow();
    expect(() => designJobListQuerySchema.parse({ sort: 'designerUserId' })).toThrow();
  });

  it('requires a meaningful revision title and change summary', () => {
    expect(createRevisionSchema.parse({ title: ' R1 ', changeSummary: ' Initial layout ', expectedJobVersion: 1 }))
      .toMatchObject({ title: 'R1', changeSummary: 'Initial layout' });
    expect(() => createRevisionSchema.parse({ title: 'R', changeSummary: 'x', expectedJobVersion: 1 })).toThrow();
  });

  it('validates dated survey revisions and optimistic finalization', () => {
    expect(createSurveyRevisionSchema.parse({
      title: ' Initial site survey ', changeSummary: ' Pump room and riser route ', surveyedOn: '2026-10-26',
    })).toEqual({ title: 'Initial site survey', changeSummary: 'Pump room and riser route', surveyedOn: '2026-10-26' });
    expect(() => createSurveyRevisionSchema.parse({ title: 'S', changeSummary: 'x', surveyedOn: '26-10-2026' })).toThrow();
    expect(finalizeSurveyRevisionSchema.parse({ expectedVersion: '2' })).toEqual({ expectedVersion: 2 });
    expect(() => finalizeSurveyRevisionSchema.parse({ expectedVersion: 0 })).toThrow();
  });

  it('requires a reason when a design head returns a revision', () => {
    expect(() => reviewRevisionSchema.parse({ decision: 'returned', expectedVersion: 1 })).toThrow();
    expect(reviewRevisionSchema.parse({ decision: 'approved', expectedVersion: 1 })).toMatchObject({ decision: 'approved' });
  });

  it('requires traceable evidence for the exact customer decision', () => {
    expect(() => customerDecisionSchema.parse({ decision: 'approved', evidenceReference: ' ', expectedVersion: 1 })).toThrow();
    expect(customerDecisionSchema.parse({ decision: 'changes_requested', evidenceReference: 'Email dated 2026-10-11', expectedVersion: 2 }))
      .toMatchObject({ decision: 'changes_requested', evidenceReference: 'Email dated 2026-10-11' });
  });

  it('explains invalid customer evidence and notes without accepting an unversioned decision', () => {
    for (const evidenceReference of ['', ' ', 'AB', ' A ', 'a'.repeat(1_001)]) {
      const result = customerDecisionSchema.safeParse({ decision: 'approved', evidenceReference, expectedVersion: 1 });
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues[0]?.path).toEqual(['evidenceReference']);
    }
    expect(customerDecisionSchema.parse({ decision: 'approved', evidenceReference: ' Email 2026-10-30 ', notes: ' Confirmed R2 ', expectedVersion: 2 }))
      .toEqual({ decision: 'approved', evidenceReference: 'Email 2026-10-30', notes: 'Confirmed R2', expectedVersion: 2 });
    const invalidNotes = customerDecisionSchema.safeParse({ decision: 'changes_requested', evidenceReference: 'Customer email', notes: 'a'.repeat(1_001), expectedVersion: 1 });
    expect(invalidNotes.success).toBe(false);
    if (!invalidNotes.success) expect(invalidNotes.error.issues[0]?.message).toBe('Notes must be 1,000 characters or fewer.');
    expect(() => customerDecisionSchema.parse({ decision: 'approved', evidenceReference: 'Customer email', expectedVersion: 0 })).toThrow();
  });

  it('requires a reason and optimistic version for a deadline buffer', () => {
    expect(useDesignBufferSchema.parse({ reason: 'Waiting for revised floor plan', expectedVersion: 2 }))
      .toEqual({ reason: 'Waiting for revised floor plan', expectedVersion: 2 });
    expect(() => useDesignBufferSchema.parse({ reason: ' ', expectedVersion: 2 })).toThrow();
    expect(() => useDesignBufferSchema.parse({ reason: 'Valid reason', expectedVersion: 0 })).toThrow();
  });

  it('validates extended design job filters including SLA state, unassigned engineer, and date ranges', () => {
    const id = '00000000-0000-4000-8000-000000000020';
    expect(
      designJobListQuerySchema.parse({
        status: 'paused',
        designerUserId: 'unassigned',
        designHeadUserId: id,
        surveyRequested: 'yes',
        deadlineState: 'overdue',
        sectorId: id,
        serviceCategoryId: id,
        updatedByUserId: id,
        authorizedFrom: '2026-11-01',
        authorizedTo: '2026-11-26',
        updatedFrom: '2026-11-10',
        updatedTo: '2026-11-26',
        sort: 'customerName',
        direction: 'asc',
      }),
    ).toMatchObject({ status: 'paused', designerUserId: 'unassigned', deadlineState: 'overdue', sort: 'customerName' });
    expect(() => designJobListQuerySchema.parse({ designerUserId: 'bad-id' })).toThrow();
    expect(() => designJobListQuerySchema.parse({ deadlineState: 'unknown' })).toThrow();
    expect(
      designJobListQuerySchema.parse({
        boqStatus: 'no_boq',
        sort: 'boqStatus',
        direction: 'asc',
      }),
    ).toMatchObject({ boqStatus: 'no_boq', sort: 'boqStatus', direction: 'asc' });
    expect(
      designJobListQuerySchema.parse({
        boqStatus: 'approved',
        sort: 'boqUpdatedAt',
      }),
    ).toMatchObject({ boqStatus: 'approved', sort: 'boqUpdatedAt' });
    expect(() => designJobListQuerySchema.parse({ boqStatus: 'invalid_state' })).toThrow();
  });
});
