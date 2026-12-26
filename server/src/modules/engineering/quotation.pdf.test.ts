import { describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { deriveBrandPalette } from "@fire-safety/shared/pdf-templates";
import { activeCompanyProfile } from "../../config/profiles/index.js";
import * as brandingModule from "../../infrastructure/documents/commercialBranding.js";
import * as pdfBrowserModule from "../../infrastructure/documents/pdfBrowser.js";
import { getPdfTemplates } from "../../infrastructure/documents/templates/registry.js";
import { buildAmcReportHtml, amcReportFooter } from "../../infrastructure/documents/amcReport.template.js";
import { renderAmcServiceReportPdf } from "../../infrastructure/documents/amcReport.pdf.js";
import { buildPurchaseOrderHtml, purchaseOrderFooter } from "../../infrastructure/documents/purchaseOrder.template.js";
import { renderPurchaseOrderPdf } from "../../infrastructure/documents/purchaseOrder.pdf.js";
import { buildDeliveryChallanHtml, deliveryChallanFooter } from "../../infrastructure/documents/deliveryChallan.template.js";
import { renderDeliveryChallanPdf } from "../../infrastructure/documents/deliveryChallan.pdf.js";
import {
  buildCreditNoteHtml,
  buildInvoiceHtml,
  creditNoteFooter,
  invoiceFooter,
} from "../../infrastructure/documents/invoice.template.js";
import { renderCreditNotePdf, renderInvoicePdf } from "../../infrastructure/documents/invoice.pdf.js";
import { buildPayslipHtml, payslipFooter } from "../../infrastructure/documents/payslip.template.js";
import { renderPayslipPdf } from "../../infrastructure/documents/payslip.pdf.js";
import { buildSupplierReturnHtml, supplierReturnFooter } from "../../infrastructure/documents/supplierReturn.template.js";
import { renderSupplierReturnPdf } from "../../infrastructure/documents/supplierReturn.pdf.js";
import {
  quotationPdfTemplateVersion,
  renderLocalQuotationPdf,
  renderProfessionalQuotationPdf,
} from "./quotation.pdf.js";
import {
  buildQuotationHtml,
  quotationFooter,
  type PdfQuotation,
} from "./quotation.template.js";
import { renderCustomerBoqOrQuotationExcel } from "./customerExcel.js";

const fixture = (): PdfQuotation => ({
  quotationNumber: "TEST-QUO",
  revisionNumber: 1,
  customerName: "Test customer",
  title: "Fire system",
  currency: "INR",
  validityDays: 7,
  exclusions: "Editable exclusions",
  deliveryTerms: "Editable delivery",
  paymentTerms: "Editable payment",
  subtotal: "123456.78",
  lineDiscountTotal: "0",
  additionalDiscount: "0",
  taxLabel: null,
  taxAmount: "0",
  roundingAdjustment: "0",
  grandTotal: "123456.78",
  lines: [
    {
      section: "Pump house",
      lineNumber: 1,
      itemCode: "ITEM-1",
      itemName: "Detector",
      specification: "Addressable detector\nHead: 70 m",
      brandName: "Test make",
      quantity: "24",
      unitSymbol: "Nos",
      unitRate: "1663",
      supplyRate: "1045",
      labourRate: "320",
      miscellaneousRate: "25",
      markupPercent: "20",
      markupAmount: "273",
      quotedUnitRate: "1663",
      discountAmount: "0",
      lineTotal: "39912",
    },
  ],
});

describe("quotation print template", () => {
  it("renders customer-facing 7-column PDF without Supply, Markup, or Miscellaneous leakage", () => {
    expect(quotationPdfTemplateVersion).toBe("boq-reference-v6-customer");
    const output = buildQuotationHtml({
      ...fixture(),
      preview: true,
      details: {
        senderName: "Test Fire Services",
        senderTagline: "Industrial fire safety",
        senderAddress: "Test office",
        recipientAddress: "Customer site",
        recipientContact: "Customer contact",
        recipientPhone: "1234567890",
        bankDetails: "Test bank details",
        signatory: "Test signatory",
        documentDate: "2026-10-31",
      },
    });
    for (const value of [
      "PREVIEW - NOT ISSUED",
      "Test Fire Services",
      "Industrial fire safety",
      "Customer site",
      "Customer contact",
      "1234567890",
      "Test bank details",
      "Test signatory",
      ">RATE</th>",
      ">AMOUNT</th>",
      "Head: 70 m",
      "TOTAL AMOUNT (A) — Pump house",
      "39,912.00",
      ">1663<",
    ])
      expect(output).toContain(value);
    for (const redacted of [
      "<th>Supply</th>",
      "<th>Installation</th>",
      "<th>Markup</th>",
      "<th>20%</th>",
      "<th>Miscellaneous</th>",
      ">1045<",
      ">320<",
      ">273<",
      ">25<",
      "Markup",
      "Miscellaneous",
    ]) {
      expect(output).not.toContain(redacted);
    }
    expect(output).not.toContain('class="breakdown"');
    expect(quotationFooter(fixture())).toContain('class="pageNumber"');
    expect(quotationFooter(fixture())).toContain('class="totalPages"');
  });

  it("redacts all commercial content from technical exports", () => {
    const output = buildQuotationHtml({
      ...fixture(),
      showPrices: false,
      details: { bankDetails: "PRIVATE BANK", signatory: "PRIVATE SIGNATORY" },
    });
    for (const value of [
      "1045",
      "1,045",
      "1663",
      "1,663",
      "39,912",
      "123,456",
      "PRIVATE BANK",
      "PRIVATE SIGNATORY",
      "Editable payment",
      "Editable delivery",
      "Editable exclusions",
      "SITC RATE",
      "Markup 20",
    ])
      expect(output).not.toContain(value);
    expect(output).toContain("Addressable detector");
    expect(output).toContain("commercial values restricted");
    for (const header of [
      "<th>Supply</th>",
      "<th>Installation</th>",
      "<th>Miscellaneous</th>",
      ">RATE</th>",
      ">AMOUNT</th>",
    ])
      expect(output).not.toContain(header);
  });

  it("escapes every supplied value and refuses remote or active logos", () => {
    const input = fixture();
    input.details = {
      senderName: "<script>alert(1)</script>",
      recipientContact: '<img src="http://127.0.0.1/private">',
    };
    input.lines[0]!.specification = '<iframe src="file:///private"></iframe>';
    const output = buildQuotationHtml(input, "https://example.test/logo.png");
    expect(output).not.toContain("<script>");
    expect(output).not.toContain("<iframe");
    expect(output).not.toContain("<img");
    expect(output).toContain("&lt;script&gt;");
    expect(output).toContain("default-src 'none'");
  });

  it("splits oversized descriptions without duplicating quantity, rate or amount", () => {
    const input = fixture();
    const longText = "LongSpecification".repeat(220);
    input.lines[0]!.specification = longText + "\nHead: 70 m";
    const output = buildQuotationHtml(input);
    const scopeMarkup = output.slice(output.indexOf('<table class="scope">'));
    expect(output.match(/class="item-row"/g)!.length).toBeGreaterThan(3);
    expect(scopeMarkup.match(/39,912.00/g)).toHaveLength(2); // one billable line plus section total in scope table
    expect(output.match(/39,912.00/g)).toHaveLength(3); // also listed once on executive summary cover
    expect(output.match(/>1663</g)).toHaveLength(1);
    expect(output).toContain("cont.");
    expect(output).toContain('<div class="specification">Head: 70 m</div>');
    const joined = [
      ...output.matchAll(/<td class="description">([\s\S]*?)<\/td>/g),
    ]
      .map((match) =>
        match[1]!
          .replace(/<strong>[\s\S]*?<\/strong>/, "")
          .replace(/<div class="breakdown">[\s\S]*?<\/div>/, "")
          .replace(/<[^>]+>/g, "")
          .trim(),
      )
      .join("");
    expect(joined).toBe(longText + "Head: 70 m");
  });

  it("groups common scope without losing the selected make per size", () => {
    const input = fixture();
    const scope =
      "Supply, installation and commissioning of GI B-Class pipeline complete with fittings.";
    input.lines = [
      {
        ...input.lines[0]!,
        familyId: "fam-gi-pipe",
        familyCode: "GI_B_PIPE",
        familyName: "GI B-Class Pipe",
        familyScopeDescription: scope,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "100" },
        familySpecsMeta: [{ key: "diameter", label: "Nominal Diameter", unitLabel: "mm", sortOrder: 0 }],
        itemName: "GI B-Class pipe 100 mm",
        specification: `${scope}\nNominal diameter: 100 mm`,
        brandName: "Apollo model A",
      },
      {
        ...input.lines[0]!,
        lineNumber: 2,
        familyId: "fam-gi-pipe",
        familyCode: "GI_B_PIPE",
        familyName: "GI B-Class Pipe",
        familyScopeDescription: scope,
        groupVariantsInDocuments: true,
        specificationValues: { diameter: "80" },
        familySpecsMeta: [{ key: "diameter", label: "Nominal Diameter", unitLabel: "mm", sortOrder: 0 }],
        itemName: "GI B-Class pipe 80 mm",
        specification: `${scope}\nNominal diameter: 80 mm`,
        brandName: "Asian model B",
      },
    ];
    const output = buildQuotationHtml(input);
    expect(output.match(/class="family-scope"/g)).toHaveLength(1);
    expect(output).toContain("100 mm nominal dia.");
    expect(output).toContain("80 mm nominal dia.");
    expect(output).toContain("Apollo model A");
    expect(output).toContain("Asian model B");
    expect(
      output.match(/Supply, installation and commissioning/g),
    ).toHaveLength(1);
  });

  it("redacts mixed markup percentages and component rates while preserving distinct quoted unit rates", () => {
    const input = fixture();
    input.lines.push({
      ...input.lines[0]!,
      lineNumber: 2,
      markupPercent: "10",
      markupAmount: "136.5",
      quotedUnitRate: "1526.5",
      lineTotal: "36636",
    });
    const output = buildQuotationHtml(input);
    const body = output.slice(output.indexOf('<tbody class="section-start">'));
    expect(output).not.toContain("<th>Markup</th>");
    expect(body).not.toContain("20%");
    expect(body).not.toContain("10%");
    expect(body).not.toContain("<small>");
    expect(body).not.toContain("136.5");
    expect(output).toContain(">1526.5<");
    expect(output).toContain("36,636.00");
  });

  it("preserves exact large monetary strings and editable numbered payment wording", () => {
    const input = fixture();
    input.grandTotal = "9999999999999999.99";
    input.exclusions = "1. GST extra\n8. NOC Charges: Separate";
    input.paymentTerms = "7. Payment Terms: Agreed milestones";
    const output = buildQuotationHtml(input);
    expect(output).toContain("9,99,99,99,99,99,99,999.99");
    expect(output.indexOf("7. Payment Terms:")).toBeLessThan(
      output.indexOf("8. NOC Charges:"),
    );
    expect(output.match(/7. Payment Terms:/g)).toHaveLength(1);
  });

  it("starts each subsequent section (B, C, ...) on a new page with repeated table headers while keeping Section A on page 1 for both BOQ and Quotation PDFs", () => {
    for (const showPrices of [true, false]) {
      const input = fixture();
      input.showPrices = showPrices;
      input.lines = [
        { ...input.lines[0]!, section: "General", lineNumber: 1 },
        { ...input.lines[0]!, section: "Hydrant System", lineNumber: 2 },
        { ...input.lines[0]!, section: "Pump Room", lineNumber: 3 },
      ];
      const output = buildQuotationHtml(input);
      expect(output).toContain(".section-page-break { break-before: page; page-break-before: always; }");
      expect(output.match(/class="section-page-break"/g)).toHaveLength(2);
      expect(output.match(/<table class="scope">/g)).toHaveLength(3);
      expect(output.indexOf("GENERAL")).toBeLessThan(output.indexOf('class="section-page-break"'));
      expect(output.indexOf('class="section-page-break"')).toBeLessThan(output.indexOf("HYDRANT SYSTEM"));
    }
  });

  it("renders dynamic pdfColumns and embeds WebP logo, signature, and stamp while keeping markup/misc redacted", () => {
    const input = fixture();
    const tinyWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    input.pdfColumns = {
      showMakeModel: true,
      showSupplyRate: true,
      showLabourRate: true,
      showUnitRate: false,
      showAmount: true,
      showSectionTotals: true,
      showSignatureAndStamp: true,
    };
    input.signatureDataUrl = tinyWebp;
    input.stampDataUrl = tinyWebp;

    const output = buildQuotationHtml(input, tinyWebp);
    expect(output).toContain("Supply Rate");
    expect(output).toContain("Labour Rate");
    expect(output).toContain(">AMOUNT</th>");
    expect(output).not.toContain(">RATE</th>");
    expect(output).not.toContain("<th>Markup");
    expect(output).not.toContain("<th>Miscellaneous");
    expect(output).toContain(`alt="Company logo" src="${tinyWebp}"`);
    expect(output).toContain(`alt="Authorized Signature"`);
    expect(output).toContain(`alt="Company Stamp"`);
    expect(output).toContain("authorized-signatory-block");
  });

  it("renders WebP signature and stamp across PO, Delivery Challan, Invoice, Credit Note, and RTV when enabled", () => {
    const tinyWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const poHtml = buildPurchaseOrderHtml(
      {
        poNumber: "PO-001",
        revisionNumber: 1,
        date: "2026-12-19",
        title: "Valves PO",
        currency: "INR",
        status: "issued",
        companyName: "Fire Relief",
        vendor: { name: "Vendor A", code: "V1" },
        project: null,
        deliveryTerms: "Ex-works",
        paymentTerms: "30 days",
        deliveryLocation: "Site",
        subtotal: "1000.00",
        taxAmount: "180.00",
        grandTotal: "1180.00",
        signatureDataUrl: tinyWebp,
        stampDataUrl: tinyWebp,
        showSignatureAndStamp: true,
        lines: [],
      },
      tinyWebp,
    );
    expect(poHtml).toContain(tinyWebp);
    expect(poHtml).toContain("authorized-signatory-block");

    const dcHtml = buildDeliveryChallanHtml({
      dcNumber: "DC-001",
      mirNumber: "MIR-001",
      dispatchedAt: "2026-12-19",
      companyName: "Fire Relief",
      project: { number: "PRJ-1", title: "Plant", siteName: "Site", siteAddress: "Addr" },
      warehouse: { code: "WH1", name: "Main", address: "WH Addr" },
      dispatchedByName: "Store User",
      logoDataUrl: tinyWebp,
      signatureDataUrl: tinyWebp,
      stampDataUrl: tinyWebp,
      showSignatureAndStamp: true,
      lines: [],
    });
    expect(dcHtml).toContain('alt="Authorized Signature"');
    expect(dcHtml).toContain('alt="Company Stamp"');

    const invHtml = buildInvoiceHtml({
      invoiceNumber: "INV-001",
      status: "issued",
      invoiceDate: "2026-12-19",
      dueDate: "2026-12-26",
      currency: "INR",
      companyName: "Fire Relief",
      projectNumber: "PRJ-1",
      projectTitle: "Plant",
      customer: { displayName: "Cust" },
      subtotal: "100.00",
      discountAmount: "0.00",
      taxAmount: "18.00",
      retentionAmount: "0.00",
      roundingAdjustment: "0.00",
      grandTotal: "118.00",
      signatureDataUrl: tinyWebp,
      stampDataUrl: tinyWebp,
      showSignatureAndStamp: true,
      taxBreakdown: [],
      lines: [],
    });
    expect(invHtml).toContain("authorized-signatory-block");

    const cnHtml = buildCreditNoteHtml({
      creditNoteNumber: "CN-001",
      status: "issued",
      creditDate: "2026-12-19",
      invoiceNumber: "INV-001",
      companyName: "Fire Relief",
      projectNumber: "PRJ-1",
      projectTitle: "Plant",
      customerName: "Cust",
      reason: "Return",
      currency: "INR",
      subtotal: "10.00",
      taxAmount: "1.80",
      totalAmount: "11.80",
      signatureDataUrl: tinyWebp,
      stampDataUrl: tinyWebp,
      showSignatureAndStamp: true,
    });
    expect(cnHtml).toContain('alt="Company Stamp"');

    const rtvHtml = buildSupplierReturnHtml({
      rtvNumber: "RTV-001",
      poNumber: "PO-001",
      grnNumber: "GRN-001",
      resolutionType: "replacement",
      dispatchDate: "2026-12-19",
      companyName: "Fire Relief",
      vendor: { name: "Vendor A", code: "V1" },
      project: null,
      transporterName: null,
      vehicleNumber: null,
      reason: "Damaged",
      signatureDataUrl: tinyWebp,
      stampDataUrl: tinyWebp,
      showSignatureAndStamp: false,
      lines: [],
    });
    expect(rtvHtml).toContain("authorized-signatory-block");
    expect(rtvHtml).not.toContain('alt="Authorized Signature"');
  });

  it("renders local and professional themes from the template registry with full_letterhead, WCAG contrast, Labour Rate mapping, and centered numeric cells", () => {
    const tinyWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const registryTemplates = getPdfTemplates(activeCompanyProfile, {
      boqPdf: "local",
      quotationPdf: "professional",
    });
    expect(registryTemplates.boqPdf).toBe(renderLocalQuotationPdf);
    expect(registryTemplates.quotationPdf).toBe(renderProfessionalQuotationPdf);

    const input = fixture();
    input.headerMode = "full_letterhead";
    input.fullLetterheadDataUrl = tinyWebp;
    input.logoDataUrl = tinyWebp;
    input.sectionBandColor = "#E67E22";
    input.details = { senderName: "SHOULD NOT DUPLICATE" };
    input.pdfColumns = {
      showMakeModel: true,
      showSupplyRate: true,
      showLabourRate: true,
      showUnitRate: true,
      showAmount: true,
      showSectionTotals: true,
      showSignatureAndStamp: true,
    };

    const localHtml = buildQuotationHtml(input, undefined, "local");
    expect(localHtml).toContain("template-local");
    expect(localHtml).toContain('alt="Full letterhead"');
    expect(localHtml).not.toContain("SHOULD NOT DUPLICATE");
    expect(localHtml).toContain("background-color:#E67E22;color:#111827");
    expect(localHtml).toContain("Labour Rate</th>");
    expect(localHtml).toContain(">320<");
    expect(localHtml).toContain(".fs-doc .make, .fs-doc .unit, .fs-doc .serial, .fs-doc .scope td.number { text-align: center;");
    expect(localHtml).not.toContain("aspect-[210/297]");

    const proHtml = buildQuotationHtml(
      {
        ...input,
        headerMode: "logo_and_text",
        sectionBandColor: "#1E3A8A",
        details: { senderName: "Kanha Fire Safety", senderGstin: "24AAAAA0000A1Z5" },
      },
      tinyWebp,
      "professional",
    );
    expect(proHtml).toContain("template-pro");
    expect(proHtml).toContain("Kanha Fire Safety");
    expect(proHtml).not.toContain('alt="Full letterhead"');
    expect(proHtml).toContain("background-color:#1E3A8A;color:#FFFFFF");
  });

  it("renders shared Full Header, Full Footer Banner (28mm margin reserve), Signatory & accent across PO, DC, Invoice, Credit Note, AMC, RTV, and Payslip PDFs", async () => {
    const tinyWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

    const baseBranding = {
      headerMode: "full_letterhead" as const,
      sectionBandColor: "#1E3A8A",
      fullLetterheadDataUrl: tinyWebp,
      fullFooterDataUrl: tinyWebp,
      showFooterBanner: true,
      logoDataUrl: tinyWebp,
      signatureDataUrl: tinyWebp,
      stampDataUrl: tinyWebp,
      showSignatureAndStamp: true,
    };

    // Quotation footer includes footer banner
    const qFooter = quotationFooter({
      ...fixture(),
      fullFooterDataUrl: tinyWebp,
      showFooterBanner: true,
    });
    expect(qFooter).toContain(tinyWebp);
    expect(qFooter).toContain("Full footer banner");

    // Verify pure HTML templates + footers for all 6 non-Quotation document families
    const poHtml = buildPurchaseOrderHtml({
      ...baseBranding,
      poNumber: "PO-099",
      revisionNumber: 2,
      date: "2026-12-20",
      title: "Hydrant Valves",
      currency: "INR",
      status: "issued",
      companyName: "Kanha Fire Safety",
      vendor: { name: "Vendor A", code: "V1" },
      project: null,
      deliveryTerms: "Ex-works",
      paymentTerms: "30 days",
      deliveryLocation: "Site",
      subtotal: "1000.00",
      taxAmount: "180.00",
      grandTotal: "1180.00",
      lines: [],
    });
    expect(poHtml).toContain('alt="Full letterhead"');
    expect(poHtml).toContain("28mm");
    expect(purchaseOrderFooter({ ...baseBranding, poNumber: "PO-099", revisionNumber: 2, date: "", title: "", currency: "INR", status: "issued", companyName: "Kanha", vendor: { name: "V", code: "V" }, project: null, deliveryTerms: "", paymentTerms: "", deliveryLocation: "", subtotal: "0", taxAmount: "0", grandTotal: "0", lines: [] })).toContain('alt="Full footer banner"');

    const dcHtml = buildDeliveryChallanHtml({
      ...baseBranding,
      dcNumber: "DC-099",
      mirNumber: "MIR-099",
      dispatchedAt: "2026-12-20",
      companyName: "Kanha Fire Safety",
      project: { number: "PRJ-1", title: "Plant", siteName: "Site", siteAddress: "Addr" },
      warehouse: { code: "WH1", name: "Main", address: "WH Addr" },
      dispatchedByName: "Store User",
      lines: [],
    });
    expect(dcHtml).toContain('alt="Full letterhead"');
    expect(dcHtml).toContain("22mm");
    expect(deliveryChallanFooter({ ...baseBranding, dcNumber: "DC-099", mirNumber: "MIR-099", dispatchedAt: "", companyName: "Kanha", project: { number: "P", title: "T", siteName: "S", siteAddress: "A" }, warehouse: { code: "W", name: "M", address: "A" }, dispatchedByName: "U", lines: [] })).toContain('alt="Full footer banner"');

    const invHtml = buildInvoiceHtml({
      ...baseBranding,
      invoiceNumber: "INV-099",
      status: "issued",
      invoiceDate: "2026-12-20",
      dueDate: "2026-12-30",
      currency: "INR",
      companyName: "Kanha Fire Safety",
      projectNumber: "PRJ-1",
      projectTitle: "Plant",
      customer: { displayName: "Cust" },
      subtotal: "100.00",
      discountAmount: "0.00",
      taxAmount: "18.00",
      retentionAmount: "0.00",
      roundingAdjustment: "0.00",
      grandTotal: "118.00",
      taxBreakdown: [],
      lines: [],
    });
    expect(invHtml).toContain('alt="Full letterhead"');
    expect(invHtml).toContain("28mm");
    expect(invoiceFooter({ ...baseBranding, invoiceNumber: "INV-099", status: "issued", invoiceDate: "", dueDate: "", currency: "INR", companyName: "Kanha", projectNumber: "P", projectTitle: "T", customer: { displayName: "C" }, subtotal: "0", discountAmount: "0", taxAmount: "0", retentionAmount: "0", roundingAdjustment: "0", grandTotal: "0", taxBreakdown: [], lines: [] })).toContain('alt="Full footer banner"');

    const cnHtml = buildCreditNoteHtml({
      ...baseBranding,
      creditNoteNumber: "CN-099",
      status: "issued",
      creditDate: "2026-12-20",
      invoiceNumber: "INV-099",
      companyName: "Kanha Fire Safety",
      projectNumber: "PRJ-1",
      projectTitle: "Plant",
      customerName: "Cust",
      reason: "Return",
      currency: "INR",
      subtotal: "10.00",
      taxAmount: "1.80",
      totalAmount: "11.80",
    });
    expect(cnHtml).toContain('alt="Full letterhead"');
    expect(creditNoteFooter({ ...baseBranding, creditNoteNumber: "CN-099", status: "issued", creditDate: "", invoiceNumber: "INV-099", companyName: "Kanha", projectNumber: "P", projectTitle: "T", customerName: "C", reason: "R", currency: "INR", subtotal: "0", taxAmount: "0", totalAmount: "0" })).toContain('alt="Full footer banner"');

    const amcHtml = buildAmcReportHtml({
      ...baseBranding,
      visitNumber: "AMCV-099",
      amcNumber: "AMC-099",
      contractType: "comprehensive",
      status: "verified",
      scheduledDate: "2026-12-20",
      actualVisitDate: "2026-12-20",
      companyName: "Kanha Fire Safety",
      customer: { displayName: "Cust" },
      site: { name: "Site", address: "Addr" },
      technicianName: "Tech",
      verifiedByName: "Manager",
      checklistResults: [],
      sparesConsumed: [],
    });
    expect(amcHtml).toContain('alt="Full letterhead"');
    expect(amcHtml).toContain('alt="Authorized Signature"');
    expect(amcHtml).toContain("28mm");
    expect(amcReportFooter({ ...baseBranding, visitNumber: "AMCV-099", amcNumber: "AMC-099", contractType: "comprehensive", status: "verified", scheduledDate: "", actualVisitDate: "", companyName: "Kanha", customer: { displayName: "C" }, site: { name: "S", address: "A" }, technicianName: "T", checklistResults: [], sparesConsumed: [] })).toContain('alt="Full footer banner"');

    const rtvHtml = buildSupplierReturnHtml({
      ...baseBranding,
      rtvNumber: "RTV-099",
      poNumber: "PO-099",
      grnNumber: "GRN-099",
      resolutionType: "replacement",
      dispatchDate: "2026-12-20",
      companyName: "Kanha Fire Safety",
      vendor: { name: "Vendor", code: "V" },
      project: null,
      transporterName: null,
      vehicleNumber: null,
      reason: "Damaged",
      lines: [],
    });
    expect(rtvHtml).toContain('alt="Full letterhead"');
    expect(rtvHtml).toContain("28mm");
    expect(supplierReturnFooter({ ...baseBranding, rtvNumber: "RTV-099", poNumber: "PO-099", grnNumber: "GRN-099", resolutionType: "replacement", dispatchDate: "", companyName: "Kanha", vendor: { name: "V", code: "V" }, project: null, transporterName: null, vehicleNumber: null, reason: "", lines: [] })).toContain('alt="Full footer banner"');

    // Payslip applies header + footer banner cleanly while keeping computer-generated no-stamp/sig note by default
    const payslipHtml = buildPayslipHtml({
      headerMode: "full_letterhead",
      sectionBandColor: "#1E3A8A",
      fullLetterheadDataUrl: tinyWebp,
      fullFooterDataUrl: tinyWebp,
      showFooterBanner: true,
      companyName: "Kanha Fire Safety",
      runNumber: "PAY-099",
      year: 2026,
      month: 12,
      paymentDate: "2026-12-31",
      paymentReference: "NEFT-1",
      employeeCode: "E-01",
      employeeName: "Ravi",
      departmentName: "Ops",
      designationName: "Eng",
      panMaskedOrStat: "ABCDE1234F",
      pfUan: null,
      esicNumber: null,
      bankAccountMasked: "XXXX1234",
      bankIfscCode: "HDFC0001",
      bankName: "HDFC",
      daysInMonth: 31,
      employedDays: 31,
      payableDays: "31",
      lopDays: "0",
      paidLeaveDays: "0",
      earnedBasic: "20000.00",
      earnedDa: "0",
      earnedHra: "0",
      earnedConveyance: "0",
      earnedSpecial: "0",
      earnedOtherFixed: "0",
      overtimePay: "0",
      holidayWorkPay: "0",
      weekOffWorkPay: "0",
      positiveAdjustmentsTotal: "0",
      grossEarnings: "20000.00",
      empEpf: "0",
      empEsic: "0",
      ptAmount: "200.00",
      tdsAmount: "0",
      negativeAdjustmentsTotal: "0",
      advanceRecoveryAmount: "0",
      totalDeductions: "200.00",
      netPay: "19800.00",
      emprEpf: "0",
      emprEps: "0",
      emprEdli: "0",
      epfAdminCharges: "0",
      emprEsic: "0",
      totalEmployerContributions: "0",
      adjustments: [],
    });
    expect(payslipHtml).toContain('alt="Full letterhead"');
    expect(payslipHtml).toContain("computer-generated payslip");
    expect(payslipHtml).not.toContain('alt="Authorized Signature"');
    expect(payslipFooter({
      fullFooterDataUrl: tinyWebp,
      showFooterBanner: true,
      companyName: "Kanha Fire Safety",
      runNumber: "PAY-099",
      year: 2026,
      month: 12,
      paymentDate: null,
      paymentReference: null,
      employeeCode: "E-01",
      employeeName: "Ravi",
      departmentName: null,
      designationName: null,
      panMaskedOrStat: null,
      pfUan: null,
      esicNumber: null,
      bankAccountMasked: null,
      bankIfscCode: null,
      bankName: null,
      daysInMonth: 31,
      employedDays: 31,
      payableDays: "31",
      lopDays: "0",
      paidLeaveDays: "0",
      earnedBasic: "0",
      earnedDa: "0",
      earnedHra: "0",
      earnedConveyance: "0",
      earnedSpecial: "0",
      earnedOtherFixed: "0",
      overtimePay: "0",
      holidayWorkPay: "0",
      weekOffWorkPay: "0",
      positiveAdjustmentsTotal: "0",
      grossEarnings: "0",
      empEpf: "0",
      empEsic: "0",
      ptAmount: "0",
      tdsAmount: "0",
      negativeAdjustmentsTotal: "0",
      advanceRecoveryAmount: "0",
      totalDeductions: "0",
      netPay: "0",
      emprEpf: "0",
      emprEps: "0",
      emprEdli: "0",
      epfAdminCharges: "0",
      emprEsic: "0",
      totalEmployerContributions: "0",
      adjustments: [],
    })).toContain('alt="Full footer banner"');

    // End-to-end DB branding loader -> all 7 non-quotation PDF renderers pass { hasFooterBanner: true } to printPdf
    vi.spyOn(brandingModule, "resolveCompanyCommercialBranding").mockResolvedValue({
      isProductionCommercialEnabled: true,
      companyName: "Kanha Fire Safety",
      legalName: "Kanha Fire Safety Pvt Ltd",
      tradeName: "Kanha Fire Safety",
      tagline: "Turnkey Fire Protection",
      addressLine: "Surat",
      gstin: "24AAAAA0000A1Z5",
      pan: "AAAAA0000A",
      contactPhone: "9898989898",
      contactEmail: "info@kanha.test",
      bankDetailsText: "HDFC",
      documentNumberPrefix: "KFS",
      fullLetterheadStorageName: "lh.webp",
      fullFooterStorageName: "ft.webp",
      brochureStorageName: null,
      logoStorageName: "lg.webp",
      signatureStorageName: "sg.webp",
      stampStorageName: "st.webp",
      fullLetterheadDataUrl: tinyWebp,
      fullFooterDataUrl: tinyWebp,
      logoDataUrl: tinyWebp,
      signatureDataUrl: tinyWebp,
      stampDataUrl: tinyWebp,
      quotationSettings: {
        allowedParentPricingModes: ["lump_sum_parent", "rollup_children"],
        defaultParentPricingMode: "rollup_children",
        defaultPdfTemplate: "professional",
        sectionBandColor: "#1E3A8A",
        headerMode: "full_letterhead",
        showFooterBanner: true,
        pdfColumns: {
          showMakeModel: true,
          showUnitRate: true,
          showAmount: true,
          showSupplyRate: false,
          showLabourRate: false,
          showSectionTotals: true,
          showSignatureAndStamp: true,
        },
      },
    });
    const printSpy = vi
      .spyOn(pdfBrowserModule, "printPdf")
      .mockResolvedValue(Buffer.from("%PDF-mock"));

    await renderPurchaseOrderPdf(
      { poNumber: "PO-1", revisionNumber: 1, date: "2026-12-20", title: "T", currency: "INR", status: "issued", companyName: "C", vendor: { name: "V", code: "V" }, project: null, deliveryTerms: "", paymentTerms: "", deliveryLocation: "", subtotal: "0", taxAmount: "0", grandTotal: "0", lines: [] },
      undefined,
      "co-1",
    );
    await renderDeliveryChallanPdf(
      { dcNumber: "DC-1", mirNumber: "M-1", dispatchedAt: "2026-12-20", companyName: "C", project: { number: "P", title: "T", siteName: "S", siteAddress: "A" }, warehouse: { code: "W", name: "N", address: "A" }, dispatchedByName: "U", lines: [] },
      "co-1",
    );
    await renderInvoicePdf(
      { invoiceNumber: "INV-1", status: "issued", invoiceDate: "2026-12-20", dueDate: "2026-12-25", currency: "INR", companyName: "C", projectNumber: "P", projectTitle: "T", customer: { displayName: "D" }, subtotal: "0", discountAmount: "0", taxAmount: "0", retentionAmount: "0", roundingAdjustment: "0", grandTotal: "0", taxBreakdown: [], lines: [] },
      "co-1",
    );
    await renderCreditNotePdf(
      { creditNoteNumber: "CN-1", status: "issued", creditDate: "2026-12-20", invoiceNumber: "INV-1", companyName: "C", projectNumber: "P", projectTitle: "T", customerName: "D", reason: "R", currency: "INR", subtotal: "0", taxAmount: "0", totalAmount: "0" },
      "co-1",
    );
    await renderAmcServiceReportPdf(
      { visitNumber: "AMCV-1", amcNumber: "AMC-1", contractType: "comprehensive", status: "verified", scheduledDate: "2026-12-20", actualVisitDate: "2026-12-20", companyName: "C", customer: { displayName: "D" }, site: { name: "S", address: "A" }, technicianName: "T", checklistResults: [], sparesConsumed: [] },
      "co-1",
    );
    await renderSupplierReturnPdf(
      { rtvNumber: "RTV-1", poNumber: "PO-1", grnNumber: "GRN-1", resolutionType: "replacement", dispatchDate: "2026-12-20", companyName: "C", vendor: { name: "V", code: "V" }, project: null, transporterName: null, vehicleNumber: null, reason: "R", lines: [] },
      "co-1",
    );
    await renderPayslipPdf(
      { companyName: "C", runNumber: "PAY-1", year: 2026, month: 12, paymentDate: null, paymentReference: null, employeeCode: "E", employeeName: "N", departmentName: null, designationName: null, panMaskedOrStat: null, pfUan: null, esicNumber: null, bankAccountMasked: null, bankIfscCode: null, bankName: null, daysInMonth: 31, employedDays: 31, payableDays: "31", lopDays: "0", paidLeaveDays: "0", earnedBasic: "0", earnedDa: "0", earnedHra: "0", earnedConveyance: "0", earnedSpecial: "0", earnedOtherFixed: "0", overtimePay: "0", holidayWorkPay: "0", weekOffWorkPay: "0", positiveAdjustmentsTotal: "0", grossEarnings: "0", empEpf: "0", empEsic: "0", ptAmount: "0", tdsAmount: "0", negativeAdjustmentsTotal: "0", advanceRecoveryAmount: "0", totalDeductions: "0", netPay: "0", emprEpf: "0", emprEps: "0", emprEdli: "0", epfAdminCharges: "0", emprEsic: "0", totalEmployerContributions: "0", adjustments: [] },
      "co-1",
    );

    expect(printSpy).toHaveBeenCalledTimes(7);
    for (const call of printSpy.mock.calls) {
      expect(call[0]).toContain('alt="Full letterhead"');
      expect(call[1]).toContain('alt="Full footer banner"');
      expect(call[2]).toMatchObject({ hasFooterBanner: true });
    }
    expect(printSpy.mock.calls[1]?.[2]).toEqual({ hasFooterBanner: true, format: "A5" });
    vi.restoreAllMocks();
  });

  it("renders Delivery Challan in A5 portrait with IST date, Name-first layout, and uppercase vehicle number", async () => {
    const { buildDeliveryChallanHtml } = await import(
      "../../infrastructure/documents/deliveryChallan.template.js"
    );
    const html = buildDeliveryChallanHtml({
      dcNumber: "DC-2026-00004",
      mirNumber: "MIR-2026-00004",
      dispatchedAt: "2026-12-26T04:48:11.623Z",
      companyName: "Kanha Fire Safety",
      project: {
        number: "DEMO-PRJ-PROC-001",
        title: "Demo Alpha Towers Fire Safety Installation",
        siteName: "Alpha Towers Site",
        siteAddress: "Ahmedabad",
      },
      warehouse: {
        code: "WH-CENTRAL",
        name: "Central Warehouse - Ahmedabad",
        address: "Naroda, Ahmedabad",
      },
      dispatchedByName: "Storekeeper",
      vehicleNumber: "gj053697",
      transporterName: "shreeji logistics",
      receiverName: "ramesh patel",
      lines: [
        {
          lineNumber: 1,
          itemCode: "DEMO-REF-R40",
          itemName: "MS structural pipe support",
          brandName: "Jindal",
          unitSymbol: "nos",
          dispatchedQty: "10",
        },
      ],
    });
    expect(html).toContain("size: A5 portrait;");
    expect(html).not.toContain("2026-12-26T04:48:11.623Z");
    expect(html).toContain("26 Dec 2026, 10:18 AM");
    expect(html).toContain("GJ053697");
    expect(html).toContain("Shreeji Logistics");
    expect(html).toContain("Ramesh Patel");
    expect(html).toContain("MS structural pipe support");
    expect(html).toContain("Central Warehouse - Ahmedabad");
    expect(html).not.toContain("<th>Item Code</th>");
  });

  it("renders redesigned Purchase Order A4 and Delivery Challan A5 with For Legal Name, clean quantities, and zero None terms", async () => {
    const { buildPurchaseOrderHtml } = await import(
      "../../infrastructure/documents/purchaseOrder.template.js"
    );
    const { buildDeliveryChallanHtml } = await import(
      "../../infrastructure/documents/deliveryChallan.template.js"
    );

    const poHtml = buildPurchaseOrderHtml({
      poNumber: "PO-2026-0002",
      revisionNumber: 0,
      date: "2026-12-26",
      deliveryDueDate: "2027-01-02",
      title: "Direct Supply for Alpha Towers",
      currency: "INR",
      status: "issued",
      deliveryMode: "direct_to_site",
      companyName: "Fire Safety",
      companyLegalName: "Kanha Fire Safety Service",
      headerMode: "full_letterhead",
      fullLetterheadDataUrl: "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
      vendor: {
        name: "Agni Fire Solutions",
        code: "DEMO-VEN-002",
        gstin: "24AABCA1234D1Z5",
        address: "GIDC Kathwada, Ahmedabad",
      },
      project: {
        number: "DEMO-PRJ-PROC-001",
        title: "Demo Alpha Towers Fire Safety Installation",
      },
      paymentTerms: "None",
      deliveryTerms: "FOR Site Delivery",
      deliveryLocation: "Demo project site, Ahmedabad",
      notes: "None",
      subtotal: "10000.00",
      taxAmount: "1800.00",
      grandTotal: "11800.00",
      lines: [
        {
          lineNumber: 1,
          itemCode: "DEMO-REF-R58",
          itemName: "Landing Valve Type A",
          specification: "Gunmetal 63mm single headed landing valve",
          brandOffered: "AGNI",
          unitSymbol: "Nos",
          quantity: "2.0000",
          unitRate: "5000.00",
          taxPercent: "18.00",
          taxAmount: "1800.00",
          lineTotal: "11800.00",
          destinationType: "direct_to_site",
        },
      ],
    });

    expect(poHtml).toContain("DIRECT TO SITE");
    expect(poHtml).toContain("26 Dec 2026");
    expect(poHtml).toContain("02 Jan 2027");
    expect(poHtml).not.toContain("2026-12-26");
    expect(poHtml).not.toContain("2027-01-02");
    expect(poHtml).toContain("For Kanha Fire Safety Service");
    expect(poHtml).not.toContain("For Fire Safety");
    expect(poHtml).not.toContain("Payment Terms:</strong> None");
    expect(poHtml).not.toContain("Special Notes");
    expect(poHtml).toContain("1. Delivery Terms:");
    expect(poHtml).toContain("2. Inspection:");
    expect(poHtml).toContain("Landing Valve Type A");
    expect(poHtml).toContain("Make: AGNI");
    expect(poHtml).toContain(">2<");

    const dcHtml = buildDeliveryChallanHtml({
      dcNumber: "DC-2026-00005",
      sourceType: "po_direct",
      poNumber: "PO-2026-0002",
      dispatchedAt: "2026-12-26T07:12:00.000Z",
      companyName: "Fire Safety",
      companyLegalName: "Kanha Fire Safety Service",
      headerMode: "full_letterhead",
      fullLetterheadDataUrl: "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
      project: {
        number: "DEMO-PRJ-PROC-001",
        title: "Demo Alpha Towers Fire Safety Installation",
        siteName: "Demo project site",
        siteAddress: "Ahmedabad",
      },
      dispatchedByName: "Store Admin",
      lines: [
        {
          lineNumber: 1,
          itemCode: "DEMO-REF-R58",
          itemName: "Landing Valve Type A",
          brandName: "AGNI",
          unitSymbol: "Nos",
          dispatchedQty: "2.0000",
        },
      ],
    });

    expect(dcHtml).toContain("size: A5 portrait;");
    expect(dcHtml).toContain("Direct-to-Site Delivery");
    expect(dcHtml).toContain("26 Dec 2026, 12:42 PM");
    expect(dcHtml).toContain("For Kanha Fire Safety Service");
    expect(dcHtml).not.toContain("For Fire Safety");
    expect(dcHtml).toContain(">2<");
  });

  it("derives WCAG 2.1 contrast and deterministic white-blended tints from sectionBandColor", () => {
    const crimson = deriveBrandPalette("#8B1E1E");
    expect(crimson).toMatchObject({
      brandColor: "#8B1E1E",
      bandBg: "#8B1E1E",
      bandText: "#FFFFFF",
      tableHeaderBg: "#E7E9EC",
      tableHeaderText: "#111827",
    });
    expect(crimson.subBandBg).toMatch(/^#[0-9A-F]{6}$/);
    expect(crimson.totalRowBg).toMatch(/^#[0-9A-F]{6}$/);
    expect(crimson.totalRowBorder).toMatch(/^#[0-9A-F]{6}$/);
    expect(crimson.subBandBg).not.toBe(crimson.bandBg);
    expect(crimson.totalRowBg).not.toBe("#FFFFFF");

    const orange = deriveBrandPalette("#E67E22");
    expect(orange.bandText).toBe("#111827");

    const lightGrey = deriveBrandPalette("#E5E7EB");
    expect(lightGrey.bandText).toBe("#111827");
  });

  it("renders upgraded pro summary cover, brochure cover/back pages, repeat toggles, and Fire Relief vs Kanha labels", () => {
    const tinyWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const base = fixture();

    const fireReliefHtml = buildQuotationHtml({
      ...base,
      template: "professional",
      sectionBandColor: "#8B1E1E",
      brochureDataUrl: tinyWebp,
      showBrochurePage: true,
      brochurePlacement: "front_cover",
      showSummaryCover: true,
      repeatLetterheadMode: "every_page",
      repeatMetaBoxMode: "first_page_only",
      termsPlacement: "after_summary",
      titles: {
        summaryPageTitle: "Bill Of Quantities (BOQ) — Summary",
        summarySectionHeading: "SUMMARY OF WORKS",
        detailPageTitle: "QUOTATION",
        detailSectionHeading: "DETAILED BILL OF QUANTITIES",
      },
      labels: {
        rateColumnLabel: "RATE",
        amountColumnLabel: "AMOUNT",
        subtotalRowLabel: "TOTAL AMOUNT",
      },
    });

    expect(fireReliefHtml).toContain("brochure-page--front");
    expect(fireReliefHtml).toContain("Bill Of Quantities (BOQ) — Summary");
    expect(fireReliefHtml).toContain("SUMMARY OF WORKS");
    expect(fireReliefHtml).toContain("DETAILED BILL OF QUANTITIES");
    expect(fireReliefHtml).toContain("Note: GST");
    expect(fireReliefHtml).toContain("TOTAL AMOUNT (A) — Pump house");
    expect(fireReliefHtml.indexOf('<section class="brochure-page brochure-page--front">')).toBeLessThan(
      fireReliefHtml.indexOf('<section class="summary-cover'),
    );

    const kanhaHtml = buildQuotationHtml({
      ...base,
      template: "professional",
      sectionBandColor: "#1E3A8A",
      brochureDataUrl: tinyWebp,
      showBrochurePage: true,
      brochurePlacement: "back_page",
      showSummaryCover: true,
      repeatLetterheadMode: "first_page_only",
      repeatMetaBoxMode: "every_page",
      termsPlacement: "end_of_boq",
      titles: {
        summaryPageTitle: "Commercial Summary",
        summarySectionHeading: "SYSTEM SUMMARY",
        detailPageTitle: "COMMERCIAL OFFER",
        detailSectionHeading: "SCHEDULE OF QUANTITIES",
      },
      labels: {
        rateColumnLabel: "SITC Rate",
        amountColumnLabel: "SITC Amount",
        subtotalRowLabel: "SUB TOTAL",
      },
    });

    expect(kanhaHtml).toContain("brochure-page--back");
    expect(kanhaHtml).toContain("Commercial Summary");
    expect(kanhaHtml).toContain("SITC Rate");
    expect(kanhaHtml).toContain("SITC Amount");
    expect(kanhaHtml).toContain("SUB TOTAL (A) — Pump house");
    expect(kanhaHtml.indexOf('<section class="summary-cover')).toBeLessThan(
      kanhaHtml.indexOf('<section class="brochure-page brochure-page--back">'),
    );

    const boqHtml = buildQuotationHtml({
      ...base,
      showPrices: false,
      template: "professional",
      showSummaryCover: true,
    });
    expect(boqHtml).toContain("BILL OF QUANTITIES");
    expect(boqHtml).toContain("Total Line Items");
    expect(boqHtml).not.toContain("SITC Rate");
    expect(boqHtml).not.toContain("39,912.00");
  });

  it("renders 2-sheet Customer Excel (SUMMARY + BOQ) with live cross-sheet formulas and zero costing leakage", async () => {
    const base = fixture();
    const qtnBuffer = await renderCustomerBoqOrQuotationExcel({
      mode: "quotation",
      doc: {
        ...base,
        sectionBandColor: "#8B1E1E",
        labels: {
          rateColumnLabel: "SITC Rate",
          amountColumnLabel: "SITC Amount",
          subtotalRowLabel: "SUB TOTAL",
        },
        pdfColumns: {
          showMakeModel: false,
          showUnitRate: true,
          showAmount: true,
          showSupplyRate: true,
          showLabourRate: true,
          showSectionTotals: true,
          showSignatureAndStamp: true,
        },
      },
    });

    const qtnBook = new ExcelJS.Workbook();
    await qtnBook.xlsx.load(qtnBuffer as unknown as ArrayBuffer);
    expect(qtnBook.worksheets.map((ws) => ws.name)).toEqual(["SUMMARY", "BOQ"]);
    expect(qtnBook.getWorksheet("Markup inputs")).toBeUndefined();

    const boqSheet = qtnBook.getWorksheet("BOQ")!;
    const boqHeaderValues = boqSheet.getRow(6).values as Array<string | undefined>;
    expect(boqHeaderValues).toContain("SITC Rate");
    expect(boqHeaderValues).toContain("SITC Amount");
    expect(boqHeaderValues).not.toContain("Supply Rate");
    expect(boqHeaderValues).not.toContain("Labour Rate");
    expect(boqHeaderValues).not.toContain("Markup");
    expect(boqHeaderValues).not.toContain("Miscellaneous");

    const lineAmountCell = boqSheet.getCell("F8").value as ExcelJS.CellFormulaValue;
    expect(lineAmountCell.formula).toMatch(/^E8\*F8|ROUND|^E\d+\*E\d+|^D8\*E8/);
    let hasSectionSum = false;
    boqSheet.eachRow((row) => {
      const f = row.getCell(6).value as ExcelJS.CellFormulaValue | undefined;
      if (f && typeof f === "object" && "formula" in f && f.formula.startsWith("SUM(")) {
        hasSectionSum = true;
      }
    });
    expect(hasSectionSum).toBe(true);

    const summarySheet = qtnBook.getWorksheet("SUMMARY")!;
    let hasBoqLink = false;
    let hasGrandSum = false;
    summarySheet.eachRow((row) => {
      const c = row.getCell(3).value as ExcelJS.CellFormulaValue | undefined;
      if (c && typeof c === "object" && "formula" in c) {
        if (c.formula.startsWith("BOQ!")) hasBoqLink = true;
        if (c.formula.startsWith("SUM(C")) hasGrandSum = true;
      }
    });
    expect(hasBoqLink).toBe(true);
    expect(hasGrandSum).toBe(true);

    const boqBuffer = await renderCustomerBoqOrQuotationExcel({
      mode: "boq",
      doc: {
        ...base,
        showPrices: false,
      },
    });
    const boqOnlyBook = new ExcelJS.Workbook();
    await boqOnlyBook.xlsx.load(boqBuffer as unknown as ArrayBuffer);
    expect(boqOnlyBook.worksheets.map((ws) => ws.name)).toEqual(["SUMMARY", "BOQ"]);
    const techHeaders = boqOnlyBook.getWorksheet("BOQ")!.getRow(6).values as Array<string | undefined>;
    expect(techHeaders).not.toContain("RATE");
    expect(techHeaders).not.toContain("AMOUNT");
    expect(techHeaders).toContain("Qty");
  });

  it("hides zero-value Discount column, Rounding Adjustment, Additional Discount, empty headings, renders Amount in Words, and supports 3 separate PDF colors", () => {
    const base = fixture();
    const zeroHiddenHtml = buildQuotationHtml({
      ...base,
      termsPlacement: "end_of_boq",
      lineDiscountTotal: "0.00",
      additionalDiscount: "0.00",
      roundingAdjustment: "0.004",
      grandTotal: "39912.50",
      exclusions: "",
      deliveryTerms: "",
      paymentTerms: "",
      remarks: "   ",
      sectionBandColor: "#1E3A8A",
      subSectionBandColor: "#DBEAFE",
      totalRowColor: "#EFF6FF",
      lines: [
        {
          ...base.lines[0]!,
          familyId: "fam-1",
          familyCode: "DET",
          familyName: "Detectors",
          familyScopeDescription: "Shared detector scope",
          groupVariantsInDocuments: true,
          specificationValues: { diameter: "100" },
          familySpecsMeta: [{ key: "diameter", label: "Nominal Diameter", unitLabel: "mm", sortOrder: 0 }],
          itemName: "Detector 100 mm",
          specification: "Shared detector scope\nNominal diameter: 100 mm",
          discountAmount: "0.00",
          lineTotal: "39912.00",
        },
        {
          ...base.lines[0]!,
          lineNumber: 2,
          familyId: "fam-1",
          familyCode: "DET",
          familyName: "Detectors",
          familyScopeDescription: "Shared detector scope",
          groupVariantsInDocuments: true,
          specificationValues: { diameter: "150" },
          familySpecsMeta: [{ key: "diameter", label: "Nominal Diameter", unitLabel: "mm", sortOrder: 0 }],
          itemName: "Detector 150 mm",
          specification: "Shared detector scope\nNominal diameter: 150 mm",
          discountAmount: "0.00",
          lineTotal: "0.00",
        },
      ],
    });

    expect(zeroHiddenHtml).not.toContain(">Discount</th>");
    expect(zeroHiddenHtml).not.toContain("<th>Line discounts</th>");
    expect(zeroHiddenHtml).not.toContain("<th>Additional discount</th>");
    expect(zeroHiddenHtml).not.toContain("<th>Rounding adjustment</th>");
    expect(zeroHiddenHtml).not.toContain("<h3>Remarks</h3>");
    expect(zeroHiddenHtml).not.toContain("<h3>Terms and conditions / exclusions</h3>");
    expect(zeroHiddenHtml).toContain("Amount in Words: INR Thirty Nine Thousand Nine Hundred Twelve and Fifty Paise Only");
    expect(zeroHiddenHtml).toContain("background-color:#1E3A8A;color:#FFFFFF");
    expect(zeroHiddenHtml).toContain("background-color:#DBEAFE;color:#111827");
    expect(zeroHiddenHtml).toContain("background-color:#EFF6FF;color:#111827");

    const withDiscountsHtml = buildQuotationHtml({
      ...base,
      termsPlacement: "end_of_boq",
      lineDiscountTotal: "100.00",
      additionalDiscount: "50.00",
      roundingAdjustment: "-0.50",
      grandTotal: "39761.50",
      remarks: "Site handover in 15 days.",
      lines: [
        {
          ...base.lines[0]!,
          discountAmount: "100.00",
        },
      ],
    });
    expect(withDiscountsHtml).toContain(">Discount</th>");
    expect(withDiscountsHtml).toContain("<th>Line discounts</th>");
    expect(withDiscountsHtml).toContain("<th>Additional discount</th>");
    expect(withDiscountsHtml).toContain("<th>Rounding adjustment</th>");
    expect(withDiscountsHtml).toContain("<h3>Remarks</h3>");
    expect(withDiscountsHtml).toContain("Site handover in 15 days.");
  });
});
