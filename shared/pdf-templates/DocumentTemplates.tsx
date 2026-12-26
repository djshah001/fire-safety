import React, { memo, useMemo } from 'react';
import { deriveBrandPalette, type DerivedBrandPalette } from './colorPalette.js';
import {
  describeQuotationLine,
  formatAmountInWords,
  formatComponentRate,
  formatMoneyIndian,
  formatQuantityDisplay,
  isEffectiveZero,
  isSafeImageDataUrl,
  quotationTerms,
  splitTextChunks,
} from './layout.js';
import {
  buildBoqPresentation,
  type PresentationInputLine,
  type PresentationSection,
} from './presentation.js';
import {
  DEFAULT_DOCUMENT_LABELS,
  DEFAULT_DOCUMENT_TITLES,
  resolveCompanyQuotationSettings,
  type PdfDocumentLabelsConfig,
  type PdfDocumentTitlesConfig,
  type PdfHeaderMode,
  type PdfTemplateStyle,
  type QuotationPdfColumnsConfig,
} from './settings.js';
import type {
  SharedDocumentData,
  SharedDocumentDetails,
  SharedDocumentLine,
} from './types.js';

export type ResolvedTableLayout = {
  columns: QuotationPdfColumnsConfig;
  labels: PdfDocumentLabelsConfig;
  showDiscountColumn: boolean;
  widths: number[];
  rateHeaders: Array<{ key: keyof QuotationPdfColumnsConfig | 'showDiscount'; label: string; width: number }>;
  totalCols: number;
  trailingEmptyCells: number;
};

export function resolveDocumentTableLayout(
  priced: boolean,
  rawColumns?: Partial<QuotationPdfColumnsConfig>,
  rawLabels?: Partial<PdfDocumentLabelsConfig>,
  showDiscountColumn = false,
): ResolvedTableLayout {
  const resolved = resolveCompanyQuotationSettings({
    pdfColumns: rawColumns,
    labels: rawLabels,
  });
  const columns = resolved.pdfColumns;
  const labels = resolved.labels ?? { ...DEFAULT_DOCUMENT_LABELS };
  const showMake = columns.showMakeModel;

  if (!priced) {
    const otherWidth = 5 + (showMake ? 18 : 0) + 8 + 9;
    const descWidth = 100 - otherWidth;
    const widths = showMake ? [5, descWidth, 18, 8, 9] : [5, descWidth, 8, 9];
    return {
      columns,
      labels,
      showDiscountColumn: false,
      widths,
      rateHeaders: [],
      totalCols: widths.length,
      trailingEmptyCells: 2,
    };
  }

  const rateHeaders: Array<{ key: keyof QuotationPdfColumnsConfig | 'showDiscount'; label: string; width: number }> = [];
  if (columns.showSupplyRate) {
    rateHeaders.push({ key: 'showSupplyRate', label: 'Supply Rate', width: 9 });
  }
  if (columns.showLabourRate) {
    rateHeaders.push({ key: 'showLabourRate', label: 'Labour Rate', width: 9 });
  }
  if (columns.showUnitRate) {
    rateHeaders.push({ key: 'showUnitRate', label: labels.rateColumnLabel, width: 10 });
  }
  if (showDiscountColumn) {
    rateHeaders.push({ key: 'showDiscount', label: 'Discount', width: 8 });
  }
  if (columns.showAmount) {
    rateHeaders.push({ key: 'showAmount', label: labels.amountColumnLabel, width: 11 });
  }

  const makeWidth = showMake ? (rateHeaders.length >= 3 ? 11 : 14) : 0;
  const fixedOther =
    5 + makeWidth + 6 + 7 + rateHeaders.reduce((acc, col) => acc + col.width, 0);
  const descWidth = Math.max(20, 100 - fixedOther);
  const widths = [
    5,
    descWidth,
    ...(showMake ? [makeWidth] : []),
    6,
    7,
    ...rateHeaders.map((col) => col.width),
  ];

  return {
    columns,
    labels,
    showDiscountColumn,
    widths,
    rateHeaders,
    totalCols: widths.length,
    trailingEmptyCells: 2 + rateHeaders.length,
  };
}

