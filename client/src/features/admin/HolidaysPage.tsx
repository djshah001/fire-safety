import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import {
  CalendarDays,
  CalendarPlus,
  Download,
  Edit3,
  Info,
  Power,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

import {
  adminHolidaysQuery,
  createHoliday,
  seedDefaultHolidays,
  updateHoliday,
  type HolidayRecord,
  type HolidayType,
} from "@/api/admin";
import { getApiErrorMessage } from "@/api/client";
import type { WeekdayCode } from "@/api/platform";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

const WEEKDAY_ORDER: readonly WeekdayCode[] = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
];

export function isValidIsoHolidayDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export const holidayFormSchema = z.object({
  holidayDate: z
    .string()
    .trim()
    .refine(isValidIsoHolidayDate, "Select a valid date in YYYY-MM-DD format."),
  name: z
    .string()
    .trim()
    .min(2, "Holiday name must be at least 2 characters.")
    .max(120, "Holiday name cannot exceed 120 characters."),
  holidayType: z.enum(["national", "regional", "company"]),
  notes: z
    .string()
    .trim()
    .max(500, "Notes cannot exceed 500 characters.")
    .optional(),
});

export type HolidayFormValues = z.infer<typeof holidayFormSchema>;

export function getDefaultHolidayYear(now = new Date()): string {
  const istYear = Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
    }).format(now),
  );
  if (!Number.isInteger(istYear) || istYear <= 2027) return "2027";
  return String(istYear);
}

