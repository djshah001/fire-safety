import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors/appError.js';
import { AmcRepository } from '../../../modules/amc/amc.repository.js';
import { listContractsQuerySchema } from '../../../modules/amc/amc.schemas.js';
import { AmcService } from '../../../modules/amc/amc.service.js';
import { hasCompanyAmcVisibility } from '../../../modules/amc/amcScope.js';
import { hasPermission } from '../../../modules/auth/auth.middleware.js';
import {
  CODE_REGEX,
  CURRENCY_REGEX,
  DECIMAL_2_REGEX,
  GSTIN_REGEX,
  ISO_DATE_REGEX,
  optionalTrimmedText,
  optionalUppercaseText,
} from '../dataExchange.schema.js';
import { createDataExchangeRepository } from '../dataExchange.repository.js';
import type {
  ColumnDef,
  DataExchangeModuleDefinition,
  PreparedImportAction,
  ValidationErrorEntry,
} from '../dataExchange.types.js';

export const activeAmcExchangeSchema = z
  .object({
    contractCode: z
      .string()
      .trim()
      .min(1, 'Contract Code is required.')
      .max(40)
      .regex(CODE_REGEX, 'Use letters, numbers, hyphens, or underscores only.')
      .transform((v) => v.toUpperCase()),
    clientGstin: optionalUppercaseText(15).refine(
      (v) => !v || GSTIN_REGEX.test(v),
      'Client GSTIN must be a valid 15-character uppercase GSTIN.',
    ),
    clientCode: optionalUppercaseText(50).refine(
      (v) => !v || CODE_REGEX.test(v),
      'Client Code must use letters, numbers, hyphens, or underscores only.',
    ),
    siteName: z
      .string()
      .trim()
      .min(1, 'Site Name is required.')
      .max(160),
    contractType: z
      .string()
      .trim()
      .transform((v) => v.toLowerCase())
      .pipe(z.enum(['comprehensive', 'non_comprehensive'])),
    startDate: z
      .string()
      .trim()
      .regex(ISO_DATE_REGEX, 'Start Date must use YYYY-MM-DD format.'),
    endDate: z
      .string()
      .trim()
      .regex(ISO_DATE_REGEX, 'End Date must use YYYY-MM-DD format.'),
    visitFrequency: z
      .string()
      .trim()
      .transform((v) => v.toLowerCase())
      .pipe(z.enum(['monthly', 'quarterly', 'half_yearly'])),
    billingFrequency: z
      .string()
      .trim()
      .transform((v) => v.toLowerCase())
      .pipe(z.enum(['upfront', 'quarterly', 'half_yearly'])),
    contractValue: optionalTrimmedText(20).refine(
      (v) => !v || DECIMAL_2_REGEX.test(v),
      'Contract Value must be a non-negative decimal (up to 2 decimals).',
    ),
    currency: optionalUppercaseText(3)
      .transform((v) => v ?? 'INR')
      .pipe(z.string().regex(CURRENCY_REGEX, 'Currency must be a 3-letter ISO code (e.g. INR).')),
    managerCodeOrEmail: z
      .string()
      .trim()
      .min(1, 'Assigned Manager Code or Email is required.')
      .max(255),
    technicianCodeOrEmail: optionalTrimmedText(255),
    termsNotes: optionalTrimmedText(2000),
  })
  .superRefine((data, ctx) => {
    if (!data.clientGstin && !data.clientCode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clientCode'],
        message: 'Provide Client GSTIN or Client Code to identify the customer.',
      });
    }
    if (
      ISO_DATE_REGEX.test(data.startDate) &&
      ISO_DATE_REGEX.test(data.endDate) &&
      data.endDate <= data.startDate
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'End Date must be strictly after Start Date.',
      });
    }
  });

export type ActiveAmcExchangeInput = z.infer<typeof activeAmcExchangeSchema>;

const activeAmcColumns: ReadonlyArray<
  ColumnDef<Extract<keyof ActiveAmcExchangeInput, string>>
