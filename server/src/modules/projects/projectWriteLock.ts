import { AppError } from '../../core/errors/appError.js';

export type ProjectLifecycleStatus =
  | 'started'
  | 'on_hold'
  | 'completed'
  | 'dlp_reopened'
  | 'commercial_closed'
  | 'cancelled';

export type ProjectWriteAction =
  | 'general_edit'
  | 'member_manage'
  | 'dpr_submit'
  | 'dpr_review'
  | 'dpr_return_approved'
  | 'delay_report'
  | 'delay_review'
  | 'expense_submit'
  | 'expense_review'
  | 'variation_submit'
  | 'variation_approve'
  | 'variation_revoke'
  | 'milestone_create'
  | 'milestone_update'
  | 'milestone_complete'
  | 'milestone_reorder'
  | 'payment_schedule_manage'
  | 'task_create'
  | 'task_update'
  | 'mir_create'
  | 'mir_warranty_create'
  | 'dc_dispatch'
  | 'dc_warranty_dispatch'
  | 'dc_pod_verify'
  | 'dc_discrepancy_resolve'
  | 'site_return_create'
  | 'site_return_accept'
  | 'site_return_reject'
  | 'quality_non_dlp_mutation'
  | 'quality_dlp_mutation'
  | 'handover_mutation'
  | 'commercial_closure'
  | 'invoice_preapproved_milestone'
  | 'invoice_create'
  | 'receipt_record'
  | 'procurement_project_create'
  | 'stock_adjustment_project';

const ON_HOLD_ALLOWED_ACTIONS = new Set<ProjectWriteAction>([
  'dpr_review',
  'delay_review',
  'expense_review',
  'invoice_preapproved_milestone',
  'invoice_create',
  'receipt_record',
  'dc_pod_verify',
  'dc_discrepancy_resolve',
  'site_return_create',
  'site_return_accept',
  'site_return_reject',
]);

const COMPLETED_ALLOWED_ACTIONS = new Set<ProjectWriteAction>([
  'site_return_create',
  'site_return_accept',
  'site_return_reject',
  'dc_pod_verify',
  'dc_discrepancy_resolve',
  'invoice_preapproved_milestone',
  'invoice_create',
  'receipt_record',
  'commercial_closure',
]);

/**
 * Enforces the shared cross-module project lifecycle write-lock contract across
 * projects, execution, quality, inventory, procurement, and finance.
 */
export function assertProjectWritable(
  status: string,
  action: ProjectWriteAction,
  context?: { isWarrantyCost?: boolean; isDlpItem?: boolean },
): void {
  switch (status) {
    case 'started':
      return;

    case 'on_hold':
      if (ON_HOLD_ALLOWED_ACTIONS.has(action)) {
        return;
      }
      throw new AppError(
        'PROJECT_ON_HOLD',
        `Project is currently on hold; action "${action}" is blocked until the project is resumed.`,
        409,
        { status, action },
      );

    case 'completed':
      if (COMPLETED_ALLOWED_ACTIONS.has(action)) {
        return;
      }
      throw new AppError(
        'PROJECT_NOT_WRITABLE',
        `Project is operationally completed; action "${action}" is locked (only site returns, pending POD verification, finance settlements, or commercial closure are permitted).`,
        409,
        { status, action },
      );

    case 'dlp_reopened': {
      if (
        action === 'dc_pod_verify' ||
        action === 'dc_discrepancy_resolve' ||
        action === 'site_return_create' ||
        action === 'site_return_accept' ||
        action === 'site_return_reject'
      ) {
        return;
      }
      if (action === 'quality_dlp_mutation' && context?.isDlpItem) {
        return;
      }
      if (
        (action === 'mir_warranty_create' ||
          action === 'mir_create' ||
          action === 'dc_warranty_dispatch' ||
          action === 'dc_dispatch') &&
        context?.isWarrantyCost
      ) {
        return;
      }
      throw new AppError(
        'DLP_REOPEN_RESTRICTED',
        `Project is reopened under Defect Liability Period (DLP); action "${action}" is restricted to DLP quality punch/inspections/retests, warranty material dispatches, POD verification, and site returns.`,
        409,
        { status, action },
      );
    }

    case 'commercial_closed':
    case 'cancelled':
      throw new AppError(
        'PROJECT_NOT_WRITABLE',
        `Project is in "${status}" state and is strictly read-only.`,
        409,
        { status, action },
      );

    default:
      throw new AppError(
        'PROJECT_NOT_WRITABLE',
        `Project status "${status}" does not permit mutation "${action}".`,
        409,
        { status, action },
      );
  }
}
