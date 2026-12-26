import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Plus, UsersRound } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  canManageHrEmployees,
  hrEmployeesQuery,
  hrMastersLookupsQuery,
  type HrBankVerificationStatus,
  type HrEmployeeDetail,
  type HrEmployeeListFilters,
  type HrEmployeeListItem,
  type HrEmploymentStatus,
  type HrEmploymentType,
} from '@/api/hr';
import { DataExchangeToolbar } from '@/components/data-exchange/DataExchangeToolbar';
import { ListToolbar, type ActiveFilterChip } from '@/components/data-table/ListToolbar';
import { ServerDataTable, type ServerColumn } from '@/components/data-table/ServerDataTable';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { HrEmployeeDetailSheet } from './HrEmployeeDetailSheet';
import { HrEmployeeFormSheet } from './HrEmployeeFormSheet';

type SortField = 'employeeCode' | 'fullName' | 'joiningDate' | 'employmentStatus' | 'updatedAt';

export function HrEmployeesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: currentUser } = useQuery(currentUserQuery);
  const canManage = canManageHrEmployees(currentUser?.permissions);

  const page = Math.max(1, Number(searchParams.get('page') || '1'));
  const pageSize = Math.min(100, Math.max(10, Number(searchParams.get('pageSize') || '20')));
  const search = searchParams.get('search') || '';
  const employmentStatus = (searchParams.get('employmentStatus') || undefined) as
    | HrEmploymentStatus
    | undefined;
  const employmentType = (searchParams.get('employmentType') || undefined) as
    | HrEmploymentType
    | undefined;
  const departmentId = searchParams.get('departmentId') || undefined;
  const branchId = searchParams.get('branchId') || undefined;
  const hasLoginParam = searchParams.get('hasLoginAccount');
  const hasLoginAccount =
    hasLoginParam === 'true' ? true : hasLoginParam === 'false' ? false : undefined;
  const bankVerificationStatus = (searchParams.get('bankVerificationStatus') || undefined) as
    | HrBankVerificationStatus
    | undefined;
  const sort = (searchParams.get('sort') || 'fullName') as SortField;
  const direction = (searchParams.get('direction') === 'desc' ? 'desc' : 'asc') as 'asc' | 'desc';

  const filters: HrEmployeeListFilters = {
    page,
    pageSize,
    ...(search ? { search } : {}),
    ...(employmentStatus ? { employmentStatus } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(departmentId ? { departmentId } : {}),
    ...(branchId ? { branchId } : {}),
    ...(hasLoginAccount !== undefined ? { hasLoginAccount } : {}),
    ...(bankVerificationStatus ? { bankVerificationStatus } : {}),
    sort,
    direction,
  };

  const listQuery = useQuery(hrEmployeesQuery(filters));
  const lookupsQuery = useQuery(hrMastersLookupsQuery());

  const [detailEmployeeId, setDetailEmployeeId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<HrEmployeeDetail | null>(null);

  const updateParams = (updates: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (v === undefined || v === '') next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in updates)) {
      next.set('page', '1');
    }
    setSearchParams(next, { replace: true });
  };

  const clearAllFilters = () => {
    setSearchParams(new URLSearchParams({ pageSize: String(pageSize) }), { replace: true });
  };

  const lookups = lookupsQuery.data;
  const activeChips: ActiveFilterChip[] = [];
  if (employmentStatus) {
    activeChips.push({
      key: 'employmentStatus',
      label: `Status: ${employmentStatus.replace(/_/g, ' ')}`,
      onRemove: () => updateParams({ employmentStatus: undefined }),
    });
  }
  if (employmentType) {
    activeChips.push({
      key: 'employmentType',
      label: `Type: ${employmentType.replace(/_/g, ' ')}`,
      onRemove: () => updateParams({ employmentType: undefined }),
    });
  }
  if (departmentId) {
    const dept = lookups?.departments.find((d) => d.id === departmentId);
    activeChips.push({
      key: 'departmentId',
      label: `Department: ${dept?.name ?? departmentId}`,
      onRemove: () => updateParams({ departmentId: undefined }),
    });
  }
  if (branchId) {
    const branch = lookups?.branches.find((b) => b.id === branchId);
    activeChips.push({
      key: 'branchId',
      label: `Branch: ${branch?.name ?? branchId}`,
      onRemove: () => updateParams({ branchId: undefined }),
    });
  }
  if (hasLoginAccount !== undefined) {
    activeChips.push({
      key: 'hasLoginAccount',
      label: `ERP Login: ${hasLoginAccount ? 'Linked' : 'Unlinked'}`,
      onRemove: () => updateParams({ hasLoginAccount: undefined }),
    });
  }
  if (bankVerificationStatus) {
    activeChips.push({
      key: 'bankVerificationStatus',
      label: `Bank: ${bankVerificationStatus.replace(/_/g, ' ')}`,
      onRemove: () => updateParams({ bankVerificationStatus: undefined }),
    });
  }

  const columns: Array<ServerColumn<HrEmployeeListItem, SortField>> = [
    {
      key: 'fullName',
      label: 'Employee Name',
      sort: 'fullName',
      cell: (row) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-sm">{row.fullName}</span>
            {row.exitedWithActiveLogin && (
              <Badge variant="destructive" className="gap-1 text-[10px]">
                <AlertTriangle className="size-3" />
                Exited — ERP active
              </Badge>
            )}
          </div>
          <span className="font-mono text-xs text-muted-foreground">{row.employeeCode}</span>
          {row.designationName && (
            <p className="text-xs text-muted-foreground">{row.designationName}</p>
          )}
        </div>
      ),
    },
    {
      key: 'department',
      label: 'Department & Branch',
      cell: (row) => (
        <div className="text-xs">
          <p className="font-medium">{row.departmentName || '—'}</p>
          <p className="text-muted-foreground">{row.branchName || '—'}</p>
        </div>
      ),
    },
    {
      key: 'shift',
      label: 'Shift / Biometric',
      cell: (row) => (
        <div className="text-xs">
          <p>{row.defaultShiftCode || '—'}</p>
          {row.biometricUserId && (
            <p className="font-mono text-[11px] text-muted-foreground">
              Bio: {row.biometricUserId}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'employmentStatus',
      label: 'Status',
      sort: 'employmentStatus',
      cell: (row) => (
        <div className="flex flex-wrap gap-1">
          <Badge
            variant={
              row.employmentStatus === 'exited'
                ? 'destructive'
                : row.employmentStatus === 'active'
                  ? 'default'
                  : 'secondary'
            }
            className="capitalize text-[10px]"
          >
            {row.employmentStatus.replace(/_/g, ' ')}
          </Badge>
          <Badge variant="outline" className="capitalize text-[10px]">
            {row.employmentType.replace(/_/g, ' ')}
          </Badge>
        </div>
      ),
    },
    {
      key: 'joiningDate',
      label: 'Joined',
      sort: 'joiningDate',
      cell: (row) => <span className="font-mono text-xs">{row.joiningDate}</span>,
    },
    {
      key: 'erpAccount',
      label: 'ERP Account',
      cell: (row) => (
        <div className="flex items-center gap-2">
          {row.hasLinkedUser ? (
            <Badge variant={row.linkedUserActive ? 'secondary' : 'outline'} className="text-[10px]">
              {row.linkedUserActive ? 'Linked · Active' : 'Linked · Disabled'}
            </Badge>
          ) : (
            <span className="text-xs text-muted-foreground">No login</span>
          )}
          {canManage && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px]"
              onClick={(event) => {
                event.stopPropagation();
                setDetailEmployeeId(row.id);
              }}
            >
              Edit Details
            </Button>
          )}
        </div>
      ),
    },
  ];

  const rows = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <UsersRound className="size-6 text-primary" />
            HR Employee Directory
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage employee profiles, shifts, biometric IDs, salary bank verification, and private KYC documents.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataExchangeToolbar
            module="hr-employees"
            currentFilters={{
              search: search || undefined,
              employmentStatus,
              employmentType,
              departmentId,
              branchId,
              sort,
              direction,
            }}
            queryKeysToInvalidate={[
              ['hr', 'employees'],
              ['hr', 'masters', 'lookups'],
            ]}
          />
          {canManage && (
            <Button
              size="sm"
              onClick={() => {
                setEditingEmployee(null);
                setFormOpen(true);
              }}
            >
              <Plus className="mr-1.5 size-3.5" />
              Add Employee
            </Button>
          )}
        </div>
      </div>

      {listQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription>{getApiErrorMessage(listQuery.error)}</AlertDescription>
        </Alert>
      )}

      <ListToolbar
        search={search}
        onSearch={(value) => updateParams({ search: value || undefined })}
        searchPlaceholder="Search by code, name, biometric ID, email, or phone…"
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={clearAllFilters}
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="filter-emp-status">Employment Status</Label>
            <Select
              value={employmentStatus ?? 'all'}
              onValueChange={(v) =>
                updateParams({ employmentStatus: v === 'all' ? undefined : v })
              }
            >
              <SelectTrigger id="filter-emp-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="probation">Probation</SelectItem>
                <SelectItem value="on_notice">On Notice</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
                <SelectItem value="exited">Exited</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-emp-type">Employment Type</Label>
            <Select
              value={employmentType ?? 'all'}
              onValueChange={(v) =>
                updateParams({ employmentType: v === 'all' ? undefined : v })
              }
            >
              <SelectTrigger id="filter-emp-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                <SelectItem value="permanent">Permanent</SelectItem>
                <SelectItem value="contract">Contract</SelectItem>
                <SelectItem value="field_technician">Field Technician</SelectItem>
                <SelectItem value="intern">Intern</SelectItem>
                <SelectItem value="consultant">Consultant</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-emp-dept">Department</Label>
            <Select
              value={departmentId ?? 'all'}
              onValueChange={(v) =>
                updateParams({ departmentId: v === 'all' ? undefined : v })
              }
            >
              <SelectTrigger id="filter-emp-dept">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Departments</SelectItem>
                {(lookups?.departments ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.code} · {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-emp-branch">Branch</Label>
            <Select
              value={branchId ?? 'all'}
              onValueChange={(v) => updateParams({ branchId: v === 'all' ? undefined : v })}
            >
              <SelectTrigger id="filter-emp-branch">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Branches</SelectItem>
                {(lookups?.branches ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.code} · {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-emp-login">ERP Login Account</Label>
            <Select
              value={hasLoginParam ?? 'all'}
              onValueChange={(v) =>
                updateParams({ hasLoginAccount: v === 'all' ? undefined : v })
              }
            >
              <SelectTrigger id="filter-emp-login">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="true">Linked to ERP User</SelectItem>
                <SelectItem value="false">No ERP Login</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-emp-bank">Bank Verification Status</Label>
            <Select
              value={bankVerificationStatus ?? 'all'}
              onValueChange={(v) =>
                updateParams({ bankVerificationStatus: v === 'all' ? undefined : v })
              }
            >
              <SelectTrigger id="filter-emp-bank">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="unprovided">Unprovided</SelectItem>
                <SelectItem value="pending_verification">Pending Verification</SelectItem>
                <SelectItem value="verified">Verified</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </ListToolbar>

      <div className="rounded-xl border bg-card shadow-sm">
        <ServerDataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={listQuery.isLoading}
          empty="No HR employees match the current search or filters."
          sort={sort}
          direction={direction}
          onSort={(nextSort, nextDir) =>
            updateParams({ sort: nextSort, direction: nextDir })
          }
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={(nextPage) => updateParams({ page: String(nextPage) })}
          onPageSizeChange={(nextSize) =>
            updateParams({ pageSize: String(nextSize), page: '1' })
          }
          onRowClick={(row) => setDetailEmployeeId(row.id)}
        />
      </div>

      <HrEmployeeDetailSheet
        employeeId={detailEmployeeId}
        open={Boolean(detailEmployeeId)}
        onOpenChange={(open) => !open && setDetailEmployeeId(null)}
        onEdit={(emp) => {
          setDetailEmployeeId(null);
          setEditingEmployee(emp);
          setFormOpen(true);
        }}
      />

      <HrEmployeeFormSheet
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditingEmployee(null);
        }}
        employee={editingEmployee}
        onSuccess={(saved) => setDetailEmployeeId(saved.id)}
      />
    </div>
  );
}
