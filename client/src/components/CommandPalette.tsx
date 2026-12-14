import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  Boxes,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  Clock,
  DraftingCompass,
  FileCheck2,
  FileText,
  FolderKanban,
  IndianRupee,
  LayoutDashboard,
  MapPin,
  Plus,
  Search,
  ShieldCheck,
  ShoppingCart,
  Target,
  Truck,
  Users,
} from "lucide-react";

import type { CurrentUser } from "@/api/auth";
import {
  canAccessBoqs,
  canAccessDesignJobs,
  searchErpRecords,
  type SearchEntityType,
} from "@/api/search";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCompanyProfile } from "@/hooks/useCompanyProfile";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";

type CommandPaletteProps = {
  user: CurrentUser;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function entityIcon(entityType: SearchEntityType) {
  switch (entityType) {
    case "leads":
      return Target;
    case "customers":
      return Building2;
    case "sites":
      return MapPin;
    case "design_jobs":
      return DraftingCompass;
    case "projects":
      return FolderKanban;
    case "vendors":
      return Truck;
    case "purchase_orders":
      return FileCheck2;
    case "delivery_challans":
      return Boxes;
    case "invoices":
      return IndianRupee;
    case "amc_contracts":
      return ShieldCheck;
  }
}

export function CommandPalette({
  user,
  open,
  onOpenChange,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { isModuleEnabled } = useCompanyProfile(user.id);
  const [query, setQuery] = React.useState("");
  const [debouncedQuery, setDebouncedQuery] = React.useState("");

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [open, onOpenChange]);

  React.useEffect(() => {
    const handle = setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => clearTimeout(handle);
  }, [query]);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setDebouncedQuery("");
    }
  }, [open]);

  const { data: results, isFetching } = useQuery({
    queryKey: ["platform", "search", debouncedQuery] as const,
    queryFn: ({ signal }) => searchErpRecords(debouncedQuery, signal),
    enabled: open && debouncedQuery.length >= 2,
    staleTime: 10_000,
  });

  const hasPerm = (perm: string) =>
    user.permissions.includes("system.access.all") ||
    user.permissions.includes(perm);

  const runAction = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  const groups = results?.groups ?? [];
  const hasResults = groups.some((g) => g.items.length > 0);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search ERP"
      description="Search across leads, customers, sites, design jobs, projects, vendors, POs, challans, invoices, and AMC contracts."
    >
      <CommandInput
        placeholder="Search leads, customers, POs, challans, invoices, AMC contracts…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="max-h-[420px]">
        {isFetching && debouncedQuery.length >= 2 && (
          <div className="px-4 py-2 text-xs text-muted-foreground">
            Searching scoped ERP records…
          </div>
        )}

        <CommandEmpty>No matching commands or records found.</CommandEmpty>

        {debouncedQuery.length >= 2 && hasResults && (
          <>
            {groups.map((group) => {
              const Icon = entityIcon(group.entityType);
              return (
                <CommandGroup key={group.entityType} heading={group.label}>
                  {group.items.map((item) => (
                    <CommandItem
                      key={`${item.entityType}-${item.id}`}
                      value={`${group.entityType} ${item.title} ${item.subtitle}`}
                      keywords={[debouncedQuery]}
                      onSelect={() => runAction(() => navigate(item.href))}
                      className="flex items-center justify-between gap-2"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Icon className="size-3.5 shrink-0 text-primary" />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium">
                            {item.title}
                          </div>
                          {item.subtitle && (
                            <div className="truncate text-[11px] text-muted-foreground">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                      </div>
                      {item.badge && (
                        <Badge
                          variant="secondary"
                          className="shrink-0 text-[10px] capitalize"
                        >
                          {item.badge}
                        </Badge>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
            <CommandSeparator />
          </>
        )}

        <CommandGroup heading="Quick Actions">
          <CommandItem onSelect={() => runAction(() => navigate("/approvals"))}>
            <ClipboardCheck className="mr-2 size-3.5 text-primary" />
            <span className="text-xs">Open Approvals Inbox</span>
          </CommandItem>
          {isModuleEnabled("crm") && hasPerm("crm.lead.write") && (
            <CommandItem
              onSelect={() =>
                runAction(() => navigate("/crm/leads?action=create"))
              }
            >
              <Plus className="mr-2 size-3.5 text-primary" />
              <span className="text-xs">New Lead</span>
              <CommandShortcut>C</CommandShortcut>
            </CommandItem>
          )}
          <CommandItem
            onSelect={() => runAction(() => navigate("/notifications"))}
          >
            <Bell className="mr-2 size-3.5" />
            <span className="text-xs">View Notifications</span>
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Navigation">
          <CommandItem onSelect={() => runAction(() => navigate("/"))}>
            <LayoutDashboard className="mr-2 size-3.5" />
            <span className="text-xs">Operational Dashboard</span>
          </CommandItem>

          {isModuleEnabled("crm") && hasPerm("crm.lead.read") && (
            <CommandItem onSelect={() => runAction(() => navigate("/crm/leads"))}>
              <Target className="mr-2 size-3.5" />
              <span className="text-xs">CRM · Leads</span>
            </CommandItem>
          )}

          {isModuleEnabled("crm") && hasPerm("crm.customer.read") && (
            <CommandItem
              onSelect={() => runAction(() => navigate("/crm/customers"))}
            >
              <Building2 className="mr-2 size-3.5" />
              <span className="text-xs">CRM · Customers</span>
            </CommandItem>
          )}

          {isModuleEnabled("crm") && hasPerm("crm.opportunity.read") && (
            <CommandItem
              onSelect={() => runAction(() => navigate("/crm/opportunities"))}
            >
              <BriefcaseBusiness className="mr-2 size-3.5" />
              <span className="text-xs">CRM · Opportunities</span>
            </CommandItem>
          )}

          {isModuleEnabled("engineering") && canAccessDesignJobs(user.permissions) && (
            <CommandItem
              onSelect={() =>
                runAction(() => navigate("/engineering/design-jobs"))
              }
            >
              <DraftingCompass className="mr-2 size-3.5" />
              <span className="text-xs">Engineering · Design Jobs</span>
            </CommandItem>
          )}

          {isModuleEnabled("engineering") && canAccessBoqs(user.permissions) && (
            <CommandItem
              onSelect={() =>
                runAction(() => navigate("/engineering/boqs"))
              }
            >
              <ClipboardList className="mr-2 size-3.5" />
              <span className="text-xs">Engineering · Technical BOQs</span>
            </CommandItem>
          )}

          {isModuleEnabled("engineering") && hasPerm("engineering.quotation.read") && (
            <CommandItem
              onSelect={() =>
                runAction(() => navigate("/engineering/quotations"))
              }
            >
              <FileText className="mr-2 size-3.5" />
              <span className="text-xs">Engineering · Quotations</span>
            </CommandItem>
          )}

          {isModuleEnabled("projects") && hasPerm("project.read") && (
            <CommandItem onSelect={() => runAction(() => navigate("/projects"))}>
              <FolderKanban className="mr-2 size-3.5" />
              <span className="text-xs">Projects</span>
            </CommandItem>
          )}

          {isModuleEnabled("procurement") && hasPerm("procurement.sourcing.read") && (
            <CommandItem
              onSelect={() =>
                runAction(() => navigate("/procurement/requisitions"))
              }
            >
              <ShoppingCart className="mr-2 size-3.5" />
              <span className="text-xs">Procurement · Requisitions</span>
            </CommandItem>
          )}

          {isModuleEnabled("procurement") && hasPerm("procurement.purchase_order.read") && (
            <CommandItem
              onSelect={() =>
                runAction(() => navigate("/procurement/purchase-orders"))
              }
            >
              <FileCheck2 className="mr-2 size-3.5" />
              <span className="text-xs">Procurement · Purchase Orders</span>
            </CommandItem>
          )}

          {isModuleEnabled("inventory") && hasPerm("inventory.stock.read") && (
            <CommandItem onSelect={() => runAction(() => navigate("/inventory"))}>
              <Boxes className="mr-2 size-3.5" />
              <span className="text-xs">Inventory &amp; Warehouses</span>
            </CommandItem>
          )}

          {isModuleEnabled("finance") && hasPerm("finance.invoice.read") && (
            <CommandItem
              onSelect={() => runAction(() => navigate("/finance/invoices"))}
            >
              <IndianRupee className="mr-2 size-3.5" />
              <span className="text-xs">Finance · Customer Invoices</span>
            </CommandItem>
          )}

          {isModuleEnabled("amc") && hasPerm("amc.contract.read") && (
            <CommandItem
              onSelect={() => runAction(() => navigate("/amc/contracts"))}
            >
              <ShieldCheck className="mr-2 size-3.5" />
              <span className="text-xs">AMC · Service Contracts</span>
            </CommandItem>
          )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.attendance.self.read") || hasPerm("hr.attendance.self.punch")) && (
              <CommandItem
                onSelect={() => runAction(() => navigate("/hr/my-attendance"))}
              >
                <CalendarDays className="mr-2 size-3.5" />
                <span className="text-xs">HR · My Attendance</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.attendance.read") || hasPerm("hr.attendance.team.read")) && (
              <CommandItem
                onSelect={() => runAction(() => navigate("/hr/attendance"))}
              >
                <CalendarDays className="mr-2 size-3.5" />
                <span className="text-xs">HR · Attendance Muster</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.attendance.self.regularize") ||
              hasPerm("hr.attendance.approve") ||
              hasPerm("hr.attendance.manage")) && (
              <CommandItem
                onSelect={() => runAction(() => navigate("/hr/attendance/regularizations"))}
              >
                <ClipboardCheck className="mr-2 size-3.5" />
                <span className="text-xs">HR · Attendance Regularizations</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.leave.self.read") || hasPerm("hr.leave.self.apply")) && (
              <CommandItem onSelect={() => runAction(() => navigate("/hr/my-leaves"))}>
                <CalendarDays className="mr-2 size-3.5" />
                <span className="text-xs">HR · My Leaves</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.leave.read") ||
              hasPerm("hr.leave.team.read") ||
              hasPerm("hr.leave.approve") ||
              hasPerm("hr.leave.manage")) && (
              <CommandItem onSelect={() => runAction(() => navigate("/hr/leaves"))}>
                <ClipboardList className="mr-2 size-3.5" />
                <span className="text-xs">HR · Leave Management</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") && hasPerm("hr.leave.manage") && (
            <CommandItem onSelect={() => runAction(() => navigate("/hr/leaves/policies"))}>
              <ShieldCheck className="mr-2 size-3.5" />
              <span className="text-xs">HR · Leave Policies</span>
            </CommandItem>
          )}

          {isModuleEnabled("hr") && hasPerm("hr.payslip.self.read") && (
            <CommandItem onSelect={() => runAction(() => navigate("/hr/my-payslips"))}>
              <FileText className="mr-2 size-3.5" />
              <span className="text-xs">HR · My Payslips</span>
            </CommandItem>
          )}

          {isModuleEnabled("hr") && hasPerm("hr.payroll.read") && (
            <CommandItem onSelect={() => runAction(() => navigate("/hr/payroll"))}>
              <IndianRupee className="mr-2 size-3.5" />
              <span className="text-xs">HR · Payroll Runs</span>
            </CommandItem>
          )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.payroll.read") || hasPerm("hr.payroll.prepare")) && (
              <CommandItem
                onSelect={() => runAction(() => navigate("/hr/salary-structures"))}
              >
                <IndianRupee className="mr-2 size-3.5" />
                <span className="text-xs">HR · Salary Structures</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.payroll.read") ||
              hasPerm("hr.advance.manage") ||
              hasPerm("hr.advance.approve")) && (
              <CommandItem onSelect={() => runAction(() => navigate("/hr/advances"))}>
                <ClipboardCheck className="mr-2 size-3.5" />
                <span className="text-xs">HR · Employee Advances</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.payroll.read") || hasPerm("hr.payroll.prepare")) && (
              <CommandItem
                onSelect={() => runAction(() => navigate("/hr/payroll/settings"))}
              >
                <ShieldCheck className="mr-2 size-3.5" />
                <span className="text-xs">HR · Statutory &amp; PT Settings</span>
              </CommandItem>
            )}

          {isModuleEnabled("hr") && hasPerm("hr.employee.read") && (
            <CommandItem
              onSelect={() => runAction(() => navigate("/hr/employees"))}
            >
              <Users className="mr-2 size-3.5" />
              <span className="text-xs">HR · Employees</span>
            </CommandItem>
          )}

          {isModuleEnabled("hr") &&
            (hasPerm("hr.master.manage") || hasPerm("hr.employee.read")) && (
              <CommandItem
                onSelect={() => runAction(() => navigate("/hr/masters"))}
              >
                <Clock className="mr-2 size-3.5" />
                <span className="text-xs">HR · Masters &amp; Shifts</span>
              </CommandItem>
            )}

          {hasPerm("identity.users.read") && (
            <CommandItem
              onSelect={() => runAction(() => navigate("/admin/employees"))}
            >
              <Users className="mr-2 size-3.5" />
              <span className="text-xs">Administration · Employees</span>
            </CommandItem>
          )}

          {hasPerm("configuration.manage") && (
            <CommandItem
              onSelect={() => runAction(() => navigate("/admin/holidays"))}
            >
              <CalendarDays className="mr-2 size-3.5" />
              <span className="text-xs">Administration · Holidays</span>
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

/** Slim header trigger button: compact icon on mobile, Cmd+K input pill on desktop */
export function CommandPaletteTrigger({ onClick }: { onClick: () => void }) {
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onClick}
        aria-label="Search ERP"
        className="size-9 shrink-0 md:hidden"
      >
        <Search className="size-4" />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onClick}
        className="hidden h-8 w-52 justify-between px-2.5 text-xs font-normal text-muted-foreground md:inline-flex lg:w-56"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Search className="size-3.5 shrink-0" />
          <span className="truncate">Search ERP...</span>
        </span>
        <kbd className="pointer-events-none hidden h-5 select-none items-center gap-0.5 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground lg:inline-flex">
          <span>⌘</span>K
        </kbd>
      </Button>
    </>
  );
}