export const SHARED_PRINT_CSS = `
@page { size: A4 portrait; }
@page brochure { size: A4 portrait; margin: 0; }
.fs-doc * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.fs-doc { margin: 0; padding: 0 1px; color: #111827; font-family: Arial, Helvetica, sans-serif; font-size: 8.2pt; line-height: 1.3; }
.fs-doc p { margin: 3px 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.fs-doc .brochure-page { page: brochure; width: 100%; background: #ffffff; text-align: center; }
.fs-doc .brochure-page--front { break-after: page; page-break-after: always; }
.fs-doc .brochure-page--back { break-before: page; page-break-before: always; }
.fs-doc .brochure-page img { width: 100%; max-height: 295mm; object-fit: contain; display: block; margin: 0 auto; }
.fs-doc .full-letterhead-banner { width: 100%; border-bottom: 1.5px solid #1f2937; padding-bottom: 6px; margin-bottom: 10px; text-align: center; }
.fs-doc .full-letterhead-banner img { width: 100%; max-height: 150px; object-fit: contain; display: block; margin: 0 auto; }
.fs-doc .full-footer-banner { width: 100%; border-top: 1px solid #cbd5e1; padding-top: 6px; margin-top: 14px; text-align: center; }
.fs-doc .full-footer-banner img { width: 100%; max-height: 110px; object-fit: contain; display: block; margin: 0 auto; }
.fs-doc .letterhead-local { border-bottom: 2px solid #171717; padding: 0 5px 7px; margin-bottom: 12px; text-align: center; }
.fs-doc .brand-local { display: flex; align-items: center; justify-content: center; gap: 13px; min-height: 65px; border-bottom: 1px solid #c92728; padding: 1px 6px 8px; }
.fs-doc .brand-local img { width: 73px; height: 65px; object-fit: contain; flex-shrink: 0; }
.fs-doc .brand-local h1 { color: #b66a18; text-shadow: 1px 1px 0 #e6ca99; font: bold 27pt Georgia, 'Times New Roman', serif; margin: 0; line-height: 1.1; overflow-wrap: anywhere; }
.fs-doc .brand-local .tagline { font-size: 8pt; font-weight: bold; font-style: italic; text-align: right; margin-top: 3px; }
.fs-doc .company-contact-local { font: 9pt 'Times New Roman', serif; margin-top: 8px; }
.fs-doc .letterhead-pro { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #111827; padding-bottom: 10px; margin-bottom: 12px; }
.fs-doc .letterhead-pro-left { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1; }
.fs-doc .letterhead-pro-left img { max-height: 58px; max-width: 130px; object-fit: contain; flex-shrink: 0; }
.fs-doc .letterhead-pro-left h1 { margin: 0; font-size: 16pt; font-weight: 700; color: #0f172a; line-height: 1.15; letter-spacing: -0.01em; }
.fs-doc .letterhead-pro-left .tagline { font-size: 8pt; color: #475569; margin-top: 2px; }
.fs-doc .letterhead-pro-right { text-align: right; font-size: 7.5pt; color: #334155; max-width: 44%; line-height: 1.35; }
.fs-doc .document-title-local { border: 1px solid #111; margin: 0; text-align: center; font: bold 11pt 'Times New Roman', serif; padding: 2px; }
.fs-doc .document-title-pro { margin: 0 0 8px; display: flex; align-items: center; justify-content: space-between; border-left: 4px solid #0f172a; padding: 4px 10px; background: #f8fafc; font-size: 11pt; font-weight: 700; letter-spacing: 0.04em; color: #0f172a; }
.fs-doc .metadata-local { display: flex; justify-content: space-between; gap: 12px; font: bold 8pt 'Times New Roman', serif; padding: 3px 1px 5px; }
.fs-doc .recipient { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
.fs-doc .recipient td { border: 1px solid #111; padding: 7px; vertical-align: top; }
.fs-doc .recipient .customer { font: bold 10pt 'Times New Roman', serif; width: 70%; }
.fs-doc .recipient .contact { font-size: 8pt; vertical-align: middle; }
.fs-doc .meta-grid-pro { display: grid; grid-template-columns: 1.3fr 1fr; gap: 10px; margin-bottom: 10px; }
.fs-doc .meta-card-pro { border: 1px solid #cbd5e1; border-radius: 3px; padding: 7px 10px; background: #ffffff; }
.fs-doc .meta-card-pro h4 { margin: 0 0 4px; font-size: 7pt; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; border-bottom: 1px solid #e2e8f0; padding-bottom: 2px; }
.fs-doc .meta-kv-pro { display: flex; justify-content: space-between; gap: 8px; font-size: 7.5pt; padding: 1.5px 0; }
.fs-doc .meta-kv-pro span:first-child { color: #64748b; }
.fs-doc .meta-kv-pro strong { color: #0f172a; font-variant-numeric: tabular-nums; }
.fs-doc .subject { text-align: center; font-weight: bold; margin: 4px 0 8px; }
.fs-doc .subject-pro { text-align: left; font-weight: 700; font-size: 8.5pt; margin: 0 0 8px; padding: 4px 8px; border-bottom: 1px solid #e2e8f0; color: #0f172a; }
.fs-doc .section-banner-title { font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; margin: 6px 0; padding: 4px 8px; border-left: 3px solid #111827; background: #f8fafc; color: #0f172a; }
.fs-doc .status { color: #963b14; font-size: 7pt; text-align: center; letter-spacing: .2px; margin: 3px 0; font-weight: 700; }
.fs-doc .summary-cover { margin-bottom: 8px; }
.fs-doc .summary-page-break { break-after: page; page-break-after: always; }
.fs-doc table.summary-table { width: 100%; border-collapse: collapse; margin: 6px 0 10px; font-size: 8pt; }
.fs-doc.template-local table.summary-table th, .fs-doc.template-local table.summary-table td { border: 1px solid #151515; padding: 5px 7px; }
.fs-doc.template-pro table.summary-table th, .fs-doc.template-pro table.summary-table td { border: 1px solid #cbd5e1; padding: 6px 8px; }
.fs-doc table.summary-table th { text-align: center; font-weight: 700; font-size: 7.5pt; }
.fs-doc table.summary-table td.summary-sr { width: 10%; text-align: center; font-weight: 700; font-variant-numeric: tabular-nums; }
.fs-doc table.summary-table td.summary-desc { width: 68%; text-align: left; font-weight: 600; }
.fs-doc table.summary-table td.summary-amt { width: 22%; text-align: center; font-weight: 700; font-variant-numeric: tabular-nums; }
.fs-doc table.summary-table tr.summary-grand-row td { font-weight: 700; font-size: 8.8pt; }
.fs-doc .gst-note { font-size: 7.5pt; font-weight: 600; color: #334155; margin: 4px 0 10px; }
.fs-doc table.scope { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 7pt; line-height: 1.22; }
.fs-doc.template-local .scope th.col-head, .fs-doc.template-local .scope td { border: 1px solid #151515; padding: 2.5px 3px; overflow-wrap: anywhere; }
.fs-doc.template-pro .scope th.col-head, .fs-doc.template-pro .scope td { border: 1px solid #cbd5e1; padding: 4px 5px; overflow-wrap: anywhere; }
.fs-doc .scope thead { display: table-header-group; }
.fs-doc .scope thead tr.repeat-thead-row th { border: none; padding: 0 0 4px 0; text-align: left; font-weight: normal; background: transparent; }
.fs-doc .scope th.col-head { text-align: center; vertical-align: middle; line-height: 1.15; font-size: 6.4pt; font-weight: 700; border-bottom: 1.5px solid #334155; }
.fs-doc .scope tr { break-inside: avoid; page-break-inside: avoid; }
.fs-doc .scope tr[data-allow-split="true"] { break-inside: auto; page-break-inside: auto; }
.fs-doc .scope tr[data-allow-split="true"] td { overflow-wrap: anywhere; word-break: break-word; }
.fs-doc .rate-only-pill { font-size: 6pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.02em; color: #92400e; }
.fs-doc .section-heading { font-weight: bold; text-align: center; break-after: avoid; }
.fs-doc .section-heading td { padding: 4px 6px; font-size: 8pt; font-weight: 700; }
.fs-doc .description { text-align: left; vertical-align: top; }
.fs-doc .description > strong { display: block; margin-bottom: 2px; }
.fs-doc .specification { font-weight: bold; border-top: 1px solid #334155; padding: 1px 0; margin-top: 2px; }
.fs-doc .make, .fs-doc .unit, .fs-doc .serial, .fs-doc .scope td.number { text-align: center; vertical-align: middle; font-size: 6.5pt; font-variant-numeric: tabular-nums; }
.fs-doc .component, .fs-doc .amount { font-size: 6.5pt; }
.fs-doc .amount { font-weight: bold; }
.fs-doc .family-scope { break-after: avoid; page-break-after: avoid; }
.fs-doc .family-scope td { border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; }
.fs-doc .variant-child-desc { padding-left: 14px !important; }
.fs-doc .variant-group { break-inside: avoid; }
.fs-doc .section-start { break-after: avoid; }
.section-page-break { break-before: page; page-break-before: always; }
.fs-doc .section-total { font-weight: bold; }
.fs-doc .section-total td:first-child { text-align: right; padding-right: 8px; }
.fs-doc .section-total td.number { text-align: center; font-weight: 700; }
.fs-doc .rates-note { margin: 5px 0 10px; font-size: 7pt; color: #334155; }
.fs-doc .totals { width: 49%; margin: 10px 0 12px auto; border-collapse: collapse; break-inside: avoid; }
.fs-doc .totals th, .fs-doc .totals td { border: 1px solid #334155; padding: 5px 7px; font-size: 7.5pt; }
.fs-doc .totals th { text-align: left; font-weight: normal; }
.fs-doc .totals td { text-align: right; font-variant-numeric: tabular-nums; }
.fs-doc .totals .grand-total { font-size: 9.5pt; font-weight: bold; }
.fs-doc .grand-total th { font-weight: bold; }
.fs-doc .terms h3 { margin: 10px 0 4px; border-bottom: 1px solid #334155; padding-bottom: 3px; font-size: 8.5pt; break-after: avoid; }
.fs-doc .terms p { margin: 0 0 4px; break-inside: avoid; font-size: 7.5pt; }
.fs-doc .signatory { text-align: right; margin: 16px 0 6px; break-inside: avoid; page-break-inside: avoid; }
.fs-doc .authorized-signatory-block { break-inside: avoid; page-break-inside: avoid; text-align: right; font-size: 8pt; }
.fs-doc .bundled-child { background: #fafafa; }
.fs-doc .preview-page-divider { border-top: 1px dashed #cbd5e1; margin: 14px 0 10px; padding-top: 4px; text-align: right; font-size: 6.5pt; color: #64748b; }
`;

