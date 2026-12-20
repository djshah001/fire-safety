export type SemanticTone =
  | 'success'
  | 'progress'
  | 'attention'
  | 'danger'
  | 'neutral';

export const SEMANTIC_BADGE_CLASSES: Record<SemanticTone, string> = {
  success:
    'rounded-md border-border bg-transparent text-foreground font-normal shadow-none',
  progress:
    'rounded-md border-border bg-transparent text-foreground font-normal shadow-none',
  attention:
    'rounded-md border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 shadow-none',
  danger:
    'rounded-md border-destructive/30 bg-destructive/10 text-destructive shadow-none',
  neutral:
    'rounded-md border-border bg-transparent text-muted-foreground font-normal shadow-none',
};

export const SEMANTIC_DOT_CLASSES: Record<SemanticTone, string> = {
  success: 'bg-emerald-500',
  progress: 'bg-blue-500',
  attention: 'bg-amber-500',
  danger: 'bg-destructive',
  neutral: 'bg-muted-foreground/60',
};
