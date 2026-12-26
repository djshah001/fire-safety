import type { PresentationInputLine } from './presentation.js';
import type {
  BrochurePlacement,
  PdfDocumentLabelsConfig,
  PdfDocumentTitlesConfig,
  PdfHeaderMode,
  PdfRepeatMode,
  PdfTemplateStyle,
  PdfTermsPlacement,
  QuotationPdfColumnsConfig,
} from './settings.js';

export type SharedDocumentDetails = {
  senderName?: string;
  senderTagline?: string;
  senderAddress?: string;
  senderContact?: string;
  senderGstin?: string;
  recipientAddress?: string;
  recipientGstin?: string;
  recipientContact?: string;
  recipientPhone?: string;
  documentDate?: string;
  bankDetails?: string;
  signatory?: string;
};

export type SharedDocumentLine = PresentationInputLine & {
  section?: string;
  lineNumber: number;
  itemCode: string;
  itemName: string;
  specification: string;
  brandName: string | null;
  quantity: string;
  unitSymbol: string;
  unitRate: string;
  supplyRate: string;
  labourRate: string;
  miscellaneousRate: string;
  markupPercent: string;
  markupAmount: string;
  quotedUnitRate: string;
  discountAmount: string;
  lineTotal: string;
  isRateOnly?: boolean;
  tenderSectionPath?: string | null;
  tenderItemCode?: string | null;
};

export type SharedDocumentData = {
  details?: SharedDocumentDetails;
  preview?: boolean;
  isProductionCommercialEnabled?: boolean;
  documentTitle?: string;
  showPrices?: boolean;
  hideMiscellaneous?: boolean;
  sectionOrder?: string[] | null;
  template?: PdfTemplateStyle;
  headerMode?: PdfHeaderMode;
  sectionBandColor?: string;
  subSectionBandColor?: string;
  totalRowColor?: string;
  pdfColumns?: QuotationPdfColumnsConfig;
  defaultCompanyName?: string;
  fullLetterheadDataUrl?: string | null;
  fullFooterDataUrl?: string | null;
  brochureDataUrl?: string | null;
  logoDataUrl?: string | null;
  signatureDataUrl?: string | null;
  stampDataUrl?: string | null;
  showFooterBanner?: boolean;
  showSummaryCover?: boolean;
  showBrochurePage?: boolean;
  brochurePlacement?: BrochurePlacement;
  repeatLetterheadMode?: PdfRepeatMode;
  repeatMetaBoxMode?: PdfRepeatMode;
  termsPlacement?: PdfTermsPlacement;
  titles?: PdfDocumentTitlesConfig;
  labels?: PdfDocumentLabelsConfig;
  gstNote?: string | null;
  remarks?: string | null;
  quotationNumber: string;
  revisionNumber: number;
  customerName: string;
  title: string;
  currency: string;
  validityDays: number;
  exclusions: string;
  deliveryTerms: string;
  paymentTerms: string;
  subtotal: string;
  lineDiscountTotal: string;
  additionalDiscount: string;
  taxLabel: string | null;
  taxAmount: string;
  roundingAdjustment: string;
  grandTotal: string;
  lines: SharedDocumentLine[];
};
