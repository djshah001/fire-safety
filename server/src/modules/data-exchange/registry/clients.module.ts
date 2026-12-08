import { z } from 'zod';
import {
  gstinMatchesState,
  INDIAN_STATE_NAMES,
  resolveIndianState,
} from '../../../core/india/indianStates.js';
import { customerListQuerySchema } from '../../../modules/crm/crm.schemas.js';
import { crmAccess, crmService } from '../../../modules/crm/crm.service.js';
import {
  CODE_REGEX,
  GSTIN_REGEX,
  PAN_REGEX,
  PHONE_10_DIGIT_REGEX,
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

export const clientExchangeSchema = z
  .object({
    code: optionalUppercaseText(50).refine(
      (v) => !v || CODE_REGEX.test(v),
      'Client code may only contain letters, numbers, hyphens, or underscores.',
    ),
    displayName: z.string().trim().min(2, 'Client display name is required (2–160 chars).').max(160),
    legalName: optionalTrimmedText(200),
    customerType: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : 'business'))
      .pipe(z.enum(['business', 'individual', 'government', 'other'])),
    gstin: optionalUppercaseText(15).refine(
      (v) => !v || GSTIN_REGEX.test(v),
      'GSTIN must be a valid 15-character uppercase code (e.g. 24ABCDE1234F1Z5).',
    ),
    pan: optionalUppercaseText(10).refine(
      (v) => !v || PAN_REGEX.test(v),
      'PAN must be a valid 10-character code (e.g. ABCDE1234F).',
    ),
    status: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : 'active'))
      .pipe(z.enum(['active', 'inactive'])),
    contactName: z.string().trim().min(2, 'Primary contact name is required (2–120 chars).').max(120),
    contactJobTitle: optionalTrimmedText(100),
    contactPhone: optionalTrimmedText(30).refine(
      (v) => !v || PHONE_10_DIGIT_REGEX.test(v),
      'Contact phone must be a 10-digit mobile number (formatted as Text).',
    ),
    contactEmail: optionalTrimmedText(254).refine(
      (v) => !v || z.email().safeParse(v).success,
      'Provide a valid contact email address.',
    ),
    billingLabel: optionalTrimmedText(80),
    billingAddressLine1: optionalTrimmedText(200),
    billingAddressLine2: optionalTrimmedText(200),
    billingCity: optionalTrimmedText(100),
    billingState: optionalTrimmedText(100)
      .refine(
        (v) => !v || Boolean(resolveIndianState(v)),
        'Choose a valid Indian state or union territory.',
      )
      .transform((v) => (v ? resolveIndianState(v)?.name : undefined)),
    billingPostalCode: optionalTrimmedText(20),
    billingCountry: optionalTrimmedText(100),
    siteName: optionalTrimmedText(120),
    siteAddressLine1: optionalTrimmedText(200),
    siteCity: optionalTrimmedText(100),
    siteState: optionalTrimmedText(100)
      .refine(
        (v) => !v || Boolean(resolveIndianState(v)),
        'Choose a valid Indian state or union territory.',
      )
      .transform((v) => (v ? resolveIndianState(v)?.name : undefined)),
    sitePostalCode: optionalTrimmedText(20),
    siteCountry: optionalTrimmedText(100),
  })
  .superRefine((data, ctx) => {
    if (!data.gstin && !data.code) {
      ctx.addIssue({
        code: 'custom',
        path: ['code'],
        message: 'Provide either GSTIN or Client Code (required for unregistered clients).',
      });
    }
    if (data.gstin && data.billingState && !gstinMatchesState(data.gstin, data.billingState)) {
      const stateInfo = resolveIndianState(data.billingState);
      ctx.addIssue({
        code: 'custom',
        path: ['billingState'],
        message: `GSTIN state code (${data.gstin.slice(0, 2)}) does not match billing state "${data.billingState}" (${stateInfo?.code ?? '??'}).`,
      });
    }
    if (!data.contactPhone && !data.contactEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['contactPhone'],
        message: 'Provide at least a 10-digit contact phone or a valid email address.',
      });
    }
    if (data.billingAddressLine1 && (!data.billingCity || data.billingCity.length < 2)) {
      ctx.addIssue({
        code: 'custom',
        path: ['billingCity'],
        message: 'Billing city is required when billing address is provided.',
      });
    }
    if (data.billingAddressLine1 && data.billingAddressLine1.length < 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['billingAddressLine1'],
        message: 'Billing address line 1 must be at least 3 characters.',
      });
    }
    if (data.siteName) {
      if (!data.siteAddressLine1 || data.siteAddressLine1.length < 3) {
        ctx.addIssue({
          code: 'custom',
          path: ['siteAddressLine1'],
          message: 'Site address line 1 is required when site name is provided.',
        });
      }
      if (!data.siteCity || data.siteCity.length < 2) {
        ctx.addIssue({
          code: 'custom',
          path: ['siteCity'],
          message: 'Site city is required when site name is provided.',
        });
      }
    }
  });