> = [
  {
    field: 'contractCode',
    header: 'Contract Code',
    width: 22,
    required: true,
    textFormat: true,
    exampleValue: 'AMC-2026-00101',
    description: 'Unique AMC number / contract code (text format).',
  },
  {
    field: 'clientGstin',
    header: 'Client GSTIN',
    width: 20,
    textFormat: true,
    dropdownKey: 'clientGstins',
    exampleValue: '27AAACR5055K1Z7',
    description: 'Customer GSTIN (or provide Client Code for unregistered clients).',
  },
  {
    field: 'clientCode',
    header: 'Client Code',
    width: 20,
    textFormat: true,
    dropdownKey: 'clientCodes',
    exampleValue: 'CUST-0001',
  },
  {
    field: 'siteName',
    header: 'Site Name',
    width: 28,
    required: true,
    exampleValue: 'Andheri West Corporate Tower',
    description: 'Exact active site name belonging to the selected client.',
  },
  {
    field: 'contractType',
    header: 'Contract Type',
    width: 20,
    required: true,
    dropdownKey: 'contractTypes',
    exampleValue: 'comprehensive',
  },
  {
    field: 'startDate',
    header: 'Start Date',
    width: 16,
    required: true,
    dateFormat: true,
    exportType: 'date',
    exampleValue: '2026-04-01',
  },
  {
    field: 'endDate',
    header: 'End Date',
    width: 16,
    required: true,
    dateFormat: true,
    exportType: 'date',
    exampleValue: '2027-03-31',
  },
  {
    field: 'visitFrequency',
    header: 'Visit Frequency',
    width: 18,
    required: true,
    dropdownKey: 'visitFrequencies',
    exampleValue: 'quarterly',
  },
  {
    field: 'billingFrequency',
    header: 'Billing Frequency',
    width: 18,
    required: true,
    dropdownKey: 'billingFrequencies',
    exampleValue: 'quarterly',
  },
  {
    field: 'contractValue',
    header: 'Contract Value',
    width: 18,
    pricingSensitive: true,
    numericBounds: { kind: 'decimal', min: 0 },
    exportType: 'number',
    exampleValue: '120000.00',
  },
  {
    field: 'currency',
    header: 'Currency',
    width: 12,
    textFormat: true,
    exampleValue: 'INR',
  },
  {
    field: 'managerCodeOrEmail',
    header: 'Manager Code / Email',
    width: 26,
    required: true,
    textFormat: true,
    dropdownKey: 'users',
    exampleValue: 'EMP-001',
  },
  {
    field: 'technicianCodeOrEmail',
    header: 'Default Technician Code / Email',
    width: 28,
    textFormat: true,
    dropdownKey: 'users',
    exampleValue: 'EMP-009',
  },
  {
    field: 'termsNotes',
    header: 'Terms / Notes',
    width: 36,
    exampleValue: 'Quarterly preventive maintenance coverage across hydrants and panels.',
  },
];

const columnByField = new Map(activeAmcColumns.map((c) => [c.field, c]));

export const activeAmcsExportFilterSchema = listContractsQuerySchema.pick({
  status: true,
  contractType: true,
  customerId: true,
  sourceProjectId: true,
  search: true,
  sort: true,
  direction: true,
});

type ResolvedAmcMeta = {
  customerId: string;
  siteId: string;
  managerUserId: string;
  technicianUserId: string | null;
  includePricing: boolean;
};

const resolvedMetaSymbol = Symbol('activeAmcMeta');

type PreparedActiveAmc = PreparedImportAction<ActiveAmcExchangeInput> & {
  [resolvedMetaSymbol]?: ResolvedAmcMeta;
};

export const activeAmcsDataExchangeModule: DataExchangeModuleDefinition<
  typeof activeAmcExchangeSchema,
  typeof activeAmcsExportFilterSchema
