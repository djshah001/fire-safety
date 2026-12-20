import { readFile } from "node:fs/promises";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type AxiosAdapter, type AxiosResponse } from "axios";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import {
  companyDocumentBrandingQuery,
  removeCompanyBrandingImage,
  updateDocumentBranding,
  uploadCompanyBrandingImage,
  type CompanyDocumentBranding,
} from "@/api/admin";
import { apiClient, resetRuntimeCsrfForTests } from "@/api/client";
import { boqCustomerExcelUrl, boqPdfUrl } from "@/api/engineering";
import {
  issueQuotation,
  quotationCustomerExcelUrl,
  quotationPreviewUrl,
  quotationWorkspaceQuery,
} from "@/api/quotations";
import {
  DocumentTemplateSwitcher,
  ExportPdfTemplateMenu,
  FullscreenToggleButton,
  isFullscreenEscapeAllowed,
  LiveDocumentPreview,
} from "@/components/shared/LiveDocumentPreview";
import { CompanyLogoMark } from "@/components/shared/CompanyLogoMark";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "@/app/AppShell";
import { CompanySettingsPage } from "@/features/admin/CompanySettingsPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { syncCompanyBrowserTab } from "@/hooks/useCompanyProfile";
import { SharedDocumentTemplate, type SharedDocumentData } from "@fire-safety/shared/pdf-templates";

