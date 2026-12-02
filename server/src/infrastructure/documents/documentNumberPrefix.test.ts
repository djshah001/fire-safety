import { describe, expect, it } from "vitest";
import { COMPANY_PROFILES } from "../../config/profiles/index.js";
import type { DatabaseExecutor } from "../database/db.js";
import { createCrmRepository } from "../../modules/crm/crm.repository.js";
import { createQuotationRepository } from "../../modules/engineering/quotation.repository.js";
import { FinanceRepository } from "../../modules/finance/finance.repository.js";
import { createProcurementRepository } from "../../modules/procurement/procurement.repository.js";
import { createProjectRepository } from "../../modules/projects/project.repository.js";
import {
  applyCompanyDocumentPrefix,
  formatCompanyPrefixedCode,
  resolveCompanyDocumentPrefix,
  sanitizeDocumentNumberPrefix,
  type PrefixQueryExecutor,
} from "./documentNumberPrefix.js";
import { getPdfTemplates } from "./templates/registry.js";

function makePrefixExecutor(
  documentNumberPrefix: string | null | undefined,
  allocated = 7,
): PrefixQueryExecutor & DatabaseExecutor {
  const rows =
    documentNumberPrefix === undefined ? [] : [{ documentNumberPrefix }];
  return {
    select: (() => ({
      from: () => ({
        where: () => ({
          limit: async () => rows,
        }),
      }),
    })) as unknown as PrefixQueryExecutor["select"],
    insert: (() => ({
      values: () => ({
        onConflictDoUpdate: () => ({
          returning: async () => [{ allocated }],
        }),
      }),
    })) as unknown as DatabaseExecutor["insert"],
  } as unknown as PrefixQueryExecutor & DatabaseExecutor;
}

