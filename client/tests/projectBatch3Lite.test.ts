import fs from "node:fs";
import path from "node:path";
import { AxiosError, type AxiosAdapter, type AxiosResponse } from "axios";
import { afterEach, describe, expect, it } from "vitest";
import {
  apiClient,
  getApiErrorMessage,
  isStaleVersionError,
  resetRuntimeCsrfForTests,
  setRuntimeCsrfCookieName,
} from "@/api/client";
import { projectDocumentsTreeQuery } from "@/api/platform";
import {
  projectsQuery,
  projectWorkspaceSummaryQuery,
  uploadProjectPrivateFile,
} from "@/api/projects";
import { UploadDropzone as DirectUploadDropzone } from "@/components/UploadDropzone";
import { UploadDropzone as SharedUploadDropzone } from "@/components/shared/UploadDropzone";
import {
  buildDprDraftStorageKey,
  clearDprDraft,
  loadDprDraft,
  saveDprDraft,
} from "@/features/projects/execution/dprDraftStorage";
import {
  SEMANTIC_BADGE_CLASSES,
  SEMANTIC_DOT_CLASSES,
} from "@/features/projects/projectBadgeStyles";
import {
  PROJECT_NAV_GROUPS,
  getAllowedProjectNavItems,
  getAvailableLifecycleActions,
  resolveActiveProjectTab,
  resolveDefaultProjectTab,
} from "@/features/projects/projectNavigation";
import { startProjectFormSchema } from "@/features/projects/startProjectSchema";
import { FRIENDLY_ERROR_MESSAGES, translateApiErrorCode } from "@/lib/errorMessages";
import {
  compressSitePhoto,
  createSequentialCompressionQueue,
} from "@/lib/imageCompression";

