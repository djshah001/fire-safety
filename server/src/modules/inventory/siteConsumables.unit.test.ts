import { describe, expect, it } from 'vitest';
import { createMirSchema } from './inventory.schemas.js';
import { createRequisitionSchema } from '../procurement/procurement.schemas.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_4 = '44444444-4444-4444-8444-444444444444';

describe('Site Consumables Lane schemas (MIR & Procurement Requisitions)', () => {
  it('allows site_consumable MIR without quotationRevisionId or quotationLineId when reason is provided', () => {
    const parsed = createMirSchema.parse({
      projectId: UUID_1,
      warehouseId: UUID_2,
      requestCategory: 'site_consumable',
      reason: 'Welding rods required urgently for pipe bracket jointing.',
      lines: [
        {
          itemId: UUID_3,
          unitId: UUID_4,
          requestedQty: '5.0000',
        },
      ],
    });
    expect(parsed.requestCategory).toBe('site_consumable');
    expect(parsed.quotationRevisionId).toBeUndefined();
  });

  it('rejects site_consumable MIR missing a reason, and rejects boq_scope MIR missing quotationRevisionId', () => {
    const missingReason = createMirSchema.safeParse({
      projectId: UUID_1,
      warehouseId: UUID_2,
      requestCategory: 'site_consumable',
      lines: [{ itemId: UUID_3, unitId: UUID_4, requestedQty: '2' }],
    });
    expect(missingReason.success).toBe(false);

    const missingQuote = createMirSchema.safeParse({
      projectId: UUID_1,
      warehouseId: UUID_2,
      requestCategory: 'boq_scope',
      lines: [{ itemId: UUID_3, unitId: UUID_4, requestedQty: '2' }],
    });
    expect(missingQuote.success).toBe(false);
  });

  it('allows site_consumable Procurement Requisition without quotationRevisionId when reason & itemId are provided', () => {
    const parsed = createRequisitionSchema.parse({
      projectId: UUID_1,
      requestCategory: 'site_consumable',
      title: 'Site Welding Electrodes',
      purchaseManagerUserId: UUID_2,
      requiredBy: '2026-12-25',
      deliveryLocation: 'Pune Site Store',
      reason: 'Consumable refill for hydrant riser welding.',
      lines: [
        {
          itemId: UUID_3,
          quantity: '10.0000',
        },
      ],
    });
    expect(parsed.requestCategory).toBe('site_consumable');
    expect(parsed.quotationRevisionId).toBeUndefined();
  });

  it('rejects site_consumable Requisition missing itemId or reason', () => {
    const res = createRequisitionSchema.safeParse({
      projectId: UUID_1,
      requestCategory: 'site_consumable',
      title: 'Bad Consumable Req',
      purchaseManagerUserId: UUID_2,
      requiredBy: '2026-12-25',
      deliveryLocation: 'Pune Site Store',
      reason: 'ok',
      lines: [{ quantity: '4' }],
    });
    expect(res.success).toBe(false);
  });
});
