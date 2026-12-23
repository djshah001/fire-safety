import { describe, expect, it } from 'vitest';
import {
  paymentPlanSchema,
  quotationApplyPreferredSchema,
  quotationDocumentDetailsSchema,
  quotationHeaderSchema,
  quotationLineSchema,
  quotationLinesBatchPricingSchema,
  quotationListQuerySchema,
  quotationReviewSchema,
} from './quotation.schemas.js';

describe('quotation schemas', () => {
  it('bounds letterhead/contact fields and refuses client-provided asset paths', () => {
    expect(quotationDocumentDetailsSchema.parse({ expectedVersion: 1, details: { senderTagline: ' Fire safety ', recipientContact: ' Customer contact ', recipientPhone: '123' } }).details)
      .toEqual({ senderTagline: 'Fire safety', recipientContact: 'Customer contact', recipientPhone: '123' });
    expect(() => quotationDocumentDetailsSchema.parse({ expectedVersion: 1, details: { senderTagline: 'x'.repeat(201) } })).toThrow();
    expect(() => quotationDocumentDetailsSchema.parse({ expectedVersion: 1, details: { logoPath: '/private/file' } })).toThrow();
  });
  it('requires payment percentages to reconcile exactly', () => {
    expect(paymentPlanSchema.parse({ cashPercentage: '30.25', nonCashPercentage: '69.75', expectedVersion: 1 })).toMatchObject({ cashPercentage: '30.25' });
    expect(() => paymentPlanSchema.parse({ cashPercentage: '30', nonCashPercentage: '60', expectedVersion: 1 })).toThrow();
  });

  it('requires a label for a non-zero explicit tax amount', () => {
    const base = { title: 'Demo quote', validityDays: 30, exclusions: 'As listed', deliveryTerms: 'By agreement', paymentTerms: 'By agreement', additionalDiscount: '0', roundingAdjustment: '0', expectedVersion: 1 };
    expect(() => quotationHeaderSchema.parse({ ...base, taxAmount: '12.50' })).toThrow();
    expect(quotationHeaderSchema.parse({ ...base, taxAmount: '12.50', taxLabel: 'Demo tax input' }).taxLabel).toBe('Demo tax input');
  });

  it('requires a reason when returning a quotation', () => {
    expect(() => quotationReviewSchema.parse({ decision: 'returned', expectedVersion: 1 })).toThrow();
  });

  it('requires selection of an approved offering and rejects client prices', () => {
    const input = { expectedRevisionVersion: 1, expectedLineVersion: 1 };
    expect(() => quotationLineSchema.parse(input)).toThrow();
    expect(quotationLineSchema.parse({ ...input, offeringId: '00000000-0000-4000-8000-000000000001' }).offeringId).toBeTruthy();
    expect(quotationLineSchema.parse({ ...input, offeringId: '00000000-0000-4000-8000-000000000001', supplyRate: '100', labourRate: '25', miscellaneousRate: '10', markupPercent: '15' }).markupPercent).toBe('15');
    expect(() => quotationLineSchema.parse({ ...input, offeringId: '00000000-0000-4000-8000-000000000001', unitRate: '100.00' })).toThrow();
  });

  it('validates batch inline pricing edits while rejecting client-computed totals', () => {
    const lineId = '00000000-0000-4000-8000-000000000010';
    expect(quotationLinesBatchPricingSchema.parse({
      expectedVersion: 2,
      updates: [{ lineId, supplyRate: '1250.50', labourRate: '300', miscellaneousRate: '25', markupPercent: '18.5' }],
    }).updates).toHaveLength(1);
    expect(() => quotationLinesBatchPricingSchema.parse({
      expectedVersion: 2,
      updates: [{ lineId, supplyRate: '-5' }],
    })).toThrow();
    expect(() => quotationLinesBatchPricingSchema.parse({
      expectedVersion: 2,
      updates: [{ lineId, lineTotal: '5000.00' }],
    })).toThrow();
  });

  it('validates quotation queue not_prepared status, extended sort keys, and preferred offering batch payload', () => {
    expect(quotationListQuerySchema.parse({
      status: 'not_prepared',
      sort: 'commercialState',
      direction: 'asc',
    })).toMatchObject({ status: 'not_prepared', sort: 'commercialState', direction: 'asc' });
    expect(quotationListQuerySchema.parse({ sort: 'revisionNumber' }).sort).toBe('revisionNumber');
    expect(() => quotationListQuerySchema.parse({ status: 'bad_status' })).toThrow();

    const lineId = '00000000-0000-4000-8000-000000000010';
    expect(quotationApplyPreferredSchema.parse({
      expectedVersion: 3,
      lineIds: [lineId],
      onlyUnselected: true,
    })).toMatchObject({ expectedVersion: 3, onlyUnselected: true });
  });
});
