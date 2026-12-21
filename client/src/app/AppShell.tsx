import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import {
  BriefcaseBusiness,
  Building,
  Building2,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Cog,
  FileSearch,
  Layers,
  LayoutDashboard,
  ListTodo,
  LogOut,
  ShieldCheck,
  Boxes,
  Ruler,
  Tags,
  Target,
  Truck,
  UserRound,
  Users,
  DraftingCompass,
  ClipboardPenLine,
  ClipboardList,
  FileText,
  Bell,
  FolderKanban,
  Factory,
  FileCheck2,
  FileSpreadsheet,
  IndianRupee,
  ShoppingCart,
  Search,
  Wallet,
  Wrench,
  CalendarCheck2,
  X,
} from "lucide-react";
import type { CSSProperties } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";

import { clearSessionCache, logout, type CurrentUser } from "@/api/auth";
import { pendingApprovalsQuery } from "@/api/platform";
import { Skeleton } from "@/components/ui/skeleton";
import { CompanyLogoMark } from "@/components/shared/CompanyLogoMark";
import { useCompanyProfile } from "@/hooks/useCompanyProfile";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { MainShellArea } from "./MainShellArea";
import { CommandPalette } from "@/components/CommandPalette";

type NavItem = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  visible: boolean;
  badge?: string | number;
};

const pageTitles: Record<string, string> = {
  "/": "Overview",
  "/approvals": "Approvals Inbox",
  "/account": "My account",
  "/notifications": "Notifications",
  "/projects": "Projects",
  "/admin/employees": "Employees",
  "/admin/roles": "Roles & permissions",
  "/admin/branches": "Branches",
  "/admin/holidays": "Holidays",
  "/admin/audit-logs": "Audit logs",
  "/admin/jobs": "Background jobs",
  "/admin/company-settings": "Company & PDF settings",
  "/crm/customers": "Customers",
  "/crm/follow-ups": "My follow-ups",
  "/crm/leads": "Leads",
  "/crm/opportunities": "Opportunities",
  "/engineering/design-jobs": "Design jobs",
  "/engineering/boqs": "Technical BOQs",
  "/engineering/quotations": "Quotations",
  "/engineering/boq-templates": "BOQ templates",
  "/masters/boq-templates": "BOQ templates",
  "/masters/vendors": "Vendors",
  "/masters/items": "Items",
  "/masters/item-families": "Item families",
  "/masters/brands": "Brands & makes",
  "/masters/item-categories": "Item categories",
  "/masters/units": "Units",
  "/procurement/requisitions": "Requisitions & sourcing",
  "/procurement/fulfillment": "Quotation fulfillment",
  "/procurement/purchase-orders": "Purchase orders (PO)",
  "/procurement/substitution-reviews": "Technical substitution reviews",
  "/inventory": "Inventory & Warehouse Ledger",
  "/finance/invoices": "Customer invoices",
  "/finance/receipts": "Cash & non-cash receipts",
  "/finance/vendor-bills": "Vendor bills (3-way match)",
  "/finance/tally-exports": "Tally accounting exports",
  "/amc/contracts": "AMC Contracts",
  "/amc/visits": "PM Visits",
  "/amc/tickets": "Breakdown Tickets",
  "/amc/templates": "Checking Templates",
  "/hr/employees": "HR Employee Directory",
  "/hr/masters": "HR Departments, Designations & Shifts",
  "/hr/my-attendance": "My Attendance & Field Check-In",
  "/hr/attendance": "Attendance & Monthly Muster",
  "/hr/attendance/regularizations": "Attendance Regularizations",
  "/hr/my-leaves": "My Leaves & Balances",
  "/hr/leaves": "Leave Management & Balances",
  "/hr/leaves/policies": "HR Leave Policies",
};

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function isPathActive(pathname: string, to: string) {
  const isBoqWorkspace = /^\/engineering\/design-jobs\/[^/]+\/boq$/.test(
    pathname,
  );
  const isQuotationWorkspace =
    /^\/engineering\/design-jobs\/[^/]+\/quotations$/.test(pathname);
  if (to === "/engineering/boqs") return pathname === to || isBoqWorkspace;
  if (to === "/engineering/quotations")
    return pathname === to || isQuotationWorkspace;
  if (
    to === "/engineering/design-jobs" &&
    (isBoqWorkspace || isQuotationWorkspace)
  )
    return false;
  return to === "/"
    ? pathname === "/"
    : pathname === to || pathname.startsWith(`${to}/`);
}

