import {
  SharedDocumentTemplate,
  type PdfTemplateStyle,
  type SharedDocumentData,
} from "@fire-safety/shared/pdf-templates";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { activeCompanyProfile } from "../../config/profiles/index.js";
import { buildPdfDocumentFooterHtml } from "../../infrastructure/documents/commercialBranding.js";

export type PdfQuotation = SharedDocumentData;

export function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );
}

export function buildQuotationHtml(
  quotation: PdfQuotation,
  logoDataUrl?: string,
  templateOverride?: PdfTemplateStyle,
) {
  const effectiveTemplate: PdfTemplateStyle =
    templateOverride ?? quotation.template ?? "professional";
  const bodyMarkup = renderToStaticMarkup(
    createElement(SharedDocumentTemplate, {
      doc: {
        ...quotation,
        logoDataUrl: quotation.logoDataUrl ?? logoDataUrl,
        defaultCompanyName:
          quotation.defaultCompanyName ?? activeCompanyProfile.defaults.defaultTradeName,
      },
      template: effectiveTemplate,
      continuousScroll: false,
    }),
  );

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><title>${escapeHtml(quotation.quotationNumber)}</title></head><body>${bodyMarkup}</body></html>`;
}

export function quotationFooter(quotation: PdfQuotation) {
  const rightLabel = quotation.preview
    ? "PREVIEW"
    : quotation.isProductionCommercialEnabled
      ? quotation.details?.senderGstin
        ? `GSTIN: ${quotation.details.senderGstin}`
        : quotation.details?.senderName || "OFFICIAL"
      : "DEMO";
  return buildPdfDocumentFooterHtml({
    leftText: `${quotation.quotationNumber} / R${quotation.revisionNumber}`,
    rightText: rightLabel,
    fullFooterDataUrl: quotation.fullFooterDataUrl,
    showFooterBanner: quotation.showFooterBanner,
  });
}
