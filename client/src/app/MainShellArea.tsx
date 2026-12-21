import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, Outlet } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useAtom } from "jotai";
import { ChevronRight, Home, Laptop, LogOut, Moon, Sun, UserRound } from "lucide-react";

import { clearSessionCache, logout, type CurrentUser } from "@/api/auth";
import { useCompanyProfile } from "@/hooks/useCompanyProfile";
import { CommandPaletteTrigger } from "@/components/CommandPalette";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { NotificationBell } from "@/features/notifications/NotificationBell";
import { TRANSITION_FAST } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { themeAtom, type ThemePreference } from "@/store/theme";

const routeLabels: Record<string, string> = {
  crm: "CRM & Sales",
  leads: "Leads",
  customers: "Customers",
  "follow-ups": "Follow-ups",
  opportunities: "Opportunities",
  engineering: "Engineering",
  "design-jobs": "Design Jobs",
  boq: "Technical BOQ",
  boqs: "Technical BOQs",
  quotations: "Quotations",
  projects: "Projects",
  hub: "Project Hub",
  procurement: "Procurement",
  requisitions: "Requisitions",
  fulfillment: "Quotation Fulfillment",
  "purchase-orders": "Purchase Orders",
  "substitution-reviews": "Technical Reviews",
  masters: "Master Catalogue",
  items: "Items",
  vendors: "Vendors",
  "item-families": "Item Families",
  brands: "Brands & Makes",
  "item-categories": "Item Categories",
  units: "Units",
  "boq-templates": "BOQ Templates",
  inventory: "Inventory",
  finance: "Finance & Tally",
  invoices: "Customer Invoices",
  receipts: "Receipts",
  "vendor-bills": "Vendor Bills",
  "tally-exports": "Tally Exports",
  amc: "AMC & Service",
  contracts: "AMC Contracts",
  visits: "PM Visits",
  tickets: "Breakdown Tickets",
  templates: "Checking Templates",
  admin: "Administration",
  employees: "Employees",
  roles: "Roles & Permissions",
  branches: "Branches",
  "audit-logs": "Audit Logs",
  jobs: "Background Jobs",
  "company-settings": "Company & PDF Settings",
  approvals: "Approvals Inbox",
  notifications: "Notifications",
  account: "Account",
};

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function DynamicBreadcrumbs({ pathname }: { pathname: string }) {
  const segments = pathname.split("/").filter(Boolean);

  if (segments.length === 0) {
    return (
      <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <Home className="size-3.5 text-primary" />
        Dashboard Overview
      </span>
    );
  }

  return (
    <nav aria-label="Breadcrumbs" className="flex min-w-0 items-center gap-1.5 text-xs">
      <Link
        to="/"
        className="flex shrink-0 items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
      >
        <Home className="size-3.5" />
        <span>Home</span>
      </Link>

      {segments.map((segment, index) => {
        const path = `/${segments.slice(0, index + 1).join("/")}`;
        const isLast = index === segments.length - 1;
        const isUUID = /^[0-9a-fA-F-]{16,}$/.test(segment);
        const label = isUUID
          ? "Detail"
          : routeLabels[segment] || segment.replace(/-/g, " ");

        return (
          <React.Fragment key={path}>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/50" />
            {isLast ? (
              <span className="max-w-[180px] truncate font-semibold capitalize text-foreground">
                {label}
              </span>
            ) : (
              <Link
                to={path}
                className="max-w-[140px] truncate capitalize text-muted-foreground transition-colors hover:text-foreground"
              >
                {label}
              </Link>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export function MainShellArea({
  user,
  pageTitle,
  onOpenCommand,
}: {
  user: CurrentUser;
  pageTitle: string;
  onOpenCommand: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [theme, setTheme] = useAtom(themeAtom);
  const { tradeName } = useCompanyProfile(user.id);
  const [isOnline, setIsOnline] = React.useState(
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: async () => {
      await clearSessionCache(queryClient);
      await navigate("/login", { replace: true });
    },
  });

  React.useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const themeOptions: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
    { value: "light", label: "Light theme", icon: Sun },
    { value: "dark", label: "Dark theme", icon: Moon },
    { value: "system", label: "System theme", icon: Laptop },
  ];

  return (
    <SidebarInset className="min-w-0 flex-1 flex flex-col overflow-x-hidden bg-background">
      {/* Responsive Sticky App Bar */}
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background/95 px-3 backdrop-blur sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <SidebarTrigger className="size-10 shrink-0 -ml-1 md:size-8" />
          <span className="truncate text-sm font-semibold text-foreground md:hidden">
            {pageTitle}
          </span>
          <div className="hidden min-w-0 items-center gap-2.5 md:flex">
            <div className="h-4 w-px shrink-0 bg-border/70" />
            <DynamicBreadcrumbs pathname={location.pathname} />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <CommandPaletteTrigger onClick={onOpenCommand} />

          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="hidden select-none items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] text-muted-foreground md:flex">
                  <span
                    className={cn(
                      "size-2 rounded-full transition-colors",
                      isOnline
                        ? "bg-emerald-500 animate-pulse"
                        : "bg-rose-500",
                    )}
                  />
                  <span className="hidden font-sans text-xs xl:inline">
                    {isOnline ? "Live" : "Offline"}
                  </span>
                </div>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">
                {isOnline
                  ? tradeName
                    ? `Connected to ${tradeName} backend`
                    : "Connected to backend"
                  : "Disconnected — Reconnecting…"}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>

          <div className="hidden h-4 w-px bg-border/60 md:block" />

          <NotificationBell />
          <ThemeToggle className="hidden md:inline-flex" />

          {/* Compact Mobile Account & Theme Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Account and theme menu"
                className="size-9 shrink-0 rounded-full md:hidden"
              >
                <Avatar className="size-7 rounded-full border border-primary/20">
                  <AvatarFallback className="rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                    {initials(user.name)}
                  </AvatarFallback>
                </Avatar>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 rounded-xl p-1.5">
              <DropdownMenuLabel className="p-2 font-normal">
                <p className="truncate text-xs font-semibold">{user.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <div className="px-2 py-1.5">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Theme
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {themeOptions.map(({ value, label, icon: Icon }) => (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant={theme === value ? "secondary" : "ghost"}
                      aria-label={label}
                      onClick={() => setTheme(value)}
                      className="h-7 px-2 text-[11px]"
                    >
                      <Icon className="size-3.5" />
                    </Button>
                  ))}
                </div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => navigate("/account")}
                className="cursor-pointer gap-2 rounded-lg text-xs"
              >
                <UserRound className="size-3.5" />
                <span>My account</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={logoutMutation.isPending}
                variant="destructive"
                onClick={() => logoutMutation.mutate()}
                className="cursor-pointer gap-2 rounded-lg text-xs"
              >
                <LogOut className="size-3.5" />
                <span>{logoutMutation.isPending ? "Signing out…" : "Sign out"}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-3 sm:p-4 md:p-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={TRANSITION_FAST}
            className="w-full"
          >
            <Outlet context={{ user }} />
          </motion.div>
        </AnimatePresence>
      </main>
    </SidebarInset>
  );
}
