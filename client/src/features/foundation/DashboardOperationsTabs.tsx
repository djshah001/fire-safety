import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CalendarCheck2,
  ClipboardCheck,
  FileWarning,
  IndianRupee,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Wrench,
} from "lucide-react";

import type { DashboardSummary } from "@/api/platform";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { TabsContent } from "@/components/ui/tabs";

function KpiTile({
  label,
  value,
  sub,
  href,
  attention = false,
}: {
  label: string;
  value: string | number;
  sub: string;
  href: string;
  attention?: boolean;
}) {
  return (
    <Link to={href} className="block outline-hidden group">
      <Card
        className={
          attention
            ? "border-amber-500/40 bg-amber-500/[0.03] hover:border-primary/50"
            : "hover:border-primary/40"
        }
      >
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {label}
            </span>
            <ArrowRight className="size-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
            {value}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{sub}</p>
        </CardContent>
      </Card>
    </Link>
  );
}

export function DashboardP6ToP10KpiRow({
  summary,
}: {
  summary: DashboardSummary | undefined;
}) {
  if (!summary) return null;
  return (
    <section
      aria-label="Operations & Commercial KPIs"
      className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4"
    >
      <KpiTile
        label="Pending Approvals"
        value={summary.core.pendingApprovalsCount}
        sub={
          summary.core.escalatedApprovalsCount > 0
            ? `${summary.core.escalatedApprovalsCount} escalated >= 2 business days`
            : "Unified inbox eligible for your review"
        }
        href="/approvals"
        attention={summary.core.pendingApprovalsCount > 0}
      />

      {summary.store && (
        <KpiTile
          label="Store & Dispatch"
          value={summary.store.openMirCount + summary.store.pendingPodChallansCount}
          sub={`${summary.store.lowStockItemsCount} low-stock alerts · ${summary.store.discrepancyChallansCount} discrepancies`}
          href="/inventory"
          attention={
            summary.store.lowStockItemsCount > 0 ||
            summary.store.discrepancyChallansCount > 0
          }
        />
      )}

      {summary.executionQuality && (
        <KpiTile
          label="Execution & Snags"
          value={
            summary.executionQuality.pendingDprCount +
            summary.executionQuality.openCriticalMajorSnagsCount
          }
          sub={`${summary.executionQuality.pendingDprCount} DPRs · ${summary.executionQuality.expiringNocCount} expiring NOCs`}
          href="/projects"
          attention={
            summary.executionQuality.openCriticalMajorSnagsCount > 0 ||
            summary.executionQuality.expiringNocCount > 0
          }
        />
      )}

      {summary.finance && (
        <KpiTile
          label="Finance Receivables"
          value={`INR ${summary.finance.overdueInvoicesAmount}`}
          sub={`${summary.finance.overdueInvoicesCount} overdue invoices · ${summary.finance.billableMilestonesCount} ready to bill`}
          href="/finance/invoices"
          attention={summary.finance.overdueInvoicesCount > 0}
        />
      )}

      {summary.amc && (
        <KpiTile
          label="AMC & Service"
          value={summary.amc.upcomingAmcVisitsCount + summary.amc.openBreakdownTicketsCount}
          sub={`${summary.amc.upcomingAmcVisitsCount} visits (14d) · ${summary.amc.openBreakdownTicketsCount} open tickets`}
          href="/amc/contracts"
          attention={summary.amc.openBreakdownTicketsCount > 0}
        />
      )}
    </section>
  );
}

