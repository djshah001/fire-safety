import {
  calculateQuotationLinePricing,
  type MarkupBasis,
} from '@fire-safety/shared/pdf-templates';

export { calculateQuotationLinePricing, type MarkupBasis };

export function calculateQuotedLine(input: {
  quantity: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
  markupBasis?: MarkupBasis;
}) {
  const { markupAmount, quotedUnitRate, lineAmount } =
    calculateQuotationLinePricing(input);
  return { markupAmount, quotedUnitRate, lineAmount };
}
