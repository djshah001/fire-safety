import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../core/errors/appError.js";
import { requireEnabledModule } from "../../core/http/moduleGate.js";
import { getPdfTemplates } from "../../infrastructure/documents/templates/registry.js";
import {
  activeCompanyProfile,
  COMPANY_PROFILES,
  companyProfileSchema,
  getCompanyProfile,
  MODULE_DEPENDENCIES,
  moduleKeys,
  type CompanyProfile,
} from "./index.js";

describe("company profiles & module gate", () => {
  it("validates all registered company profiles, module keys, dependencies, and PDF template registry keys", () => {
    expect(COMPANY_PROFILES.fire_relief.defaults.defaultDocumentPrefix).toBe(
      "FS",
    );
    expect(COMPANY_PROFILES.fire_relief.themeKey).toBe("default");
    expect(
      COMPANY_PROFILES.kanha_fire_safety.defaults.defaultDocumentPrefix,
    ).toBe("KFS");
    expect(COMPANY_PROFILES.kanha_fire_safety.themeKey).toBe("crimson");
    expect(getCompanyProfile("fire_relief").key).toBe("fire_relief");
    expect(getCompanyProfile("kanha_fire_safety").key).toBe(
      "kanha_fire_safety",
    );
    expect(activeCompanyProfile.key).toBe("fire_relief");

    for (const profile of Object.values(COMPANY_PROFILES)) {
      expect(() => companyProfileSchema.parse(profile)).not.toThrow();

      const configuredModuleKeys = Object.keys(profile.enabledModules).sort();
      expect(configuredModuleKeys).toEqual([...moduleKeys].sort());

      for (const moduleKey of moduleKeys) {
        if (!profile.enabledModules[moduleKey]) continue;
        for (const dependency of MODULE_DEPENDENCIES[moduleKey]) {
          expect(profile.enabledModules[dependency]).toBe(true);
        }
      }

      const templates = getPdfTemplates(profile);
      for (const slot of Object.keys(
        profile.templates,
      ) as Array<keyof typeof profile.templates>) {
        expect(typeof templates[slot]).toBe("function");
      }

      expect(profile.workWeekDays).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
    }
  });

  it("supports custom per-profile workWeekDays while rejecting empty or duplicate weekdays", () => {
    const sixDayProfile: CompanyProfile = {
      ...COMPANY_PROFILES.kanha_fire_safety,
      workWeekDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    };
    expect(companyProfileSchema.parse(sixDayProfile).workWeekDays).toHaveLength(6);

    const emptyDays = companyProfileSchema.safeParse({
      ...COMPANY_PROFILES.fire_relief,
      workWeekDays: [],
    });
    expect(emptyDays.success).toBe(false);

    const duplicateDays = companyProfileSchema.safeParse({
      ...COMPANY_PROFILES.fire_relief,
      workWeekDays: ["Mon", "Mon", "Tue"],
    });
    expect(duplicateDays.success).toBe(false);
  });

  it("rejects enabling a module when any required dependency is disabled", () => {
    const brokenProfile: CompanyProfile = {
      ...COMPANY_PROFILES.kanha_fire_safety,
      enabledModules: {
        ...COMPANY_PROFILES.kanha_fire_safety.enabledModules,
        engineering: false,
        projects: true,
      },
    };
    const parsed = companyProfileSchema.safeParse(brokenProfile);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(
        parsed.error.issues.some(
          (issue) => issue.path.join(".") === "enabledModules.projects",
        ),
      ).toBe(true);
    }
  });

  it("allows enabled modules and rejects disabled modules via requireEnabledModule", () => {
    const partialProfile: CompanyProfile = {
      ...COMPANY_PROFILES.kanha_fire_safety,
      enabledModules: {
        ...COMPANY_PROFILES.kanha_fire_safety.enabledModules,
        amc: false,
      },
    };

    const allowedNext = vi.fn<(err?: unknown) => void>();
    requireEnabledModule("crm", partialProfile)(
      {} as Request,
      {} as Response,
      allowedNext as unknown as NextFunction,
    );
    expect(allowedNext).toHaveBeenCalledWith();

    const blockedNext = vi.fn<(err?: unknown) => void>();
    requireEnabledModule("amc", partialProfile)(
      {} as Request,
      {} as Response,
      blockedNext as unknown as NextFunction,
    );
    expect(blockedNext).toHaveBeenCalledTimes(1);
    const err = blockedNext.mock.calls[0]?.[0];
    expect(err).toBeInstanceOf(AppError);
    if (err instanceof AppError) {
      expect(err.code).toBe("MODULE_DISABLED");
      expect(err.statusCode).toBe(404);
    }
  });
});
