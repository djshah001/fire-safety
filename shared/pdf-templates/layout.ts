import { Decimal } from 'decimal.js';

export type LayoutLine = {
  section?: string;
  itemName: string;
  specification: string;
  brandName: string | null;
};

export function describeQuotationLine(line: LayoutLine) {
  const fields: string[] = [];
  const paragraphs: string[] = [];
  for (const part of line.specification
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)) {
    if (
      /^(head|discharge|capacity|pump capacity|diameter|nominal diameter|length|material|class|standard|configuration|construction|cores?|core count|cross.section|conductor.*|agent|dial size)\s*:/i.test(
        part,
      )
    ) {
      fields.push(part);
    } else {
      paragraphs.push(part);
    }
  }
  return {
    scope: paragraphs.join('\n'),
    fields,
    family: line.itemName.replace(/\s+\d+(?:\.\d+)?\s*mm$/i, ''),
  };
}

export function quotationTerms(exclusions: string, paymentTerms: string) {
  const position = exclusions.indexOf('\n8. NOC Charges:');
  const inlinePayment = position >= 0 && paymentTerms.startsWith('7. Payment Terms:');
  return {
    inlinePayment,
    terms: inlinePayment
      ? `${exclusions.slice(0, position)}\n${paymentTerms}${exclusions.slice(position)}`
      : exclusions,
  };
}

export function isEffectiveZero(value: string | number | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  const trimmed = String(value).trim();
  if (!trimmed) return true;
  try {
    return new Decimal(trimmed).abs().lt('0.01');
  } catch {
    return true;
  }
}

const ONES_WORDS = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS_WORDS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES_WORDS[n] ?? '';
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return ones === 0 ? (TENS_WORDS[tens] ?? '') : `${TENS_WORDS[tens] ?? ''} ${ONES_WORDS[ones] ?? ''}`.trim();
}

function integerToIndianWords(num: number): string {
  if (num === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(num / 10_000_000);
  const lakh = Math.floor((num % 10_000_000) / 100_000);
  const thousand = Math.floor((num % 100_000) / 1_000);
  const hundred = Math.floor((num % 1_000) / 100);
  const rest = num % 100;
  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${ONES_WORDS[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));
  return parts.join(' ').trim();
}

export function formatAmountInWords(amountStr: string, currency = 'INR'): string {
  let dec: Decimal;
  try {
    dec = new Decimal(amountStr?.trim() || '0').abs().toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } catch {
    dec = new Decimal(0);
  }
  const fixed = dec.toFixed(2);
  const [wholeStr = '0', paiseStr = '00'] = fixed.split('.');
  const whole = Number.parseInt(wholeStr, 10);
  const paise = Number.parseInt(paiseStr, 10);
  const prefix = (currency || 'INR').trim().toUpperCase();
  if (!Number.isSafeInteger(whole)) {
    return `${prefix} ${formatMoneyIndian(fixed)} Only`;
  }
  const wholeWords = integerToIndianWords(whole);
  const subunit = prefix === 'INR' ? 'Paise' : 'Cents';
  if (paise > 0) {
    return `${prefix} ${wholeWords} and ${twoDigitsToWords(paise)} ${subunit} Only`;
  }
  return `${prefix} ${wholeWords} Only`;
}

export function formatMoneyIndian(value: string, precision = 2): string {
  const safeVal = value?.trim() || '0';
  let dec: Decimal;
  try {
    dec = new Decimal(safeVal);
  } catch {
    dec = new Decimal(0);
  }
  const [whole, fraction] = dec
    .toFixed(precision, Decimal.ROUND_HALF_UP)
    .split('.');
  const sign = whole!.startsWith('-') ? '-' : '';
  const digits = whole!.replace('-', '');
  const prefix =
    digits.length > 3
      ? `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},`
      : '';
  let decimals = fraction ?? '';
  while (decimals.length > 2 && decimals.endsWith('0')) {
    decimals = decimals.slice(0, -1);
  }
  return `${sign}${prefix}${digits.slice(-3)}${decimals ? `.${decimals}` : ''}`;
}

export function formatComponentRate(value: string): string {
  try {
    return new Decimal(value?.trim() || '0').toDecimalPlaces(4).toString();
  } catch {
    return '0';
  }
}

export function formatQuantityDisplay(value: string): string {
  try {
    return new Decimal(value?.trim() || '0').toString();
  } catch {
    return value;
  }
}

/** Splits long unbroken specifications so single table rows fit comfortably on A4 print pages. */
export function splitTextChunks(text: string, maximum = 1_000): string[] {
  const output: string[] = [];
  let current = '';
  for (const paragraph of text.trim().split('\n')) {
    const fragments: string[] = [];
    let remaining = paragraph;
    while (remaining.length > maximum) {
      const space = remaining.lastIndexOf(' ', maximum);
      const end = space > maximum / 2 ? space : maximum;
      fragments.push(remaining.slice(0, end));
      remaining = remaining.slice(end).trimStart();
    }
    fragments.push(remaining);
    for (const fragment of fragments) {
      if (current && current.length + fragment.length + 1 > maximum) {
        output.push(current);
        current = '';
      }
      current = current ? `${current}\n${fragment}` : fragment;
    }
  }
  if (current || !output.length) output.push(current);
  return output;
}

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isSafeImageDataUrl(value?: string | null): value is string {
  return Boolean(value && SAFE_IMAGE_DATA_URL_RE.test(value));
}
