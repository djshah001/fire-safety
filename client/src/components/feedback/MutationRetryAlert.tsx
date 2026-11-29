import { AlertTriangle, RotateCcw } from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function MutationRetryAlert({
  error,
  isPending,
  onRetry,
  fallbackMessage = "Submission failed. Your draft entries are preserved.",
}: {
  error: unknown;
  isPending?: boolean;
  onRetry: () => void;
  fallbackMessage?: string;
}) {
  if (!error) return null;
  return (
    <Alert variant="destructive" className="my-2">
      <AlertTriangle className="size-4" />
      <AlertTitle className="text-xs font-semibold">Submission failed — draft preserved</AlertTitle>
      <AlertDescription className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>{getApiErrorMessage(error, fallbackMessage)}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isPending}
          onClick={onRetry}
          className="h-7 text-xs"
        >
          <RotateCcw className="mr-1 size-3" />
          Retry Submit
        </Button>
      </AlertDescription>
    </Alert>
  );
}
