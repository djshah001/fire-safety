export const FRIENDLY_ERROR_MESSAGES: Record<string, string> = {
  PROJECT_ON_HOLD:
    'This project is currently on hold. Resume the project before recording execution, quality, or handover updates.',
  PROJECT_NOT_WRITABLE:
    'This project cannot be modified in its current lifecycle status.',
  DLP_REOPEN_RESTRICTED:
    'This action is restricted to Defect Liability Period (DLP) reopened projects and DLP-tagged items.',
  MILESTONE_ALREADY_INVOICED:
    'This milestone has already been invoiced and can no longer be edited or rolled back.',
  DPR_MUST_BE_RETURNED_FIRST:
    'This Daily Progress Report must be returned by a reviewer before submitting a revised version.',
  HANDOVER_QUALITY_GATE_FAILED:
    'Operational completion is blocked by open failed inspections, rejected tests awaiting retest, missing required commissioning tests, or open Critical/Major snags.',
  HANDOVER_CLEARANCE_REQUIRED:
    'Fire Department Clearance Certificate must be uploaded and accepted before certifying completion.',
  HANDOVER_NOC_REQUIRED:
    'Fire Department NOC must be uploaded and accepted before certifying completion.',
  HANDOVER_COMPLETION_DOC_REQUIRED:
    'Client-signed Practical Completion Document must be uploaded and accepted before certifying completion.',
  HANDOVER_UNRESOLVED_SNAGS:
    'All Critical and Major punch/snag items must be verified closed before certifying completion.',
  INSUFFICIENT_RETURNABLE_SITE_STOCK:
    'Return quantity exceeds the remaining returnable site stock balance for this item.',
  DUAL_APPROVAL_REQUIRED:
    'Administrator dual-approval countersignature is required before completing this high-value action.',
  CLOSURE_EXCEPTION_FORBIDDEN:
    'Commercial closure with open operational or financial blockers requires management/admin exception approval.',
  EXPENSE_APPROVAL_TIER_EXCEEDED:
    'This expense amount exceeds your approval tier and must be approved by senior management.',
  DELAY_DATE_MISMATCH:
    'Reported delay duration or dates are inconsistent with the selected milestone or project timeline.',
  CASCADE_ANCHOR_MILESTONE_REQUIRED:
    'Select an anchor milestone before cascading delay days to downstream milestones and tasks.',
  STALE_VERSION:
    'Someone else updated this record while you had it open. Reload the latest version to review changes before saving again.',
  INVALID_SORT_FIELD: 'The selected sort column is not supported.',
  INVALID_DOCUMENT_FOLDER: 'The requested document folder filter is invalid.',
  TASK_PROGRESS_SYSTEM_DRIVEN:
    'This task updates automatically when warehouse PODs, site returns, Fire NOC, or handover documents are verified.',
  QUALITY_GATE_TEST_REQUIRED:
    'Upload and verify the required commissioning test report for this system pack before completing this task.',
  PAYMENT_MILESTONE_INVOICED:
    'This payment schedule stage already has an active invoice and cannot be edited or deleted.',
  USE_PAYMENT_SCHEDULE:
    'This project uses a decoupled Payment Schedule; generate invoices from the Finance tab instead of execution milestones.',
  PACK_HAS_ACTIVE_WORK:
    'Cannot remove a system pack after DPR progress or completed tasks have been recorded.',
  CORE_PACK_CANNOT_BE_REMOVED:
    'Core system packs (Mobilization and Closeout) are required on every project and cannot be removed.',
  GLOBAL_PACK_IMMUTABLE:
    'Global system pack templates are read-only. Clone the pack into your company to customize it.',
  PACK_CODE_ALREADY_EXISTS:
    'A system pack with this code already exists. Use a unique code or clone the existing global template.',
  DUPLICATE_TASK_CODE:
    'Task code must be unique within this pack and across active company system packs.',
  DUPLICATE_PACK_TASK_CODE:
    'Task code must be unique within this pack and across active company system packs.',
  TASK_DEPENDENCY_CYCLE:
    'Circular task dependency detected. Remove the cycle in "Depends On" before saving.',
  PACK_DEPENDENCY_CYCLE:
    'Circular task dependency detected. Remove the cycle in "Depends On" before saving.',
  INVALID_PACK_WEIGHT_SUM:
    'Active task weights must sum to exactly 100.00%. Use "Normalize to 100%" before saving.',
  PACK_TASK_WEIGHTS_NOT_100:
    'Active task weights must sum to exactly 100.00%. Use "Normalize to 100%" before saving.',
};

export function translateApiErrorCode(
  code?: string | null,
  serverMessage?: string | null,
  fallback = 'The request could not be completed.',
): string {
  if (code && code in FRIENDLY_ERROR_MESSAGES) {
    return FRIENDLY_ERROR_MESSAGES[code]!;
  }
  if (serverMessage && serverMessage.trim().length > 0) {
    return serverMessage;
  }
  return fallback;
}