export type ClientExchangeInput = z.infer<typeof clientExchangeSchema>;

const clientColumns: ReadonlyArray<ColumnDef<Extract<keyof ClientExchangeInput, string>>> = [
  {
    field: 'code',
    header: 'Client Code',
    width: 18,
    textFormat: true,
    exampleValue: 'CUST-001',
    description: 'Unique client code (required if GSTIN is blank).',
  },
  {
    field: 'displayName',
    header: 'Display Name',
    width: 30,
    required: true,
    exampleValue: 'Apex Fire Protection Pvt Ltd',
  },
  {
    field: 'legalName',
    header: 'Legal Name',
    width: 30,
    exampleValue: 'Apex Fire Protection Private Limited',
  },
  {
    field: 'customerType',
    header: 'Customer Type',
    width: 16,
    dropdownKey: 'customerTypes',
    exampleValue: 'business',
  },
  {
    field: 'gstin',
    header: 'GSTIN',
    width: 20,
    textFormat: true,
    exampleValue: '24ABCDE1234F1Z5',
  },
  {
    field: 'pan',
    header: 'PAN',
    width: 14,
    textFormat: true,
    exampleValue: 'ABCDE1234F',
  },
  {
    field: 'status',
    header: 'Status',
    width: 14,
    dropdownKey: 'statuses',
    exampleValue: 'active',
  },
  {
    field: 'contactName',
    header: 'Contact Name',
    width: 24,
    required: true,
    exampleValue: 'Anita Shah',
  },
  {
    field: 'contactJobTitle',
    header: 'Contact Job Title',
    width: 20,
    exampleValue: 'Facilities Head',
  },
  {
    field: 'contactPhone',
    header: 'Contact Phone',
    width: 18,
    textFormat: true,
    exampleValue: '9876543210',
  },
  {
    field: 'contactEmail',
    header: 'Contact Email',
    width: 28,
    exampleValue: 'anita@apex.example.test',
  },
  {
    field: 'billingLabel',
    header: 'Billing Label',
    width: 16,
    exampleValue: 'Billing',
  },
  {
    field: 'billingAddressLine1',
    header: 'Billing Address 1',
    width: 32,
    exampleValue: '12 Industrial Estate',
  },
  {
    field: 'billingAddressLine2',
    header: 'Billing Address 2',
    width: 24,
    exampleValue: 'Phase II',
  },
  {
    field: 'billingCity',
    header: 'Billing City',
    width: 18,
    exampleValue: 'Ahmedabad',
  },
  {
    field: 'billingState',
    header: 'Billing State',
    width: 24,
    dropdownKey: 'states',
    exampleValue: 'Gujarat',
  },
  {
    field: 'billingPostalCode',
    header: 'Billing Pincode',
    width: 16,
    textFormat: true,
    exampleValue: '380001',
  },
  {
    field: 'billingCountry',
    header: 'Billing Country',
    width: 16,
    exampleValue: 'India',
  },
  {
    field: 'siteName',
    header: 'Site Name',
    width: 22,
    exampleValue: 'Main Plant',
  },
  {
    field: 'siteAddressLine1',
    header: 'Site Address 1',
    width: 32,
    exampleValue: 'Plot 45, GIDC Naroda',
  },
  {
    field: 'siteCity',
    header: 'Site City',
    width: 18,
    exampleValue: 'Ahmedabad',
  },
  {
    field: 'siteState',
    header: 'Site State',
    width: 24,
    dropdownKey: 'states',
    exampleValue: 'Gujarat',
  },
  {
    field: 'sitePostalCode',
    header: 'Site Pincode',
    width: 16,
    textFormat: true,
    exampleValue: '382330',
  },
  {
    field: 'siteCountry',
    header: 'Site Country',
    width: 16,
    exampleValue: 'India',
  },
];