function renderSpecTextLines(text: string, isExplicit: boolean, fields: string[]) {
  if (isExplicit) {
    return <p>{text}</p>;
  }
  return text
    .split('\n')
    .filter(Boolean)
    .map((part, idx) =>
      fields.includes(part) ? (
        <div key={idx} className="specification">
          {part}
        </div>
      ) : (
        <p key={idx}>{part}</p>
      ),
    );
}

function renderMakeLines(display: string) {
  const parts = display.split(' · ');
  return parts.map((part, idx) => (
    <React.Fragment key={idx}>
      {idx > 0 && <br />}
      {part}
    </React.Fragment>
  ));
}

function countSectionLineItems(sec: PresentationSection<SharedDocumentLine>): number {
  let count = 0;
  for (const row of sec.rows) {
    if (row.kind === 'item') {
      count += 1;
    } else {
      count += row.subRows.length;
    }
  }
  return count;
}

function ItemRowNodes({
  line,
  priced,
  layout,
  serialLabel,
  explicitDescription,
  sharedScope,
  commonFields,
  makeCell,
}: {
  line: SharedDocumentLine;
  priced: boolean;
  layout: ResolvedTableLayout;
  serialLabel?: string;
  explicitDescription?: string;
  sharedScope?: boolean;
  commonFields?: string[];
  makeCell?: { render: boolean; rowSpan: number; display: string };
}) {
  const parsed = describeQuotationLine(line);
  const text = explicitDescription
    ? explicitDescription
    : [
        ...(!sharedScope ? [parsed.scope] : []),
        ...parsed.fields.filter((field) => !commonFields?.includes(field)),
      ]
        .filter(Boolean)
        .join('\n');
  const serial = serialLabel ?? String(line.lineNumber);
  const fragments = splitTextChunks(text, 750);
  const allowSplitRow = text.length > 220;

  return (
    <>
      {fragments.map((fragment, index) => (
        <tr
          key={`${serial}-${index}`}
          className="item-row"
          data-allow-split={allowSplitRow ? 'true' : undefined}
        >
          <td className="serial">
            {serial}
            {index > 0 ? (
              <>
                <br />
                <small>cont.</small>
              </>
            ) : null}
          </td>
          <td className={sharedScope ? 'description variant-child-desc' : 'description'}>
            {index > 0 ? (
              <strong>Continued description</strong>
            ) : !sharedScope && !explicitDescription ? (
              <strong>{line.itemName}</strong>
            ) : null}
            {renderSpecTextLines(fragment, Boolean(explicitDescription), parsed.fields)}
          </td>
          {layout.columns.showMakeModel ? (
            makeCell ? (
              makeCell.render && index === 0 ? (
                <td
                  className="make"
                  rowSpan={makeCell.rowSpan > 1 ? makeCell.rowSpan : undefined}
                >
                  {renderMakeLines(makeCell.display)}
                </td>
              ) : index > 0 ? (
                <td className="make" />
              ) : null
            ) : (
              <td className="make">
                {index === 0 ? renderMakeLines(line.brandName ?? 'Unbranded') : null}
              </td>
            )
          ) : null}
          <td className="unit">{index === 0 ? line.unitSymbol : null}</td>
          <td className="number">
            {index === 0 ? (
              line.isRateOnly ? <span className="rate-only-pill">Rate Only</span> : formatQuantityDisplay(line.quantity)
            ) : null}
          </td>
          {priced ? (
            <>
              {layout.columns.showSupplyRate ? (
                <td className="number component">
                  {index === 0 ? formatComponentRate(line.supplyRate) : null}
                </td>
              ) : null}
              {layout.columns.showLabourRate ? (
                <td className="number component">
                  {index === 0 ? formatComponentRate(line.labourRate) : null}
                </td>
              ) : null}
              {layout.columns.showUnitRate ? (
                <td className="number component">
                  {index === 0 ? formatComponentRate(line.quotedUnitRate) : null}
                </td>
              ) : null}
              {layout.showDiscountColumn ? (
                <td className="number component">
                  {index === 0 && !isEffectiveZero(line.discountAmount)
                    ? formatMoneyIndian(line.discountAmount)
                    : index === 0
                      ? '—'
                      : null}
                </td>
              ) : null}
              {layout.columns.showAmount ? (
                <td className="number amount">
                  {index === 0 ? (
                    line.isRateOnly ? <span className="rate-only-pill">Rate Only</span> : formatMoneyIndian(line.lineTotal)
                  ) : null}
                </td>
              ) : null}
            </>
          ) : null}
        </tr>
      ))}
    </>
  );
}

function BundledChildrenNodes({
  childrenLines,
  priced,
  layout,
}: {
  childrenLines?: PresentationInputLine[];
  priced: boolean;
  layout: ResolvedTableLayout;
}) {
  if (!childrenLines || childrenLines.length === 0) return null;
  const priceCellCount = priced ? layout.rateHeaders.length : 0;

  return (
    <>
      {childrenLines.map((child, idx) => (
        <tr key={`${child.itemCode}-${idx}`} className="item-row bundled-child">
          <td className="serial" />
          <td className="description">
            <strong>{child.itemName}</strong>
            {child.specification ? <p>{child.specification}</p> : null}
          </td>
          {layout.columns.showMakeModel ? (
            <td className="make">{renderMakeLines(child.brandName ?? 'Unbranded')}</td>
          ) : null}
          <td className="unit">{child.unitSymbol}</td>
          <td className="number">{formatQuantityDisplay(child.quantity)}</td>
          {Array.from({ length: priceCellCount }).map((_, cIdx) => (
            <td key={cIdx} className="number" />
          ))}
        </tr>
      ))}
    </>
  );
}

