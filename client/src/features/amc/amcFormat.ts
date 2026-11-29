export const amcStatusTone: Record<string, string> = {
  draft: 'border-slate-300/70 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
  active: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  expired: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  renewed: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  cancelled: 'border-zinc-400/50 bg-zinc-200/70 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  scheduled: 'border-slate-300/70 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
  in_progress: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  completed: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  verified: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  missed: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  open: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  assigned: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  resolved: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  closed: 'border-emerald-600/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  pending: 'border-slate-300/70 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
  ready_for_invoicing: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  invoiced: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  not_billable: 'border-slate-300/70 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400',
};

export const amcPriorityTone: Record<string, string> = {
  low: 'border-slate-300/70 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
  medium: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  high: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  critical: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
};

export function formatAmcLabel(value: string) {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatAmcInr(value: string | number) {
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function daysUntilDate(isoDate: string): number {
  const target = new Date(`${isoDate}T00:00:00Z`).getTime();
  const today = new Date();
  const todayUtc = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );
  return Math.ceil((target - todayUtc) / 86_400_000);
}
