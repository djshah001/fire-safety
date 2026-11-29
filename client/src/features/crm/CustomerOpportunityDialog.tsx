import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { BriefcaseBusiness, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { getApiErrorMessage } from "@/api/client";
import {
  createCustomerOpportunity,
  designAssigneesQuery,
  type CustomerDetail,
} from "@/api/crm";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export function CustomerOpportunityDialog({
  customer,
  open,
  onOpenChange,
  canAuthorizeDesign,
}: {
  customer: CustomerDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canAuthorizeDesign: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const activeContacts = customer.contacts.filter((c) => c.status === "active");
  const activeSites = customer.sites.filter((s) => s.status === "active");

  const [title, setTitle] = useState("");
  const [primaryContactId, setPrimaryContactId] = useState(
    activeContacts.find((c) => c.isPrimary)?.id ?? activeContacts[0]?.id ?? "",
  );
  const [siteId, setSiteId] = useState(activeSites[0]?.id ?? "none");
  const [notes, setNotes] = useState("");
  const [authorizeDesign, setAuthorizeDesign] = useState(false);
  const [designHeadUserId, setDesignHeadUserId] = useState("");
  const [surveyRequested, setSurveyRequested] = useState(false);

  const designHeads = useQuery({
    ...designAssigneesQuery("design_head"),
    enabled: open && canAuthorizeDesign && authorizeDesign,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createCustomerOpportunity(customer.id, {
        title: title.trim(),
        primaryContactId: primaryContactId || undefined,
        siteId: siteId === "none" ? undefined : siteId,
        notes: notes.trim() || undefined,
        authorizeDesign,
        designHeadUserId: authorizeDesign ? designHeadUserId || undefined : undefined,
        surveyRequested: authorizeDesign ? surveyRequested : false,
      }),
    onSuccess: (res) => {
      toast.success(
        res.designJob
          ? `Opportunity & Design Job created (${res.lead.leadNumber}).`
          : `Opportunity created (${res.lead.leadNumber}).`,
      );
      void queryClient.invalidateQueries({ queryKey: ["crm"] });
      onOpenChange(false);
      if (res.designJob) {
        navigate(`/engineering/design-jobs/${res.designJob.id}`);
      } else {
        navigate("/crm/opportunities");
      }
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BriefcaseBusiness className="size-4 text-primary" />
            New Opportunity for {customer.displayName}
          </DialogTitle>
          <DialogDescription>
            Fast-track repeat business or new site expansion directly to a Qualified Lead &amp; Opportunity.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto space-y-4 py-1 pr-1">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Opportunity Title *</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Phase 2 Warehouse Sprinkler Extension"
              className="h-9"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Primary Contact *</Label>
              <Select value={primaryContactId} onValueChange={setPrimaryContactId}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Select contact…" />
                </SelectTrigger>
                <SelectContent>
                  {activeContacts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Project Site</Label>
              <Select value={siteId} onValueChange={setSiteId}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Select site…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No site selected yet</SelectItem>
                  {activeSites.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.city})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Scope / Notes</Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="Fire system requirements or site notes…"
            />
          </div>

          {canAuthorizeDesign && (
            <div className="space-y-3 rounded-lg border p-3 bg-muted/20">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <Checkbox
                  checked={authorizeDesign}
                  onCheckedChange={(c) => setAuthorizeDesign(Boolean(c))}
                />
                Immediately Authorize Free CAD Design
              </label>

              {authorizeDesign && (
                <div className="space-y-3 pl-5">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">Design Head *</Label>
                    <Select value={designHeadUserId} onValueChange={setDesignHeadUserId}>
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue placeholder="Choose design head…" />
                      </SelectTrigger>
                      <SelectContent>
                        {(designHeads.data ?? []).map((u) => (
                          <SelectItem key={u.id} value={u.id}>
                            {u.name} ({u.email})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox
                      checked={surveyRequested}
                      onCheckedChange={(c) => setSurveyRequested(Boolean(c))}
                    />
                    Site Survey Required
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="border-t pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={
              mutation.isPending ||
              title.trim().length < 2 ||
              !primaryContactId ||
              (authorizeDesign && !designHeadUserId)
            }
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
            {authorizeDesign ? "Create & Authorize Design" : "Create Opportunity"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