export function DashboardP6ToP10TabsContent({
  summary,
}: {
  summary: DashboardSummary | undefined;
}) {
  if (!summary) return null;

  return (
    <>
      {summary.store && (
        <TabsContent value="store" className="space-y-4 outline-hidden">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiTile
              label="Low-Stock Threshold Alerts"
              value={summary.store.lowStockItemsCount}
              sub="Warehouse SKUs at or below min threshold"
              href="/inventory"
              attention={summary.store.lowStockItemsCount > 0}
            />
            <KpiTile
              label="Open Material Issue Requests"
              value={summary.store.openMirCount}
              sub="MIRs awaiting warehouse dispatch"
              href="/inventory"
            />
            <KpiTile
              label="Pending Site POD Challans"
              value={summary.store.pendingPodChallansCount}
              sub="Dispatched challans awaiting POD verification"
              href="/projects"
            />
            <KpiTile
              label="Transit Discrepancies"
              value={summary.store.discrepancyChallansCount}
              sub="Challan shortages or damages to resolve"
              href="/inventory"
              attention={summary.store.discrepancyChallansCount > 0}
            />
          </div>
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Boxes className="size-4 text-primary" />
                  Store &amp; Logistics Control
                </CardTitle>
                <CardDescription>
                  Manage warehouse ledger balances, MIR dispatches, stock transfers, and replenishment queues.
                </CardDescription>
              </div>
              <Button asChild size="sm">
                <Link to="/inventory">Open Inventory Ledger</Link>
              </Button>
            </CardHeader>
          </Card>
        </TabsContent>
      )}

      {summary.executionQuality && (
        <TabsContent value="execution" className="space-y-4 outline-hidden">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <KpiTile
              label="DPRs Pending Review"
              value={summary.executionQuality.pendingDprCount}
              sub="Submitted Daily Progress Reports"
              href="/approvals?module=execution"
              attention={summary.executionQuality.pendingDprCount > 0}
            />
            <KpiTile
              label="Delays & Variations"
              value={summary.executionQuality.pendingDelayVariationCount}
              sub="Awaiting schedule/baseline review"
              href="/approvals?module=execution"
            />
            <KpiTile
              label="Critical / Major Snags"
              value={summary.executionQuality.openCriticalMajorSnagsCount}
              sub="Open punch items blocking handover"
              href="/projects"
              attention={summary.executionQuality.openCriticalMajorSnagsCount > 0}
            />
            <KpiTile
              label="Ready For Handover"
              value={summary.executionQuality.projectsReadyForHandoverCount}
              sub="Projects awaiting statutory certification"
              href="/projects"
            />
            <KpiTile
              label="Expiring Fire NOCs (60d)"
              value={summary.executionQuality.expiringNocCount}
              sub="Accepted NOCs nearing expiry"
              href="/projects"
              attention={summary.executionQuality.expiringNocCount > 0}
            />
          </div>
        </TabsContent>
      )}

      {summary.finance && (
        <TabsContent value="finance" className="space-y-4 outline-hidden">
          <div className="grid gap-4 sm:grid-cols-3">
            <KpiTile
              label="Billable Milestones Ready"
              value={summary.finance.billableMilestonesCount}
              sub="Completed project milestones & due AMC installments"
              href="/finance/invoices"
              attention={summary.finance.billableMilestonesCount > 0}
            />
            <KpiTile
              label="Overdue Customer Invoices"
              value={summary.finance.overdueInvoicesCount}
              sub={`Outstanding INR ${summary.finance.overdueInvoicesAmount}`}
              href="/finance/invoices"
              attention={summary.finance.overdueInvoicesCount > 0}
            />
            <KpiTile
              label="Overdue Vendor Bills"
              value={summary.finance.overdueVendorBillsCount}
              sub={`Payable INR ${summary.finance.overdueVendorBillsAmount}`}
              href="/finance/vendor-bills"
              attention={summary.finance.overdueVendorBillsCount > 0}
            />
          </div>
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2 text-sm">
                <IndianRupee className="size-4 text-primary" />
                <span>Manage customer invoices, cash/non-cash receipts, 3-way bill matching, and Tally exports.</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to="/finance/receipts">Receipts</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/finance/vendor-bills">Vendor Bills</Link>
                </Button>
                <Button asChild size="sm">
                  <Link to="/finance/tally-exports">Tally Export</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      )}

      {summary.amc && (
        <TabsContent value="amc" className="space-y-4 outline-hidden">
          <div className="grid gap-4 sm:grid-cols-3">
            <KpiTile
              label="Upcoming PM Visits (14d)"
              value={summary.amc.upcomingAmcVisitsCount}
              sub="Scheduled preventive maintenance visits"
              href="/amc/visits"
            />
            <KpiTile
              label="Open Breakdown Tickets"
              value={summary.amc.openBreakdownTicketsCount}
              sub="Reactive complaints needing resolution"
              href="/amc/tickets"
              attention={summary.amc.openBreakdownTicketsCount > 0}
            />
            <KpiTile
              label="Expiring AMC Contracts (60d)"
              value={summary.amc.expiringAmcContractsCount}
              sub="Active contracts due for renewal"
              href="/amc/contracts"
              attention={summary.amc.expiringAmcContractsCount > 0}
            />
          </div>
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2 text-sm">
                <Wrench className="size-4 text-primary" />
                <span>Track installed fire safety assets, preventive checklists, spares, and complaint SLAs.</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to="/amc/visits">PM Visits</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/amc/tickets">Tickets</Link>
                </Button>
                <Button asChild size="sm">
                  <Link to="/amc/contracts">Contracts</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      )}
    </>
  );
}

