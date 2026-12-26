import { z } from "zod";

export const checklistCategoryEnum = z.enum([
  "hydrant_piping",
  "fire_alarm",
  "sprinkler_system",
  "fire_pump",
  "extinguishers",
  "general",
]);

export const inspectionTypeEnum = z.enum([
  "hydrant_piping",
  "fire_alarm",
  "sprinkler_system",
  "fire_pump",
  "extinguishers",
  "general",
]);

export const inspectionStatusEnum = z.enum([
  "scheduled",
  "in_progress",
  "passed",
  "failed_with_punch_items",
  "rejected",
]);

export const testReportTypeEnum = z.enum([
  "hydrostatic_pressure",
  "flushing",
  "smoke_detector_response",
  "sounder_db_level",
  "insulation_resistance",
  "pump_flow_head",
  "other",
]);

export const testReportStatusEnum = z.enum(["draft", "verified", "rejected"]);

export const punchItemSeverityEnum = z.enum(["critical", "major", "minor"]);
export const punchItemStatusEnum = z.enum([
  "open",
  "assigned",
  "rectified",
  "verified_closed",
  "cancelled",
]);

export const handoverDocumentStatusEnum = z.enum([
  "pending",
  "uploaded",
  "pending_review",
  "accepted",
  "rejected",
  "waived",
]);

export const handoverStatusEnum = z.enum([
  "in_progress",
  "ready_for_inspection",
  "documents_submitted",
  "operationally_complete",
  "closed",
]);

// --- Checklist Templates ---

export const createChecklistTemplateSchema = z.object({
  code: z.string().trim().min(2).max(50),
  title: z.string().trim().min(3).max(200),
  category: checklistCategoryEnum,
  description: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        itemKey: z.string().trim().min(1),
        title: z.string().trim().min(1),
        description: z.string().trim().optional(),
        acceptanceCriteria: z.string().trim().min(1),
        isMandatory: z.boolean().default(true),
      }),
    )
    .min(1, "At least one checklist item is required"),
});

export const updateChecklistTemplateSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  category: checklistCategoryEnum.optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        itemKey: z.string().trim().min(1),
        title: z.string().trim().min(1),
        description: z.string().trim().optional(),
        acceptanceCriteria: z.string().trim().min(1),
        isMandatory: z.boolean().default(true),
      }),
    )
    .optional(),
  isActive: z.boolean().optional(),
});

// --- Quality Inspections ---

export const createInspectionSchema = z.object({
  projectId: z.string().uuid().optional(),
  templateId: z.string().uuid().optional().nullable(),
  projectStructureId: z.string().uuid().optional().nullable(),
  projectFloorId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(3).max(200),
  category: checklistCategoryEnum,
  inspectionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required"),
  witnessName: z.string().trim().max(100).optional().nullable(),
  inspectorUserId: z.string().uuid().optional(), // defaults to current user
  isDlpItem: z.boolean().optional().default(false),
});

export const executeInspectionSchema = z.object({
  results: z
    .array(
      z.object({
        itemKey: z.string().trim().min(1),
        title: z.string().trim().min(1),
        status: z.enum(["pass", "fail", "na"]),
        remarks: z.string().trim().optional().nullable(),
        photoFileId: z.string().uuid().optional().nullable(),
        photoUrl: z.string().trim().optional().nullable(),
      }),
    )
    .min(1, "Results are required"),
  summaryRemarks: z.string().trim().max(2000).optional().nullable(),
  witnessName: z.string().trim().max(100).optional().nullable(),
  status: z.enum([
    "in_progress",
    "passed",
    "failed_with_punch_items",
    "rejected",
  ]),
  expectedVersion: z.number().int().positive().optional(),
});