describe("Document Branding, Live Preview & Quotation PDF Themes Client Contract", () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it("calls document-branding GET/PUT, full_letterhead upload, and branding slot DELETE endpoints cleanly", async () => {
    const requests: Array<{ method?: string; url?: string; data?: unknown }> = [];
    const sampleBranding: CompanyDocumentBranding = {
      expectedVersion: 2,
      hasFullLetterhead: true,
      hasFullFooter: true,
      hasLogo: true,
      hasSignature: true,
      hasStamp: false,
      fullLetterheadStorageName: "full-lh.webp",
      fullFooterStorageName: "full-ft.webp",
      logoStorageName: "logo.webp",
      signatureStorageName: "sig.webp",
      stampStorageName: null,
      quotationSettings: {
        allowedParentPricingModes: ["lump_sum_parent"],
        defaultParentPricingMode: "lump_sum_parent",
        headerMode: "full_letterhead",
        defaultPdfTemplate: "professional",
        sectionBandColor: "#1E3A8A",
        showFooterBanner: true,
        pdfColumns: {
          showMakeModel: true,
          showUnitRate: false,
          showAmount: true,
          showSupplyRate: true,
          showLabourRate: true,
          showSectionTotals: true,
          showSignatureAndStamp: true,
        },
      },
    };

    apiClient.defaults.adapter = (async (config) => {
      requests.push({
        method: config.method,
        url: config.url,
        data: config.data,
      });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          data: {
            branding: sampleBranding,
            settings: {
              id: "cfg-1",
              companyId: "co-1",
              rowVersion: 2,
            },
          },
          requestId: "req-branding-1",
        },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const fetched = await qc.fetchQuery(companyDocumentBrandingQuery());
    expect(fetched.hasFullLetterhead).toBe(true);
    expect(fetched.hasSignature).toBe(true);
    expect(fetched.quotationSettings.headerMode).toBe("full_letterhead");
    expect(fetched.quotationSettings.allowedParentPricingModes).toEqual([
      "lump_sum_parent",
    ]);

    const updated = await updateDocumentBranding({
      expectedVersion: 2,
      ...sampleBranding.quotationSettings,
    });
    expect(updated.quotationSettings.pdfColumns.showSupplyRate).toBe(true);
    expect(updated.quotationSettings.pdfColumns.showLabourRate).toBe(true);
    expect(updated.quotationSettings.sectionBandColor).toBe("#1E3A8A");

    const file = new File(["webp"], "stamp.webp", { type: "image/webp" });
    await uploadCompanyBrandingImage("full_letterhead", file);
    await uploadCompanyBrandingImage("full_footer", file);
    await uploadCompanyBrandingImage("stamp", file);
    await removeCompanyBrandingImage("signature");

    expect(
      requests
        .filter((r) => r.url !== "/platform/bootstrap")
        .map((r) => `${r.method?.toUpperCase()} ${r.url}`),
    ).toEqual([
      "GET /admin/company-settings/document-branding",
      "PUT /admin/company-settings/document-branding",
      "POST /admin/company-settings/branding/full_letterhead",
      "POST /admin/company-settings/branding/full_footer",
      "POST /admin/company-settings/branding/stamp",
      "DELETE /admin/company-settings/branding/signature",
    ]);
  });

  it("renders CompanySettingsPage with Full Letterhead, Header Mode, Section Color WCAG preview, and Labour Rate toggle", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    qc.setQueryData(["admin", "company-settings"], {
      id: "cfg-1",
      companyId: "co-1",
      legalName: "Fire Relief Pvt Ltd",
      tradeName: "Fire Relief",
      tagline: null,
      addressLine: null,
      gstin: null,
      pan: null,
      contactPhone: null,
      contactEmail: null,
      bankAccountDetailsJson: {},
      fullLetterheadStorageName: "full-lh.webp",
      logoStorageName: "logo.webp",
      signatureStorageName: "sig.webp",
      stampStorageName: null,
      isProductionCommercialEnabled: true,
      documentNumberPrefix: "FR",
      defaultSupervisorUserId: null,
      adminOverrideDualApprovalThreshold: "500000.00",
      rowVersion: 3,
      updatedAt: "2026-12-19T12:00:00.000Z",
    });
    qc.setQueryData(["admin", "company-settings", "document-branding"], {
      expectedVersion: 3,
      hasFullLetterhead: true,
      hasLogo: true,
      hasSignature: true,
      hasStamp: false,
      fullLetterheadStorageName: "full-lh.webp",
      logoStorageName: "logo.webp",
      signatureStorageName: "sig.webp",
      stampStorageName: null,
      quotationSettings: {
        allowedParentPricingModes: ["lump_sum_parent", "rollup_children"],
        defaultParentPricingMode: "rollup_children",
        headerMode: "full_letterhead",
        defaultPdfTemplate: "professional",
        sectionBandColor: "#E67E22",
        pdfColumns: {
          showMakeModel: true,
          showUnitRate: false,
          showAmount: true,
          showSupplyRate: true,
          showLabourRate: true,
          showSectionTotals: true,
          showSignatureAndStamp: true,
        },
      },
    } satisfies CompanyDocumentBranding);
    qc.setQueryData(["admin", "employees", { status: "active", page: 1, pageSize: 100 }], {
      items: [],
      total: 0,
      page: 1,
      pageSize: 100,
    });

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          null,
          createElement(
            TooltipProvider,
            null,
            createElement(CompanySettingsPage),
          ),
        ),
      ),
    );

    expect(html).toContain("Document Branding Assets (WebP)");
    expect(html).toContain("Full Letterhead Banner");
    expect(html).toContain("Full Footer Banner");
    expect(html).toContain("Brochure Cover / Back Page");
    expect(html).toContain("Show Footer Banner on Generated PDFs");
    expect(html).toContain("Layout, Brochure &amp; Repetition Controls");
    expect(html).toContain("Document Titles &amp; Column Labels");
    expect(html).toContain('data-testid="derived-tints-strip"');
    expect(html).toContain("Summary Cover Page");
    expect(html).toContain("Company Letterhead Logo");
    expect(html).toContain("Authorized Signature");
    expect(html).toContain("Company Stamp / Seal");
    expect(html).toContain("Full Letterhead Banner");
    expect(html).toContain("Logo + Text Header");
    expect(html).toContain("Section Band Color (WCAG Contrast)");
    expect(html).toContain("#E67E22");
    expect(html).toContain("Quotation Parent Pricing Mode Policy");
    expect(html).toContain("Customer Quotation PDF Column Preview Strip");
    expect(html).toContain("Supply Rate");
    expect(html).toContain("Labour Rate");
    expect(html).not.toContain("Install Rate");
  });

  it("renders <LiveDocumentPreview /> continuously for 65+ items without aspect clipping and applies WCAG contrast", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const tinyWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const lines = Array.from({ length: 65 }, (_, idx) => ({
      section: idx < 35 ? "Hydrant System" : "Sprinkler System",
      lineNumber: idx + 1,
      sortOrder: idx + 1,
      itemCode: `IT-${idx + 1}`,
      itemName: `Fire Valve ${idx + 1}`,
      specification: `PN16 Valve #${idx + 1}`,
      brandName: "Audco",
      quantity: "2",
      unitSymbol: "NOS",
      unitRate: "1500.00",
      supplyRate: "1200.00",
      labourRate: "300.00",
      miscellaneousRate: "0",
      markupPercent: "0",
      markupAmount: "0",
      quotedUnitRate: "1500.00",
      discountAmount: "0",
      lineTotal: "3000.00",
    }));

    const doc: SharedDocumentData = {
      quotationNumber: "QUO-65",
      revisionNumber: 1,
      customerName: "Apex Plant",
      title: "65-Line Fire Contract",
      currency: "INR",
      validityDays: 7,
      exclusions: "None",
      deliveryTerms: "Ex-works",
      paymentTerms: "Standard",
      subtotal: "195000.00",
      lineDiscountTotal: "0",
      additionalDiscount: "0",
      taxLabel: null,
      taxAmount: "0",
      roundingAdjustment: "0",
      grandTotal: "195000.00",
      headerMode: "full_letterhead",
      fullLetterheadDataUrl: tinyWebp,
      fullFooterDataUrl: tinyWebp,
      showFooterBanner: true,
      sectionBandColor: "#1E3A8A",
      pdfColumns: {
        showMakeModel: true,
        showSupplyRate: true,
        showLabourRate: true,
        showUnitRate: true,
        showAmount: true,
        showSectionTotals: true,
        showSignatureAndStamp: true,
      },
      details: { senderName: "Hidden When Full Letterhead Active" },
      lines,
    };

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          TooltipProvider,
          null,
          createElement(LiveDocumentPreview, {
            data: doc,
            template: "professional",
          }),
        ),
      ),
    );

    expect(html).toContain('data-testid="live-document-preview"');
    expect(html).not.toContain("aspect-[210/297]");
    expect(html).toContain("Continuous-scroll A4-width preview (210mm)");
    expect(html).toContain("Fire Valve 65");
    expect(html).toContain('alt="Full letterhead"');
    expect(html).toContain('alt="Full footer banner"');
    expect(html).not.toContain("Hidden When Full Letterhead Active");
    // WCAG 2.1 contrast: dark navy #1E3A8A gets white #FFFFFF ink
    expect(html).toContain("color:#FFFFFF");
    expect(html).toContain("Labour Rate</th>");
    expect(html).toContain("summary-cover");

    const localHtml = renderToStaticMarkup(
      createElement(SharedDocumentTemplate, {
        doc: { ...doc, sectionBandColor: "#E67E22" },
        template: "local",
        continuousScroll: true,
      }),
    );
    expect(localHtml).toContain("template-local");
    // Mid-tone orange #E67E22 picks #111827 (higher contrast ratio than #FFFFFF)
    expect(localHtml).toContain("color:#111827");
    expect(localHtml).not.toContain('<section class="summary-cover');
    expect(localHtml).not.toContain("Bill Of Quantities (BOQ) — Summary");

    const brochureHtml = renderToStaticMarkup(
      createElement(SharedDocumentTemplate, {
        doc: {
          ...doc,
          brochureDataUrl: tinyWebp,
          showBrochurePage: true,
          brochurePlacement: "front_cover",
          titles: {
            summaryPageTitle: "Executive Summary Cover",
            summarySectionHeading: "WORK PACKAGES",
            detailPageTitle: "TECHNICAL OFFER",
            detailSectionHeading: "ITEMIZED SCHEDULE",
          },
          labels: {
            rateColumnLabel: "SITC Rate",
            amountColumnLabel: "SITC Amount",
            subtotalRowLabel: "SUB TOTAL",
          },
        },
        template: "professional",
        continuousScroll: true,
      }),
    );
    expect(brochureHtml).toContain("brochure-page--front");
    expect(brochureHtml).toContain("Executive Summary Cover");
    expect(brochureHtml).toContain("SITC Amount");
    expect(brochureHtml).toContain("SUB TOTAL (A)");
  });

  it("constructs explicit template URLs, renders fullscreen/export controls, and protects Esc inside inputs/modals", async () => {
    expect(boqPdfUrl("job-1", "boq-1", "local")).toContain("template=local");
    expect(boqPdfUrl("job-1", "boq-1", "professional")).toContain("template=professional");
    expect(quotationPreviewUrl("job-1", "rev-1", "local")).toContain("template=local");
    expect(quotationPreviewUrl("job-1", "rev-1", "professional")).toContain("template=professional");
    expect(quotationCustomerExcelUrl("job-1", "rev-1")).toContain("/export/customer-excel");
    expect(boqCustomerExcelUrl("job-1", "boq-1")).toContain("/export/customer-excel");

    let postedBody: unknown;
    apiClient.defaults.adapter = (async (config) => {
      postedBody = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: { data: {}, requestId: "req-issue" },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    await issueQuotation("job-1", "rev-1", 4, "local");
    expect(postedBody).toEqual({ expectedVersion: 4, template: "local" });

    const controlsHtml = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(
          "div",
          null,
          createElement(DocumentTemplateSwitcher, {
            value: "professional",
            onChange: () => undefined,
          }),
          createElement(FullscreenToggleButton, {
            isFullscreen: true,
            onToggle: () => undefined,
          }),
          createElement(ExportPdfTemplateMenu, {
            professionalUrl: "/pro.pdf",
            localUrl: "/local.pdf",
          }),
        ),
      ),
    );
    expect(controlsHtml).toContain("Professional");
    expect(controlsHtml).toContain("Local");
    expect(controlsHtml).toContain("Exit Fullscreen");
    expect(controlsHtml).toContain("Export PDF");

    // Esc blocked when typing inside an input or when a portal dialog/menu is open
    const fakeInput = { tagName: "INPUT" } as unknown as Element;
    const cleanDoc = { querySelector: () => null } as unknown as Document;
    const openDialogDoc = { querySelector: () => ({}) } as unknown as Document;
    expect(isFullscreenEscapeAllowed(fakeInput, cleanDoc)).toBe(false);
    expect(isFullscreenEscapeAllowed(null, openDialogDoc)).toBe(false);
    expect(isFullscreenEscapeAllowed(null, cleanDoc)).toBe(true);
  });

  it("verifies Radix portal overlays render at z-50 above z-40 fullscreen workspace overlay", async () => {
    const uiDir = path.resolve(import.meta.dirname, "../src/components/ui");
    for (const file of [
      "dialog.tsx",
      "dropdown-menu.tsx",
      "popover.tsx",
      "select.tsx",
      "sheet.tsx",
      "tooltip.tsx",
    ]) {
      const content = await readFile(path.join(uiDir, file), "utf8");
      expect(content, `${file} must render portal content at z-50`).toContain("z-50");
    }
  });

  it("parses quotationPolicy on quotationWorkspaceQuery cleanly", async () => {
    apiClient.defaults.adapter = (async (config) => {
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          data: {
            defaults: {
              currency: "INR",
              validityDays: 7,
              exclusions: "",
              deliveryTerms: "",
              paymentTerms: "",
            },
            job: {},
            context: {
              jobId: "j1",
              jobTitle: "Job",
              opportunityId: "o1",
              opportunityCommercialState: "open",
              leadId: "l1",
              leadNumber: "L1",
              leadStage: "qualified",
              customerId: "c1",
              customerName: "Cust",
            },
            quotation: null,
            eligibleBoqs: [],
            revisions: [],
            capabilities: {
              canWrite: true,
              canApprove: false,
              canOverrideApprovals: false,
              canIssue: false,
              canRecordDecision: false,
              canViewPaymentPlan: true,
              canWritePaymentPlan: false,
            },
            documentMode: "demo",
            quotationPolicy: {
              allowedParentPricingModes: ["lump_sum_parent"],
              defaultParentPricingMode: "lump_sum_parent",
            },
          },
          requestId: "req-q-1",
        },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const ws = await qc.fetchQuery(quotationWorkspaceQuery("j1"));
    expect(ws.quotationPolicy).toEqual({
      allowedParentPricingModes: ["lump_sum_parent"],
      defaultParentPricingMode: "lump_sum_parent",
    });
  });

  it("renders uploaded company logo in AppShell and LoginPage with Flame fallback and syncs document.title & favicon", async () => {
    const qcWithLogo = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    qcWithLogo.setQueryData(["platform", "bootstrap", "anon"], {
      companyName: "Kanha Fire Safety Pvt Ltd",
      tradeName: "Kanha Fire Safety",
      tagline: "Turnkey Fire Protection",
      profileKey: "kanha_fire_safety",
      themeKey: "crimson",
      hasLogo: true,
      logoUrl: "/api/v1/platform/logo?v=1734672000000",
      csrfCookieName: "kanha_csrf",
    });
    qcWithLogo.setQueryData(["platform", "bootstrap", "user-1"], {
      companyName: "Kanha Fire Safety Pvt Ltd",
      tradeName: "Kanha Fire Safety",
      tagline: "Turnkey Fire Protection",
      profileKey: "kanha_fire_safety",
      themeKey: "crimson",
      hasLogo: true,
      logoUrl: "/api/v1/platform/logo?v=1734672000000",
      csrfCookieName: "kanha_csrf",
      enabledModules: { crm: true, masters: true, engineering: true, projects: true, procurement: true, inventory: true, execution: true, quality: true, finance: true, amc: true, hr: true },
      workWeekDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      capabilities: { hasLogo: true, isProductionCommercialEnabled: true },
    });

    const loginWithLogoHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qcWithLogo },
        createElement(MemoryRouter, null, createElement(LoginPage)),
      ),
    );
    expect(loginWithLogoHtml).toContain('src="/api/v1/platform/logo?v=1734672000000"');
    expect(loginWithLogoHtml).toContain('alt="Kanha Fire Safety Pvt Ltd"');
    expect(loginWithLogoHtml).not.toContain("lucide-flame");

    const shellWithLogoHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qcWithLogo },
        createElement(
          MemoryRouter,
          null,
          createElement(
            TooltipProvider,
            null,
            createElement(AppShell, {
              user: {
                id: "user-1",
                companyId: "co-kanha",
                name: "Engineer",
                email: "eng@kanha.test",
                mustChangePassword: false,
                permissions: ["crm.lead.read"],
              },
            }),
          ),
        ),
      ),
    );
    expect(shellWithLogoHtml).toContain('src="/api/v1/platform/logo?v=1734672000000"');
    expect(shellWithLogoHtml).toContain('alt="Kanha Fire Safety Pvt Ltd"');
    expect(shellWithLogoHtml).toContain("dark:bg-white");

    // Fallback to <Flame /> when logoUrl is null (on both LoginPage and AppShell)
    const qcNoLogo = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    qcNoLogo.setQueryData(["platform", "bootstrap", "anon"], {
      companyName: "Fire Relief",
      tradeName: "Fire Relief",
      tagline: null,
      profileKey: "fire_relief",
      themeKey: "default",
      hasLogo: false,
      logoUrl: null,
      csrfCookieName: "fs_csrf",
    });
    qcNoLogo.setQueryData(["platform", "bootstrap", "user-2"], {
      companyName: "Fire Relief",
      tradeName: "Fire Relief",
      tagline: null,
      profileKey: "fire_relief",
      themeKey: "default",
      hasLogo: false,
      logoUrl: null,
      csrfCookieName: "fs_csrf",
      enabledModules: { crm: true, masters: true, engineering: true, projects: true, procurement: true, inventory: true, execution: true, quality: true, finance: true, amc: true, hr: true },
      workWeekDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      capabilities: { hasLogo: false, isProductionCommercialEnabled: false },
    });

    const loginNoLogoHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qcNoLogo },
        createElement(MemoryRouter, null, createElement(LoginPage)),
      ),
    );
    expect(loginNoLogoHtml).toContain("lucide-flame");

    const shellNoLogoHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qcNoLogo },
        createElement(
          MemoryRouter,
          null,
          createElement(
            TooltipProvider,
            null,
            createElement(AppShell, {
              user: {
                id: "user-2",
                companyId: "co-fire",
                name: "User",
                email: "u@fire.test",
                mustChangePassword: false,
                permissions: [],
              },
            }),
          ),
        ),
      ),
    );
    expect(shellNoLogoHtml).toContain("lucide-flame");

    // Verify CompanyLogoMark implements onError fallback cleanly in source and renders compact initials
    const compactHtml = renderToStaticMarkup(
      createElement(CompanyLogoMark, {
        logoUrl: "/api/v1/platform/logo?v=1",
        companyName: "Kanha Fire Safety",
        compact: true,
      }),
    );
    expect(compactHtml).toContain("KF");
    const markSource = await readFile(
      path.resolve(import.meta.dirname, "../src/components/shared/CompanyLogoMark.tsx"),
      "utf8",
    );
    expect(markSource).toContain("onError={() => setImgFailed(true)}");

    // Verify syncCompanyBrowserTab sets document.title and <link rel="icon" type="image/webp">
    const appendedLinks: Array<{ rel: string; type: string; href: string; removed?: boolean }> = [];
    const originalDoc = globalThis.document;
    const mockDoc = {
      title: "",
      head: {
        querySelector: () => appendedLinks.find((l) => !l.removed) ?? null,
        createElement: undefined,
        appendChild: (el: { rel: string; type: string; href: string; remove?: () => void }) => {
          const entry = el;
          appendedLinks.push(entry);
          return entry;
        },
      },
      createElement: () => {
        const node = {
          rel: "",
          type: "",
          href: "",
          removed: false,
          remove() {
            this.removed = true;
          },
        };
        return node;
      },
    } as unknown as Document;

    try {
      globalThis.document = mockDoc;
      syncCompanyBrowserTab({
        companyName: "Kanha Fire Safety",
        tradeName: "Kanha Fire Safety",
        logoUrl: "/api/v1/platform/logo?v=123",
      });
      expect(mockDoc.title).toBe("Kanha Fire Safety — ERP");
      expect(appendedLinks[0]).toMatchObject({
        rel: "icon",
        type: "image/webp",
        href: "/api/v1/platform/logo?v=123",
      });

      syncCompanyBrowserTab({
        companyName: "Fire Relief",
        tradeName: "Fire Relief",
        logoUrl: null,
        pageTitle: "Projects",
      });
      expect(mockDoc.title).toBe("Projects — Fire Relief");
      expect(appendedLinks[0]?.removed).toBe(true);
    } finally {
      if (originalDoc) {
        globalThis.document = originalDoc;
      }
    }
  });
});