export function currentPageTitle(pathname: string) {
  if (/^\/engineering\/design-jobs\/[^/]+\/boq$/.test(pathname)) {
    return "Technical BOQ";
  }
  if (/^\/engineering\/design-jobs\/[^/]+\/quotations$/.test(pathname)) {
    return "Quotation workspace";
  }
  if (/^\/projects\/[^/]+$/.test(pathname)) {
    return "Project workspace";
  }
  if (/^\/crm\/customers\/[^/]+$/.test(pathname)) {
    return "Customer profile";
  }

  const match = Object.entries(pageTitles)
    .filter(([path]) => isPathActive(pathname, path))
    .sort(([left], [right]) => right.length - left.length)[0];

  return match?.[1] ?? "Operations Portal";
}

function NavigationLink({
  item,
  nested = false,
}: {
  item: NavItem;
  nested?: boolean;
}) {
  const location = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  const active = isPathActive(location.pathname, item.to);
  const Icon = item.icon;

  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  if (nested) {
    return (
      <SidebarMenuSubItem>
        <SidebarMenuSubButton asChild isActive={active}>
          <NavLink
            to={item.to}
            onClick={closeMobileSidebar}
            className={cn(
              "relative flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors",
              active
                ? "font-medium text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {active && (
              <motion.span
                layoutId="active-nested-pill"
                className="absolute inset-0 rounded-lg bg-primary/10 border border-primary/20 dark:bg-primary/15"
                transition={{ type: "spring", stiffness: 350, damping: 30 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-2 truncate">
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </span>
            {item.badge && (
              <span className="relative z-10 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/20 px-1 text-[9px] font-semibold text-primary">
                {item.badge}
              </span>
            )}
          </NavLink>
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    );
  }

  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
        <NavLink
          to={item.to}
          onClick={closeMobileSidebar}
          className={cn(
            "relative flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-sm transition-colors group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0",
            active
              ? "font-semibold text-primary"
              : "text-sidebar-foreground/80 hover:text-sidebar-foreground hover:bg-sidebar-accent/70",
          )}
        >
          {active && (
            <motion.span
              layoutId="active-nav-pill"
              className="absolute inset-0 rounded-xl bg-primary/10 border border-primary/20 dark:bg-primary/15"
              transition={{ type: "spring", stiffness: 350, damping: 30 }}
            />
          )}
          <span className="relative z-10 flex items-center gap-3 truncate">
            <Icon className="size-4 shrink-0" />
            <span className="truncate group-data-[collapsible=icon]:hidden">
              {item.label}
            </span>
          </span>
          {item.badge && (
            <span className="relative z-10 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground group-data-[collapsible=icon]:hidden px-1">
              {item.badge}
            </span>
          )}
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function NavigationGroup({
  label,
  icon: Icon,
  items,
  openByDefault = false,
  isSearching = false,
}: {
  label: string;
  icon: typeof LayoutDashboard;
  items: NavItem[];
  openByDefault?: boolean;
  isSearching?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { state, isMobile } = useSidebar();
  const visibleItems = items.filter((item) => item.visible);
  const active = visibleItems.some((item) =>
    isPathActive(location.pathname, item.to),
  );

  const [isOpen, setIsOpen] = React.useState(openByDefault || active);

  // If user is searching or navigating to this group, auto expand
  React.useEffect(() => {
    if (isSearching && visibleItems.length > 0) {
      setIsOpen(true);
    } else if (active) {
      setIsOpen(true);
    }
  }, [isSearching, visibleItems.length, active]);

  if (visibleItems.length === 0) return null;

  // Collapsed desktop state: Floating flyout menu
  if (state === "collapsed" && !isMobile) {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              isActive={active}
              tooltip={label}
              className="justify-center"
            >
              <Icon className="size-4.5 shrink-0" />
              {active && (
                <span className="absolute bottom-1 size-1.5 rounded-full bg-primary" />
              )}
              <span className="sr-only">{label}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="right"
            align="start"
            sideOffset={12}
            className="min-w-52 rounded-xl p-1.5 shadow-xl"
          >
            <DropdownMenuLabel className="flex items-center gap-2 px-2 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Icon className="size-3.5 text-primary" />
              {label}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {visibleItems.map((item) => {
                const ItemIcon = item.icon;
                const isItemActive = isPathActive(location.pathname, item.to);
                return (
                  <DropdownMenuItem
                    key={item.to}
                    onClick={() => navigate(item.to)}
                    className={cn(
                      "cursor-pointer gap-2 rounded-lg text-xs",
                      isItemActive &&
                        "bg-primary/10 font-semibold text-primary",
                    )}
                  >
                    <ItemIcon className="size-3.5" />
                    <span className="flex-1 truncate">{item.label}</span>
                    {item.badge && (
                      <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/20 px-1 text-[9px] font-semibold text-primary">
                        {item.badge}
                      </span>
                    )}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  // Expanded View with Framer Motion animated collapsible drawer
  return (
    <SidebarMenuItem className="select-none">
      <SidebarMenuButton
        isActive={active}
        onClick={() => setIsOpen((prev) => !prev)}
        tooltip={label}
        className="justify-between rounded-xl px-2.5 py-2 transition-colors hover:bg-sidebar-accent/80"
      >
        <span className="flex items-center gap-3 min-w-0">
          <Icon
            className={cn(
              "size-4 shrink-0",
              active ? "text-primary" : "text-muted-foreground",
            )}
          />
          <span className="truncate font-medium">{label}</span>
        </span>
        <motion.div
          animate={{ rotate: isOpen ? 90 : 0 }}
          transition={{ duration: 0.2, ease: "easeInOut" }}
          className="group-data-[collapsible=icon]:hidden shrink-0"
        >
          <ChevronRight className="size-3.5 text-muted-foreground/70" />
        </motion.div>
      </SidebarMenuButton>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden group-data-[collapsible=icon]:hidden"
          >
            <SidebarMenuSub className="my-1 border-l border-sidebar-border/60 pl-2">
              {visibleItems.map((item) => (
                <NavigationLink key={item.to} item={item} nested />
              ))}
            </SidebarMenuSub>
          </motion.div>
        )}
      </AnimatePresence>
    </SidebarMenuItem>
  );
}

export function AppShell({ user }: { user: CurrentUser }) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const [commandOpen, setCommandOpen] = React.useState(false);

  const [searchQuery, setSearchQuery] = React.useState("");
  const pageTitle = currentPageTitle(location.pathname);
  const { companyName, tradeName, logoUrl, isLoaded, isModuleEnabled } = useCompanyProfile(
    user.id,
    pageTitle,
  );

  const pendingApprovals = useQuery({
    ...pendingApprovalsQuery("all", 1),
    staleTime: 30_000,
  });

  const logoutMutation = useMutation({
    mutationFn: logout,
    async onSettled() {
      await clearSessionCache(queryClient);
      navigate("/login", { replace: true });
    },
  });

  const crm: NavItem[] = [
    {
      to: "/crm/leads",
      label: "Leads",
      icon: Target,
      visible: isModuleEnabled("crm") && user.permissions.includes("crm.lead.read"),
    },
    {
      to: "/crm/follow-ups",
      label: "My follow-ups",
      icon: ListTodo,
      visible: isModuleEnabled("crm") && user.permissions.includes("crm.lead.read"),
    },
    {
      to: "/crm/customers",
      label: "Customers",
      icon: Building2,
      visible: isModuleEnabled("crm") && user.permissions.includes("crm.customer.read"),
    },
    {
      to: "/crm/opportunities",
      label: "Opportunities",
      icon: BriefcaseBusiness,
      visible: isModuleEnabled("crm") && user.permissions.includes("crm.opportunity.read"),
    },
  ];

  const admin: NavItem[] = [
    {
      to: "/admin/employees",
      label: "Employees",
      icon: Users,
      visible: user.permissions.includes("identity.users.read"),
    },
    {
      to: "/admin/roles",
      label: "Roles & permissions",
      icon: ShieldCheck,
      visible: user.permissions.includes("identity.roles.manage"),
    },
    {
      to: "/admin/branches",
      label: "Branches",
      icon: Building2,
      visible:
        user.permissions.includes("system.access.all") ||
        user.permissions.includes("configuration.manage") ||
        user.permissions.includes("identity.users.read"),
    },
    {
      to: "/admin/holidays",
      label: "Holidays",
      icon: CalendarDays,
      visible:
        user.permissions.includes("system.access.all") ||
        user.permissions.includes("configuration.manage"),
    },
    {
      to: "/admin/system-packs",
      label: "System packs",
      icon: Layers,
      visible:
        user.permissions.includes("system.access.all") ||
        user.permissions.includes("project.template.manage"),
    },
    {
      to: "/admin/audit-logs",
      label: "Audit logs",
      icon: FileSearch,
      visible:
        user.permissions.includes("system.access.all") ||
        user.permissions.includes("identity.users.read") ||
        user.permissions.includes("configuration.manage"),
    },
    {
      to: "/admin/jobs",
      label: "Background jobs",
      icon: Cog,
      visible:
        user.permissions.includes("system.access.all") ||
        user.permissions.includes("jobs.read"),
    },
    {
      to: "/admin/company-settings",
      label: "Company & PDF settings",
      icon: Building,
      visible:
        user.permissions.includes("system.access.all") ||
        user.permissions.includes("configuration.manage"),
    },
  ];

  const engineering: NavItem[] = [
    {
      to: "/engineering/design-jobs",
      label: "Design jobs",
      icon: ClipboardPenLine,
      visible:
        isModuleEnabled("engineering") &&
        [
          "engineering.design.write",
          "engineering.design.review",
          "engineering.design.customer_decision",
          "engineering.estimate.read",
          "project.start",
        ].some((permission) => user.permissions.includes(permission)),
    },
    {
      to: "/engineering/boqs",
      label: "BOQ & estimates",
      icon: ClipboardList,
      visible:
        isModuleEnabled("engineering") &&
        [
          "engineering.design.write",
          "engineering.design.review",
          "engineering.design.customer_decision",
          "engineering.estimate.read",
        ].some((permission) => user.permissions.includes(permission)),
    },
    {
      to: "/engineering/quotations",
      label: "Quotations",
      icon: FileText,
      visible:
        isModuleEnabled("engineering") &&
        user.permissions.includes("engineering.quotation.read"),
    },
  ];

  const masters: NavItem[] = [
    {
      to: "/masters/vendors",
      label: "Vendors",
      icon: Truck,
      visible:
        isModuleEnabled("masters") &&
        user.permissions.includes("procurement.vendor.read"),
    },
    {
      to: "/masters/items",
      label: "Items",
      icon: Boxes,
      visible:
        isModuleEnabled("masters") &&
        user.permissions.includes("procurement.item.read"),
    },
    {
      to: "/masters/item-families",
      label: "Item families",
      icon: Boxes,
      visible:
        isModuleEnabled("masters") &&
        user.permissions.includes("procurement.item.read"),
    },
    {
      to: "/masters/brands",
      label: "Brands & makes",
      icon: Factory,
      visible:
        isModuleEnabled("masters") &&
        user.permissions.includes("procurement.item.read"),
    },
    {
      to: "/masters/item-categories",
      label: "Item categories",
      icon: Tags,
      visible:
        isModuleEnabled("masters") &&
        user.permissions.includes("procurement.item.read"),
    },
    {
      to: "/masters/units",
      label: "Units",
      icon: Ruler,
      visible:
        isModuleEnabled("masters") &&
        user.permissions.includes("procurement.item.read"),
    },
    {
      to: "/masters/boq-templates",
      label: "BOQ templates",
      icon: ClipboardList,
      visible:
        isModuleEnabled("masters") &&
        isModuleEnabled("engineering") &&
        user.permissions.includes("engineering.boq.template.manage"),
    },
  ];

  const procurement: NavItem[] = [
    {
      to: "/procurement/fulfillment",
      label: "Quotation fulfillment",
      icon: ShoppingCart,
      visible:
        isModuleEnabled("procurement") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("procurement.sourcing.read") ||
          user.permissions.includes("inventory.request.create")),
    },
    {
      to: "/procurement/requisitions",
      label: "Requisitions & sourcing",
      icon: ClipboardList,
      visible:
        isModuleEnabled("procurement") &&
        user.permissions.includes("procurement.sourcing.read"),
    },
    {
      to: "/procurement/purchase-orders",
      label: "Purchase orders (PO)",
      icon: FileCheck2,
      visible:
        isModuleEnabled("procurement") &&
        user.permissions.includes("procurement.purchase_order.read"),
    },
  ];

  const finance: NavItem[] = [
    {
      to: "/finance/invoices",
      label: "Invoices",
      icon: FileText,
      visible:
        isModuleEnabled("finance") &&
        user.permissions.includes("finance.invoice.read"),
    },
    {
      to: "/finance/receipts",
      label: "Receipts",
      icon: Wallet,
      visible:
        isModuleEnabled("finance") &&
        user.permissions.includes("finance.receipt.read"),
    },
    {
      to: "/finance/vendor-bills",
      label: "Vendor bills",
      icon: FileSpreadsheet,
      visible:
        isModuleEnabled("finance") &&
        user.permissions.includes("finance.vendor_bill.read"),
    },
    {
      to: "/finance/tally-exports",
      label: "Tally exports",
      icon: IndianRupee,
      visible:
        isModuleEnabled("finance") &&
        user.permissions.includes("finance.export.execute"),
    },
  ];
  const amc: NavItem[] = [
    {
      to: "/amc/contracts",
      label: "AMC Contracts",
      icon: ShieldCheck,
      visible:
        isModuleEnabled("amc") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("amc.contract.read")),
    },
    {
      to: "/amc/visits",
      label: "PM Visits",
      icon: CalendarCheck2,
      visible:
        isModuleEnabled("amc") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("amc.visit.read")),
    },
    {
      to: "/amc/tickets",
      label: "Breakdown Tickets",
      icon: Wrench,
      visible:
        isModuleEnabled("amc") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("amc.ticket.read")),
    },
    {
      to: "/amc/templates",
      label: "Checking Templates",
      icon: ClipboardCheck,
      visible:
        isModuleEnabled("amc") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("amc.contract.read")),
    },
  ];

  const hr: NavItem[] = [
    {
      to: "/hr/my-attendance",
      label: "My Attendance",
      icon: CalendarDays,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.attendance.self.read") ||
          user.permissions.includes("hr.attendance.self.punch")),
    },
    {
      to: "/hr/attendance",
      label: "Attendance Muster",
      icon: CalendarCheck2,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.attendance.read") ||
          user.permissions.includes("hr.attendance.team.read")),
    },
    {
      to: "/hr/attendance/regularizations",
      label: "Regularizations",
      icon: ClipboardCheck,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.attendance.self.regularize") ||
          user.permissions.includes("hr.attendance.approve") ||
          user.permissions.includes("hr.attendance.manage")),
    },
    {
      to: "/hr/my-leaves",
      label: "My Leaves",
      icon: CalendarDays,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.leave.self.read") ||
          user.permissions.includes("hr.leave.self.apply")),
    },
    {
      to: "/hr/leaves",
      label: "Leave Management",
      icon: ClipboardList,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.leave.read") ||
          user.permissions.includes("hr.leave.team.read") ||
          user.permissions.includes("hr.leave.approve") ||
          user.permissions.includes("hr.leave.manage")),
    },
    {
      to: "/hr/leaves/policies",
      label: "Leave Policies",
      icon: ShieldCheck,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.leave.manage")),
    },
    {
      to: "/hr/my-payslips",
      label: "My Payslips",
      icon: FileText,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.payslip.self.read")),
    },
    {
      to: "/hr/payroll",
      label: "Payroll Runs",
      icon: IndianRupee,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.payroll.read")),
    },
    {
      to: "/hr/salary-structures",
      label: "Salary Structures",
      icon: Wallet,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.payroll.read") ||
          user.permissions.includes("hr.payroll.prepare")),
    },
    {
      to: "/hr/advances",
      label: "Employee Advances",
      icon: ClipboardCheck,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.payroll.read") ||
          user.permissions.includes("hr.advance.manage") ||
          user.permissions.includes("hr.advance.approve")),
    },
    {
      to: "/hr/payroll/settings",
      label: "Statutory Settings",
      icon: Cog,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.payroll.read") ||
          user.permissions.includes("hr.payroll.prepare")),
    },
    {
      to: "/hr/employees",
      label: "HR Employees",
      icon: Users,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.employee.read")),
    },
    {
      to: "/hr/masters",
      label: "HR Masters & Shifts",
      icon: Clock,
      visible:
        isModuleEnabled("hr") &&
        (user.permissions.includes("system.access.all") ||
          user.permissions.includes("hr.master.manage") ||
          user.permissions.includes("hr.employee.read")),
    },
  ];

  const overview: NavItem = {
    to: "/",
    label: "Overview",
    icon: LayoutDashboard,
    visible: true,
  };
  const approvals: NavItem = {
    to: "/approvals",
    label: "Approvals Inbox",
    icon: ClipboardCheck,
    visible: true,
    badge:
      (pendingApprovals.data?.total ?? 0) > 0
        ? pendingApprovals.data!.total
        : undefined,
  };
  const notifications: NavItem = {
    to: "/notifications",
    label: "Notifications",
    icon: Bell,
    visible: true,
  };
  const projects: NavItem = {
    to: "/projects",
    label: "Projects",
    icon: FolderKanban,
    visible: isModuleEnabled("projects") && user.permissions.includes("project.read"),
  };
  const inventory: NavItem = {
    to: "/inventory",
    label: "Inventory & Warehouses",
    icon: Boxes,
    visible:
      isModuleEnabled("inventory") &&
      (user.permissions.includes("system.access.all") ||
        user.permissions.includes("inventory.stock.read") ||
        user.permissions.includes("inventory.warehouse.read")),
  };

  // Filter Items based on live search query
  const query = searchQuery.trim().toLowerCase();
  const isSearching = query.length > 0;

  const matchesSearch = (item: NavItem) =>
    !isSearching || item.label.toLowerCase().includes(query);

  const filteredOverview = matchesSearch(overview) ? overview : null;
  const filteredApprovals = matchesSearch(approvals) ? approvals : null;
  const filteredNotifications = matchesSearch(notifications)
    ? notifications
    : null;
  const filteredProjects = projects.visible && matchesSearch(projects) ? projects : null;
  const filteredInventory = inventory.visible && matchesSearch(inventory) ? inventory : null;

  const filterGroupItems = (items: NavItem[]) =>
    items.filter((item) => item.visible && matchesSearch(item));

  const filteredCrm = filterGroupItems(crm);
  const filteredMasters = filterGroupItems(masters);
  const filteredEngineering = filterGroupItems(engineering);
  const filteredProcurement = filterGroupItems(procurement);
  const filteredFinance = filterGroupItems(finance);
  const filteredAmc = filterGroupItems(amc);
  const filteredHr = filterGroupItems(hr);
  const filteredAdmin = filterGroupItems(admin);

  const totalVisibleMatches =
    (filteredOverview ? 1 : 0) +
    (filteredApprovals ? 1 : 0) +
    (filteredNotifications ? 1 : 0) +
    (filteredProjects ? 1 : 0) +
    (filteredInventory ? 1 : 0) +
    filteredCrm.length +
    filteredMasters.length +
    filteredEngineering.length +
    filteredProcurement.length +
    filteredFinance.length +
    filteredAmc.length +
    filteredHr.length +
    filteredAdmin.length;

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "17.5rem",
          "--sidebar-width-icon": "4.25rem",
        } as CSSProperties
      }
    >
      <Sidebar
        collapsible="icon"
        variant="inset"
        className="border-r border-sidebar-border/70"
      >
        {/* Brand Header */}
        <SidebarHeader className="p-3 pb-2 space-y-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                asChild
                tooltip={tradeName ? `${tradeName} Operations` : "Operations Portal"}
                className="h-11 rounded-xl transition-colors hover:bg-sidebar-accent/80 group-data-[collapsible=icon]:p-0"
              >
                <NavLink to="/" className="flex items-center gap-3">
                  <CompanyLogoMark
                    logoUrl={logoUrl}
                    companyName={companyName || tradeName || "Company"}
                    size="sm"
                    variant="sidebar"
                    className="group-data-[collapsible=icon]:hidden"
                  />
                  <CompanyLogoMark
                    logoUrl={logoUrl}
                    companyName={companyName || tradeName || "Company"}
                    compact={true}
                    size="sm"
                    variant="sidebar"
                    className="hidden group-data-[collapsible=icon]:grid"
                  />
                  <div className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                    {isLoaded ? (
                      <span className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
                        {tradeName}
                      </span>
                    ) : (
                      <Skeleton className="h-4 w-24" />
                    )}
                    <span className="truncate text-xs font-medium text-muted-foreground flex items-center gap-1.5 mt-0.5">
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      Operations Portal
                    </span>
                  </div>
                </NavLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>

          {/* Interactive Live Search Bar */}
          <div className="relative group-data-[collapsible=icon]:hidden">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground/70" />
            <Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Quick search routes…"
              className="h-8.5 w-full rounded-lg border-sidebar-border/70 bg-sidebar-accent/40 pl-8 pr-12 text-xs placeholder:text-muted-foreground/50 transition-all focus-visible:bg-background focus-visible:ring-1 focus-visible:ring-primary/40"
            />
            <div className="absolute right-2 top-2 flex items-center gap-1">
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="flex size-4.5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          </div>
        </SidebarHeader>

        <SidebarSeparator className="mx-3" />

        {/* Navigation Body */}
        <SidebarContent className="px-2 py-2 overflow-y-auto">
          {isSearching && totalVisibleMatches === 0 ? (
            <div className="p-4 text-center space-y-2 group-data-[collapsible=icon]:hidden">
              <p className="text-xs text-muted-foreground">
                No matches for "{searchQuery}"
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-[11px] font-medium text-primary hover:underline"
              >
                Clear search
              </button>
            </div>
          ) : (
            <SidebarGroup className="p-0 space-y-1">
              <SidebarGroupLabel className="px-2 text-[10px] font-semibold tracking-wider uppercase text-sidebar-foreground/50 group-data-[collapsible=icon]:hidden">
                {isSearching
                  ? `Matching Results (${totalVisibleMatches})`
                  : "Navigation"}
              </SidebarGroupLabel>

              <SidebarGroupContent>
                <SidebarMenu>
                  {filteredOverview && (
                    <NavigationLink item={filteredOverview} />
                  )}
                  {filteredApprovals && (
                    <NavigationLink item={filteredApprovals} />
                  )}
                  {filteredNotifications && (
                    <NavigationLink item={filteredNotifications} />
                  )}
                  {filteredProjects && (
                    <NavigationLink item={filteredProjects} />
                  )}
                  {filteredInventory && (
                    <NavigationLink item={filteredInventory} />
                  )}

                  {filteredCrm.length > 0 && (
                    <NavigationGroup
                      label="CRM & Sales"
                      icon={BriefcaseBusiness}
                      items={filteredCrm}
                      openByDefault
                      isSearching={isSearching}
                    />
                  )}

                  {filteredEngineering.length > 0 && (
                    <NavigationGroup
                      label="Engineering"
                      icon={DraftingCompass}
                      items={filteredEngineering}
                      openByDefault
                      isSearching={isSearching}
                    />
                  )}

                  {filteredProcurement.length > 0 && (
                    <NavigationGroup
                      label="Procurement"
                      icon={ShoppingCart}
                      items={filteredProcurement}
                      openByDefault
                      isSearching={isSearching}
                    />
                  )}

                  {filteredFinance.length > 0 && (
                    <NavigationGroup
                      label="Finance & Tally"
                      icon={IndianRupee}
                      items={filteredFinance}
                      openByDefault
                      isSearching={isSearching}
                    />
                  )}

                  {filteredAmc.length > 0 && (
                    <NavigationGroup
                      label="AMC & Service"
                      icon={Wrench}
                      items={filteredAmc}
                      openByDefault
                      isSearching={isSearching}
                    />
                  )}

                  {filteredHr.length > 0 && (
                    <NavigationGroup
                      label="HR & People"
                      icon={Users}
                      items={filteredHr}
                      isSearching={isSearching}
                    />
                  )}

                  {filteredMasters.length > 0 && (
                    <NavigationGroup
                      label="Masters Catalogue"
                      icon={Boxes}
                      items={filteredMasters}
                      isSearching={isSearching}
                    />
                  )}

                  {filteredAdmin.length > 0 && (
                    <NavigationGroup
                      label="Administration"
                      icon={ShieldCheck}
                      items={filteredAdmin}
                      isSearching={isSearching}
                    />
                  )}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}
        </SidebarContent>

        <SidebarSeparator className="mx-3" />

        {/* User Footer Profile */}
        <SidebarFooter className="p-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton
                    size="lg"
                    tooltip={user.name}
                    className="h-12 rounded-xl transition-colors hover:bg-sidebar-accent/80 data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:p-0"
                  >
                    <Avatar className="size-8 rounded-lg border border-primary/20">
                      <AvatarFallback className="rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                        {initials(user.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                      <span className="truncate text-xs font-semibold text-sidebar-foreground">
                        {user.name}
                      </span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {user.email}
                      </span>
                    </div>
                    <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground/70 group-data-[collapsible=icon]:hidden" />
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="right"
                  align="end"
                  sideOffset={12}
                  className="w-60 rounded-xl p-1.5 shadow-xl"
                >
                  <DropdownMenuLabel className="p-2 font-normal">
                    <div className="flex flex-col space-y-1">
                      <p className="text-xs font-semibold leading-none">
                        {user.name}
                      </p>
                      <p className="text-[11px] leading-none text-muted-foreground">
                        {user.email}
                      </p>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => navigate("/account")}
                    className="cursor-pointer gap-2 rounded-lg text-xs"
                  >
                    <UserRound className="size-4" />
                    <span>My account</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={logoutMutation.isPending}
                    variant="destructive"
                    onClick={() => logoutMutation.mutate()}
                    className="cursor-pointer gap-2 rounded-lg text-xs"
                  >
                    <LogOut className="size-4" />
                    <span>
                      {logoutMutation.isPending ? "Signing out…" : "Sign out"}
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <CommandPalette
        user={user}
        open={commandOpen}
        onOpenChange={setCommandOpen}
      />

      {/* Main Content Area */}
      <MainShellArea
        user={user}
        pageTitle={pageTitle}
        onOpenCommand={() => setCommandOpen(true)}
      />
    </SidebarProvider>
  );
}
