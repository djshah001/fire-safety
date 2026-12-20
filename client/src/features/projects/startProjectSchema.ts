import { z } from "zod";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERCENT_RE = /^\d+(\.\d{1,2})?$/;

export const startProjectFormSchema = z
  .object({
    title: z.string().trim().min(3, "Title must be at least 3 characters.").max(200),
    designRevisionId: z.string().min(1, "Select an approved design revision."),
    boqRevisionId: z.string().default("none"),
    manualFulfillmentPlan: z.boolean().default(false),
    projectManagerUserId: z.string().min(1, "Select a project manager."),
    memberUserIds: z.array(z.string()).max(25, "Maximum 25 members allowed.").default([]),
    startDate: z.string().regex(ISO_DATE_RE, "Enter a valid start date."),
    targetCompletionDate: z.string().regex(ISO_DATE_RE, "Enter a valid target completion date."),
    contractualCompletionDate: z.string().optional().default(""),
    ldEnabled: z.boolean().default(false),
    ldRatePercentPerWeek: z.string().regex(PERCENT_RE, "Use valid percentage (e.g. 0.50).").default("0.50"),
    ldCapPercent: z.string().regex(PERCENT_RE, "Use valid percentage (e.g. 5.00).").default("5.00"),
    retentionPercent: z.string().regex(PERCENT_RE, "Use valid percentage (e.g. 0.00).").default("0.00"),
    startReason: z.string().trim().min(5, "Start reason must be at least 5 characters.").max(1_000),
    allowBackdateOverride: z.boolean().default(false),
    backdateOverrideReason: z.string().optional().default(""),
    billingMode: z.enum(["payment_schedule", "legacy_milestone"]).default("payment_schedule"),
  })
  .superRefine((val, ctx) => {
    if (val.targetCompletionDate && val.startDate && val.targetCompletionDate < val.startDate) {
      ctx.addIssue({
        code: "custom",
        path: ["targetCompletionDate"],
        message: "Target completion cannot be before start date.",
      });
    }
    if (
      val.contractualCompletionDate &&
      val.contractualCompletionDate.trim().length > 0 &&
      !ISO_DATE_RE.test(val.contractualCompletionDate.trim())
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["contractualCompletionDate"],
        message: "Contractual date must be YYYY-MM-DD.",
      });
    }
    if (val.boqRevisionId === "none" && !val.manualFulfillmentPlan) {
      ctx.addIssue({
        code: "custom",
        path: ["manualFulfillmentPlan"],
        message: "Link an approved BOQ or confirm manual procurement planning.",
      });
    }
    if (val.allowBackdateOverride && (val.backdateOverrideReason?.trim().length ?? 0) < 5) {
      ctx.addIssue({
        code: "custom",
        path: ["backdateOverrideReason"],
        message: "Provide at least 5 characters for backdate authorization.",
      });
    }
  });

export type StartProjectFormValues = z.infer<typeof startProjectFormSchema>;
