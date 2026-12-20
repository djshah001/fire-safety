import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type AxiosAdapter, type AxiosResponse } from "axios";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { apiClient, resetRuntimeCsrfForTests } from "@/api/client";
import {
  applyPacksToProject,
  cloneSystemPack,
  createPaymentMilestone,
  createSystemPack,
  deletePaymentMilestone,
  deleteSystemPack,
  normalizePaymentMilestones,
  previewProjectPacks,
  projectPaymentScheduleQuery,
  removePackFromProject,
  systemPacksDirectoryQuery,
  systemPacksQuery,
  updatePaymentMilestone,
  updateSystemPack,
} from "@/api/execution";
import { createInvoiceFromPaymentMilestone } from "@/api/finance";
import { previewDesignJobPacks, startProject } from "@/api/projects";
import { createTestReport } from "@/api/quality";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  ProjectSystemPacksPage,
  deriveNextTaskCode,
  normalizeSystemPackTasks,
  systemPackFormSchema,
  type EditablePackTask,
} from "@/features/admin/ProjectSystemPacksPage";
import { startProjectFormSchema } from "@/features/projects/startProjectSchema";

describe("Prebuilt Project System Packs & Payment Schedule Client Contract", () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it("defaults billingMode to payment_schedule on startProjectFormSchema", () => {
    const parsed = startProjectFormSchema.parse({
      title: "Hydrant + Sprinkler Setup",
      designRevisionId: "11111111-1111-4111-8111-111111111111",
      boqRevisionId: "22222222-2222-4222-8222-222222222222",
      manualFulfillmentPlan: false,
      projectManagerUserId: "33333333-3333-4333-8333-333333333333",
      memberUserIds: [],
      startDate: "2026-12-19",
      targetCompletionDate: "2027-02-01",
      startReason: "Contract accepted and customer site cleared",
    });
    expect(parsed.billingMode).toBe("payment_schedule");
  });

  it("routes system-packs, pack preview/apply/remove/clone/edit/delete, payment-schedule CRUD/invoice, and scoped test reports", async () => {
    const calls: Array<{ method: string; url: string; data?: unknown }> = [];
    const mockAdapter: AxiosAdapter = async (config) => {
      const url = config.url ?? "";
      const method = (config.method ?? "get").toLowerCase();
      calls.push({
        method,
        url,
        data: typeof config.data === "string" ? JSON.parse(config.data) : config.data,
      });

      const respond = (payload: unknown): AxiosResponse => ({
        data: { data: payload },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      });

      if (url.endsWith("/system-packs") && method === "get") return respond({ packs: [] });
      if (url.includes("/system-packs?") && method === "get") return respond({ items: [], total: 0, page: 1, pageSize: 20, packs: [] });
      if (url.endsWith("/system-packs") && method === "post") return respond({ pack: { id: "new1", code: "PACK-NEW", version: 1 } });
      if (url.endsWith("/packs/preview")) return respond({ preview: { milestones: [], tasks: [], skippedTasks: [] } });
      if (url.endsWith("/packs/apply")) return respond({ appliedCount: 1 });
      if (url.includes("/packs/") && method === "delete") return respond({ removedPackId: "p1", removedPackCode: "PACK-HYDRANT", removedTaskCount: 7 });
      if (url.endsWith("/clone")) return respond({ pack: { id: "c1", code: "PACK-PUMP" } });
      if (url.includes("/system-packs/c1") && method === "put") return respond({ pack: { id: "c1", version: 2 } });
      if (url.includes("/system-packs/c1") && method === "delete") return respond({ id: "c1", mode: "deleted" });
      if (url.endsWith("/payment-milestones")) {
        return method === "get"
          ? respond({ billingMode: "payment_schedule", summary: {}, rows: [] })
          : respond({ row: { id: "pm1" } });
      }
      if (url.endsWith("/payment-milestones/normalize")) {
        return respond({ billingMode: "payment_schedule", summary: {}, rows: [] });
      }
      if (url.includes("/payment-milestones/pm1/invoice")) {
        return respond({ invoice: { id: "inv1", invoiceNumber: "INV-001" } });
      }
      if (url.endsWith("/payment-milestones/pm1")) {
        return method === "put" ? respond({ row: { id: "pm1" } }) : respond({ deletedId: "pm1" });
      }
      if (url.includes("/projects/from-design/")) return respond({ project: { id: "prj1" } });
      if (url.endsWith("/test-reports")) return respond({ testReport: { id: "tr1" } });
      return respond({});
    };

    apiClient.defaults.adapter = mockAdapter;

    const controller = new AbortController();
    await systemPacksQuery().queryFn!({ signal: controller.signal, queryKey: ["execution", "system-packs"], meta: undefined } as never);
    await previewDesignJobPacks("job1", { packIds: ["p1"], anchorStartDate: "2026-12-21", paceFactor: 1.0 });
    await previewProjectPacks("prj1", { packIds: ["p2"], anchorStartDate: "2026-12-21", paceFactor: 1.5 });
    await applyPacksToProject("prj1", { packIds: ["p2"], anchorStartDate: "2026-12-21", paceFactor: 1.0, idempotencyKey: "k1" });
    await removePackFromProject("prj1", "p2");
    await cloneSystemPack("g1");
    await createSystemPack({
      code: "PACK-GAS",
      name: "Gas Suppression",
      tasks: [
        {
          code: "GS-01",
          title: "Supply cylinders",
          taskType: "procurement",
          defaultRole: "purchase",
          durationDays: 3,
          orderIndex: 1,
          dependsOnTaskCodes: [],
          requiresPackCodes: [],
          defaultWeightage: "100.00",
          requiredTestTypes: [],
          autoHookType: "pod_delivery",
          isExternalWait: false,
          externalWaitParty: null,
          isActive: true,
        },
      ],
    });
    await systemPacksDirectoryQuery({ search: "Gas", scope: "custom", page: 1, pageSize: 10 }).queryFn!({ signal: controller.signal, queryKey: ["execution", "system-packs", "directory", {}], meta: undefined } as never);
    await updateSystemPack("c1", { name: "Custom", tasks: [] });
    await deleteSystemPack("c1");
    await projectPaymentScheduleQuery("prj1").queryFn!({ signal: controller.signal, queryKey: ["projects", "prj1", "payment-milestones"], meta: undefined } as never);
    await createPaymentMilestone("prj1", { title: "Stage", billingPercentage: "20.00", triggerType: "on_gate_verified", requiredGateType: "pod_delivery" });
    await updatePaymentMilestone("prj1", "pm1", { expectedVersion: 1, title: "Updated Stage" });
    await normalizePaymentMilestones("prj1");
    await createInvoiceFromPaymentMilestone("prj1", "pm1", { idempotencyKey: "inv-k1", taxPercent: "18.00", taxLabel: "IGST 18%" });
    await deletePaymentMilestone("prj1", "pm1");
    await startProject("job1", {
      title: "New Fire Project",
      designRevisionId: "dr1",
      boqRevisionId: "boq1",
      projectManagerUserId: "u1",
      memberUserIds: [],
      startDate: "2026-12-19",
      targetCompletionDate: "2027-02-01",
      startReason: "Start with packs",
      billingMode: "payment_schedule",
      selectedPackIds: ["p1"],
      paceFactor: 1.0,
      idempotencyKey: "start-k1",
    });
    await createTestReport("prj1", {
      testType: "hydrostatic_pressure",
      testDate: "2026-12-19",
      testLocation: "Pump Room",
      systemPackCode: "PACK-HYDRANT",
      linkedTaskId: "t1",
      parameters: { appliedPressureBar: 12 },
      status: "verified",
    });

    expect(calls.some((c) => c.method === "post" && c.url.endsWith("/finance/projects/prj1/payment-milestones/pm1/invoice"))).toBe(true);
    expect(calls.some((c) => c.method === "post" && c.url.endsWith("/execution/projects/prj1/payment-milestones/normalize"))).toBe(true);
    expect(calls.some((c) => c.method === "post" && c.url.endsWith("/execution/system-packs"))).toBe(true);
    expect(calls.some((c) => c.method === "post" && c.url.endsWith("/execution/system-packs/g1/clone"))).toBe(true);
    expect(calls.some((c) => c.method === "get" && c.url.includes("/execution/system-packs?search=Gas"))).toBe(true);
    expect(calls.some((c) => c.method === "put" && c.url.endsWith("/execution/system-packs/c1"))).toBe(true);
    expect(calls.some((c) => c.method === "delete" && c.url.endsWith("/execution/system-packs/c1"))).toBe(true);
  });

  it("normalizes active task weights to exact 100.00%, validates pack codes, and renders ProjectSystemPacksPage Master Directory", () => {
    const mkTask = (code: string, weight: string, isActive = true): EditablePackTask => ({
      localId: code,
      code,
      title: `Task ${code}`,
      taskType: "execution",
      defaultRole: "site_engineer",
      durationDays: 2,
      orderIndex: 1,
      dependsOnTaskCodes: [],
      requiresPackCodes: [],
      defaultWeightage: weight,
      requiredTestTypes: [],
      autoHookType: null,
      isExternalWait: false,
      externalWaitParty: null,
      isActive,
    });

    const normalized = normalizeSystemPackTasks([
      mkTask("T-01", "10.00", true),
      mkTask("T-02", "10.00", true),
      mkTask("T-03", "10.00", true),
      mkTask("T-04", "50.00", false),
    ]);
    expect(normalized.map((t) => t.defaultWeightage)).toEqual(["33.33", "33.33", "33.34", "50.00"]);
    expect(deriveNextTaskCode("PACK-GAS-SUPPRESSION", 2)).toBe("GAS-03");
    expect(systemPackFormSchema.safeParse({ code: "PACK-GAS", name: "Gas Suppression", description: null, isCore: false, orderIndex: 8, isActive: true }).success).toBe(true);
    expect(systemPackFormSchema.safeParse({ code: "bad code", name: "Gas Suppression", description: null, isCore: false, orderIndex: 8, isActive: true }).success).toBe(false);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["auth", "current-user"], {
      id: "u1",
      permissions: ["project.template.manage"],
    });
    qc.setQueryData(
      [
        "execution",
        "system-packs",
        "directory",
        {
          search: undefined,
          scope: "all",
          coreOnly: undefined,
          status: undefined,
          sort: "orderIndex",
          direction: "asc",
          page: 1,
          pageSize: 20,
        },
      ],
      {
        total: 1,
        page: 1,
        pageSize: 20,
        items: [
          {
            id: "g1",
            companyId: null,
            clonedFromPackId: null,
            code: "PACK-HYDRANT",
            name: "Fire Hydrant & Wet Riser System",
            description: "Hydrant piping & risers",
            isCore: false,
            isActive: true,
            version: 1,
            orderIndex: 3,
            tasks: [mkTask("H-01", "100.00", true)],
          },
        ],
        packs: [],
      },
    );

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
            createElement(ProjectSystemPacksPage),
          ),
        ),
      ),
    );
    expect(html).toContain("Project System Packs");
    expect(html).toContain("New System Pack");
    expect(html).toContain("Fire Hydrant &amp; Wet Riser System");
    expect(html).toContain("PACK-HYDRANT");
    expect(html).toContain("Global Default");
    expect(html).toContain("Company Custom");
  });
});
