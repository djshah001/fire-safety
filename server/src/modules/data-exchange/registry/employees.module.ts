import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors/appError.js';
import { isAdministrator } from '../../../core/security/administrator.js';
import { listUsersQuerySchema } from '../../../modules/admin/admin.schemas.js';
import { adminService } from '../../../modules/admin/admin.service.js';
import { adminOpsService } from '../../../modules/admin/adminOps.service.js';
import { createAuthRepository } from '../../../modules/auth/auth.repository.js';
import { CODE_REGEX } from '../dataExchange.schema.js';
import { createDataExchangeRepository } from '../dataExchange.repository.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';

export const employeeExchangeSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(1, 'Employee Code is required.')
    .max(40, 'Employee Code must be at most 40 characters.')
    .regex(CODE_REGEX, 'Use letters, numbers, hyphens, or underscores only.')
    .transform((v) => v.toUpperCase()),
  name: z
    .string()
    .trim()
    .min(2, 'Full Name must be 2–120 characters.')
    .max(120, 'Full Name must be at most 120 characters.'),
  email: z
    .string()
    .trim()
    .min(1, 'Work Email is required.')
    .max(254)
    .email('Enter a valid email address.')
    .transform((v) => v.toLowerCase()),
  roleCodes: z
    .string()
    .trim()
    .min(1, 'At least one active Role Code or ID is required.')
    .max(500),
  status: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v.toLowerCase() : 'active'))
    .pipe(z.enum(['active', 'disabled'])),
});

export type EmployeeExchangeInput = z.infer<typeof employeeExchangeSchema>;

const employeeColumns: ReadonlyArray<
  ColumnDef<Extract<keyof EmployeeExchangeInput, string>>
> = [
  {
    field: 'employeeCode',
    header: 'Employee Code',
    width: 20,
    required: true,
    textFormat: true,
    exampleValue: 'EMP-001',
    description: 'Unique employee code (text format, up to 40 chars).',
  },
  {
    field: 'name',
    header: 'Full Name',
    width: 28,
    required: true,
    exampleValue: 'Aarav Mehta',
  },
  {
    field: 'email',
    header: 'Work Email',
    width: 32,
    required: true,
    exampleValue: 'aarav.mehta@company.com',
  },
  {
    field: 'roleCodes',
    header: 'Roles (Code or ID)',
    width: 32,
    required: true,
    textFormat: true,
    lookupHintKey: 'roles',
    exampleValue: 'sales_executive',
    description: 'Existing active role code(s) or UUID(s); comma-separated for multiple roles (no strict dropdown lock).',
  },
  {
    field: 'status',
    header: 'Status',
    width: 14,
    dropdownKey: 'statuses',
    exampleValue: 'active',
    description: 'active or disabled (defaults to active).',
  },
];

const columnByField = new Map(employeeColumns.map((c) => [c.field, c]));

export const employeesExportFilterSchema = listUsersQuerySchema.pick({
  status: true,
  search: true,
  sort: true,
  direction: true,
});

type ResolvedEmployeeMeta = {
  roleIds: string[];
  grantsNewAdmin: boolean;
};

const resolvedMetaSymbol = Symbol('employeeMeta');

type PreparedEmployee = PreparedImportAction<EmployeeExchangeInput> & {
  [resolvedMetaSymbol]?: ResolvedEmployeeMeta;
};

function parseRoleTokens(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    ),
  );
}

export const employeesDataExchangeModule: DataExchangeModuleDefinition<
  typeof employeeExchangeSchema,
  typeof employeesExportFilterSchema
