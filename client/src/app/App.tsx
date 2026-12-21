import { lazy, Suspense } from "react";
import { createBrowserRouter, Link, RouterProvider } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RouteErrorPage } from "@/components/feedback/RouteErrorPage";
import { ModuleRoute } from "@/app/ModuleRoute";

const DashboardPage = lazy(() =>
  import("@/features/foundation/DashboardPage").then((module) => ({
    default: module.DashboardPage,
  })),
);
const EmployeesPage = lazy(() =>
  import("@/features/admin/EmployeesPage").then((module) => ({
    default: module.EmployeesPage,
  })),
);
const RolesPage = lazy(() =>
  import("@/features/admin/RolesPage").then((module) => ({
    default: module.RolesPage,
  })),
);
const BranchesPage = lazy(() =>
  import("@/features/admin/BranchesPage").then((module) => ({
    default: module.BranchesPage,
  })),
);
const HolidaysPage = lazy(() =>
  import("@/features/admin/HolidaysPage").then((module) => ({
    default: module.HolidaysPage,
  })),
);
const ProjectSystemPacksPage = lazy(() =>
  import("@/features/admin/ProjectSystemPacksPage").then((module) => ({
    default: module.ProjectSystemPacksPage,
  })),
);
const AuditLogsPage = lazy(() =>
  import("@/features/admin/AuditLogsPage").then((module) => ({
    default: module.AuditLogsPage,
  })),
);
const BackgroundJobsPage = lazy(() =>
  import("@/features/admin/BackgroundJobsPage").then((module) => ({
    default: module.BackgroundJobsPage,
  })),
);
const CompanySettingsPage = lazy(() =>
  import("@/features/admin/CompanySettingsPage").then((module) => ({
    default: module.CompanySettingsPage,
  })),
);
const ApprovalsInboxPage = lazy(() =>
  import("@/features/platform/ApprovalsInboxPage").then((module) => ({
    default: module.ApprovalsInboxPage,
  })),
);
const LoginPage = lazy(() =>
  import("@/features/auth/LoginPage").then((module) => ({
    default: module.LoginPage,
  })),
);
const ProtectedLayout = lazy(() =>
  import("@/features/auth/ProtectedLayout").then((module) => ({
    default: module.ProtectedLayout,
  })),
);
const AccountPage = lazy(() =>
  import("@/features/auth/AccountPage").then((module) => ({
    default: module.AccountPage,
  })),
);
const ForgotPasswordPage = lazy(() =>
  import("@/features/auth/PasswordResetPages").then((module) => ({
    default: module.ForgotPasswordPage,
  })),
);
const ResetPasswordPage = lazy(() =>
  import("@/features/auth/PasswordResetPages").then((module) => ({
    default: module.ResetPasswordPage,
  })),
);
const CustomersPage = lazy(() =>
  import("@/features/crm/CustomersPage").then((module) => ({
    default: module.CustomersPage,
  })),
);
const CustomerDetailPage = lazy(() =>
  import("@/features/crm/CustomerDetailPage").then((module) => ({
    default: module.CustomerDetailPage,
  })),
);
const LeadsPage = lazy(() =>
  import("@/features/crm/LeadsPage").then((module) => ({
    default: module.LeadsPage,
  })),
);
const OpportunitiesPage = lazy(() =>
  import("@/features/crm/OpportunitiesPage").then((module) => ({
    default: module.OpportunitiesPage,
  })),
);
const FollowUpsPage = lazy(() => import('@/features/crm/FollowUpsPage').then((module) => ({ default: module.FollowUpsPage })));
const MasterDataPage = lazy(() => import('@/features/masters/MasterDataPage').then((module) => ({ default: module.MasterDataPage })));
const DesignJobsPage = lazy(() => import('@/features/engineering/DesignJobsPage').then((module) => ({ default: module.DesignJobsPage })));
const DesignJobPage = lazy(() => import('@/features/engineering/DesignJobPage').then((module) => ({ default: module.DesignJobPage })));
const BoqWorkspacePage = lazy(() => import('@/features/engineering/BoqWorkspacePage').then((module) => ({ default: module.BoqWorkspacePage })));
const BoqQueuePage = lazy(() => import('@/features/engineering/BoqQueuePage').then((module) => ({ default: module.BoqQueuePage })));
const BoqTemplatesPage = lazy(() => import('@/features/engineering/BoqTemplatesPage').then((module) => ({ default: module.BoqTemplatesPage })));
const BoqTemplateBuilderPage = lazy(() => import('@/features/engineering/BoqTemplateBuilderPage').then((module) => ({ default: module.BoqTemplateBuilderPage })));
const QuotationQueuePage = lazy(() => import('@/features/engineering/QuotationQueuePage').then((module) => ({ default: module.QuotationQueuePage })));
const QuotationWorkspacePage = lazy(() => import('@/features/engineering/QuotationWorkspacePage').then((module) => ({ default: module.QuotationWorkspacePage })));
const NotificationsPage = lazy(() => import('@/features/notifications/NotificationsPage').then((module) => ({ default: module.NotificationsPage })));
const ProjectsPage = lazy(() => import('@/features/projects/ProjectsPage').then((module) => ({ default: module.ProjectsPage })));
const ProjectPage = lazy(() => import('@/features/projects/ProjectPage').then((module) => ({ default: module.ProjectPage })));
const RequisitionsPage = lazy(() => import('@/features/procurement/RequisitionsPage').then((module) => ({ default: module.RequisitionsPage })));
const RequisitionWorkspacePage = lazy(() => import('@/features/procurement/RequisitionWorkspacePage').then((module) => ({ default: module.RequisitionWorkspacePage })));
const SubstitutionReviewsPage = lazy(() => import('@/features/procurement/SubstitutionReviewsPage').then((module) => ({ default: module.SubstitutionReviewsPage })));
const SubstitutionReviewWorkspacePage = lazy(() => import('@/features/procurement/SubstitutionReviewWorkspacePage').then((module) => ({ default: module.SubstitutionReviewWorkspacePage })));
const PurchaseOrdersPage = lazy(() => import('@/features/procurement/PurchaseOrdersPage').then((module) => ({ default: module.PurchaseOrdersPage })));
const PurchaseOrderWorkspacePage = lazy(() => import('@/features/procurement/PurchaseOrderWorkspacePage').then((module) => ({ default: module.PurchaseOrderWorkspacePage })));
const QuotationFulfillmentPage = lazy(() => import('@/features/procurement/QuotationFulfillmentPage').then((module) => ({ default: module.QuotationFulfillmentPage })));
const InventoryStockPage = lazy(() => import('@/features/inventory/InventoryStockPage').then((module) => ({ default: module.InventoryStockPage })));
const FinanceInvoicesPage = lazy(() => import('@/features/finance/FinanceInvoicesPage').then((module) => ({ default: module.FinanceInvoicesPage })));
const FinanceReceiptsPage = lazy(() => import('@/features/finance/FinanceReceiptsPage').then((module) => ({ default: module.FinanceReceiptsPage })));
const FinanceVendorBillsPage = lazy(() => import('@/features/finance/FinanceVendorBillsPage').then((module) => ({ default: module.FinanceVendorBillsPage })));
const TallyExportPage = lazy(() => import('@/features/finance/TallyExportPage').then((module) => ({ default: module.TallyExportPage })));
const AmcContractsPage = lazy(() => import('@/features/amc/AmcContractsPage').then((module) => ({ default: module.AmcContractsPage })));
const AmcContractWorkspacePage = lazy(() => import('@/features/amc/AmcContractWorkspacePage').then((module) => ({ default: module.AmcContractWorkspacePage })));
const AmcVisitsPage = lazy(() => import('@/features/amc/AmcVisitsPage').then((module) => ({ default: module.AmcVisitsPage })));
const AmcTicketsPage = lazy(() => import('@/features/amc/AmcTicketsPage').then((module) => ({ default: module.AmcTicketsPage })));
const AmcChecklistTemplatesPage = lazy(() => import('@/features/amc/AmcChecklistTemplatesPage').then((module) => ({ default: module.AmcChecklistTemplatesPage })));
const AmcChecklistTemplateBuilderPage = lazy(() => import('@/features/amc/AmcChecklistTemplateBuilderPage').then((module) => ({ default: module.AmcChecklistTemplateBuilderPage })));
const PublicVendorRegistrationPage = lazy(() => import('@/features/masters/PublicVendorRegistrationPage').then((module) => ({ default: module.PublicVendorRegistrationPage })));
const PublicPriceSubmissionPage = lazy(() => import('@/features/procurement/PublicPriceSubmissionPage').then((module) => ({ default: module.PublicPriceSubmissionPage })));
const HrEmployeesPage = lazy(() => import('@/features/hr/HrEmployeesPage').then((module) => ({ default: module.HrEmployeesPage })));
const HrMastersPage = lazy(() => import('@/features/hr/HrMastersPage').then((module) => ({ default: module.HrMastersPage })));
const MyAttendancePage = lazy(() => import('@/features/hr/MyAttendancePage').then((module) => ({ default: module.MyAttendancePage })));
const AttendanceMusterPage = lazy(() => import('@/features/hr/AttendanceMusterPage').then((module) => ({ default: module.AttendanceMusterPage })));
const AttendanceRegularizationsPage = lazy(() => import('@/features/hr/AttendanceRegularizationsPage').then((module) => ({ default: module.AttendanceRegularizationsPage })));
const MyLeavesPage = lazy(() => import('@/features/hr/MyLeavesPage').then((module) => ({ default: module.MyLeavesPage })));
const LeaveManagementPage = lazy(() => import('@/features/hr/LeaveManagementPage').then((module) => ({ default: module.LeaveManagementPage })));
const LeavePoliciesPage = lazy(() => import('@/features/hr/LeavePoliciesPage').then((module) => ({ default: module.LeavePoliciesPage })));
const MyPayslipsPage = lazy(() => import('@/features/hr/MyPayslipsPage').then((module) => ({ default: module.MyPayslipsPage })));
const StatutorySettingsPage = lazy(() => import('@/features/hr/StatutorySettingsPage').then((module) => ({ default: module.StatutorySettingsPage })));
const SalaryStructuresPage = lazy(() => import('@/features/hr/SalaryStructuresPage').then((module) => ({ default: module.SalaryStructuresPage })));
const EmployeeAdvancesPage = lazy(() => import('@/features/hr/EmployeeAdvancesPage').then((module) => ({ default: module.EmployeeAdvancesPage })));
const PayrollRunsPage = lazy(() => import('@/features/hr/PayrollRunsPage').then((module) => ({ default: module.PayrollRunsPage })));
const PayrollRunDetailPage = lazy(() => import('@/features/hr/PayrollRunDetailPage').then((module) => ({ default: module.PayrollRunDetailPage })));

