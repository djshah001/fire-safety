import { type PdfTemplateStyle } from "@fire-safety/shared/pdf-templates";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/appError.js";
import {
  hasActiveFooterBanner,
  readBrandingImageAsDataUrl,
  resolveCompanyCommercialBranding,
} from "../../infrastructure/documents/commercialBranding.js";
import { printPdf } from "../../infrastructure/documents/pdfBrowser.js";
import {
  buildQuotationHtml,
  quotationFooter,
  type PdfQuotation,
} from "./quotation.template.js";

export const quotationPdfTemplateVersion = "boq-reference-v6-customer";

async function envLogoDataUrl() {
  if (!env.PDF_LOGO_PATH) return undefined;
  const dataUrl = await readBrandingImageAsDataUrl(env.PDF_LOGO_PATH);
  if (!dataUrl) {
    throw new AppError(
      "PDF_LOGO_CONFIGURATION",
      "The quotation logo must be a readable PNG/JPEG/WebP file of at most 2 MiB. Ask an administrator to check the server configuration.",
      503,
    );
  }
  return dataUrl;
}

export async function renderDemoQuotationPdf(
  quotation: PdfQuotation,
  companyId?: string,
  templateOverride?: PdfTemplateStyle,
) {
  let enriched = quotation;
  let resolvedLogo: string | undefined = quotation.logoDataUrl ?? undefined;
  let resolvedTemplate: PdfTemplateStyle =
    templateOverride ?? quotation.template ?? "professional";

  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    resolvedLogo = resolvedLogo ?? branding.logoDataUrl;
    resolvedTemplate =
      templateOverride ??
      quotation.template ??
      branding.quotationSettings.defaultPdfTemplate ??
      "professional";
    const senderContact = [branding.contactPhone, branding.contactEmail]
      .filter(Boolean)
      .join(" | ");
    const effectiveSummaryCover =
      quotation.showSummaryCover ??
      (branding.hasExplicitSummaryCover
        ? branding.quotationSettings.showSummaryCover
        : resolvedTemplate === "professional");
    enriched = {
      ...quotation,
      template: resolvedTemplate,
      headerMode: quotation.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor:
        quotation.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      subSectionBandColor:
        quotation.subSectionBandColor ?? branding.quotationSettings.subSectionBandColor,
      totalRowColor:
        quotation.totalRowColor ?? branding.quotationSettings.totalRowColor,
      isProductionCommercialEnabled:
        quotation.isProductionCommercialEnabled ??
        branding.isProductionCommercialEnabled,
      pdfColumns:
        quotation.pdfColumns ?? branding.quotationSettings.pdfColumns,
      fullLetterheadDataUrl:
        quotation.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl:
        quotation.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      brochureDataUrl:
        quotation.brochureDataUrl === undefined
          ? branding.brochureDataUrl
          : quotation.brochureDataUrl,
      showFooterBanner:
        quotation.showFooterBanner ??
        branding.quotationSettings.showFooterBanner,
      showSummaryCover: effectiveSummaryCover,
      showBrochurePage:
        quotation.showBrochurePage ??
        branding.quotationSettings.showBrochurePage,
      brochurePlacement:
        quotation.brochurePlacement ??
        branding.quotationSettings.brochurePlacement,
      repeatLetterheadMode:
        quotation.repeatLetterheadMode ??
        branding.quotationSettings.repeatLetterheadMode,
      repeatMetaBoxMode:
        quotation.repeatMetaBoxMode ??
        branding.quotationSettings.repeatMetaBoxMode,
      termsPlacement:
        quotation.termsPlacement ??
        branding.quotationSettings.termsPlacement,
      titles: quotation.titles ?? branding.quotationSettings.titles,
      labels: quotation.labels ?? branding.quotationSettings.labels,
      logoDataUrl: resolvedLogo,
      signatureDataUrl:
        quotation.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: quotation.stampDataUrl ?? branding.stampDataUrl,
      details: {
        ...quotation.details,
        senderName: quotation.details?.senderName || branding.companyName,
        senderTagline:
          quotation.details?.senderTagline || branding.tagline || undefined,
        senderAddress:
          quotation.details?.senderAddress || branding.addressLine || undefined,
        senderGstin:
          quotation.details?.senderGstin || branding.gstin || undefined,
        senderContact:
          quotation.details?.senderContact || senderContact || undefined,
        bankDetails:
          quotation.details?.bankDetails ||
          branding.bankDetailsText ||
          undefined,
      },
    };
  } else {
    resolvedLogo = resolvedLogo ?? (await envLogoDataUrl());
    enriched = {
      ...quotation,
      template: resolvedTemplate,
      logoDataUrl: resolvedLogo,
    };
  }
  return printPdf(
    buildQuotationHtml(enriched, resolvedLogo, resolvedTemplate),
    quotationFooter(enriched),
    {
      hasFooterBanner: hasActiveFooterBanner(
        enriched.fullFooterDataUrl,
        enriched.showFooterBanner,
      ),
    },
  );
}

export async function renderLocalQuotationPdf(
  quotation: PdfQuotation,
  companyId?: string,
) {
  return renderDemoQuotationPdf(quotation, companyId, "local");
}

export async function renderProfessionalQuotationPdf(
  quotation: PdfQuotation,
  companyId?: string,
) {
  return renderDemoQuotationPdf(quotation, companyId, "professional");
}