export function formatHolidayDisplayDate(isoDate: string): string {
  if (!isValidIsoHolidayDate(isoDate)) return isoDate;
  const dt = new Date(`${isoDate}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(dt);
}

export function formatWorkWeekSummary(days?: readonly WeekdayCode[]): string {
  const source = days && days.length > 0 ? days : (["Mon", "Tue", "Wed", "Thu", "Fri"] as const);
  const ordered = WEEKDAY_ORDER.filter((d) => source.includes(d));
  if (ordered.length === 0) return "Mon – Fri";
  if (ordered.length === 1) return ordered[0]!;
  // Check contiguous run from Mon
  const startIdx = WEEKDAY_ORDER.indexOf(ordered[0]!);
  const contiguous = ordered.every(
    (d, i) => WEEKDAY_ORDER.indexOf(d) === startIdx + i,
  );
  if (contiguous) {
    return `${ordered[0]} – ${ordered[ordered.length - 1]}`;
  }
  return ordered.join(", ");
}

const HOLIDAY_TYPE_LABELS: Record<HolidayType, string> = {
  national: "National",
  regional: "Regional",
  company: "Company",
};

function holidayTypeBadge(holidayType: HolidayType) {
  switch (holidayType) {
    case "national":
      return <Badge variant="default">{HOLIDAY_TYPE_LABELS[holidayType]}</Badge>;
    case "regional":
      return <Badge variant="secondary">{HOLIDAY_TYPE_LABELS[holidayType]}</Badge>;
    case "company":
      return <Badge variant="outline">{HOLIDAY_TYPE_LABELS[holidayType]}</Badge>;
  }
}

export function HolidaysPage() {
  const queryClient = useQueryClient();
  const [selectedYear, setSelectedYear] = useState<string>(() => getDefaultHolidayYear());
  const [includeInactive, setIncludeInactive] = useState(true);

  const numericYear =
    selectedYear === "all" ? null : Number(selectedYear);
  const query = useQuery(adminHolidaysQuery(numericYear, includeInactive));

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<HolidayRecord | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<HolidayFormValues>({
    resolver: zodResolver(holidayFormSchema),
    defaultValues: {
      holidayDate: `${selectedYear === "all" ? "2027" : selectedYear}-01-01`,
      name: "",
      holidayType: "company",
      notes: "",
    },
  });

  const openCreateDialog = () => {
    setEditing(null);
    setFormError(null);
    form.reset({
      holidayDate: `${selectedYear === "all" ? "2027" : selectedYear}-01-01`,
      name: "",
      holidayType: "company",
      notes: "",
    });
    setDialogOpen(true);
  };

  const openEditDialog = (holiday: HolidayRecord) => {
    setEditing(holiday);
    setFormError(null);
    form.reset({
      holidayDate: holiday.holidayDate,
      name: holiday.name,
      holidayType: holiday.holidayType,
      notes: holiday.notes ?? "",
    });
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async (values: HolidayFormValues) => {
      const normalizedNotes = values.notes?.trim() ? values.notes.trim() : null;
      if (editing) {
        return updateHoliday(editing.id, {
          expectedVersion: editing.rowVersion,
          holidayDate: values.holidayDate,
          name: values.name.trim(),
          holidayType: values.holidayType,
          notes: normalizedNotes,
        });
      }
      return createHoliday({
        holidayDate: values.holidayDate,
        name: values.name.trim(),
        holidayType: values.holidayType,
        notes: normalizedNotes,
      });
    },
    onSuccess: (saved) => {
      toast.success(
        editing
          ? `Holiday "${saved.name}" updated.`
          : `Holiday "${saved.name}" added.`,
      );
      setDialogOpen(false);
      setEditing(null);
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["admin", "holidays"] });
    },
    onError: (err) => {
      const message = getApiErrorMessage(err);
      setFormError(message);
      toast.error(message);
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (holiday: HolidayRecord) =>
      updateHoliday(holiday.id, {
        expectedVersion: holiday.rowVersion,
        isActive: !holiday.isActive,
      }),
    onSuccess: (updated) => {
      toast.success(
        updated.isActive
          ? `"${updated.name}" activated.`
          : `"${updated.name}" deactivated.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["admin", "holidays"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const seedYear: 2026 | 2027 = selectedYear === "2026" ? 2026 : 2027;
  const seedMutation = useMutation({
    mutationFn: () => seedDefaultHolidays(seedYear),
    onSuccess: (res) => {
      toast.success(
        `Standard ${seedYear} holidays loaded: ${res.insertedCount} added, ${res.skippedCount} skipped.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["admin", "holidays"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const items = query.data?.items ?? [];
  const availableYears = query.data?.availableYears ?? [2026, 2027];
  const workWeekSummary = formatWorkWeekSummary(query.data?.workWeekDays);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <CalendarDays className="size-6 text-primary" />
            Company Holiday Calendar
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage public and company holidays in IST (`Asia/Kolkata`) excluded from business-day clocks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RefreshCw
              className={`mr-1.5 size-3.5 ${query.isFetching ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={seedMutation.isPending}
            onClick={() => seedMutation.mutate()}
          >
            <Download className="mr-1.5 size-3.5" />
            Load Standard Holidays ({seedYear})
          </Button>
          <Button size="sm" onClick={openCreateDialog}>
            <CalendarPlus className="mr-1.5 size-3.5" />
            + Add Holiday
          </Button>
        </div>
      </div>

      <Alert>
        <Info className="size-4" />
        <AlertDescription className="text-xs sm:text-sm">
          Configured working days: <span className="font-semibold">{workWeekSummary}</span>.
          Active holidays automatically pause approval aging and escalation alerts on the holiday date and exclude non-working days from pending SLA counts.
        </AlertDescription>
      </Alert>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getApiErrorMessage(query.error)}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Configured Holidays</CardTitle>
            <CardDescription>
              {items.length} holiday record(s)
              {selectedYear === "all" ? " across all years" : ` in ${selectedYear}`}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Label htmlFor="holiday-year-select" className="text-xs font-medium text-muted-foreground">
                Year
              </Label>
              <Select value={selectedYear} onValueChange={setSelectedYear}>
                <SelectTrigger id="holiday-year-select" className="h-8 w-28 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {availableYears.map((y) => (
                    <SelectItem key={y} value={String(y)}>
                      {y}
                    </SelectItem>
                  ))}
                  <SelectItem value="all">All</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="holiday-show-inactive"
                checked={includeInactive}
                onCheckedChange={(checked) => setIncludeInactive(Boolean(checked))}
              />
              <Label
                htmlFor="holiday-show-inactive"
                className="cursor-pointer text-xs font-medium"
              >
                Show inactive
              </Label>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {query.isLoading ? (
            <Skeleton className="h-48 w-full" />
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-10 text-center">
              <p className="text-sm font-medium">No holidays found for the selected filter</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Load standard Indian / Gujarat public holidays or add a custom company holiday.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Holiday Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell className="whitespace-nowrap font-mono text-xs font-medium">
                      {formatHolidayDisplayDate(h.holidayDate)}
                    </TableCell>
                    <TableCell className="text-sm font-medium">{h.name}</TableCell>
                    <TableCell>{holidayTypeBadge(h.holidayType)}</TableCell>
                    <TableCell>
                      <Badge variant={h.isActive ? "default" : "secondary"}>
                        {h.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                      {h.notes || "—"}
                    </TableCell>
                    <TableCell className="space-x-2 whitespace-nowrap text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openEditDialog(h)}
                      >
                        <Edit3 className="mr-1 size-3.5" />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={toggleMutation.isPending}
                        onClick={() => toggleMutation.mutate(h)}
                      >
                        <Power className="mr-1 size-3.5" />
                        {h.isActive ? "Deactivate" : "Activate"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setEditing(null);
            setFormError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Holiday" : "Add Holiday"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Update the holiday date, name, type, or notes for your company calendar."
                : "Add a non-working public or company holiday in IST."}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={form.handleSubmit((values) => {
              setFormError(null);
              saveMutation.mutate(values);
            })}
            className="space-y-4"
          >
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="holiday-date" className="text-xs font-semibold">
                Date (IST)
              </Label>
              <Input
                id="holiday-date"
                type="date"
                {...form.register("holidayDate")}
                className="h-9 font-mono"
              />
              {form.formState.errors.holidayDate && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.holidayDate.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="holiday-name" className="text-xs font-semibold">
                Holiday Name
              </Label>
              <Input
                id="holiday-name"
                placeholder="e.g. Republic Day"
                {...form.register("name")}
                className="h-9"
              />
              {form.formState.errors.name && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.name.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="holiday-type" className="text-xs font-semibold">
                Type
              </Label>
              <Controller
                control={form.control}
                name="holidayType"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="holiday-type" className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="national">National</SelectItem>
                      <SelectItem value="regional">Regional</SelectItem>
                      <SelectItem value="company">Company</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
              {form.formState.errors.holidayType && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.holidayType.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="holiday-notes" className="text-xs font-semibold">
                Notes (optional)
              </Label>
              <Textarea
                id="holiday-notes"
                rows={3}
                placeholder="Optional note on applicability or branch observance"
                {...form.register("notes")}
              />
              {form.formState.errors.notes && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.notes.message}
                </p>
              )}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {editing ? "Save Changes" : "Create Holiday"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