const columnByField = new Map(clientColumns.map((c) => [c.field, c]));

export const clientsExportFilterSchema = customerListQuerySchema.pick({
  status: true,
  search: true,
  sort: true,
  direction: true,
});

export const clientsDataExchangeModule: DataExchangeModuleDefinition<
  typeof clientExchangeSchema,
  typeof clientsExportFilterSchema
> = {
  moduleKey: 'clients',
  moduleGate: 'crm',
  displayName: 'Clients / Customers',
  sheetName: 'Clients',
  fileNamePrefix: 'clients',
  uniqueKeyLabel: 'GSTIN or Client Code',
  exportPermission: 'crm.customer.export',
  importPermission: 'crm.customer.import',
  hasPricingGrant: () => true,
  importSchema: clientExchangeSchema,
  exportFilterSchema: clientsExportFilterSchema,
  columns: clientColumns,

  async loadLookups() {
    return {
      customerTypes: ['business', 'individual', 'government', 'other'],
      statuses: ['active', 'inactive'],
      states: [...INDIAN_STATE_NAMES],
    };
  },

  async validateBatch(executor, principal, rows) {
    const repo = createDataExchangeRepository(executor);
    const errors: ValidationErrorEntry[] = [];
    const parsedOk: Array<{ rowNumber: number; parsed: ClientExchangeInput; rawValues: Record<string, string | null> }> = [];
    const rowsByGstin = new Map<string, number[]>();
    const rowsByCode = new Map<string, number[]>();

    for (const row of rows) {
      const result = clientExchangeSchema.safeParse(row.rawValues);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const field = String(issue.path[0] ?? 'displayName');
          const colDef = columnByField.get(field as keyof ClientExchangeInput);
          errors.push({
            rowNumber: row.rowNumber,
            column: colDef?.header ?? field,
            field,
            value: row.rawValues[field] ?? null,
            message: issue.message,
          });
        }
        continue;
      }

      const d = result.data;
      if (d.gstin) {
        const list = rowsByGstin.get(d.gstin) ?? [];
        list.push(row.rowNumber);
        rowsByGstin.set(d.gstin, list);
      }
      if (d.code) {
        const list = rowsByCode.get(d.code) ?? [];
        list.push(row.rowNumber);
        rowsByCode.set(d.code, list);
      }
      parsedOk.push({ rowNumber: row.rowNumber, parsed: d, rawValues: row.rawValues });
    }

    const duplicateRows = new Set<number>();
    for (const [gstin, rowNums] of rowsByGstin.entries()) {
      if (rowNums.length > 1) {
        for (const rowNum of rowNums) {
          duplicateRows.add(rowNum);
          errors.push({
            rowNumber: rowNum,
            column: 'GSTIN',
            field: 'gstin',
            value: gstin,
            message: `Duplicate GSTIN "${gstin}" in rows (${rowNums.join(', ')}).`,
          });
        }
      }
    }
    for (const [code, rowNums] of rowsByCode.entries()) {
      if (rowNums.length > 1) {
        for (const rowNum of rowNums) {
          duplicateRows.add(rowNum);
          errors.push({
            rowNumber: rowNum,
            column: 'Client Code',
            field: 'code',
            value: code,
            message: `Duplicate Client Code "${code}" in rows (${rowNums.join(', ')}).`,
          });
        }
      }
    }

    const gstins = [...rowsByGstin.keys()];
    const codes = [...rowsByCode.keys()];
    const [existingByGstinList, existingByCodeList] = await Promise.all([
      repo.findCustomersByGstins(principal.companyId, gstins),
      repo.findCustomersByCodes(principal.companyId, codes),
    ]);

    const byGstin = new Map(
      existingByGstinList.filter((c) => c.gstin).map((c) => [c.gstin!.toUpperCase(), c]),
    );
    const byCode = new Map(
      existingByCodeList.filter((c) => c.code).map((c) => [c.code!.toUpperCase(), c]),
    );

    const matchedIds = [
      ...new Set([
        ...existingByGstinList.map((c) => c.id),
        ...existingByCodeList.map((c) => c.id),
      ]),
    ];
    const accessibleIds = await repo.findAccessibleCustomerIds(crmAccess(principal), matchedIds);

    // Also guard against two distinct rows targeting the same existing customer ID via gstin vs code
    const rowsByTargetCustomerId = new Map<string, number[]>();
    const candidateMatches: Array<{
      entry: (typeof parsedOk)[number];
      existing?: { id: string; rowVersion: number };
    }> = [];

    for (const entry of parsedOk) {
      if (duplicateRows.has(entry.rowNumber)) continue;
      const d = entry.parsed;
      const gMatch = d.gstin ? byGstin.get(d.gstin) : undefined;
      const cMatch = d.code ? byCode.get(d.code) : undefined;

      if (gMatch && cMatch && gMatch.id !== cMatch.id) {
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'GSTIN',
          field: 'gstin',
          value: d.gstin ?? null,
          message: `Ambiguous key: GSTIN "${d.gstin}" and Client Code "${d.code}" belong to two different existing clients.`,
        });
        continue;
      }

      const existing = gMatch ?? cMatch;
      if (existing) {
        if (!accessibleIds.has(existing.id)) {
          errors.push({
            rowNumber: entry.rowNumber,
            column: d.gstin ? 'GSTIN' : 'Client Code',
            field: d.gstin ? 'gstin' : 'code',
            value: d.gstin ?? d.code ?? null,
            message: 'Matched client is outside your CRM access scope.',
          });
          continue;
        }
        const list = rowsByTargetCustomerId.get(existing.id) ?? [];
        list.push(entry.rowNumber);
        rowsByTargetCustomerId.set(existing.id, list);
      }

      candidateMatches.push({ entry, existing });
    }

    const prepared: Array<PreparedImportAction<ClientExchangeInput>> = [];
    for (const candidate of candidateMatches) {
      const { entry, existing } = candidate;
      if (existing) {
        const conflictRows = rowsByTargetCustomerId.get(existing.id) ?? [];
        if (conflictRows.length > 1) {
          errors.push({
            rowNumber: entry.rowNumber,
            column: entry.parsed.gstin ? 'GSTIN' : 'Client Code',
            field: entry.parsed.gstin ? 'gstin' : 'code',
            value: entry.parsed.gstin ?? entry.parsed.code ?? null,
            message: `Ambiguous rows (${conflictRows.join(', ')}) both resolve to the same existing client.`,
          });
          continue;
        }
      }

      const d = entry.parsed;
      const key = d.gstin ?? d.code ?? d.displayName;
      prepared.push({
        rowNumber: entry.rowNumber,
        action: existing ? 'update' : 'create',
        key,
        summary: `${key} · ${d.displayName}`,
        parsed: d,
        existingId: existing?.id,
        existingVersion: existing?.rowVersion,
        rawValues: entry.rawValues,
      });
    }

    return { errors, prepared };
  },

  async commitRow(tx, principal, item, requestId) {
    const d = item.parsed;
    const payload = {
      code: d.code,
      displayName: d.displayName,
      legalName: d.legalName,
      customerType: d.customerType,
      gstin: d.gstin,
      pan: d.pan,
      status: d.status,
      contacts: [
        {
          name: d.contactName,
          jobTitle: d.contactJobTitle,
          phone: d.contactPhone,
          email: d.contactEmail,
          isPrimary: true,
        },
      ],
      addresses: d.billingAddressLine1
        ? [
            {
              label: d.billingLabel || 'Billing',
              addressLine1: d.billingAddressLine1,
              addressLine2: d.billingAddressLine2,
              city: d.billingCity!,
              state: d.billingState,
              postalCode: d.billingPostalCode,
              country: d.billingCountry || 'India',
            },
          ]
        : [],
      sites: d.siteName
        ? [
            {
              name: d.siteName,
              addressLine1: d.siteAddressLine1!,
              addressLine2: undefined,
              city: d.siteCity!,
              state: d.siteState,
              postalCode: d.sitePostalCode,
              country: d.siteCountry || 'India',
            },
          ]
        : [],
    };

    if (item.action === 'update' && item.existingId && item.existingVersion) {
      await crmService.updateCustomerInTx(
        tx,
        principal,
        item.existingId,
        {
          ...payload,
          expectedVersion: item.existingVersion,
        },
        requestId,
        'data_exchange.client_updated',
      );
      return 'updated';
    }

    await crmService.createCustomerInTx(
      tx,
      principal,
      payload,
      requestId,
      'data_exchange.client_created',
    );
    return 'created';
  },

  async exportRows(executor, principal, filters, _includePricing, maxRows) {
    const repo = createDataExchangeRepository(executor);
    return repo.listCustomersForExport(
      crmAccess(principal),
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
