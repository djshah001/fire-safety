export type SemanticTone =
  | 'success'
  | 'progress'
  | 'attention'
  | 'danger'
  | 'neutral';

export const SEMANTIC_BADGE_CLASSES: Record<SemanticTone, string> = {
  success:
    'border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shadow-none',
  progress:
    'border-blue-500/20 bg-blue-500/10 text-blue-600 dark:text-blue-400 shadow-none',
  attention:
    'border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400 shadow-none',
  danger:
    'border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400 shadow-none',
  neutral:
    'border-zinc-500/20 bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 shadow-none',
};
