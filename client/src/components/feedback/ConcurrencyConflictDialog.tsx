import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface ConcurrencyConflictDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  isReloading?: boolean;
  onReload: () => void | Promise<void>;
}

export function ConcurrencyConflictDialog({
  open,
  onOpenChange,
  title = 'Record Updated Elsewhere',
  description = 'This record was modified by another user after you opened it. Reload the latest version before retrying your changes so no edits are lost.',
  isReloading = false,
  onReload,
}: ConcurrencyConflictDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
            <AlertTriangle className="size-4 shrink-0" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isReloading}
          >
            Keep Inspecting
          </Button>
          <Button
            type="button"
            onClick={() => void onReload()}
            disabled={isReloading}
          >
            <RefreshCw className={`mr-1.5 size-3.5 ${isReloading ? 'animate-spin' : ''}`} />
            {isReloading ? 'Reloading…' : 'Reload Latest'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