export const reviewInspectionSchema = z.object({
  status: z.enum(["passed", "failed_with_punch_items", "rejected"]),
  reviewerDecision: z.enum(["approved", "returned"]).optional(),
  summaryRemarks: z.string().trim().max(2000).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

// --- Test Reports ---

export const createTestReportSchema = z.object({
  projectId: z.string().uuid().optional(),
  inspectionId: z.string().uuid().optional().nullable(),
  testType: testReportTypeEnum,
  testDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required"),
  testLocation: z.string().trim().min(2).max(200),
  projectStructureId: z.string().uuid().optional().nullable(),
  projectFloorId: z.string().uuid().optional().nullable(),
  linkedTaskId: z.string().uuid().optional().nullable(),
  systemPackCode: z.string().trim().max(40).optional().nullable(),
  parameters: z.record(z.string(), z.unknown()).default({}),
  witnessedBy: z.string().trim().max(150).optional().nullable(),
  certificateFileId: z.string().uuid().optional().nullable(),
  certificateUrl: z.string().trim().max(500).optional().nullable(),
  remarks: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["draft", "verified", "rejected"]).default("draft"),
  isDlpItem: z.boolean().optional().default(false),
});

export const updateTestReportSchema = z.object({
  testLocation: z.string().trim().min(2).max(200).optional(),
  linkedTaskId: z.string().uuid().optional().nullable(),
  systemPackCode: z.string().trim().max(40).optional().nullable(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  witnessedBy: z.string().trim().max(150).optional().nullable(),
  certificateFileId: z.string().uuid().optional().nullable(),
  certificateUrl: z.string().trim().max(500).optional().nullable(),
  remarks: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["draft", "verified", "rejected"]).optional(),
  expectedVersion: z.number().int().positive().optional(),
});

// --- Punch Items ---

export const createPunchItemSchema = z.object({
  projectId: z.string().uuid().optional(),
  inspectionId: z.string().uuid().optional().nullable(),
  sourceInspectionId: z.string().uuid().optional().nullable(),
  sourceTestReportId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(5).max(1000),
  location: z.string().trim().min(2).max(200),
  projectStructureId: z.string().uuid().optional().nullable(),
  projectFloorId: z.string().uuid().optional().nullable(),
  severity: punchItemSeverityEnum.default("major"),
  assignedToUserId: z.string().uuid().optional().nullable(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required")
    .optional()
    .nullable(),
  photoFileId: z.string().uuid().optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
  isDlpItem: z.boolean().optional().default(false),
});

export const createPunchItemFromFailureSchema = z
  .object({
    sourceInspectionId: z.string().uuid().optional().nullable(),
    sourceTestReportId: z.string().uuid().optional().nullable(),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().min(5).max(1000),
    location: z.string().trim().min(2).max(200).optional(),
    severity: punchItemSeverityEnum.default("major"),
    assignedToUserId: z.string().uuid().optional().nullable(),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required")
      .optional()
      .nullable(),
    isDlpItem: z.boolean().optional().default(false),
  })
  .refine(
    (value) => Boolean(value.sourceInspectionId || value.sourceTestReportId),
    "Either sourceInspectionId or sourceTestReportId is required.",
  );

export const updatePunchItemSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().min(5).max(1000).optional(),
  location: z.string().trim().min(2).max(200).optional(),
  severity: punchItemSeverityEnum.optional(),
  assignedToUserId: z.string().uuid().optional().nullable(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required")
    .optional()
    .nullable(),
  photoFileId: z.string().uuid().optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const rectifyPunchItemSchema = z.object({
  rectificationNotes: z.string().trim().min(3).max(1000),
  rectificationPhotoFileId: z.string().uuid().optional().nullable(),
  rectificationPhotoUrl: z.string().trim().max(500).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const closePunchItemSchema = z.object({
  closureRemarks: z.string().trim().min(3).max(1000),
  status: z.enum(["verified_closed", "assigned"]), // re-assign if rectification failed
  retestInspectionId: z.string().uuid().optional().nullable(),
  retestTestReportId: z.string().uuid().optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const cancelPunchItemSchema = z.object({
  cancellationReason: z.string().trim().min(5).max(1000),
  expectedVersion: z.number().int().positive().optional(),
});

// --- Handover & Statutory Documents ---

export const updateClearanceCertificateSchema = z.object({
  clearanceCertificateNumber: z.string().trim().min(1).max(100),
  clearanceCertificateIssuer: z.string().trim().min(2).max(200),
  clearanceCertificateDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required"),
  clearanceCertificateFileId: z.string().uuid().optional().nullable(),
  clearanceCertificateFileUrl: z.string().trim().max(500).optional().nullable(),
  clearanceCertificateStatus: handoverDocumentStatusEnum,
  expectedVersion: z.number().int().positive().optional(),
}).refine(
  (v) => Boolean(v.clearanceCertificateFileId || v.clearanceCertificateFileUrl),
  "Provide clearanceCertificateFileId from private project uploads.",
);

export const updateNocCertificateSchema = z.object({
  nocNumber: z.string().trim().min(1).max(100),
  nocIssuer: z.string().trim().min(2).max(200),
  nocDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required"),
  nocExpiryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required")
    .optional()
    .nullable(),
  nocFileId: z.string().uuid().optional().nullable(),
  nocFileUrl: z.string().trim().max(500).optional().nullable(),
  nocStatus: handoverDocumentStatusEnum,
  expectedVersion: z.number().int().positive().optional(),
}).refine(
  (v) => Boolean(v.nocFileId || v.nocFileUrl),
  "Provide nocFileId from private project uploads.",
);

export const updateCompletionDocumentSchema = z.object({
  completionDocumentNumber: z.string().trim().min(1).max(100),
  completionSignatoryName: z.string().trim().min(2).max(200),
  completionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required"),
  completionDocumentFileId: z.string().uuid().optional().nullable(),
  completionDocumentFileUrl: z.string().trim().max(500).optional().nullable(),
  completionDocumentStatus: handoverDocumentStatusEnum,
  expectedVersion: z.number().int().positive().optional(),
}).refine(
  (v) => Boolean(v.completionDocumentFileId || v.completionDocumentFileUrl),
  "Provide completionDocumentFileId from private project uploads.",
);

export const handoverDocTypeEnum = z.enum(["clearance", "noc", "completion"]);

export const reviewHandoverDocumentSchema = z.object({
  decision: z.enum(["accepted", "rejected"]),
  reviewNotes: z.string().trim().max(1000).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const waiveHandoverDocumentSchema = z.object({
  waiverReason: z
    .string()
    .trim()
    .min(15, "Statutory document waiver reason must be at least 15 characters.")
    .max(2000),
  expectedVersion: z.number().int().positive().optional(),
});

export const updateRequiredTestsSchema = z.object({
  requiredTestTypes: z.array(testReportTypeEnum).min(1),
  expectedVersion: z.number().int().positive().optional(),
});

export const decideLdSchema = z.object({
  ldDecision: z.enum(["confirmed", "waived"]),
  ldAmount: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/)
    .optional(),
  ldNotes: z.string().trim().max(2000).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
});

export const certifyOperationalCompletionSchema = z.object({
  completionNotes: z.string().trim().max(2000).optional().nullable(),
  confirmLeftoverSiteStock: z.boolean().optional().default(false),
  expectedVersion: z.number().int().positive().optional(),
});

export const executeCommercialClosureSchema = z.object({
  commercialClosureNotes: z.string().trim().max(2000).optional().nullable(),
  closureExceptionReason: z
    .string()
    .trim()
    .min(10, "Closure exception reason must be at least 10 characters.")
    .max(2000)
    .optional()
    .nullable(),
  closureExceptionCategory: z.string().trim().max(80).optional().nullable(),
  closureExceptionItems: z
    .array(
      z.object({
        category: z.string().trim().min(2).max(80),
        referenceNumber: z.string().trim().max(100).optional().nullable(),
        justification: z.string().trim().min(5).max(500),
      }),
    )
    .optional(),
  expectedVersion: z.number().int().positive().optional(),
});