function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center bg-background p-6 text-foreground">
      <div className="max-w-md text-center">
        <p className="text-sm font-semibold text-primary">404</p>
        <h1 className="mt-2 text-2xl font-semibold">Page not found</h1>
        <p className="mt-2 text-muted-foreground">
          This route is not available in the current implementation.
        </p>
        <Button asChild className="mt-6" size="lg">
          <Link to="/">Return home</Link>
        </Button>
      </div>
    </main>
  );
}

const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/forgot-password", element: <ForgotPasswordPage /> },
      { path: "/reset-password", element: <ResetPasswordPage /> },
      { path: "/vendor-registration/:token", element: <ModuleRoute module="masters"><PublicVendorRegistrationPage /></ModuleRoute> },
      { path: "/vendor-price/:token", element: <ModuleRoute module="procurement"><PublicPriceSubmissionPage /></ModuleRoute> },
      {
        element: <ProtectedLayout />,
        errorElement: <RouteErrorPage />,
        children: [
          { path: "/", element: <DashboardPage /> },
          { path: "/approvals", element: <ApprovalsInboxPage /> },
          { path: "/admin/employees", element: <EmployeesPage /> },
          { path: "/admin/roles", element: <RolesPage /> },
          { path: "/admin/branches", element: <BranchesPage /> },
          { path: "/admin/holidays", element: <HolidaysPage /> },
          { path: "/admin/system-packs", element: <ProjectSystemPacksPage /> },
          { path: "/admin/audit-logs", element: <AuditLogsPage /> },
          { path: "/admin/jobs", element: <BackgroundJobsPage /> },
          { path: "/admin/company-settings", element: <CompanySettingsPage /> },
          { path: "/crm/customers", element: <ModuleRoute module="crm"><CustomersPage /></ModuleRoute> },
          { path: "/crm/customers/:id", element: <ModuleRoute module="crm"><CustomerDetailPage /></ModuleRoute> },
          { path: "/crm/leads", element: <ModuleRoute module="crm"><LeadsPage /></ModuleRoute> },
          { path: "/crm/follow-ups", element: <ModuleRoute module="crm"><FollowUpsPage /></ModuleRoute> },
          { path: "/crm/opportunities", element: <ModuleRoute module="crm"><OpportunitiesPage /></ModuleRoute> },
          { path: "/engineering/design-jobs", element: <ModuleRoute module="engineering"><DesignJobsPage /></ModuleRoute> },
          { path: "/engineering/design-jobs/:jobId", element: <ModuleRoute module="engineering"><DesignJobPage /></ModuleRoute> },
          { path: "/engineering/design-jobs/:jobId/boq", element: <ModuleRoute module="engineering"><BoqWorkspacePage /></ModuleRoute> },
          { path: "/engineering/boqs", element: <ModuleRoute module="engineering"><BoqQueuePage /></ModuleRoute> },
          { path: "/engineering/boq-templates", element: <ModuleRoute module={["masters", "engineering"]}><BoqTemplatesPage /></ModuleRoute> },
          { path: "/engineering/boq-templates/new", element: <ModuleRoute module={["masters", "engineering"]}><BoqTemplateBuilderPage /></ModuleRoute> },
          { path: "/engineering/boq-templates/:templateId/edit", element: <ModuleRoute module={["masters", "engineering"]}><BoqTemplateBuilderPage /></ModuleRoute> },
          { path: "/masters/boq-templates", element: <ModuleRoute module={["masters", "engineering"]}><BoqTemplatesPage /></ModuleRoute> },
          { path: "/masters/boq-templates/new", element: <ModuleRoute module={["masters", "engineering"]}><BoqTemplateBuilderPage /></ModuleRoute> },
          { path: "/masters/boq-templates/:templateId/edit", element: <ModuleRoute module={["masters", "engineering"]}><BoqTemplateBuilderPage /></ModuleRoute> },
          { path: "/engineering/quotations", element: <ModuleRoute module="engineering"><QuotationQueuePage /></ModuleRoute> },
          { path: "/engineering/design-jobs/:jobId/quotations", element: <ModuleRoute module="engineering"><QuotationWorkspacePage /></ModuleRoute> },
          { path: "/masters/vendors", element: <ModuleRoute module="masters"><MasterDataPage /></ModuleRoute> },
          { path: "/masters/items", element: <ModuleRoute module="masters"><MasterDataPage /></ModuleRoute> },
          { path: "/masters/item-families", element: <ModuleRoute module="masters"><MasterDataPage /></ModuleRoute> },
          { path: "/masters/brands", element: <ModuleRoute module="masters"><MasterDataPage /></ModuleRoute> },
          { path: "/masters/item-categories", element: <ModuleRoute module="masters"><MasterDataPage /></ModuleRoute> },
          { path: "/masters/units", element: <ModuleRoute module="masters"><MasterDataPage /></ModuleRoute> },
          { path: "/account", element: <AccountPage /> },
          { path: "/notifications", element: <NotificationsPage /> },
          { path: "/projects", element: <ModuleRoute module="projects"><ProjectsPage /></ModuleRoute> },
          { path: "/projects/:projectId", element: <ModuleRoute module="projects"><ProjectPage /></ModuleRoute> },
          { path: "/procurement/requisitions", element: <ModuleRoute module="procurement"><RequisitionsPage /></ModuleRoute> },
          { path: "/procurement/requisitions/:requisitionId", element: <ModuleRoute module="procurement"><RequisitionWorkspacePage /></ModuleRoute> },
          { path: "/procurement/fulfillment", element: <ModuleRoute module="procurement"><QuotationFulfillmentPage /></ModuleRoute> },
          { path: "/procurement/purchase-orders", element: <ModuleRoute module="procurement"><PurchaseOrdersPage /></ModuleRoute> },
          { path: "/procurement/purchase-orders/:poId", element: <ModuleRoute module="procurement"><PurchaseOrderWorkspacePage /></ModuleRoute> },
          { path: "/procurement/substitution-reviews", element: <ModuleRoute module="procurement"><SubstitutionReviewsPage /></ModuleRoute> },
          { path: "/procurement/substitution-reviews/:requisitionId", element: <ModuleRoute module="procurement"><SubstitutionReviewWorkspacePage /></ModuleRoute> },
          { path: "/inventory", element: <ModuleRoute module="inventory"><InventoryStockPage /></ModuleRoute> },
          { path: "/finance/invoices", element: <ModuleRoute module="finance"><FinanceInvoicesPage /></ModuleRoute> },
          { path: "/finance/invoices/:invoiceId", element: <ModuleRoute module="finance"><FinanceInvoicesPage /></ModuleRoute> },
          { path: "/finance/receipts", element: <ModuleRoute module="finance"><FinanceReceiptsPage /></ModuleRoute> },
          { path: "/finance/vendor-bills", element: <ModuleRoute module="finance"><FinanceVendorBillsPage /></ModuleRoute> },
          { path: "/finance/tally-exports", element: <ModuleRoute module="finance"><TallyExportPage /></ModuleRoute> },
          { path: "/amc/contracts", element: <ModuleRoute module="amc"><AmcContractsPage /></ModuleRoute> },
          { path: "/amc/contracts/:contractId", element: <ModuleRoute module="amc"><AmcContractWorkspacePage /></ModuleRoute> },
          { path: "/amc/visits", element: <ModuleRoute module="amc"><AmcVisitsPage /></ModuleRoute> },
          { path: "/amc/tickets", element: <ModuleRoute module="amc"><AmcTicketsPage /></ModuleRoute> },
          { path: "/amc/templates", element: <ModuleRoute module="amc"><AmcChecklistTemplatesPage /></ModuleRoute> },
          { path: "/amc/templates/new", element: <ModuleRoute module="amc"><AmcChecklistTemplateBuilderPage /></ModuleRoute> },
          { path: "/amc/templates/:templateId/edit", element: <ModuleRoute module="amc"><AmcChecklistTemplateBuilderPage /></ModuleRoute> },
          { path: "/hr/employees", element: <ModuleRoute module="hr"><HrEmployeesPage /></ModuleRoute> },
          { path: "/hr/masters", element: <ModuleRoute module="hr"><HrMastersPage /></ModuleRoute> },
          { path: "/hr/my-attendance", element: <ModuleRoute module="hr"><MyAttendancePage /></ModuleRoute> },
          { path: "/hr/attendance", element: <ModuleRoute module="hr"><AttendanceMusterPage /></ModuleRoute> },
          { path: "/hr/attendance/regularizations", element: <ModuleRoute module="hr"><AttendanceRegularizationsPage /></ModuleRoute> },
          { path: "/hr/my-leaves", element: <ModuleRoute module="hr"><MyLeavesPage /></ModuleRoute> },
          { path: "/hr/leaves", element: <ModuleRoute module="hr"><LeaveManagementPage /></ModuleRoute> },
          { path: "/hr/leaves/policies", element: <ModuleRoute module="hr"><LeavePoliciesPage /></ModuleRoute> },
          { path: "/hr/my-payslips", element: <ModuleRoute module="hr"><MyPayslipsPage /></ModuleRoute> },
          { path: "/hr/payroll", element: <ModuleRoute module="hr"><PayrollRunsPage /></ModuleRoute> },
          { path: "/hr/payroll/settings", element: <ModuleRoute module="hr"><StatutorySettingsPage /></ModuleRoute> },
          { path: "/hr/payroll/:id", element: <ModuleRoute module="hr"><PayrollRunDetailPage /></ModuleRoute> },
          { path: "/hr/salary-structures", element: <ModuleRoute module="hr"><SalaryStructuresPage /></ModuleRoute> },
          { path: "/hr/advances", element: <ModuleRoute module="hr"><EmployeeAdvancesPage /></ModuleRoute> },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return (
    <TooltipProvider>
      <Suspense
      fallback={
        <main className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground">
          Loading application…
        </main>
      }
    >
        <RouterProvider router={router} />
      </Suspense>
    </TooltipProvider>
  );
}
