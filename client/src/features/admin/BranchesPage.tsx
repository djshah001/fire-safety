import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Edit3, Plus, Power, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import {
  branchesQuery,
  createBranch,
  updateBranch,
  type BranchRecord,
} from "@/api/admin";
import { getApiErrorMessage } from "@/api/client";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function BranchesPage() {
  const queryClient = useQueryClient();
  const query = useQuery(branchesQuery(true));

  const [createOpen, setCreateOpen] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");

  const [editing, setEditing] = useState<BranchRecord | null>(null);
  const [editCode, setEditCode] = useState("");
  const [editName, setEditName] = useState("");

  const createMutation = useMutation({
    mutationFn: () => createBranch({ code: newCode.trim().toUpperCase(), name: newName.trim() }),
    onSuccess: () => {
      toast.success("Branch created.");
      setCreateOpen(false);
      setNewCode("");
      setNewName("");
      void queryClient.invalidateQueries({ queryKey: ["admin", "branches"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const updateMutation = useMutation({
    mutationFn: (vars: { id: string; expectedVersion: number; code?: string; name?: string; isActive?: boolean }) =>
      updateBranch(vars.id, vars),
    onSuccess: () => {
      toast.success("Branch updated.");
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ["admin", "branches"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const items = query.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Building2 className="size-6 text-primary" />
            Company Branches
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage operational offices and warehouse-linked branch codes. At least one active branch must remain.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RefreshCw className={`mr-1.5 size-3.5 ${query.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 size-3.5" />
            Add Branch
          </Button>
        </div>
      </div>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getApiErrorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Configured Branches</CardTitle>
          <CardDescription>{items.length} branch(es) registered in company directory</CardDescription>
        </CardHeader>
        <CardContent>
          {query.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Branch Name</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-mono text-xs font-semibold">{b.code}</TableCell>
                    <TableCell className="text-sm font-medium">{b.name}</TableCell>
                    <TableCell>
                      <Badge variant={b.isActive ? "default" : "secondary"}>
                        {b.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right space-x-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditing(b);
                          setEditCode(b.code);
                          setEditName(b.name);
                        }}
                      >
                        <Edit3 className="mr-1 size-3.5" />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            id: b.id,
                            expectedVersion: b.rowVersion,
                            isActive: !b.isActive,
                          })
                        }
                      >
                        <Power className="mr-1 size-3.5" />
                        {b.isActive ? "Deactivate" : "Reactivate"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Branch</DialogTitle>
            <DialogDescription>Add an internal branch code and operational location name.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Branch Code</Label>
              <Input
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="e.g. AMD-HQ"
                className="h-9 font-mono uppercase"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Branch Name</Label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Ahmedabad Head Office"
                className="h-9"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              disabled={createMutation.isPending || newCode.trim().length < 2 || newName.trim().length < 2}
              onClick={() => createMutation.mutate()}
            >
              Create Branch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editing)} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Branch</DialogTitle>
            <DialogDescription>Update branch code or location display name.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Branch Code</Label>
              <Input
                value={editCode}
                onChange={(e) => setEditCode(e.target.value)}
                className="h-9 font-mono uppercase"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Branch Name</Label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="h-9"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              disabled={!editing || updateMutation.isPending || editCode.trim().length < 2 || editName.trim().length < 2}
              onClick={() =>
                editing &&
                updateMutation.mutate({
                  id: editing.id,
                  expectedVersion: editing.rowVersion,
                  code: editCode.trim().toUpperCase(),
                  name: editName.trim(),
                })
              }
            >
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
