import {
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileText,
  FolderOpen,
  Gauge,
  GitPullRequest,
  IndianRupee,
  Layers,
  ListTodo,
  Receipt,
  ShieldCheck,
  Truck,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export type ProjectTabValue =
  | 'overview'
  | 'building-progress'
  | 'materials'
  | 'tasks'
  | 'dpr'
  | 'delays'
  | 'variations'
  | 'expenses'
  | 'inspections'
  | 'tests'
  | 'snags'
  | 'handover'
  | 'documents'
  | 'finance';

export type ProjectNavGroupId =
  | 'overview'
  | 'materials'
  | 'execution'
  | 'quality'
  | 'documents_finance';

export type ProjectAccessKey =
  | 'overview'
  | 'documents'
  | 'execution'
  | 'materials'
  | 'quality'
  | 'handover'
  | 'finance';

export type ProjectNavItem = {
  value: ProjectTabValue;
  label: string;
  group: ProjectNavGroupId;
  accessKey: ProjectAccessKey;
  icon: LucideIcon;
  requiresFinance?: boolean;
};

export const PROJECT_NAV_GROUPS: ReadonlyArray<{
  id: ProjectNavGroupId;
  label: string;
}> = [
  { id: 'overview', label: 'Overview & Team' },
  { id: 'materials', label: 'Materials' },
  { id: 'execution', label: 'Execution' },
  { id: 'quality', label: 'Quality & Handover' },
  { id: 'documents_finance', label: 'Documents & Finance' },
];

export const PROJECT_NAV_ITEMS: ReadonlyArray<ProjectNavItem> = [
  { value: 'overview', label: 'Overview', group: 'overview', accessKey: 'overview', icon: FileCheck2 },
  { value: 'building-progress', label: 'Building Progress', group: 'overview', accessKey: 'overview', icon: Layers },
  { value: 'materials', label: 'Materials & Stock', group: 'materials', accessKey: 'materials', icon: Truck },
  { value: 'tasks', label: 'Milestones & Tasks', group: 'execution', accessKey: 'execution', icon: ListTodo },
  { value: 'dpr', label: 'DPR', group: 'execution', accessKey: 'execution', icon: FileText },
  { value: 'delays', label: 'Delays', group: 'execution', accessKey: 'execution', icon: Clock },
  { value: 'variations', label: 'Variations', group: 'execution', accessKey: 'execution', icon: GitPullRequest },
  { value: 'expenses', label: 'Expenses', group: 'execution', accessKey: 'execution', icon: Receipt },
  { value: 'inspections', label: 'Inspections', group: 'quality', accessKey: 'quality', icon: ClipboardCheck },
  { value: 'tests', label: 'Tests', group: 'quality', accessKey: 'quality', icon: Gauge },
  { value: 'snags', label: 'Punch List', group: 'quality', accessKey: 'quality', icon: Wrench },
  { value: 'handover', label: 'Handover & Closure', group: 'quality', accessKey: 'handover', icon: ShieldCheck },
  { value: 'documents', label: 'Documents', group: 'documents_finance', accessKey: 'documents', icon: FolderOpen },
  {
    value: 'finance',
    label: 'Finance',
    group: 'documents_finance',
    accessKey: 'finance',
    icon: IndianRupee,
    requiresFinance: true,
  },
];

const LEGACY_TAB_MAP: Record<string, ProjectTabValue> = {
  execution: 'tasks',
  quality: 'inspections',
  team: 'overview',
};

export function getAllowedProjectNavItems(params: {
  visibleTabs?: string[] | null;
  permissions: string[];
}): ProjectNavItem[] {
  const { visibleTabs, permissions } = params;
  const visibleSet = visibleTabs ? new Set(visibleTabs) : null;
  const canViewFinance =
    permissions.includes('system.access.all') ||
    permissions.some((p) => p.startsWith('finance.'));

  return PROJECT_NAV_ITEMS.filter((item) => {
    if (item.requiresFinance && !canViewFinance) return false;
    if (!visibleSet) return true;
    return visibleSet.has(item.value) || visibleSet.has(item.accessKey);
  });
}

export function resolveDefaultProjectTab(params: {
  permissions: string[];
  allowedTabs: ReadonlyArray<{ value: ProjectTabValue }>;
  accessScope?: {
    isMember?: boolean;
    isAdmin?: boolean;
    hasFinanceCrossAccess?: boolean;
    hasStoreCrossAccess?: boolean;
  } | null;
}): ProjectTabValue {
  const { permissions, allowedTabs, accessScope } = params;
  const allowedSet = new Set(allowedTabs.map((t) => t.value));
  const permSet = new Set(permissions);

  const isAdmin =
    Boolean(accessScope?.isAdmin) || permSet.has('system.access.all');
  const isManagerOrApprover =
    isAdmin ||
    permSet.has('project.start') ||
    permSet.has('project.status.manage') ||
    permSet.has('project.daily_report.review') ||
    permSet.has('project.quality.review');

  if (!isManagerOrApprover) {
    const canExec = permSet.has('project.execution.read');
    const canDpr = permSet.has('project.daily_report.create');
    const canQuality = permSet.has('project.quality.read');
    const hasFinance = permissions.some((p) => p.startsWith('finance.'));
    const hasInventory =
      permSet.has('inventory.dispatch.execute') ||
      permSet.has('inventory.warehouse.manage') ||
      permSet.has('inventory.receipt.post') ||
      permSet.has('inventory.reservation.manage');

    if ((canDpr || canExec) && !hasFinance && !hasInventory && allowedSet.has('dpr')) {
      return 'dpr';
    }
    if ((accessScope?.hasFinanceCrossAccess || (hasFinance && !canExec && !canQuality)) && allowedSet.has('finance')) {
      return 'finance';
    }
    if ((accessScope?.hasStoreCrossAccess || (hasInventory && !canExec && !canQuality)) && allowedSet.has('materials')) {
      return 'materials';
    }
  }

  return allowedSet.has('overview') ? 'overview' : (allowedTabs[0]?.value ?? 'overview');
}

export type ProjectLifecycleActionId =
  | 'resume'
  | 'put_on_hold'
  | 'release_stock'
  | 'reopen_dlp'
  | 'close_dlp'
  | 'cancel_and_settle'
  | 'cancel';

export type ProjectLifecycleAction = {
  id: ProjectLifecycleActionId;
  label: string;
  destructive?: boolean;
  separatorBefore?: boolean;
};

export function getAvailableLifecycleActions(params: {
  status: string;
  canManageStatus: boolean;
  canReopenDlp: boolean;
}): ProjectLifecycleAction[] {
  const { status, canManageStatus, canReopenDlp } = params;
  const actions: ProjectLifecycleAction[] = [];

  if (canManageStatus) {
    if (status === 'started') {
      actions.push({ id: 'put_on_hold', label: 'Put on Hold' });
    } else if (status === 'on_hold') {
      actions.push({ id: 'resume', label: 'Resume Project' });
      actions.push({ id: 'release_stock', label: 'Release Stock' });
    }
  }

  if (canReopenDlp) {
    if (status === 'completed' || status === 'commercial_closed') {
      actions.push({ id: 'reopen_dlp', label: 'Reopen DLP' });
    } else if (status === 'dlp_reopened') {
      actions.push({ id: 'close_dlp', label: 'Close DLP' });
    }
  }

  if (canManageStatus && (status === 'started' || status === 'on_hold')) {
    actions.push({
      id: 'cancel_and_settle',
      label: 'Cancel & Settle',
      destructive: true,
      separatorBefore: actions.length > 0,
    });
    actions.push({
      id: 'cancel',
      label: 'Cancel Project',
      destructive: true,
    });
  }

  return actions;
}

export function resolveActiveProjectTab(params: {
  rawTab: string | null;
  allowedTabs: ReadonlyArray<{ value: ProjectTabValue }>;
  defaultTab: ProjectTabValue;
}): ProjectTabValue {
  const { rawTab, allowedTabs, defaultTab } = params;
  const allowedSet = new Set(allowedTabs.map((t) => t.value));
  if (!rawTab) return defaultTab;
  const normalized = (LEGACY_TAB_MAP[rawTab] ?? rawTab) as ProjectTabValue;
  if (allowedSet.has(normalized)) return normalized;
  return defaultTab;
}