function DocumentMetaBox({
  variant,
  doc,
  details,
  priced,
  documentTitle,
  formattedDate,
  accentColor,
}: {
  variant: PdfTemplateStyle;
  doc: SharedDocumentData;
  details: SharedDocumentDetails;
  priced: boolean;
  documentTitle: string;
  formattedDate: string;
  accentColor: string;
}) {
  if (variant === 'local') {
    return (
      <>
        <h2 className="document-title-local">{documentTitle}</h2>
        <div className="metadata-local">
          <span>
            Ref No: {doc.quotationNumber} / R{doc.revisionNumber}
          </span>
          <span>{formattedDate ? `Date: ${formattedDate}` : ''}</span>
        </div>
        <table className="recipient">
          <tbody>
            <tr>
              <td className="customer">
                To: {doc.customerName}
                {details.recipientAddress ? <p>{details.recipientAddress}</p> : null}
                {details.recipientGstin ? <p>GSTIN: {details.recipientGstin}</p> : null}
              </td>
              {details.recipientContact || details.recipientPhone ? (
                <td className="contact">
                  {details.recipientContact ? <strong>{details.recipientContact}</strong> : null}
                  {details.recipientPhone ? <p>Phone: {details.recipientPhone}</p> : null}
                </td>
              ) : null}
            </tr>
          </tbody>
        </table>
        <p className="subject">Sub: {doc.title}</p>
      </>
    );
  }

  return (
    <>
      <div className="document-title-pro" style={{ borderLeftColor: accentColor }}>
        <span>{documentTitle}</span>
        <span style={{ fontSize: '8.5pt', fontWeight: 600 }}>
          {doc.quotationNumber} / R{doc.revisionNumber}
        </span>
      </div>
      <div className="meta-grid-pro">
        <div className="meta-card-pro">
          <h4>Client / Recipient</h4>
          <div style={{ fontWeight: 700, fontSize: '9pt', color: '#0f172a' }}>
            {doc.customerName}
          </div>
          {details.recipientAddress ? (
            <p style={{ fontSize: '7.5pt', color: '#334155' }}>{details.recipientAddress}</p>
          ) : null}
          {details.recipientGstin ? (
            <div style={{ fontSize: '7pt', color: '#475569' }}>GSTIN: {details.recipientGstin}</div>
          ) : null}
          {details.recipientContact || details.recipientPhone ? (
            <div style={{ fontSize: '7pt', color: '#334155', marginTop: '3px' }}>
              {details.recipientContact ? <strong>{details.recipientContact}</strong> : null}
              {details.recipientContact && details.recipientPhone ? ' · ' : null}
              {details.recipientPhone ? `Phone: ${details.recipientPhone}` : null}
            </div>
          ) : null}
        </div>
        <div className="meta-card-pro">
          <h4>Reference &amp; Summary</h4>
          <div className="meta-kv-pro">
            <span>Document No.</span>
            <strong>{doc.quotationNumber}</strong>
          </div>
          <div className="meta-kv-pro">
            <span>Revision</span>
            <strong>R{doc.revisionNumber}</strong>
          </div>
          {formattedDate ? (
            <div className="meta-kv-pro">
              <span>Date</span>
              <strong>{formattedDate}</strong>
            </div>
          ) : null}
          {priced ? (
            <>
              <div className="meta-kv-pro">
                <span>Currency</span>
                <strong>{doc.currency}</strong>
              </div>
              <div className="meta-kv-pro">
                <span>Validity</span>
                <strong>{doc.validityDays} Days</strong>
              </div>
            </>
          ) : null}
        </div>
      </div>
      <p className="subject-pro">Subject: {doc.title}</p>
    </>
  );
}

type DocumentSectionBlockProps = {
  sec: PresentationSection<SharedDocumentLine>;
  secIdx: number;
  isLastSection: boolean;
  totalSectionsCount: number;
  sectionsTotal: string;
  priced: boolean;
  layout: ResolvedTableLayout;
  palette: DerivedBrandPalette;
  continuousScroll?: boolean;
  repeatHeaderNode?: React.ReactNode;
  repeatMetaNode?: React.ReactNode;
  detailSectionHeadingNode?: React.ReactNode;
};

