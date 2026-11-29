import { SEMANTIC_BADGE_CLASSES } from '@/features/projects/projectBadgeStyles';

export function formatInr(value: string | number | null | undefined): string {
  if (value == null || value === '') return '₹0.00';
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatFinanceStatus(value: string): string {
  return value.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
}

export const financeStatusTone: Record<string, string> = {
  draft: SEMANTIC_BADGE_CLASSES.neutral,
  pending_approval: SEMANTIC_BADGE_CLASSES.attention,
  recorded: SEMANTIC_BADGE_CLASSES.attention,
  issued: SEMANTIC_BADGE_CLASSES.progress,
  approved: SEMANTIC_BADGE_CLASSES.progress,
  partially_paid: SEMANTIC_BADGE_CLASSES.attention,
  paid: SEMANTIC_BADGE_CLASSES.success,
  verified: SEMANTIC_BADGE_CLASSES.success,
  matched: SEMANTIC_BADGE_CLASSES.success,
  variance_flagged: SEMANTIC_BADGE_CLASSES.danger,
  reversed: SEMANTIC_BADGE_CLASSES.danger,
  cancelled: SEMANTIC_BADGE_CLASSES.danger,
  cash: SEMANTIC_BADGE_CLASSES.attention,
  non_cash: SEMANTIC_BADGE_CLASSES.progress,
};