describe("company document number prefix & template registry", () => {
  it("sanitizes whitespace/trailing hyphens and falls back to profile default prefix", () => {
    expect(sanitizeDocumentNumberPrefix(" KFS- ", "FS")).toBe("KFS");
    expect(sanitizeDocumentNumberPrefix("  -- ", "KFS")).toBe("KFS");
    expect(sanitizeDocumentNumberPrefix(null, "FS")).toBe("FS");
  });

  it("resolves prefix from company_commercial_settings with profile fallback", async () => {
    expect(
      await resolveCompanyDocumentPrefix(
        makePrefixExecutor("KFS"),
        "c-1",
        "FS",
      ),
    ).toBe("KFS");
    expect(
      await resolveCompanyDocumentPrefix(
        makePrefixExecutor(undefined),
        "c-2",
        "KFS",
      ),
    ).toBe("KFS");
    expect(
      await resolveCompanyDocumentPrefix(makePrefixExecutor(undefined), "c-3"),
    ).toBe("FS");
  });

  it("rewrites FS- finance prefixes while leaving bare operational prefixes untouched", () => {
    for (const code of ["FS-INV", "FS-CN", "FS-RCP", "FS-VB", "FS-VP"]) {
      expect(applyCompanyDocumentPrefix(code, "KFS")).toBe(
        code.replace(/^FS-/, "KFS-"),
      );
      expect(applyCompanyDocumentPrefix(code, "FS")).toBe(code);
    }

    for (const bareCode of [
      "EXP-TALLY",
      "PO",
      "GRN",
      "RTV",
      "AMC",
      "AMCV",
      "TKT",
      "DC",
      "MIR",
      "SRR",
      "DPR",
      "INS",
      "TR",
      "PCH",
    ]) {
      expect(applyCompanyDocumentPrefix(bareCode, "KFS")).toBe(bareCode);
    }

    expect(formatCompanyPrefixedCode("KFS", "LEAD")).toBe("KFS-LEAD");
    expect(formatCompanyPrefixedCode("KFS", "QUO")).toBe("KFS-QUO");
    expect(formatCompanyPrefixedCode("KFS", "PRJ")).toBe("KFS-PRJ");
    expect(formatCompanyPrefixedCode("KFS", "REQ")).toBe("KFS-REQ");
    expect(formatCompanyPrefixedCode("KFS", "RFQ")).toBe("KFS-RFQ");
    expect(formatCompanyPrefixedCode("FS", "LEAD")).toBe("FS-LEAD");
  });

  it("resolves every PDF template renderer for both Fire Relief and Kanha Fire Safety profiles", () => {
    for (const profile of [
      COMPANY_PROFILES.fire_relief,
      COMPANY_PROFILES.kanha_fire_safety,
    ]) {
      const renderers = getPdfTemplates(profile);
      expect(typeof renderers.boqPdf).toBe("function");
      expect(typeof renderers.quotationPdf).toBe("function");
      expect(typeof renderers.purchaseOrderPdf).toBe("function");
      expect(typeof renderers.deliveryChallanPdf).toBe("function");
      expect(typeof renderers.invoicePdf).toBe("function");
      expect(typeof renderers.creditNotePdf).toBe("function");
      expect(typeof renderers.amcReportPdf).toBe("function");
      expect(typeof renderers.supplierReturnPdf).toBe("function");
    }
  });

  it("allocates FS-prefixed document numbers from company_commercial_settings across all company-prefixed repositories", async () => {
    const now = new Date("2026-12-02T00:00:00Z");
    const year = now.getUTCFullYear();
    const fsExecutor = makePrefixExecutor(undefined, 7);
    const kfsExecutor = makePrefixExecutor(" KFS- ", 7);

    // Fire Relief default ('FS') preserves exact existing format across all families
    expect(
      await createCrmRepository(fsExecutor).allocateLeadNumber("c-fs", now),
    ).toBe(`FS-LEAD-${year}-000007`);
    expect(
      await createQuotationRepository(fsExecutor).allocateQuotationNumber(
        "c-fs",
        now,
      ),
    ).toBe(`FS-QUO-${year}-000007`);
    expect(
      await createProjectRepository(fsExecutor).allocateNumber("c-fs", now),
    ).toBe(`FS-PRJ-${year}-000007`);
    expect(
      await createProcurementRepository(fsExecutor).allocateNumber(
        "c-fs",
        "REQUISITION",
        "REQ",
        now,
      ),
    ).toBe(`FS-REQ-${year}-000007`);
    expect(
      await createProcurementRepository(fsExecutor).allocateNumber(
        "c-fs",
        "RFQ",
        "RFQ",
        now,
      ),
    ).toBe(`FS-RFQ-${year}-000007`);

    const fsFinance = new FinanceRepository(fsExecutor);
    const localYear = new Date().getFullYear();
    expect(
      await fsFinance.allocateDocumentNumber(
        "c-fs",
        "CUSTOMER_INVOICE",
        "FS-INV",
        6,
        fsExecutor,
      ),
    ).toBe(`FS-INV-${localYear}-000007`);
    expect(
      await fsFinance.allocateDocumentNumber(
        "c-fs",
        "CREDIT_NOTE",
        "FS-CN",
        6,
        fsExecutor,
      ),
    ).toBe(`FS-CN-${localYear}-000007`);
    expect(
      await fsFinance.allocateDocumentNumber(
        "c-fs",
        "CUSTOMER_RECEIPT",
        "FS-RCP",
        6,
        fsExecutor,
      ),
    ).toBe(`FS-RCP-${localYear}-000007`);
    expect(
      await fsFinance.allocateDocumentNumber(
        "c-fs",
        "VENDOR_BILL",
        "FS-VB",
        6,
        fsExecutor,
      ),
    ).toBe(`FS-VB-${localYear}-000007`);
    expect(
      await fsFinance.allocateDocumentNumber(
        "c-fs",
        "VENDOR_PAYMENT",
        "FS-VP",
        6,
        fsExecutor,
      ),
    ).toBe(`FS-VP-${localYear}-000007`);

    // Kanha Fire Safety commercial settings ('KFS') rewrites every company-prefixed generator without changing bare operational codes
    expect(
      await createCrmRepository(kfsExecutor).allocateLeadNumber("c-kfs", now),
    ).toBe(`KFS-LEAD-${year}-000007`);
    expect(
      await createQuotationRepository(kfsExecutor).allocateQuotationNumber(
        "c-kfs",
        now,
      ),
    ).toBe(`KFS-QUO-${year}-000007`);
    expect(
      await createProjectRepository(kfsExecutor).allocateNumber("c-kfs", now),
    ).toBe(`KFS-PRJ-${year}-000007`);
    expect(
      await createProcurementRepository(kfsExecutor).allocateNumber(
        "c-kfs",
        "REQUISITION",
        "REQ",
        now,
      ),
    ).toBe(`KFS-REQ-${year}-000007`);
    expect(
      await createProcurementRepository(kfsExecutor).allocateNumber(
        "c-kfs",
        "RFQ",
        "RFQ",
        now,
      ),
    ).toBe(`KFS-RFQ-${year}-000007`);

    const kfsFinance = new FinanceRepository(kfsExecutor);
    expect(
      await kfsFinance.allocateDocumentNumber(
        "c-kfs",
        "CUSTOMER_INVOICE",
        "FS-INV",
        6,
        kfsExecutor,
      ),
    ).toBe(`KFS-INV-${localYear}-000007`);
    expect(
      await kfsFinance.allocateDocumentNumber(
        "c-kfs",
        "CREDIT_NOTE",
        "FS-CN",
        6,
        kfsExecutor,
      ),
    ).toBe(`KFS-CN-${localYear}-000007`);
    expect(
      await kfsFinance.allocateDocumentNumber(
        "c-kfs",
        "CUSTOMER_RECEIPT",
        "FS-RCP",
        6,
        kfsExecutor,
      ),
    ).toBe(`KFS-RCP-${localYear}-000007`);
    expect(
      await kfsFinance.allocateDocumentNumber(
        "c-kfs",
        "VENDOR_BILL",
        "FS-VB",
        6,
        kfsExecutor,
      ),
    ).toBe(`KFS-VB-${localYear}-000007`);
    expect(
      await kfsFinance.allocateDocumentNumber(
        "c-kfs",
        "VENDOR_PAYMENT",
        "FS-VP",
        6,
        kfsExecutor,
      ),
    ).toBe(`KFS-VP-${localYear}-000007`);
    expect(
      await kfsFinance.allocateDocumentNumber(
        "c-kfs",
        "TALLY_EXPORT",
        "EXP-TALLY",
        5,
        kfsExecutor,
      ),
    ).toBe(`EXP-TALLY-${localYear}-00007`);
  });
});
