import { Decimal } from 'decimal.js';

export type MarkupBasis = 'supply_and_labour' | 'supply_only';

export function calculateQuotationLinePricing(input: {
  quantity: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
  markupBasis?: MarkupBasis;
}) {
  const quantity = new Decimal(input.quantity || '0');
  const supplyRate = new Decimal(input.supplyRate || '0');
  const labourRate = new Decimal(input.labourRate || '0');
  const miscellaneousRate = new Decimal(input.miscellaneousRate || '0');
  const markupPercent = new Decimal(input.markupPercent || '0');
  const basis: MarkupBasis = input.markupBasis ?? 'supply_and_labour';

  const supplyMarkup = supplyRate
    .mul(markupPercent)
    .div(100)
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  const updatedSupplyRate = supplyRate
    .plus(supplyMarkup)
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

  const markupAmount =
    basis === 'supply_only'
      ? supplyMarkup
      : supplyRate
          .plus(labourRate)
          .mul(markupPercent)
          .div(100)
          .toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

  const quotedUnitRate =
    basis === 'supply_only'
      ? updatedSupplyRate
          .plus(labourRate)
          .plus(miscellaneousRate)
          .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
      : supplyRate
          .plus(labourRate)
          .plus(markupAmount)
          .plus(miscellaneousRate)
          .toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

  const lineAmount = quantity
    .mul(quotedUnitRate)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    markupAmount: markupAmount.toFixed(4),
    updatedSupplyRate: updatedSupplyRate.toFixed(4),
    quotedUnitRate: quotedUnitRate.toFixed(4),
    lineAmount: lineAmount.toFixed(2),
  };
}