describe("Project Batch 3-Lite UX, Navigation, Error Messages & Photo Compression", () => {
  const originalAdapter = apiClient.defaults.adapter;
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  const originalOffscreenCanvas = globalThis.OffscreenCanvas;
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    globalThis.createImageBitmap = originalCreateImageBitmap;
    globalThis.OffscreenCanvas = originalOffscreenCanvas;
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
    resetRuntimeCsrfForTests();
  });

  it("enforces role-based default tabs, visibility matrix, legacy deep links, and invalid/forbidden fallback", () => {
    const pmAllowed = getAllowedProjectNavItems({
      visibleTabs: ["overview", "execution", "materials", "quality", "handover", "documents", "finance"],
      permissions: ["project.read", "project.start", "project.daily_report.review", "finance.invoice.read"],
    });
    expect(pmAllowed.some((t) => t.value === "dpr")).toBe(true);
    expect(pmAllowed.some((t) => t.value === "finance")).toBe(true);
    expect(
      resolveDefaultProjectTab({
        permissions: ["project.read", "project.start", "project.daily_report.review"],
        allowedTabs: pmAllowed,
      }),
    ).toBe("overview");

    // Site engineer lands on DPR by default
    const engAllowed = getAllowedProjectNavItems({
      visibleTabs: ["overview", "execution", "materials", "quality", "handover", "documents"],
      permissions: ["project.read", "project.execution.read", "project.daily_report.create", "project.quality.read"],
    });
    expect(engAllowed.some((t) => t.value === "finance")).toBe(false);
    const engDefault = resolveDefaultProjectTab({
      permissions: ["project.read", "project.execution.read", "project.daily_report.create", "project.quality.read"],
      allowedTabs: engAllowed,
    });
    expect(engDefault).toBe("dpr");

    // Accountant (finance cross-access) lands on finance by default; forbidden tab falls back to default
    const acctAllowed = getAllowedProjectNavItems({
      visibleTabs: ["overview", "finance"],
      permissions: ["project.read", "finance.invoice.read"],
    });
    const acctDefault = resolveDefaultProjectTab({
      permissions: ["project.read", "finance.invoice.read"],
      allowedTabs: acctAllowed,
      accessScope: { hasFinanceCrossAccess: true },
    });
    expect(acctDefault).toBe("finance");
    expect(
      resolveActiveProjectTab({
        rawTab: "dpr",
        allowedTabs: acctAllowed,
        defaultTab: acctDefault,
      }),
    ).toBe("finance");

    // Storekeeper (store cross-access) lands on materials by default
    const storeAllowed = getAllowedProjectNavItems({
      visibleTabs: ["overview", "materials"],
      permissions: ["project.read", "inventory.dispatch.execute"],
    });
    expect(
      resolveDefaultProjectTab({
        permissions: ["project.read", "inventory.dispatch.execute"],
        allowedTabs: storeAllowed,
        accessScope: { hasStoreCrossAccess: true },
      }),
    ).toBe("materials");

    // Legacy deep links + unknown tab fallback
    expect(
      resolveActiveProjectTab({
        rawTab: "execution",
        allowedTabs: pmAllowed,
        defaultTab: "overview",
      }),
    ).toBe("tasks");
    expect(
      resolveActiveProjectTab({
        rawTab: "quality",
        allowedTabs: pmAllowed,
        defaultTab: "overview",
      }),
    ).toBe("inspections");
    expect(
      resolveActiveProjectTab({
        rawTab: "team",
        allowedTabs: pmAllowed,
        defaultTab: "overview",
      }),
    ).toBe("overview");
    expect(
      resolveActiveProjectTab({
        rawTab: "nonexistent_tab",
        allowedTabs: engAllowed,
        defaultTab: engDefault,
      }),
    ).toBe("dpr");

    expect(PROJECT_NAV_GROUPS.map((g) => g.label)).toEqual([
      "Overview & Team",
      "Materials",
      "Execution",
      "Quality & Handover",
      "Documents & Finance",
    ]);
  });

  it("re-exports UploadDropzone cleanly and enforces restrained anti-slop badge tokens", () => {
    expect(SharedUploadDropzone).toBe(DirectUploadDropzone);
    expect(SEMANTIC_BADGE_CLASSES.neutral).toContain("rounded-md");
    expect(SEMANTIC_BADGE_CLASSES.success).not.toContain("bg-emerald-500/15");
    expect(SEMANTIC_BADGE_CLASSES.attention).toContain("bg-amber-500/10");
    expect(SEMANTIC_BADGE_CLASSES.danger).toContain("bg-destructive/10");
    expect(SEMANTIC_DOT_CLASSES.success).toContain("bg-emerald-500");
    expect(SEMANTIC_DOT_CLASSES.danger).toContain("bg-destructive");
  });

  it("translates domain API error codes cleanly and detects 409 STALE_VERSION conflicts", () => {
    for (const code of [
      "PROJECT_ON_HOLD",
      "PROJECT_NOT_WRITABLE",
      "DLP_REOPEN_RESTRICTED",
      "MILESTONE_ALREADY_INVOICED",
      "DPR_MUST_BE_RETURNED_FIRST",
      "HANDOVER_QUALITY_GATE_FAILED",
      "INSUFFICIENT_RETURNABLE_SITE_STOCK",
      "DUAL_APPROVAL_REQUIRED",
      "CLOSURE_EXCEPTION_FORBIDDEN",
      "EXPENSE_APPROVAL_TIER_EXCEEDED",
      "DELAY_DATE_MISMATCH",
      "CASCADE_ANCHOR_MILESTONE_REQUIRED",
      "STALE_VERSION",
    ]) {
      expect(FRIENDLY_ERROR_MESSAGES[code]).toBeTruthy();
      expect(translateApiErrorCode(code, "raw")).toBe(FRIENDLY_ERROR_MESSAGES[code]);
    }

    const axiosConflict = new AxiosError(
      "Conflict",
      "ERR_BAD_REQUEST",
      undefined,
      undefined,
      {
        status: 409,
        statusText: "Conflict",
        headers: {},
        config: {} as never,
        data: { error: { code: "STALE_VERSION", message: "Modified concurrently" } },
      },
    );
    expect(isStaleVersionError(axiosConflict)).toBe(true);
    expect(getApiErrorMessage(axiosConflict)).toBe(FRIENDLY_ERROR_MESSAGES.STALE_VERSION);
  });

  it("validates StartProject Sheet Zod schema rules including BOQ/manual gate and backdate override", () => {
    const missingManual = startProjectFormSchema.safeParse({
      title: "Hydrant Main Block",
      designRevisionId: "rev-1",
      boqRevisionId: "none",
      manualFulfillmentPlan: false,
      projectManagerUserId: "pm-1",
      memberUserIds: [],
      startDate: "2026-12-01",
      targetCompletionDate: "2027-02-01",
      startReason: "Approved quotation accepted",
    });
    expect(missingManual.success).toBe(false);

    const badDateOrder = startProjectFormSchema.safeParse({
      title: "Hydrant Main Block",
      designRevisionId: "rev-1",
      boqRevisionId: "none",
      manualFulfillmentPlan: true,
      projectManagerUserId: "pm-1",
      memberUserIds: ["eng-1"],
      startDate: "2026-12-10",
      targetCompletionDate: "2026-12-01",
      startReason: "Approved quotation accepted",
    });
    expect(badDateOrder.success).toBe(false);

    const valid = startProjectFormSchema.safeParse({
      title: "Hydrant Main Block",
      designRevisionId: "rev-1",
      boqRevisionId: "boq-1",
      manualFulfillmentPlan: false,
      projectManagerUserId: "pm-1",
      memberUserIds: ["eng-1"],
      startDate: "2026-11-01",
      targetCompletionDate: "2027-02-01",
      allowBackdateOverride: true,
      backdateOverrideReason: "Director signed backdate memo",
      startReason: "Approved quotation accepted",
    });
    expect(valid.success).toBe(true);
  });

  it("skips <1 MiB site photos, falls back gracefully if decode fails, resizes/compresses >=1 MiB images sequentially, and persists DPR localStorage drafts", async () => {
    const smallFile = new File([new Uint8Array(512 * 1024)], "small.jpg", { type: "image/jpeg" });
    const smallRes = await compressSitePhoto(smallFile);
    expect(smallRes.compressed).toBe(false);
    expect(smallRes.reason).toBe("below_threshold");
    expect(smallRes.file).toBe(smallFile);

    const largeBytes = new Uint8Array(1300 * 1024);
    const largeHeic = new File([largeBytes], "site.heic", { type: "image/heic" });
    globalThis.createImageBitmap = (async () => {
      throw new Error("Decode unsupported");
    }) as unknown as typeof createImageBitmap;
    const fallbackRes = await compressSitePhoto(largeHeic);
    expect(fallbackRes.compressed).toBe(false);
    expect(fallbackRes.reason).toBe("decode_fallback");
    expect(fallbackRes.file).toBe(largeHeic);

    let bitmapOrientation: string | undefined;
    let closedCount = 0;
    globalThis.createImageBitmap = (async (_src: unknown, opts?: { imageOrientation?: string }) => {
      bitmapOrientation = opts?.imageOrientation;
      return {
        width: 3840,
        height: 2160,
        close: () => {
          closedCount += 1;
        },
      };
    }) as unknown as typeof createImageBitmap;

    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return { drawImage: () => {} };
      }
      async convertToBlob() {
        return new Blob([new Uint8Array(250 * 1024)], { type: "image/jpeg" });
      }
    }
    globalThis.OffscreenCanvas = MockOffscreenCanvas as unknown as typeof OffscreenCanvas;

    const largeJpeg = new File([largeBytes], "pump-room.png", { type: "image/png" });
    const compressedRes = await compressSitePhoto(largeJpeg);
    expect(bitmapOrientation).toBe("from-image");
    expect(closedCount).toBe(1);
    expect(compressedRes.compressed).toBe(true);
    expect(compressedRes.file.name).toBe("pump-room.jpg");
    expect(compressedRes.outputBytes).toBe(250 * 1024);

    // Sequential queue guarantee
    const enqueue = createSequentialCompressionQueue();
    const events: string[] = [];
    await Promise.all([
      enqueue(async () => {
        events.push("start-1");
        await Promise.resolve();
        events.push("end-1");
      }),
      enqueue(async () => {
        events.push("start-2");
        events.push("end-2");
      }),
    ]);
    expect(events).toEqual(["start-1", "end-1", "start-2", "end-2"]);

    // DPR draft persistence in localStorage
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    const key = buildDprDraftStorageKey("u-1", "p-1", "2026-12-18");
    expect(key).toBe("dpr-draft:u-1:p-1:2026-12-18");
    saveDprDraft(key, {
      workAreaOrShift: "North Wing",
      weatherCondition: "sunny",
      workSummary: "Installed 150mm riser pipe",
      obstacles: "",
      correctiveActions: "",
      manpowerCount: "6",
      skilLabor: "4",
      unskilledLabor: "2",
      equipmentList: "Welding m/c",
      selectedTaskId: "none",
      taskWorkDone: "",
      taskProgressPct: "50",
      consumedQtys: {},
      uploadedPhotos: [{ fileId: "f-1", url: "/api/v1/projects/p-1/files/f-1", caption: "riser.jpg" }],
    });
    const restored = loadDprDraft(key);
    expect(restored?.workSummary).toBe("Installed 150mm riser pipe");
    expect(restored?.uploadedPhotos).toHaveLength(1);
    clearDprDraft(key);
    expect(loadDprDraft(key)).toBeNull();
  });

  it("wires workspace-summary, paginated documents-tree, createdAt sort, and X-Idempotency-Key upload headers", async () => {
    setRuntimeCsrfCookieName("fs_csrf");
    const calls: Array<{ url?: string; params?: unknown; headers?: Record<string, unknown> }> = [];
    apiClient.defaults.adapter = (async (config) => {
      if (config.url === "/platform/bootstrap") {
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config,
          data: { data: { csrfCookieName: "fs_csrf" }, requestId: "r-0" },
        } as AxiosResponse;
      }
      calls.push({
        url: config.url,
        params: config.params,
        headers: config.headers as Record<string, unknown>,
      });
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: { data: { file: { id: "pf-1" }, items: [], total: 0 }, requestId: "r-1" },
      } as AxiosResponse;
    }) satisfies AxiosAdapter;

    const ac = new AbortController();
    await projectsQuery({ page: 1, pageSize: 20, sort: "createdAt", direction: "desc" }).queryFn!({
      signal: ac.signal,
      queryKey: ["projects"],
      meta: undefined,
    } as never);
    await projectWorkspaceSummaryQuery("prj-1").queryFn!({
      signal: ac.signal,
      queryKey: ["summary"],
      meta: undefined,
    } as never);
    await projectDocumentsTreeQuery("prj-1", true, { folder: "handover", page: 2, pageSize: 50 }).queryFn!({
      signal: ac.signal,
      queryKey: ["tree"],
      meta: undefined,
    } as never);
    await uploadProjectPrivateFile("prj-1", "general", new File(["x"], "a.jpg", { type: "image/jpeg" }), {
      idempotencyKey: "photo-idem-123",
    });

    expect(calls[0]).toMatchObject({ url: "/projects", params: { sort: "createdAt" } });
    expect(calls[1]).toMatchObject({ url: "/projects/prj-1/workspace-summary" });
    expect(calls[2]).toMatchObject({
      url: "/projects/prj-1/documents-tree",
      params: { folder: "handover", page: 2, pageSize: 50 },
    });
    expect(calls[3]?.url).toBe("/projects/prj-1/files");
    expect((calls[3]?.headers as { get?: (k: string) => string })?.get?.("X-Idempotency-Key") ?? (calls[3]?.headers as Record<string, unknown>)?.["X-Idempotency-Key"]).toBe("photo-idem-123");
  });

  it("groups ProjectPage lifecycle actions cleanly and prevents multi-field Dialog/anti-slop regressions", () => {
    expect(
      getAvailableLifecycleActions({
        status: "started",
        canManageStatus: true,
        canReopenDlp: false,
      }).map((a) => a.id),
    ).toEqual(["put_on_hold", "cancel_and_settle", "cancel"]);

    expect(
      getAvailableLifecycleActions({
        status: "on_hold",
        canManageStatus: true,
        canReopenDlp: false,
      }).map((a) => a.id),
    ).toEqual(["resume", "release_stock", "cancel_and_settle", "cancel"]);

    expect(
      getAvailableLifecycleActions({
        status: "completed",
        canManageStatus: true,
        canReopenDlp: true,
      }).map((a) => a.id),
    ).toEqual(["reopen_dlp"]);

    expect(
      getAvailableLifecycleActions({
        status: "dlp_reopened",
        canManageStatus: false,
        canReopenDlp: true,
      }).map((a) => a.id),
    ).toEqual(["close_dlp"]);

    expect(
      getAvailableLifecycleActions({
        status: "started",
        canManageStatus: false,
        canReopenDlp: false,
      }),
    ).toEqual([]);

    const projectPageSource = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/features/projects/ProjectPage.tsx"),
      "utf8",
    );
    const financeTabSource = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/features/finance/ProjectFinanceTab.tsx"),
      "utf8",
    );
    const packsPageSource = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/features/admin/ProjectSystemPacksPage.tsx"),
      "utf8",
    );

    expect(projectPageSource).toContain('aria-label="Project lifecycle actions"');
    expect(projectPageSource).toContain("getAvailableLifecycleActions");
    expect(financeTabSource).not.toContain("<DialogContent");
    expect(financeTabSource).toContain("Record Project Receipt");

    for (const source of [projectPageSource, financeTabSource, packsPageSource]) {
      expect(source).not.toMatch(/text-\[10px\]|text-\[11px\]|border-dashed|backdrop-blur|shadow-2xl|rounded-2xl|animate-pulse|animate-ping|animate-bounce/);
    }
  });
});
