import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  createAmcFromProject,
  type AmcBillingFrequency,
  type AmcContractType,
  type AmcVisitFrequency,
} from '@/api/amc';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

export function CreateAmcFromProjectDialog({
  projectId,
  projectNumber,
  open,
  onOpenChange,
}: {
  projectId: string;
  projectNumber: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const today = new Date().toISOString().slice(0, 10);
  const oneYearEnd = (() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() + 1);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  })();

  const [contractType, setContractType] =
    useState<AmcContractType>('comprehensive');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(oneYearEnd);
  const [visitFrequency, setVisitFrequency] =
    useState<AmcVisitFrequency>('quarterly');
  const [billingFrequency, setBillingFrequency] =
    useState<AmcBillingFrequency>('quarterly');
  const [contractValue, setContractValue] = useState('48000.00');
  const [termsNotes, setTermsNotes] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      createAmcFromProject(projectId, {
        contractType,
        startDate,
        endDate,
        visitFrequency,
        billingFrequency,
        contractValue,
        termsNotes: termsNotes.trim() || null,
      }),
    onSuccess: (contract) => {
      queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(
        `Created draft AMC ${contract.amcNumber} with ${contract.assets.length} imported equipment item(s).`,
      );
      onOpenChange(false);
      navigate(`/amc/contracts/${contract.id}`);
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not create AMC contract.'));
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck className="size-4 text-primary" />
            Create AMC Contract from {projectNumber}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Customer, site, and installed equipment from the project quotation
            will be imported automatically as draft AMC assets.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 py-1 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs font-semibold">Contract Coverage</Label>
            <Select
              value={contractType}
              onValueChange={(val) => setContractType(val as AmcContractType)}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="comprehensive" className="text-xs">
                  Comprehensive (PM Visits + Labour + Spares Included)
                </SelectItem>
                <SelectItem value="non_comprehensive" className="text-xs">
                  Non-Comprehensive (PM & Labour Only; Spares Billed Extra)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Start Date</Label>
            <Input
              type="date"
              className="h-9 text-xs font-mono"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">End Date</Label>
            <Input
              type="date"
              className="h-9 text-xs font-mono"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">PM Visit Frequency</Label>
            <Select
              value={visitFrequency}
              onValueChange={(val) =>
                setVisitFrequency(val as AmcVisitFrequency)
              }
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="monthly" className="text-xs">
                  Monthly (12 visits / yr)
                </SelectItem>
                <SelectItem value="quarterly" className="text-xs">
                  Quarterly (4 visits / yr)
                </SelectItem>
                <SelectItem value="half_yearly" className="text-xs">
                  Half-Yearly (2 visits / yr)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Billing Frequency</Label>
            <Select
              value={billingFrequency}
              onValueChange={(val) =>
                setBillingFrequency(val as AmcBillingFrequency)
              }
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="upfront" className="text-xs">
                  Upfront (Single Invoice)
                </SelectItem>
                <SelectItem value="quarterly" className="text-xs">
                  Quarterly Installments
                </SelectItem>
                <SelectItem value="half_yearly" className="text-xs">
                  Half-Yearly Installments
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs font-semibold">
              Annual Contract Value (INR)
            </Label>
            <Input
              className="h-9 text-xs font-mono tabular-nums"
              value={contractValue}
              onChange={(e) => setContractValue(e.target.value)}
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs font-semibold">Terms / Notes</Label>
            <Textarea
              rows={2}
              className="text-xs"
              placeholder="SLA response times, working hours, exclusions..."
              value={termsNotes}
              onChange={(e) => setTermsNotes(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 text-xs"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-9 text-xs"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending && (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            )}
            Create Draft AMC
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