export const DocumentSectionBlock = memo(function DocumentSectionBlock({
  sec,
  secIdx,
  isLastSection,
  totalSectionsCount,
  sectionsTotal,
  priced,
  layout,
  palette,
  continuousScroll,
  repeatHeaderNode,
  repeatMetaNode,
  detailSectionHeadingNode,
}: DocumentSectionBlockProps) {
  const sectionCombinationLabel = useMemo(() => {
    if (!isLastSection || totalSectionsCount <= 1) return '';
    return Array.from({ length: totalSectionsCount }, (_, i) => {
      let n = i;
      let res = '';
      while (n >= 0) {
        res = String.fromCharCode(65 + (n % 26)) + res;
        n = Math.floor(n / 26) - 1;
      }
      return res;
    }).join('+');
  }, [isLastSection, totalSectionsCount]);

  return (
    <React.Fragment>
      {secIdx > 0 ? (
        continuousScroll ? (
          <div className="preview-page-divider">Page Break on Export · Section {sec.sectionLetter}</div>
        ) : (
          <div className="section-page-break" />
        )
      ) : null}
      <table className="scope">
        <colgroup>
          {layout.widths.map((w, idx) => (
            <col key={idx} style={{ width: `${w}%` }} />
          ))}
        </colgroup>
        <thead>
          {repeatHeaderNode ? (
            <tr className="repeat-thead-row">
              <th colSpan={layout.totalCols}>{repeatHeaderNode}</th>
            </tr>
          ) : null}
          {repeatMetaNode ? (
            <tr className="repeat-thead-row">
              <th colSpan={layout.totalCols}>{repeatMetaNode}</th>
            </tr>
          ) : null}
          {detailSectionHeadingNode && secIdx === 0 ? (
            <tr className="repeat-thead-row">
              <th colSpan={layout.totalCols}>{detailSectionHeadingNode}</th>
            </tr>
          ) : null}
          <tr>
            <th
              className="col-head"
              style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
            >
              Sr.
              <br />
              No.
            </th>
            <th
              className="col-head"
              style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
            >
              DESCRIPTION
            </th>
            {layout.columns.showMakeModel ? (
              <th
                className="col-head"
                style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
              >
                MAKE / MODEL
              </th>
            ) : null}
            <th
              className="col-head"
              style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
            >
              UNIT
            </th>
            <th
              className="col-head"
              style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
            >
              Qty.
            </th>
            {priced
              ? layout.rateHeaders.map((col) => (
                  <th
                    key={col.key}
                    className="col-head"
                    style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
                  >
                    {col.label}
                  </th>
                ))
              : null}
          </tr>
        </thead>
        <tbody className="section-start">
          <tr
            className="section-heading"
            style={{ backgroundColor: palette.bandBg, color: palette.bandText }}
          >
            <td>{sec.sectionLetter}</td>
            <td colSpan={layout.totalCols - 1}>{sec.sectionName.toUpperCase()}</td>
          </tr>
        </tbody>
        {sec.rows.map((row) => {
          if (row.kind === 'item') {
            return (
              <tbody key={`item-${row.srNo}`}>
                <ItemRowNodes
                  line={row.line}
                  priced={priced}
                  layout={layout}
                  serialLabel={row.srNo}
                />
                {!priced ? (
                  <BundledChildrenNodes
                    childrenLines={row.line.bundledChildren}
                    priced={priced}
                    layout={layout}
                  />
                ) : null}
              </tbody>
            );
          }

          const compactGroup =
            row.subRows.length > 1 &&
            row.subRows.length <= 8 &&
            row.headerDescription.length <= 800 &&
            row.subRows.every(
              (sub) => describeQuotationLine(sub.line).fields.join('\n').length < 300,
            );
          const headerChunks = splitTextChunks(row.headerDescription);

          return (
            <tbody
              key={`grp-${row.srNo}`}
              className={compactGroup ? 'variant-group' : undefined}
            >
              {headerChunks.map((part, chunkIdx) => (
                <tr
                  key={`hdr-${chunkIdx}`}
                  className="family-scope"
                  style={{ backgroundColor: palette.subBandBg, color: palette.subBandText }}
                >
                  <td className="serial">{chunkIdx === 0 ? row.srNo : null}</td>
                  <td className="description">
                    {chunkIdx === 0 && row.familyName ? (
                      <strong>{row.familyName}</strong>
                    ) : null}
                    <p>{part}</p>
                    {chunkIdx === 0
                      ? row.commonFields.map((field, fIdx) => (
                          <div key={fIdx} className="specification">
                            {field}
                          </div>
                        ))
                      : null}
                  </td>
                  {layout.columns.showMakeModel ? <td className="make" /> : null}
                  {Array.from({ length: layout.trailingEmptyCells }).map((_, eIdx) => (
                    <td key={eIdx} />
                  ))}
                </tr>
              ))}
              {row.subRows.map((sub) => (
                <React.Fragment key={`sub-${sub.subLabel}`}>
                  <ItemRowNodes
                    line={sub.line}
                    priced={priced}
                    layout={layout}
                    serialLabel={sub.subLabel}
                    explicitDescription={sub.description}
                    sharedScope={true}
                    commonFields={row.commonFields}
                    makeCell={{
                      render: sub.renderMakeCell,
                      rowSpan: sub.makeRowSpan,
                      display: sub.makeDisplay,
                    }}
                  />
                  {!priced ? (
                    <BundledChildrenNodes
                      childrenLines={sub.line.bundledChildren}
                      priced={priced}
                      layout={layout}
                    />
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
          );
        })}
        {priced && layout.columns.showSectionTotals && layout.columns.showAmount ? (
          <tbody>
            <tr
              className="section-total"
              style={{
                backgroundColor: palette.totalRowBg,
                color: palette.totalRowText,
                borderTop: `1.5px solid ${palette.totalRowBorder}`,
                borderBottom: `1.5px solid ${palette.totalRowBorder}`,
              }}
            >
              <td colSpan={layout.totalCols - 1}>
                {layout.labels.subtotalRowLabel} ({sec.sectionLetter}) — {sec.sectionName}
              </td>
              <td className="number">{formatMoneyIndian(sec.sectionTotal)}</td>
            </tr>
            {isLastSection && totalSectionsCount > 1 ? (
              <tr
                className="section-total"
                style={{
                  backgroundColor: palette.totalRowBg,
                  color: palette.totalRowText,
                  borderTop: `1.5px solid ${palette.totalRowBorder}`,
                  borderBottom: `1.5px solid ${palette.totalRowBorder}`,
                }}
              >
                <td colSpan={layout.totalCols - 1}>
                  {layout.labels.subtotalRowLabel} ({sectionCombinationLabel})
                </td>
                <td className="number">{formatMoneyIndian(sectionsTotal)}</td>
              </tr>
            ) : null}
          </tbody>
        ) : null}
      </table>
    </React.Fragment>
  );
});

function TermSectionBlocks({ title, text }: { title: string; text: string }) {
  if (!text.trim()) return null;
  const paragraphs = text
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((part) => splitTextChunks(part));
  return (
    <section className="terms">
      <h3>{title}</h3>
      {paragraphs.map((part, idx) => (
        <p key={idx}>{part}</p>
      ))}
    </section>
  );
}

export function PdfSignatoryBlock({
  companyName,
  signatoryName,
  signatureDataUrl,
  stampDataUrl,
  showSignatureAndStamp,
}: {
  companyName?: string | null;
  signatoryName?: string | null;
  signatureDataUrl?: string | null;
  stampDataUrl?: string | null;
  showSignatureAndStamp: boolean;
}) {
  const sig = showSignatureAndStamp && isSafeImageDataUrl(signatureDataUrl) ? signatureDataUrl : null;
  const stamp = showSignatureAndStamp && isSafeImageDataUrl(stampDataUrl) ? stampDataUrl : null;

  return (
    <div className="signatory">
      <div className="authorized-signatory-block">
        {companyName ? <div>For {companyName}</div> : null}
        {sig || stamp ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'flex-end',
              gap: '10px',
              margin: '6px 0 4px',
            }}
          >
            {stamp ? (
              <img
                src={stamp}
                alt="Company Stamp"
                style={{ maxHeight: '62px', maxWidth: '86px', objectFit: 'contain' }}
              />
            ) : null}
            {sig ? (
              <img
                src={sig}
                alt="Authorized Signature"
                style={{ maxHeight: '54px', maxWidth: '150px', objectFit: 'contain' }}
              />
            ) : null}
          </div>
        ) : (
          <div style={{ height: '28px' }} />
        )}
        {signatoryName ? <strong>{signatoryName}</strong> : null}
        <div style={{ color: '#475569' }}>Authorized signatory</div>
      </div>
    </div>
  );
}

export function PdfDocumentHeader({
  variant,
  headerMode,
  fullLetterheadDataUrl,
  logoDataUrl,
  senderDisplayName,
  details,
}: {
  variant: PdfTemplateStyle;
  headerMode: PdfHeaderMode;
  fullLetterheadDataUrl?: string;
  logoDataUrl?: string;
  senderDisplayName: string;
  details: SharedDocumentDetails;
}) {
  const contactLines = [
    details.senderAddress,
    details.senderContact,
    details.senderGstin ? `GSTIN: ${details.senderGstin}` : '',
  ].filter(Boolean);

  if (headerMode === 'full_letterhead' && fullLetterheadDataUrl) {
    return (
      <header className="full-letterhead-banner">
        <img alt="Full letterhead" src={fullLetterheadDataUrl} />
      </header>
    );
  }
  if (variant === 'local') {
    return (
      <header className="letterhead-local">
        <div className="brand-local">
          {logoDataUrl ? <img alt="Company logo" src={logoDataUrl} /> : null}
          <div>
            <h1>{senderDisplayName}</h1>
            {details.senderTagline ? <div className="tagline">{details.senderTagline}</div> : null}
          </div>
        </div>
        {contactLines.length > 0 ? (
          <div className="company-contact-local">
            {contactLines.map((entry, idx) => (
              <p key={idx}>{entry}</p>
            ))}
          </div>
        ) : null}
      </header>
    );
  }
  return (
    <header className="letterhead-pro">
      <div className="letterhead-pro-left">
        {logoDataUrl ? <img alt="Company logo" src={logoDataUrl} /> : null}
        <div>
          <h1>{senderDisplayName}</h1>
          {details.senderTagline ? <div className="tagline">{details.senderTagline}</div> : null}
        </div>
      </div>
      {contactLines.length > 0 ? (
        <div className="letterhead-pro-right">
          {contactLines.map((entry, idx) => (
            <div key={idx}>{entry}</div>
          ))}
        </div>
      ) : null}
    </header>
  );
}

export function PdfDocumentFooter({
  fullFooterDataUrl,
  showFooterBanner = true,
}: {
  fullFooterDataUrl?: string | null;
  showFooterBanner?: boolean;
}) {
  if (!showFooterBanner || !isSafeImageDataUrl(fullFooterDataUrl)) return null;
  return (
    <footer className="full-footer-banner">
      <img alt="Full footer banner" src={fullFooterDataUrl} />
    </footer>
  );
}

function SharedDocumentInner({
  doc,
  variant,
  continuousScroll = false,
}: {
  doc: SharedDocumentData;
  variant: PdfTemplateStyle;
  continuousScroll?: boolean;
}) {
  const priced = doc.showPrices !== false;
  const details = doc.details ?? {};
  const { terms, inlinePayment } = quotationTerms(doc.exclusions, doc.paymentTerms);
  const safeBanner = isSafeImageDataUrl(doc.fullLetterheadDataUrl)
    ? doc.fullLetterheadDataUrl
    : undefined;
  const safeFooter = isSafeImageDataUrl(doc.fullFooterDataUrl)
    ? doc.fullFooterDataUrl
    : undefined;
  const safeBrochure = isSafeImageDataUrl(doc.brochureDataUrl)
    ? doc.brochureDataUrl
    : undefined;
  const safeLogo = isSafeImageDataUrl(doc.logoDataUrl) ? doc.logoDataUrl : undefined;

  const resolvedSettings = resolveCompanyQuotationSettings(
    {
      pdfColumns: doc.pdfColumns,
      showSummaryCover: doc.showSummaryCover,
      showBrochurePage: doc.showBrochurePage,
      brochurePlacement: doc.brochurePlacement,
      repeatLetterheadMode: doc.repeatLetterheadMode,
      repeatMetaBoxMode: doc.repeatMetaBoxMode,
      termsPlacement: doc.termsPlacement,
      titles: doc.titles,
      labels: doc.labels,
    },
    {
      hasFullLetterhead: Boolean(safeBanner),
      hasBrochure: Boolean(safeBrochure),
      template: variant,
    },
  );

  const resolvedColumns = resolvedSettings.pdfColumns;
  const titles: PdfDocumentTitlesConfig = resolvedSettings.titles ?? { ...DEFAULT_DOCUMENT_TITLES };
  const labels: PdfDocumentLabelsConfig = resolvedSettings.labels ?? { ...DEFAULT_DOCUMENT_LABELS };
  const showFooterBanner = doc.showFooterBanner !== false;
  const showSummaryCover = doc.showSummaryCover ?? (variant === 'professional');
  const showBrochurePage = Boolean(safeBrochure && (doc.showBrochurePage ?? false));
  const brochurePlacement = doc.brochurePlacement ?? resolvedSettings.brochurePlacement ?? 'front_cover';
  const repeatLetterheadMode = doc.repeatLetterheadMode ?? resolvedSettings.repeatLetterheadMode ?? 'every_page';
  const repeatMetaBoxMode = doc.repeatMetaBoxMode ?? resolvedSettings.repeatMetaBoxMode ?? 'first_page_only';
  const termsPlacement = doc.termsPlacement ?? resolvedSettings.termsPlacement ?? 'after_summary';

  const effectiveHeaderMode: PdfHeaderMode =
    doc.headerMode === 'full_letterhead' && safeBanner
      ? 'full_letterhead'
      : 'logo_and_text';

  const palette = useMemo(
    () =>
      deriveBrandPalette(doc.sectionBandColor, {
        subSectionBandColor: doc.subSectionBandColor,
        totalRowColor: doc.totalRowColor,
      }),
    [doc.sectionBandColor, doc.subSectionBandColor, doc.totalRowColor],
  );

  const presentation = useMemo(
    () =>
      buildBoqPresentation(doc.lines, {
        sectionOrder: doc.sectionOrder,
      }),
    [doc.lines, doc.sectionOrder],
  );
  const hasAnyLineDiscount = useMemo(
    () =>
      doc.lines.some(
        (line) =>
          (line.lineVisibility ?? 'customer') !== 'internal_bundled' &&
          !isEffectiveZero(line.discountAmount),
      ),
    [doc.lines],
  );
  const layout = useMemo(
    () => resolveDocumentTableLayout(priced, resolvedColumns, labels, hasAnyLineDiscount),
    [priced, resolvedColumns, labels, hasAnyLineDiscount],
  );

  const hasSignatoryVisuals =
    resolvedColumns.showSignatureAndStamp &&
    (isSafeImageDataUrl(doc.signatureDataUrl) || isSafeImageDataUrl(doc.stampDataUrl));
  const shouldRenderSignatory = Boolean(details.signatory || hasSignatoryVisuals);

  const formattedDate = details.documentDate
    ? details.documentDate.split('-').reverse().join('.')
    : '';
  const senderDisplayName = details.senderName || doc.defaultCompanyName || 'Fire Safety';

  const detailPageTitle =
    doc.documentTitle ??
    (!priced && titles.detailPageTitle === DEFAULT_DOCUMENT_TITLES.detailPageTitle
      ? 'BILL OF QUANTITIES'
      : titles.detailPageTitle);

  const gstSummaryNote =
    doc.gstNote?.trim() ||
    (doc.taxLabel && Number(doc.taxAmount) > 0
      ? `Note: ${doc.taxLabel} (${formatMoneyIndian(doc.taxAmount)} ${doc.currency}) included in total.`
      : 'Note: GST shall be paid extra @ 18%.');

  const headerElement = (
    <PdfDocumentHeader
      variant={variant}
      headerMode={effectiveHeaderMode}
      fullLetterheadDataUrl={safeBanner}
      logoDataUrl={safeLogo}
      senderDisplayName={senderDisplayName}
      details={details}
    />
  );

  const detailMetaElement = (
    <DocumentMetaBox
      variant={variant}
      doc={doc}
      details={details}
      priced={priced}
      documentTitle={detailPageTitle}
      formattedDate={formattedDate}
      accentColor={palette.bandBg}
    />
  );

  const detailHeadingNode = titles.detailSectionHeading ? (
    <div className="section-banner-title" style={{ borderLeftColor: palette.bandBg }}>
      {titles.detailSectionHeading}
    </div>
  ) : null;

  const termsAndSignatoryBlock = priced ? (
    <>
      <TermSectionBlocks title="Terms and conditions / exclusions" text={terms} />
      <TermSectionBlocks title="Delivery terms" text={doc.deliveryTerms} />
      {!inlinePayment ? (
        <TermSectionBlocks title="Payment terms" text={doc.paymentTerms} />
      ) : null}
      <TermSectionBlocks title="Bank details" text={details.bankDetails ?? ''} />
      <TermSectionBlocks title="Remarks" text={doc.remarks ?? ''} />
      {shouldRenderSignatory ? (
        <PdfSignatoryBlock
          companyName={details.senderName}
          signatoryName={details.signatory}
          signatureDataUrl={doc.signatureDataUrl}
          stampDataUrl={doc.stampDataUrl}
          showSignatureAndStamp={resolvedColumns.showSignatureAndStamp}
        />
      ) : null}
    </>
  ) : null;

  const showLineDiscountsRow = !isEffectiveZero(doc.lineDiscountTotal);
  const showAdditionalDiscountRow = !isEffectiveZero(doc.additionalDiscount);
  const showRoundingRow = !isEffectiveZero(doc.roundingAdjustment);
  const amountInWords = formatAmountInWords(doc.grandTotal, doc.currency);

  const commercialTotalsTable = priced ? (
    <>
      <table className="totals">
        <tbody>
          <tr>
            <th>Subtotal</th>
            <td>{formatMoneyIndian(doc.subtotal)}</td>
          </tr>
          {showLineDiscountsRow ? (
            <tr>
              <th>Line discounts</th>
              <td>{formatMoneyIndian(doc.lineDiscountTotal)}</td>
            </tr>
          ) : null}
          {showAdditionalDiscountRow ? (
            <tr>
              <th>Additional discount</th>
              <td>{formatMoneyIndian(doc.additionalDiscount)}</td>
            </tr>
          ) : null}
          <tr>
            <th>{doc.taxLabel ?? 'Tax'}</th>
            <td>{formatMoneyIndian(doc.taxAmount)}</td>
          </tr>
          {showRoundingRow ? (
            <tr>
              <th>Rounding adjustment</th>
              <td>{formatMoneyIndian(doc.roundingAdjustment)}</td>
            </tr>
          ) : null}
          <tr
            className="grand-total"
            style={{
              backgroundColor: palette.totalRowBg,
              color: palette.totalRowText,
              borderTop: `1.5px solid ${palette.totalRowBorder}`,
              borderBottom: `1.5px solid ${palette.totalRowBorder}`,
            }}
          >
            <th>GRAND TOTAL ({doc.currency})</th>
            <td>{formatMoneyIndian(doc.grandTotal)}</td>
          </tr>
        </tbody>
      </table>
      <p className="rates-note" style={{ textAlign: 'right', fontWeight: 600 }}>
        Amount in Words: {amountInWords}
      </p>
    </>
  ) : null;

  const statusBadgeNode = doc.preview ? (
    <p className="status">PREVIEW - NOT ISSUED</p>
  ) : doc.isProductionCommercialEnabled ? null : (
    <p className="status">DEMO / NOT FOR PRODUCTION</p>
  );

  const frontBrochureNode =
    showBrochurePage && brochurePlacement === 'front_cover' && safeBrochure ? (
      <>
        <section className="brochure-page brochure-page--front">
          <img alt="Company brochure cover" src={safeBrochure} />
        </section>
        {continuousScroll ? (
          <div className="preview-page-divider">Page Break on Export · End of Brochure Cover</div>
        ) : null}
      </>
    ) : null;

  const backBrochureNode =
    showBrochurePage && brochurePlacement === 'back_page' && safeBrochure ? (
      <>
        {continuousScroll ? (
          <div className="preview-page-divider">Page Break on Export · Brochure Back Page</div>
        ) : null}
        <section className="brochure-page brochure-page--back">
          <img alt="Company brochure back page" src={safeBrochure} />
        </section>
      </>
    ) : null;

  const summaryCoverNode = showSummaryCover ? (
    <>
      <section className={`summary-cover ${continuousScroll ? '' : 'summary-page-break'}`}>
        {headerElement}
        <DocumentMetaBox
          variant={variant}
          doc={doc}
          details={details}
          priced={priced}
          documentTitle={titles.summaryPageTitle}
          formattedDate={formattedDate}
          accentColor={palette.bandBg}
        />
        {statusBadgeNode}
        <div className="section-banner-title" style={{ borderLeftColor: palette.bandBg }}>
          {titles.summarySectionHeading}
        </div>
        <table className="summary-table">
          <thead>
            <tr>
              <th
                style={{
                  backgroundColor: palette.tableHeaderBg,
                  color: palette.tableHeaderText,
                }}
              >
                Sr. No.
              </th>
              <th
                style={{
                  backgroundColor: palette.tableHeaderBg,
                  color: palette.tableHeaderText,
                  textAlign: 'left',
                }}
              >
                Description
              </th>
              <th
                style={{
                  backgroundColor: palette.tableHeaderBg,
                  color: palette.tableHeaderText,
                }}
              >
                {priced ? `${labels.amountColumnLabel} (${doc.currency})` : 'Total Line Items'}
              </th>
            </tr>
          </thead>
          <tbody>
            {presentation.sections.map((sec) => (
              <tr key={`sum-${sec.sectionLetter}-${sec.sectionName}`}>
                <td className="summary-sr">{sec.sectionLetter}.</td>
                <td className="summary-desc">{sec.sectionName}</td>
                <td className="summary-amt">
                  {priced ? formatMoneyIndian(sec.sectionTotal) : countSectionLineItems(sec)}
                </td>
              </tr>
            ))}
            {priced ? (
              <tr
                className="summary-grand-row"
                style={{
                  backgroundColor: palette.totalRowBg,
                  color: palette.totalRowText,
                  borderTop: `1.5px solid ${palette.totalRowBorder}`,
                  borderBottom: `1.5px solid ${palette.totalRowBorder}`,
                }}
              >
                <td className="summary-sr" />
                <td className="summary-desc">GRAND TOTAL ({doc.currency})</td>
                <td className="summary-amt">{formatMoneyIndian(doc.grandTotal)}</td>
              </tr>
            ) : (
              <tr
                className="summary-grand-row"
                style={{
                  backgroundColor: palette.totalRowBg,
                  color: palette.totalRowText,
                  borderTop: `1.5px solid ${palette.totalRowBorder}`,
                  borderBottom: `1.5px solid ${palette.totalRowBorder}`,
                }}
              >
                <td className="summary-sr" />
                <td className="summary-desc">TOTAL LINE ITEMS</td>
                <td className="summary-amt">{presentation.totalCustomerLines}</td>
              </tr>
            )}
          </tbody>
        </table>
        {priced ? (
          <>
            <p className="gst-note">{gstSummaryNote}</p>
            <p className="gst-note" style={{ marginTop: 0 }}>
              Amount in Words: {amountInWords}
            </p>
          </>
        ) : null}
        {termsPlacement === 'after_summary' ? termsAndSignatoryBlock : null}
      </section>
      {continuousScroll ? (
        <div className="preview-page-divider">Page Break on Export · Detailed Schedule</div>
      ) : null}
    </>
  ) : null;

  const hasSections = presentation.sections.length > 0;
  const renderHeaderInsideThead = hasSections && repeatLetterheadMode === 'every_page';
  const renderMetaInsideThead = hasSections && repeatMetaBoxMode === 'every_page';

  return (
    <div className={`fs-doc ${variant === 'professional' ? 'template-pro' : 'template-local'}`}>
      <style>{SHARED_PRINT_CSS}</style>

      {frontBrochureNode}
      {summaryCoverNode}

      {/* Part 2 header/meta placed above tables only when not repeated inside section <thead> */}
      {!showSummaryCover && !renderHeaderInsideThead ? headerElement : null}
      {!renderMetaInsideThead ? (
        <>
          {detailMetaElement}
          {!showSummaryCover ? statusBadgeNode : null}
        </>
      ) : null}

      {!hasSections ? (
        <>
          {detailHeadingNode}
          <table className="scope">
            <colgroup>
              {layout.widths.map((w, idx) => (
                <col key={idx} style={{ width: `${w}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th
                  className="col-head"
                  style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
                >
                  Sr.
                  <br />
                  No.
                </th>
                <th
                  className="col-head"
                  style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
                >
                  DESCRIPTION
                </th>
                {layout.columns.showMakeModel ? (
                  <th
                    className="col-head"
                    style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
                  >
                    MAKE / MODEL
                  </th>
                ) : null}
                <th
                  className="col-head"
                  style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
                >
                  UNIT
                </th>
                <th
                  className="col-head"
                  style={{ backgroundColor: palette.tableHeaderBg, color: palette.tableHeaderText }}
                >
                  Qty.
                </th>
                {priced
                  ? layout.rateHeaders.map((col) => (
                      <th
                        key={col.key}
                        className="col-head"
                        style={{
                          backgroundColor: palette.tableHeaderBg,
                          color: palette.tableHeaderText,
                        }}
                      >
                        {col.label}
                      </th>
                    ))
                  : null}
              </tr>
            </thead>
          </table>
        </>
      ) : (
        presentation.sections.map((sec, secIdx) => (
          <DocumentSectionBlock
            key={`${sec.sectionLetter}-${sec.sectionName}`}
            sec={sec}
            secIdx={secIdx}
            isLastSection={secIdx === presentation.sections.length - 1}
            totalSectionsCount={presentation.sections.length}
            sectionsTotal={presentation.sectionsTotal}
            priced={priced}
            layout={layout}
            palette={palette}
            continuousScroll={continuousScroll}
            repeatHeaderNode={renderHeaderInsideThead ? headerElement : undefined}
            repeatMetaNode={renderMetaInsideThead ? detailMetaElement : undefined}
            detailSectionHeadingNode={detailHeadingNode}
          />
        ))
      )}

      {priced ? (
        <>
          <p className="rates-note">
            Currency: {doc.currency}. Quoted unit rates are all-inclusive per unit for complete
            execution as per specification. Validity: {doc.validityDays} days.
          </p>
          {(!showSummaryCover || termsPlacement === 'end_of_boq') ? (
            <>
              {commercialTotalsTable}
              {termsAndSignatoryBlock}
            </>
          ) : null}
        </>
      ) : (
        <p className="rates-note">Technical quantities - commercial values restricted.</p>
      )}

      {continuousScroll ? (
        <PdfDocumentFooter
          fullFooterDataUrl={safeFooter}
          showFooterBanner={showFooterBanner}
        />
      ) : null}

      {backBrochureNode}
    </div>
  );
}

export function LocalDocumentTemplate({
  doc,
  continuousScroll = false,
}: {
  doc: SharedDocumentData;
  continuousScroll?: boolean;
}) {
  return <SharedDocumentInner doc={doc} variant="local" continuousScroll={continuousScroll} />;
}

export function ProfessionalDocumentTemplate({
  doc,
  continuousScroll = false,
}: {
  doc: SharedDocumentData;
  continuousScroll?: boolean;
}) {
  return <SharedDocumentInner doc={doc} variant="professional" continuousScroll={continuousScroll} />;
}

export function SharedDocumentTemplate({
  doc,
  template,
  continuousScroll = false,
}: {
  doc: SharedDocumentData;
  template?: PdfTemplateStyle;
  continuousScroll?: boolean;
}) {
  const effectiveTemplate: PdfTemplateStyle = template ?? doc.template ?? 'professional';
  return effectiveTemplate === 'local' ? (
    <LocalDocumentTemplate doc={doc} continuousScroll={continuousScroll} />
  ) : (
    <ProfessionalDocumentTemplate doc={doc} continuousScroll={continuousScroll} />
  );
}