export function DashboardAlertsStrip({
  summary,
}: {
  summary: DashboardSummary | undefined;
}) {
  if (!summary) return null;
  const alerts: Array<{ label: string; count: number; href: string; icon: typeof AlertTriangle }> = [];
  if (summary.core.pendingApprovalsCount > 0) {
    alerts.push({
      label: "Pending Approvals in Inbox",
      count: summary.core.pendingApprovalsCount,
      href: "/approvals",
      icon: ClipboardCheck,
    });
  }
  if ((summary.store?.lowStockItemsCount ?? 0) > 0) {
    alerts.push({
      label: "Low Stock Threshold Alerts",
      count: summary.store!.lowStockItemsCount,
      href: "/inventory",
      icon: Truck,
    });
  }
  if ((summary.executionQuality?.openCriticalMajorSnagsCount ?? 0) > 0) {
    alerts.push({
      label: "Open Critical/Major Snags",
      count: summary.executionQuality!.openCriticalMajorSnagsCount,
      href: "/projects",
      icon: ShieldAlert,
    });
  }
  if ((summary.executionQuality?.expiringNocCount ?? 0) > 0) {
    alerts.push({
      label: "Expiring Fire Dept NOCs (60d)",
      count: summary.executionQuality!.expiringNocCount,
      href: "/projects",
      icon: FileWarning,
    });
  }
  if ((summary.finance?.overdueInvoicesCount ?? 0) > 0) {
    alerts.push({
      label: "Overdue Customer Invoices",
      count: summary.finance!.overdueInvoicesCount,
      href: "/finance/invoices",
      icon: IndianRupee,
    });
  }
  if ((summary.amc?.openBreakdownTicketsCount ?? 0) > 0) {
    alerts.push({
      label: "Open AMC Breakdown Tickets",
      count: summary.amc!.openBreakdownTicketsCount,
      href: "/amc/tickets",
      icon: CalendarCheck2,
    });
  }
  if ((summary.amc?.expiringAmcContractsCount ?? 0) > 0) {
    alerts.push({
      label: "Expiring AMC Contracts (60d)",
      count: summary.amc!.expiringAmcContractsCount,
      href: "/amc/contracts",
      icon: ShieldCheck,
    });
  }

  if (alerts.length === 0) return null;

  return (
    <Card className="border-amber-500/30 bg-amber-500/[0.03]">
      <CardHeader className="py-3 px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-600" />
            <CardTitle className="text-sm font-semibold">
              Cross-Module Operational Alerts
            </CardTitle>
          </div>
          <Button asChild size="sm" variant="outline" className="h-7 text-xs">
            <Link to="/approvals">Open Unified Approvals Inbox</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2 px-4 pb-4">
        {alerts.map((a) => {
          const Icon = a.icon;
          return (
            <Button key={a.label} asChild variant="outline" size="sm" className="h-8 gap-2 text-xs">
              <Link to={a.href}>
                <Icon className="size-3.5 text-amber-600" />
                <span>{a.label}</span>
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {a.count}
                </Badge>
              </Link>
            </Button>
          );
        })}
      </CardContent>
    </Card>
  );
}