> = {
  moduleKey: 'active-amcs',
  moduleGate: 'amc',
  displayName: 'AMC Contracts',
  sheetName: 'AMC Contracts',
  fileNamePrefix: 'amc-contracts',
  uniqueKeyLabel: 'Contract Code',
  exportPermission: 'amc.contract.export',
  importPermission: 'amc.contract.import',
  importPricingPermission: 'amc.contract.manage',
  hasPricingGrant: (principal) =>
    hasPermission(principal, 'amc.contract.manage') ||
    hasPermission(principal, 'finance.invoice.read') ||
    hasPermission(principal, 'finance.pnl.read'),
  importSchema: activeAmcExchangeSchema,
  exportFilterSchema: activeAmcsExportFilterSchema,
  columns: activeAmcColumns,

  async loadLookups(executor, companyId) {
    const repo = createDataExchangeRepository(executor);
    const data = await repo.loadActiveAmcDropdownLookups(companyId);
    return {
      clientCodes: data.clientCodes,
      clientGstins: data.clientGstins,
      contractTypes: ['comprehensive', 'non_comprehensive'],
      visitFrequencies: ['monthly', 'quarterly', 'half_yearly'],
      billingFrequencies: ['upfront', 'quarterly', 'half_yearly'],
      users: data.users,
    };
  },

  async validateBatch(executor, principal, rows, options) {
    const errors: ValidationErrorEntry[] = [];
    const schemaValid: Array<{
      rowNumber: number;
      parsed: ActiveAmcExchangeInput;
      rawValues: Record<string, string | null>;
    }> = [];

    const pushErr = (
      rowNumber: number,
      field: Extract<keyof ActiveAmcExchangeInput, string>,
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
      const parsed = activeAmcExchangeSchema.safeParse(row.rawValues);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = String(issue.path[0] ?? 'contractCode') as Extract<
            keyof ActiveAmcExchangeInput,
            string
          >;
          pushErr(row.rowNumber, field, row.rawValues[field] ?? null, issue.message);
        }
        continue;
      }
      if (options.includePricing && !parsed.data.contractValue) {
        pushErr(row.rowNumber, 'contractValue', null, 'Contract Value is required.');
        continue;
      }
      schemaValid.push({ rowNumber: row.rowNumber, parsed: parsed.data, rawValues: row.rawValues });
    }

    const codeOccurrences = new Map<string, number[]>();
    for (const item of schemaValid) {
      const list = codeOccurrences.get(item.parsed.contractCode) ?? [];
      list.push(item.rowNumber);
      codeOccurrences.set(item.parsed.contractCode, list);
    }

    const duplicateRows = new Set<number>();
    for (const [code, rowNumbers] of codeOccurrences.entries()) {
      if (rowNumbers.length > 1) {
        for (const rowNum of rowNumbers) {
          duplicateRows.add(rowNum);
          pushErr(
            rowNum,
            'contractCode',
            code,
            `Duplicate Contract Code '${code}' in rows ${rowNumbers.join(', ')}.`,
          );
        }
      }
    }

    const nonDuplicateRows = schemaValid.filter((r) => !duplicateRows.has(r.rowNumber));
    if (nonDuplicateRows.length === 0) {
      return { errors, prepared: [] };
    }

    const repo = createDataExchangeRepository(executor);
    const amcRepo = new AmcRepository(executor);

    const contractNumbers = Array.from(new Set(nonDuplicateRows.map((r) => r.parsed.contractCode)));
    const clientGstins = Array.from(
      new Set(
        nonDuplicateRows
          .map((r) => r.parsed.clientGstin)
          .filter((v): v is string => Boolean(v)),
      ),
    );
    const clientCodes = Array.from(
      new Set(
        nonDuplicateRows
          .map((r) => r.parsed.clientCode)
          .filter((v): v is string => Boolean(v)),
      ),
    );

    const [context, allowedIds] = await Promise.all([
      repo.loadActiveAmcValidationContext(
        principal.companyId,
        contractNumbers,
        clientGstins,
        clientCodes,
      ),
      hasCompanyAmcVisibility(principal)
        ? Promise.resolve<string[] | null>(null)
        : amcRepo.listAllowedContractIds(principal.companyId, principal.userId),
    ]);

    const allowedContractIdSet = allowedIds ? new Set(allowedIds) : null;
    const existingByNumber = new Map(
      context.existingContracts.map((c) => [c.amcNumber.toUpperCase(), c]),
    );
    const customerByGstin = new Map(
      context.matchedCustomers
        .filter((c) => Boolean(c.gstin))
        .map((c) => [c.gstin!.toUpperCase(), c]),
    );
    const customerByCode = new Map(
      context.matchedCustomers
        .filter((c) => Boolean(c.code))
        .map((c) => [c.code!.toUpperCase(), c]),
    );

    const sitesByCustomerAndName = new Map<string, Array<(typeof context.matchedSites)[number]>>();
    for (const s of context.matchedSites) {
      if (s.status !== 'active') continue;
      const key = `${s.customerId}::${s.name.trim().toLowerCase()}`;
      const list = sitesByCustomerAndName.get(key) ?? [];
      list.push(s);
      sitesByCustomerAndName.set(key, list);
    }

    const userByCode = new Map<string, (typeof context.activeUsers)[number]>();
    const userByEmail = new Map<string, (typeof context.activeUsers)[number]>();
    for (const u of context.activeUsers) {
      if (u.employeeCode) userByCode.set(u.employeeCode.trim().toUpperCase(), u);
      userByEmail.set(u.emailNormalized.trim().toLowerCase(), u);
    }

    const findUser = (identifier: string) => {
      const trimmed = identifier.trim();
      return (
        userByCode.get(trimmed.toUpperCase()) ??
        userByEmail.get(trimmed.toLowerCase()) ??
        null
      );
    };

    const prepared: PreparedActiveAmc[] = [];

    for (const row of nonDuplicateRows) {
      const d = row.parsed;
      let hasErr = false;

      const byGstin = d.clientGstin ? customerByGstin.get(d.clientGstin) : undefined;
      const byCode = d.clientCode ? customerByCode.get(d.clientCode) : undefined;

      if (d.clientGstin && !byGstin) {
        pushErr(row.rowNumber, 'clientGstin', d.clientGstin, `Client GSTIN '${d.clientGstin}' not found.`);
        hasErr = true;
      }
      if (d.clientCode && !byCode) {
        pushErr(row.rowNumber, 'clientCode', d.clientCode, `Client Code '${d.clientCode}' not found.`);
        hasErr = true;
      }
      if (byGstin && byCode && byGstin.id !== byCode.id) {
        pushErr(
          row.rowNumber,
          'clientCode',
          d.clientCode ?? null,
          'Client GSTIN and Client Code refer to different customers.',
        );
        hasErr = true;
      }

      const customer = byGstin ?? byCode;
      if (customer && customer.status !== 'active') {
        pushErr(
          row.rowNumber,
          d.clientGstin ? 'clientGstin' : 'clientCode',
          d.clientGstin ?? d.clientCode ?? null,
          `Customer '${customer.displayName}' is inactive.`,
        );
        hasErr = true;
      }

      let matchedSiteId: string | null = null;
      if (customer && customer.status === 'active') {
        const siteKey = `${customer.id}::${d.siteName.trim().toLowerCase()}`;
        const matches = sitesByCustomerAndName.get(siteKey) ?? [];
        if (matches.length === 0) {
          pushErr(
            row.rowNumber,
            'siteName',
            d.siteName,
            `Active site '${d.siteName}' was not found for customer '${customer.displayName}'.`,
          );
          hasErr = true;
        } else if (matches.length > 1) {
          pushErr(
            row.rowNumber,
            'siteName',
            d.siteName,
            `Multiple active sites match '${d.siteName}' for customer '${customer.displayName}'.`,
          );
          hasErr = true;
        } else {
          matchedSiteId = matches[0]!.id;
        }
      }

      const manager = findUser(d.managerCodeOrEmail);
      if (!manager) {
        pushErr(
          row.rowNumber,
          'managerCodeOrEmail',
          d.managerCodeOrEmail,
          `Active manager '${d.managerCodeOrEmail}' was not found.`,
        );
        hasErr = true;
      }

      let technicianId: string | null = null;
      if (d.technicianCodeOrEmail) {
        const tech = findUser(d.technicianCodeOrEmail);
        if (!tech) {
          pushErr(
            row.rowNumber,
            'technicianCodeOrEmail',
            d.technicianCodeOrEmail,
            `Active technician '${d.technicianCodeOrEmail}' was not found.`,
          );
          hasErr = true;
        } else {
          technicianId = tech.id;
        }
      }

      const existing = existingByNumber.get(d.contractCode);
      if (existing) {
        if (existing.status !== 'draft') {
          pushErr(
            row.rowNumber,
            'contractCode',
            d.contractCode,
            `AMC contract '${d.contractCode}' is in locked status '${existing.status}' and cannot be overwritten by import.`,
          );
          hasErr = true;
        } else if (allowedContractIdSet && !allowedContractIdSet.has(existing.id)) {
          pushErr(
            row.rowNumber,
            'contractCode',
            d.contractCode,
            `You do not have scope access to update AMC contract '${d.contractCode}'.`,
          );
          hasErr = true;
        }
      } else if (!options.includePricing) {
        pushErr(
          row.rowNumber,
          'contractValue',
          null,
          'Creating a new AMC contract requires pricing visibility (e.g. amc.contract.manage) and an explicit Contract Value.',
        );
        hasErr = true;
      } else if (!d.contractValue) {
        pushErr(row.rowNumber, 'contractValue', null, 'Contract Value is required.');
        hasErr = true;
      }

      if (hasErr || !customer || !matchedSiteId || !manager) {
        continue;
      }

      const action: 'create' | 'update' = existing ? 'update' : 'create';
      const preparedItem: PreparedActiveAmc = {
        rowNumber: row.rowNumber,
        action,
        key: d.contractCode,
        summary: `${action === 'create' ? 'Create' : 'Update draft'} AMC ${d.contractCode} (${customer.displayName} · ${d.siteName})`,
        parsed: d,
        existingId: existing?.id,
        existingVersion: existing?.rowVersion,
        rawValues: row.rawValues,
        [resolvedMetaSymbol]: {
          customerId: customer.id,
          siteId: matchedSiteId,
          managerUserId: manager.id,
          technicianUserId: technicianId,
          includePricing: options.includePricing,
        },
      };
      prepared.push(preparedItem);
    }

    return { errors, prepared };
  },

  async commitRow(tx, principal, item, requestId) {
    const d = item.parsed;
    const meta = (item as PreparedActiveAmc)[resolvedMetaSymbol];
    if (!meta) {
      throw new Error('Missing resolved AMC metadata during commit.');
    }

    const amcRepo = new AmcRepository(tx);
    const amcService = new AmcService(amcRepo);

    if (item.action === 'update' && item.existingId && item.existingVersion !== undefined) {
      await amcService.updateContractInTx(
        tx,
        principal,
        item.existingId,
        item.existingVersion,
        {
          customerId: meta.customerId,
          siteId: meta.siteId,
          contractType: d.contractType,
          startDate: d.startDate,
          endDate: d.endDate,
          visitFrequency: d.visitFrequency,
          billingFrequency: d.billingFrequency,
          contractValue: meta.includePricing ? (d.contractValue ?? null) : null,
          currency: d.currency,
          assignedManagerUserId: meta.managerUserId,
          defaultTechnicianUserId: meta.technicianUserId,
          termsNotes: d.termsNotes ?? null,
        },
        requestId,
      );
      return 'updated';
    }

    if (!meta.includePricing || !d.contractValue) {
      throw new ForbiddenError(
        'Creating a new AMC contract requires pricing visibility and an explicit Contract Value.',
      );
    }

    await amcService.createContractInTx(
      tx,
      principal,
      {
        amcNumber: d.contractCode,
        customerId: meta.customerId,
        siteId: meta.siteId,
        contractType: d.contractType,
        startDate: d.startDate,
        endDate: d.endDate,
        visitFrequency: d.visitFrequency,
        billingFrequency: d.billingFrequency,
        contractValue: new Decimal(d.contractValue).toFixed(2),
        currency: d.currency,
        assignedManagerUserId: meta.managerUserId,
        defaultTechnicianUserId: meta.technicianUserId,
        termsNotes: d.termsNotes ?? null,
      },
      requestId,
    );
    return 'created';
  },

  async exportRows(executor, principal, filters, includePricing, maxRows) {
    const amcRepo = new AmcRepository(executor);
    const allowedContractIds = hasCompanyAmcVisibility(principal)
      ? null
      : await amcRepo.listAllowedContractIds(principal.companyId, principal.userId);

    const repo = createDataExchangeRepository(executor);
    return repo.listActiveAmcsForExport(
      principal.companyId,
      {
        status: filters.status,
        contractType: filters.contractType,
        customerId: filters.customerId,
        sourceProjectId: filters.sourceProjectId,
        search: filters.search,
        allowedContractIds,
        sort: filters.sort ?? 'createdAt',
        direction: filters.direction ?? 'desc',
      },
      includePricing,
      maxRows,
    );
  },
};
