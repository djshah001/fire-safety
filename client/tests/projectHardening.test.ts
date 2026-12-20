import { type AxiosAdapter, type AxiosResponse } from "axios";
import { afterEach, describe, expect, it } from "vitest";
import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from "@/api/client";
import {
  reorderProjectMilestones,
  reviewCompleteMilestone,
  revokeProjectVariation,
} from "@/api/execution";
import { createInvoiceFromMilestone } from "@/api/finance";
import { projectSiteBalancesQuery, rejectSiteReturn } from "@/api/inventory";
import {
  closeProjectDlp,
  reopenProjectDlp,
  startProject,
  updateProjectStatus,
} from "@/api/projects";

describe("Project Hardening (0058) client API layer", () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it("sends manualFulfillmentPlan, status transitions, DLP transitions, milestone reorder/review, variation revoke, and site return reject payloads", async () => {
    setRuntimeCsrfCookieName("fs_csrf");
    const calls: Array<{ method?: string; url?: string; body?: unknown }> = [];

    apiClient.defaults.adapter = (async (config) => {
      if (config.url === "/platform/bootstrap") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { data: { csrfCookieName: "fs_csrf" }, requestId: "req-csrf" },
        } as AxiosResponse;
      }
      const parsedBody =
        typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      calls.push({ method: config.method?.toUpperCase(), url: config.url, body: parsedBody });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          data: {
            project: { id: "prj-1", status: "started" },
            milestones: [],
            milestone: { id: "ms-1", status: "completed" },
            variation: { id: "var-1", status: "rejected" },
            siteReturn: { id: "ret-1", status: "rejected" },
            balances: [],
            invoice: { id: "inv-1", invoiceNumber: "INV-001" },
          },
          requestId: "req-ok",
        },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    await startProject("job-1", {
      title: "Hydrant Phase 2",
      designRevisionId: "des-1",
      manualFulfillmentPlan: true,
      projectManagerUserId: "usr-1",
      memberUserIds: ["usr-2"],
      startDate: "2026-10-01",
      targetCompletionDate: "2026-12-31",
      startReason: "Authorized by management backdate override",
      allowBackdateOverride: true,
      backdateOverrideReason: "Retroactive site mobilization approved",
      idempotencyKey: "start-key-1",
    });

    await updateProjectStatus("prj-1", {
      status: "on_hold",
      reason: "Customer awaiting statutory approval",
      expectedVersion: 1,
    });
    await reopenProjectDlp("prj-1", {
      reason: "Sprinkler valve gasket leak during DLP",
      expectedVersion: 2,
    });
    await closeProjectDlp("prj-1", {
      notes: "Warranty work inspected and signed off",
      expectedVersion: 3,
    });
    await reorderProjectMilestones("prj-1", ["ms-2", "ms-1"]);
    await reviewCompleteMilestone("prj-1", "ms-1", { expectedVersion: 2 });
    await revokeProjectVariation("prj-1", "var-1", { reason: "Client cancelled scope change" });
    await rejectSiteReturn("ret-1", "Damaged valves not accepted in Main Store");
    await createInvoiceFromMilestone("ms-1", { idempotencyKey: "ms-inv-1" });

    const balancesQuery = projectSiteBalancesQuery("prj-1");
    await balancesQuery.queryFn({ signal: new AbortController().signal, queryKey: balancesQuery.queryKey, meta: undefined });

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST /projects/from-design/job-1",
      "POST /projects/prj-1/status",
      "POST /projects/prj-1/reopen-dlp",
      "POST /projects/prj-1/close-dlp",
      "PUT /execution/projects/prj-1/milestones/reorder",
      "POST /execution/projects/prj-1/milestones/ms-1/review-complete",
      "POST /execution/projects/prj-1/variations/var-1/revoke",
      "POST /inventory/site-returns/ret-1/reject",
      "POST /finance/invoices/from-milestone/ms-1",
      "GET /inventory/projects/prj-1/site-balances",
    ]);

    expect(calls[0]?.body).toMatchObject({
      manualFulfillmentPlan: true,
      allowBackdateOverride: true,
      idempotencyKey: "start-key-1",
    });
    expect(calls[8]?.body).toMatchObject({ idempotencyKey: "ms-inv-1" });
  });
});