> = {
  moduleKey: 'employees',
  requireAdministrator: true,
  displayName: 'Employees',
  sheetName: 'Employees',
  fileNamePrefix: 'employees',
  uniqueKeyLabel: 'Employee Code',
  exportPermission: 'identity.employee.export',
  importPermission: 'identity.employee.import',
  hasPricingGrant: () => false,
  importSchema: employeeExchangeSchema,
  exportFilterSchema: employeesExportFilterSchema,
  columns: employeeColumns,

  async loadLookups(executor, companyId) {
    const repo = createDataExchangeRepository(executor);
    return repo.loadEmployeeDropdownLookups(companyId);
  },

  async validateBatch(executor, principal, rows, options) {
    if (!isAdministrator(principal)) {
      throw new ForbiddenError('System administrator access is required to import employees.');
    }

    const errors: ValidationErrorEntry[] = [];
    const schemaValid: Array<{
      rowNumber: number;
      parsed: EmployeeExchangeInput;
      rawValues: Record<string, string | null>;
    }> = [];

    const pushErr = (
      rowNumber: number,
      field: Extract<keyof EmployeeExchangeInput, string>,
      value: string | null,
      message: string,
    ) => {
      errors.push({
        rowNumber,
        column: columnByField.get(field)?.header ?? field,
        field,
        value,
        message,
      });
    };

    for (const row of rows) {
      const parsed = employeeExchangeSchema.safeParse(row.rawValues);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = String(issue.path[0] ?? 'employeeCode') as Extract<
            keyof EmployeeExchangeInput,
            string
          >;
          pushErr(row.rowNumber, field, row.rawValues[field] ?? null, issue.message);
        }
        continue;
      }
      schemaValid.push({ rowNumber: row.rowNumber, parsed: parsed.data, rawValues: row.rawValues });
    }

    // Duplicate Employee Code and Work Email checks within the uploaded file
    const codeOccurrences = new Map<string, number[]>();
    const emailOccurrences = new Map<string, number[]>();
    for (const item of schemaValid) {
      const codes = codeOccurrences.get(item.parsed.employeeCode) ?? [];
      codes.push(item.rowNumber);
      codeOccurrences.set(item.parsed.employeeCode, codes);

      const emails = emailOccurrences.get(item.parsed.email) ?? [];
      emails.push(item.rowNumber);
      emailOccurrences.set(item.parsed.email, emails);
    }

    const duplicateRows = new Set<number>();
    for (const [code, rowNumbers] of codeOccurrences.entries()) {
      if (rowNumbers.length > 1) {
        for (const rowNum of rowNumbers) {
          duplicateRows.add(rowNum);
          pushErr(
            rowNum,
            'employeeCode',
            code,
            `Duplicate Employee Code '${code}' in rows ${rowNumbers.join(', ')}.`,
          );
        }
      }
    }
    for (const [email, rowNumbers] of emailOccurrences.entries()) {
      if (rowNumbers.length > 1) {
        for (const rowNum of rowNumbers) {
          duplicateRows.add(rowNum);
          pushErr(
            rowNum,
            'email',
            email,
            `Duplicate Work Email '${email}' in rows ${rowNumbers.join(', ')}.`,
          );
        }
      }
    }

    const nonDuplicateRows = schemaValid.filter((r) => !duplicateRows.has(r.rowNumber));
    if (nonDuplicateRows.length === 0) {
      return { errors, prepared: [] };
    }

    const repo = createDataExchangeRepository(executor);
    const context = await repo.loadEmployeeValidationContext(principal.companyId);

    const userByCode = new Map<string, (typeof context.companyUsers)[number]>();
    const userByEmail = new Map<string, (typeof context.companyUsers)[number]>();
    for (const u of context.companyUsers) {
      if (u.employeeCode) {
        userByCode.set(u.employeeCode.trim().toUpperCase(), u);
      }
      userByEmail.set(u.emailNormalized.trim().toLowerCase(), u);
    }

    const roleByCode = new Map(context.activeRoles.map((r) => [r.code.trim().toLowerCase(), r]));
    const roleById = new Map(context.activeRoles.map((r) => [r.id.trim().toLowerCase(), r]));
    const adminRoleIds = new Set(context.adminRoleLinks.map((a) => a.roleId));

    const userRoleIdsMap = new Map<string, string[]>();
    for (const a of context.assignments) {
      const list = userRoleIdsMap.get(a.userId) ?? [];
      list.push(a.roleId);
      userRoleIdsMap.set(a.userId, list);
    }

    // Track current active admin holders to prevent disabling/demoting the last active company admin
    const activeAdminUserIds = new Set<string>();
    for (const u of context.companyUsers) {
      if (u.status === 'active') {
        const roleIds = userRoleIdsMap.get(u.id) ?? [];
        if (roleIds.some((rid) => adminRoleIds.has(rid))) {
          activeAdminUserIds.add(u.id);
        }
      }
    }

    const prepared: PreparedEmployee[] = [];
    const adminGrantCodes: string[] = [];

    for (const row of nonDuplicateRows) {
      const d = row.parsed;
      let hasErr = false;

      const roleTokens = parseRoleTokens(d.roleCodes);
      const resolvedRoleIds: string[] = [];
      if (roleTokens.length === 0) {
        pushErr(
          row.rowNumber,
          'roleCodes',
          d.roleCodes,
          'At least one active Role Code or ID is required.',
        );
        hasErr = true;
      } else {
        const missingTokens: string[] = [];
        for (const token of roleTokens) {
          const matchedRole =
            roleByCode.get(token.toLowerCase()) ?? roleById.get(token.toLowerCase());
          if (!matchedRole) {
            missingTokens.push(token);
          } else {
            resolvedRoleIds.push(matchedRole.id);
          }
        }
        if (missingTokens.length > 0) {
          pushErr(
            row.rowNumber,
            'roleCodes',
            d.roleCodes,
            `Unknown or inactive role(s): ${missingTokens.join(', ')}.`,
          );
          hasErr = true;
        }
      }

      const existingByCode = userByCode.get(d.employeeCode);
      const existingByEmail = userByEmail.get(d.email);
      if (existingByEmail && existingByCode?.id !== existingByEmail.id) {
        pushErr(
          row.rowNumber,
          'email',
          d.email,
          `Work Email '${d.email}' is already assigned to another employee account.`,
        );
        hasErr = true;
      }

      const uniqueRoleIds = Array.from(new Set(resolvedRoleIds));
      const assignsAdminRole = uniqueRoleIds.some((rid) => adminRoleIds.has(rid));
      const willBeAdmin = d.status === 'active' && assignsAdminRole;
      const wasExistingAdmin = existingByCode
        ? (userRoleIdsMap.get(existingByCode.id) ?? []).some((rid) => adminRoleIds.has(rid))
        : false;
      const grantsNewAdmin = assignsAdminRole && !wasExistingAdmin;

      if (grantsNewAdmin && !options.isDryRun && !options.confirmAdminGrant) {
        pushErr(
          row.rowNumber,
          'roleCodes',
          d.roleCodes,
          'Granting a system_admin / system.access.all role via employee import requires explicit confirmation (?confirmAdminGrant=true).',
        );
        hasErr = true;
      }

      if (existingByCode) {
        if (existingByCode.status === 'active' && d.status === 'disabled') {
          if (existingByCode.id === principal.userId) {
            pushErr(
              row.rowNumber,
              'status',
              d.status,
              'You cannot disable your own signed-in administrator account.',
            );
            hasErr = true;
          } else {
            const workload = await adminOpsService.inspectExtendedWorkload(
              principal.companyId,
              existingByCode.id,
              executor,
            );
            const totalActiveItems =
              workload.leads.length +
              workload.reminders.length +
              workload.designHeadJobs.length +
              workload.designEngineerJobs.length +
              workload.boqReviews.length +
              workload.amcContractsManaged.length +
              workload.amcContractsDefaultTech.length +
              workload.amcVisits.length +
              workload.amcTickets.length;
            if (totalActiveItems > 0) {
              pushErr(
                row.rowNumber,
                'status',
                d.status,
                `Employee '${existingByCode.name}' has ${totalActiveItems} active workload item(s) across CRM, Engineering, or AMC and must be handed over before disabling.`,
              );
              hasErr = true;
            }
          }
        }

        const wasAdmin = activeAdminUserIds.has(existingByCode.id);
        if (wasAdmin && !willBeAdmin && activeAdminUserIds.size <= 1) {
          pushErr(
            row.rowNumber,
            'status',
            d.status,
            'At least one active company administrator must remain.',
          );
          hasErr = true;
        } else if (!hasErr) {
          if (willBeAdmin) activeAdminUserIds.add(existingByCode.id);
          else activeAdminUserIds.delete(existingByCode.id);
        }
      } else if (!hasErr && willBeAdmin) {
        activeAdminUserIds.add(`pending:${d.employeeCode}`);
      }

      if (hasErr) {
        continue;
      }

      const action: 'create' | 'update' = existingByCode ? 'update' : 'create';
      const preparedItem: PreparedEmployee = {
        rowNumber: row.rowNumber,
        action,
        key: d.employeeCode,
        summary: `${action === 'create' ? 'Create' : 'Update'} ${d.employeeCode} · ${d.name} (${d.status})`,
        parsed: d,
        existingId: existingByCode?.id,
        existingVersion: existingByCode?.rowVersion,
        rawValues: row.rawValues,
        [resolvedMetaSymbol]: {
          roleIds: uniqueRoleIds,
          grantsNewAdmin,
        },
      };
      prepared.push(preparedItem);
      if (grantsNewAdmin) {
        adminGrantCodes.push(d.employeeCode);
      }
    }

    return {
      errors,
      prepared,
      meta: {
        adminGrantCount: adminGrantCodes.length,
        adminGrantCodes: adminGrantCodes.slice(0, 20),
      },
    };
  },

  async commitRow(tx, principal, item, requestId) {
    const d = item.parsed;
    const meta = (item as PreparedEmployee)[resolvedMetaSymbol];
    if (!meta) {
      throw new Error('Missing resolved employee metadata during commit.');
    }

    if (item.action === 'update' && item.existingId && item.existingVersion !== undefined) {
      await adminService.updateUserFromImportInTx(
        tx,
        principal,
        item.existingId,
        item.existingVersion,
        {
          employeeCode: d.employeeCode,
          name: d.name,
          email: d.email,
          status: d.status,
          roleIds: meta.roleIds,
        },
        requestId,
      );
      if (meta.grantsNewAdmin) {
        await createAuthRepository(tx).appendAuditEvent({
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'data_exchange.employee_admin_grant_confirmed',
          targetType: 'user',
          targetId: item.existingId,
          requestId,
          metadata: {
            employeeCode: d.employeeCode,
            email: d.email,
            roleIds: meta.roleIds,
          },
        });
      }
      return 'updated';
    }

    const createdUser = await adminService.createUserFromImportInTx(
      tx,
      principal,
      {
        employeeCode: d.employeeCode,
        name: d.name,
        email: d.email,
        status: d.status,
        roleIds: meta.roleIds,
      },
      requestId,
    );
    if (meta.grantsNewAdmin) {
      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'data_exchange.employee_admin_grant_confirmed',
        targetType: 'user',
        targetId: createdUser?.id ?? null,
        requestId,
        metadata: {
          employeeCode: d.employeeCode,
          email: d.email,
          roleIds: meta.roleIds,
        },
      });
    }
    return 'created';
  },

  async exportRows(executor, principal, filters, _includePricing, maxRows) {
    if (!isAdministrator(principal)) {
      throw new ForbiddenError('System administrator access is required to export employees.');
    }
    const repo = createDataExchangeRepository(executor);
    return repo.listEmployeesForExport(
      principal.companyId,
      {
        status: filters.status,
        search: filters.search,
        sort: filters.sort ?? 'name',
        direction: filters.direction ?? 'asc',
      },
      maxRows,
    );
  },
};
