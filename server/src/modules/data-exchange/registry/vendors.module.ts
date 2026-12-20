import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors/appError.js';
import {
  gstinMatchesState,
  INDIAN_STATE_NAMES,
  resolveIndianState,
} from '../../../core/india/indianStates.js';
import { hasPermission } from '../../../modules/auth/auth.middleware.js';
import { masterListQuerySchema, vendorTypes } from '../../../modules/masters/masters.schemas.js';
import { mastersService } from '../../../modules/masters/masters.service.js';
import {
  CODE_REGEX,
  CURRENCY_REGEX,
  DECIMAL_2_REGEX,
  GSTIN_REGEX,
  IFSC_REGEX,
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

export const vendorExchangeSchema = z
  .object({
    code: optionalUppercaseText(50).refine(
      (v) => !v || CODE_REGEX.test(v),
      'Vendor code may only contain letters, numbers, hyphens, or underscores.',
    ),
    displayName: z.string().trim().min(2, 'Vendor display name is required (2–160 chars).').max(160),
    tradeName: optionalTrimmedText(200),
    legalName: optionalTrimmedText(200),
    vendorType: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : 'material_supplier'))
      .pipe(z.enum(vendorTypes)),
    supplierCategories: optionalTrimmedText(500),
    gstStatus: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : undefined))
      .pipe(z.enum(['registered', 'unregistered']).optional()),
    gstin: optionalUppercaseText(15).refine(
      (v) => !v || GSTIN_REGEX.test(v),
      'GSTIN must be a valid 15-character uppercase code (e.g. 24ABCDE1234F1Z5).',
    ),
    pan: optionalUppercaseText(10).refine(
      (v) => !v || PAN_REGEX.test(v),
      'PAN must be a valid 10-character code (e.g. ABCDE1234F).',
    ),
    contactName: z.string().trim().min(2, 'Primary contact name is required (2–120 chars).').max(120),
    contactJobTitle: optionalTrimmedText(100),
    contactPhone: z
      .string()
      .trim()
      .regex(PHONE_10_DIGIT_REGEX, 'Contact phone must be a 10-digit mobile number (formatted as Text).'),
    contactEmail: optionalTrimmedText(254).refine(
      (v) => !v || z.email().safeParse(v).success,
      'Provide a valid contact email address.',
    ),
    addressLine1: optionalTrimmedText(200),
    addressLine2: optionalTrimmedText(200),
    city: optionalTrimmedText(100),
    state: optionalTrimmedText(100)
      .refine(
        (v) => !v || Boolean(resolveIndianState(v)),
        'Choose a valid Indian state or union territory.',
      )
      .transform((v) => (v ? resolveIndianState(v)?.name : undefined)),
    postalCode: optionalTrimmedText(20),
    country: optionalTrimmedText(100),
    paymentTerms: optionalTrimmedText(500),
    creditPeriodDays: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? Number(v) : undefined))
      .refine(
        (v) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= 365),
        'Credit period days must be an integer between 0 and 365.',
      ),
    creditLimit: optionalTrimmedText(20).refine(
      (v) => !v || DECIMAL_2_REGEX.test(v),
      'Credit limit must be a non-negative decimal (up to 2 decimals).',
    ),
    preferredCurrency: optionalUppercaseText(3).refine(
      (v) => !v || CURRENCY_REGEX.test(v),
      'Preferred currency must be a 3-letter ISO code (e.g. INR).',
    ),
    typicalLeadTimeDays: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? Number(v) : undefined))
      .refine(
        (v) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= 365),
        'Typical lead time days must be an integer between 0 and 365.',
      ),
    minimumOrderValue: optionalTrimmedText(20).refine(
      (v) => !v || DECIMAL_2_REGEX.test(v),
      'Minimum order value must be a non-negative decimal (up to 2 decimals).',
    ),
    bankAccountHolderName: optionalTrimmedText(160),
    bankAccountNumber: optionalTrimmedText(50).refine(
      (v) => !v || (v.length >= 6 && v.length <= 50),
      'Bank account number must be 6–50 characters.',
    ),
    bankIfscCode: optionalUppercaseText(11).refine(
      (v) => !v || IFSC_REGEX.test(v),
      'IFSC code must be 11 characters (e.g. SBIN0001234).',
    ),
    bankName: optionalTrimmedText(160),
    bankBranch: optionalTrimmedText(160),
    upiId: optionalTrimmedText(100),
    status: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : 'active'))
      .pipe(z.enum(['active', 'inactive'])),
  })
  .superRefine((data, ctx) => {
    if (!data.code && !data.gstin) {
      ctx.addIssue({
        code: 'custom',
        path: ['code'],
        message: 'Provide either Vendor Code or GSTIN for idempotent import matching.',
      });
    }
    const effectiveGstStatus = data.gstStatus ?? (data.gstin ? 'registered' : 'unregistered');
    if (effectiveGstStatus === 'registered') {
      if (!data.gstin) {
        ctx.addIssue({
          code: 'custom',
          path: ['gstin'],
          message: 'GSTIN is required when GST status is registered.',
        });
      }
      if (!data.legalName) {
        ctx.addIssue({
          code: 'custom',
          path: ['legalName'],
          message: 'Legal name is required when GST status is registered.',
        });
      }
    }
    if (data.gstin && data.state && !gstinMatchesState(data.gstin, data.state)) {
      const stateInfo = resolveIndianState(data.state);
      ctx.addIssue({
        code: 'custom',
        path: ['state'],
        message: `GSTIN state code (${data.gstin.slice(0, 2)}) does not match vendor state "${data.state}" (${stateInfo?.code ?? '??'}).`,
      });
    }
    const hasBank = Boolean(
      data.bankAccountNumber ||
        data.bankIfscCode ||
        data.bankName ||
        data.bankAccountHolderName ||
        data.bankBranch ||
        data.upiId,
    );
    if (hasBank) {
      if (!data.bankAccountHolderName) {
        ctx.addIssue({
          code: 'custom',
          path: ['bankAccountHolderName'],
          message: 'Bank account holder name is required when bank details are provided.',
        });
      }
      if (!data.bankAccountNumber) {
        ctx.addIssue({
          code: 'custom',
          path: ['bankAccountNumber'],
          message: 'Bank account number is required when bank details are provided.',
        });
      }
      if (!data.bankIfscCode) {
        ctx.addIssue({
          code: 'custom',
          path: ['bankIfscCode'],
          message: 'Bank IFSC code is required when bank details are provided.',
        });
      }
      if (!data.bankName) {
        ctx.addIssue({
          code: 'custom',
          path: ['bankName'],
          message: 'Bank name is required when bank details are provided.',
        });
      }
    }
  });

export type VendorExchangeInput = z.infer<typeof vendorExchangeSchema>;

const vendorColumns: ReadonlyArray<ColumnDef<Extract<keyof VendorExchangeInput, string>>> = [
  { field: 'code', header: 'Vendor Code', width: 18, textFormat: true, exampleValue: 'VEN-000001' },
  { field: 'displayName', header: 'Display Name', width: 30, required: true, exampleValue: 'Siemens India Ltd' },
  { field: 'tradeName', header: 'Trade Name', width: 24, exampleValue: 'Siemens Fire' },
  { field: 'legalName', header: 'Legal Name', width: 30, exampleValue: 'Siemens India Private Limited' },
  { field: 'vendorType', header: 'Vendor Type', width: 20, dropdownKey: 'vendorTypes', exampleValue: 'manufacturer' },
  { field: 'supplierCategories', header: 'Supplier Categories', width: 26, exampleValue: 'Panels, Detectors' },
  { field: 'gstStatus', header: 'GST Status', width: 14, dropdownKey: 'gstStatuses', exampleValue: 'registered' },
  { field: 'gstin', header: 'GSTIN', width: 20, textFormat: true, exampleValue: '24AAACS1234A1Z1' },
  { field: 'pan', header: 'PAN', width: 14, textFormat: true, exampleValue: 'AAACS1234A' },
  { field: 'contactName', header: 'Contact Name', width: 24, required: true, exampleValue: 'Rajesh Sharma' },
  { field: 'contactJobTitle', header: 'Contact Job Title', width: 18, exampleValue: 'Sales Manager' },
  { field: 'contactPhone', header: 'Contact Phone', width: 18, required: true, textFormat: true, exampleValue: '9825012345' },
  { field: 'contactEmail', header: 'Contact Email', width: 28, exampleValue: 'rajesh@siemens.example.test' },
  { field: 'addressLine1', header: 'Address Line 1', width: 32, exampleValue: 'Plot 45, GIDC Estate' },
  { field: 'addressLine2', header: 'Address Line 2', width: 24, exampleValue: 'Phase III' },
  { field: 'city', header: 'City', width: 18, exampleValue: 'Vadodara' },
  { field: 'state', header: 'State', width: 24, dropdownKey: 'states', exampleValue: 'Gujarat' },
  { field: 'postalCode', header: 'Postal Code', width: 14, textFormat: true, exampleValue: '390010' },
  { field: 'country', header: 'Country', width: 14, exampleValue: 'India' },
  { field: 'paymentTerms', header: 'Payment Terms', width: 22, exampleValue: '30 Days Net' },
  { field: 'creditPeriodDays', header: 'Credit Days', width: 14, numericBounds: { kind: 'whole', min: 0, max: 365 }, exportType: 'number', exampleValue: '30' },
  { field: 'creditLimit', header: 'Credit Limit', width: 16, numericBounds: { kind: 'decimal', min: 0 }, exportType: 'number', exampleValue: '500000.00' },
  { field: 'preferredCurrency', header: 'Currency', width: 12, textFormat: true, exampleValue: 'INR' },
  { field: 'typicalLeadTimeDays', header: 'Lead Time Days', width: 16, numericBounds: { kind: 'whole', min: 0, max: 365 }, exportType: 'number', exampleValue: '7' },
  { field: 'minimumOrderValue', header: 'Min Order Value', width: 16, numericBounds: { kind: 'decimal', min: 0 }, exportType: 'number', exampleValue: '10000.00' },
  { field: 'bankAccountHolderName', header: 'Bank Account Holder', width: 24, pricingSensitive: true, sensitivityLabel: 'bank/UPI', exampleValue: 'Siemens India Private Limited' },
  { field: 'bankAccountNumber', header: 'Bank Account Number', width: 22, pricingSensitive: true, sensitivityLabel: 'bank/UPI', textFormat: true, exampleValue: '123456789012' },
  { field: 'bankIfscCode', header: 'Bank IFSC Code', width: 16, pricingSensitive: true, sensitivityLabel: 'bank/UPI', textFormat: true, exampleValue: 'SBIN0001234' },
  { field: 'bankName', header: 'Bank Name', width: 22, pricingSensitive: true, sensitivityLabel: 'bank/UPI', exampleValue: 'State Bank of India' },
  { field: 'bankBranch', header: 'Bank Branch', width: 18, pricingSensitive: true, sensitivityLabel: 'bank/UPI', exampleValue: 'Alkapuri' },
  { field: 'upiId', header: 'UPI ID', width: 20, pricingSensitive: true, sensitivityLabel: 'bank/UPI', exampleValue: '' },
  { field: 'status', header: 'Status', width: 14, dropdownKey: 'statuses', exampleValue: 'active' },
];

const columnByField = new Map(vendorColumns.map((c) => [c.field, c]));

export const vendorsExportFilterSchema = masterListQuerySchema.pick({
  status: true,
  search: true,
  approvalStatus: true,
  isArchived: true,
  vendorType: true,
  sort: true,
  direction: true,
});

export const vendorsDataExchangeModule: DataExchangeModuleDefinition<
  typeof vendorExchangeSchema,
  typeof vendorsExportFilterSchema
> = {
  moduleKey: 'vendors',
  moduleGate: 'masters',
  displayName: 'Vendors',
  sheetName: 'Vendors',
  fileNamePrefix: 'vendors',
  uniqueKeyLabel: 'Vendor Code or GSTIN',
  exportPermission: 'masters.vendor.export',
  importPermission: 'masters.vendor.import',
  importPricingPermission: 'procurement.vendor.manage',
  hasPricingGrant: (principal) =>
    hasPermission(principal, 'procurement.vendor.manage') ||
    hasPermission(principal, 'finance.vendor_bill.read'),
  importSchema: vendorExchangeSchema,
  exportFilterSchema: vendorsExportFilterSchema,
  columns: vendorColumns,

  async loadLookups() {
    return {
      vendorTypes: [...vendorTypes],
      gstStatuses: ['registered', 'unregistered'],
      statuses: ['active', 'inactive'],
      states: [...INDIAN_STATE_NAMES],
    };
  },

  async validateBatch(executor, principal, rows) {
    const repo = createDataExchangeRepository(executor);
    const errors: ValidationErrorEntry[] = [];
    const parsedOk: Array<{ rowNumber: number; parsed: VendorExchangeInput; rawValues: Record<string, string | null> }> = [];
    const rowsByCode = new Map<string, number[]>();
    const rowsByGstin = new Map<string, number[]>();

    const bankFields = [
      'bankAccountHolderName',
      'bankAccountNumber',
      'bankIfscCode',
      'bankName',
      'bankBranch',
      'upiId',
    ] as const;
    const canWriteBankDetails = hasPermission(principal, 'procurement.vendor.manage');

    for (const row of rows) {
      if (!canWriteBankDetails) {
        const suppliedBankFields = bankFields.filter((field) => {
          const raw = row.rawValues[field];
          return typeof raw === 'string' && raw.trim().length > 0;
        });
        if (suppliedBankFields.length > 0) {
          for (const field of suppliedBankFields) {
            const colDef = columnByField.get(field);
            errors.push({
              rowNumber: row.rowNumber,
              column: colDef?.header ?? field,
              field,
              value: row.rawValues[field] ?? null,
              message:
                'You lack permission (procurement.vendor.manage) to create or update vendor bank/UPI details.',
            });
          }
          continue;
        }
      }

      const result = vendorExchangeSchema.safeParse(row.rawValues);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const field = String(issue.path[0] ?? 'displayName');
          const colDef = columnByField.get(field as keyof VendorExchangeInput);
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
      if (d.code) {
        const list = rowsByCode.get(d.code) ?? [];
        list.push(row.rowNumber);
        rowsByCode.set(d.code, list);
      }
      if (d.gstin) {
        const list = rowsByGstin.get(d.gstin) ?? [];
        list.push(row.rowNumber);
        rowsByGstin.set(d.gstin, list);
      }
      parsedOk.push({ rowNumber: row.rowNumber, parsed: d, rawValues: row.rawValues });
    }

    const duplicateRows = new Set<number>();
    for (const [code, rowNums] of rowsByCode.entries()) {
      if (rowNums.length > 1) {
        for (const rowNum of rowNums) {
          duplicateRows.add(rowNum);
          errors.push({
            rowNumber: rowNum,
            column: 'Vendor Code',
            field: 'code',
            value: code,
            message: `Duplicate Vendor Code "${code}" in rows (${rowNums.join(', ')}).`,
          });
        }
      }
    }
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

    const [existingByCodeList, existingByGstinList] = await Promise.all([
      repo.findVendorsByCodes(principal.companyId, [...rowsByCode.keys()]),
      repo.findVendorsByGstins(principal.companyId, [...rowsByGstin.keys()]),
    ]);

    const byCode = new Map(existingByCodeList.map((v) => [v.code.toUpperCase(), v]));
    const byGstin = new Map(
      existingByGstinList.filter((v) => v.gstin).map((v) => [v.gstin!.toUpperCase(), v]),
    );

    const rowsByTargetVendorId = new Map<string, number[]>();
    const candidates: Array<{
      entry: (typeof parsedOk)[number];
      existing?: { id: string; rowVersion: number };
    }> = [];

    for (const entry of parsedOk) {
      if (duplicateRows.has(entry.rowNumber)) continue;
      const d = entry.parsed;
      const cMatch = d.code ? byCode.get(d.code) : undefined;
      const gMatch = d.gstin ? byGstin.get(d.gstin) : undefined;

      if (cMatch && gMatch && cMatch.id !== gMatch.id) {
        errors.push({
          rowNumber: entry.rowNumber,
          column: 'GSTIN',
          field: 'gstin',
          value: d.gstin ?? null,
          message: `Ambiguous key: Vendor Code "${d.code}" and GSTIN "${d.gstin}" belong to two different existing vendors.`,
        });
        continue;
      }

      const existing = cMatch ?? gMatch;
      if (existing) {
        const list = rowsByTargetVendorId.get(existing.id) ?? [];
        list.push(entry.rowNumber);
        rowsByTargetVendorId.set(existing.id, list);
      }
      candidates.push({ entry, existing });
    }

    const prepared: Array<PreparedImportAction<VendorExchangeInput>> = [];
    for (const candidate of candidates) {
      const { entry, existing } = candidate;
      if (existing) {
        const conflictRows = rowsByTargetCustomerConflict(rowsByTargetVendorId, existing.id);
        if (conflictRows.length > 1) {
          errors.push({
            rowNumber: entry.rowNumber,
            column: entry.parsed.code ? 'Vendor Code' : 'GSTIN',
            field: entry.parsed.code ? 'code' : 'gstin',
            value: entry.parsed.code ?? entry.parsed.gstin ?? null,
            message: `Ambiguous rows (${conflictRows.join(', ')}) both resolve to the same existing vendor.`,
          });
          continue;
        }
      }

      const d = entry.parsed;
      const key = d.code ?? d.gstin ?? d.displayName;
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
    const gstStatus = d.gstStatus ?? (d.gstin ? 'registered' : 'unregistered');
    const categories = d.supplierCategories
      ? d.supplierCategories
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : ['General'];

    const hasBankInput = Boolean(
      d.bankAccountHolderName ||
        d.bankAccountNumber ||
        d.bankIfscCode ||
        d.bankName ||
        d.bankBranch ||
        d.upiId,
    );
    if (hasBankInput && !hasPermission(principal, 'procurement.vendor.manage')) {
      throw new ForbiddenError(
        'Missing permission (procurement.vendor.manage) to create or update vendor bank/UPI details.',
      );
    }

    const bankAccounts = d.bankAccountNumber
      ? [
          {
            accountHolderName: d.bankAccountHolderName!,
            accountNumber: d.bankAccountNumber,
            ifscCode: d.bankIfscCode!,
            bankName: d.bankName!,
            branch: d.bankBranch,
            upiId: d.upiId,
            isDefault: true,
          },
        ]
      : [];

    const basePayload = {
      code: d.code,
      displayName: d.displayName,
      tradeName: d.tradeName,
      legalName: d.legalName,
      vendorType: d.vendorType,
      supplierCategories: categories.length > 0 ? categories : ['General'],
      website: undefined,
      companyDescription: undefined,
      gstStatus,
      gstin: d.gstin,
      pan: d.pan,
      taxIdentifier: undefined,
      primaryContact: {
        name: d.contactName,
        jobTitle: d.contactJobTitle,
        phone: d.contactPhone,
        alternatePhone: undefined,
        email: d.contactEmail,
        isPrimary: true,
      },
      additionalContacts: [],
      addressLine1: d.addressLine1 || 'Registered Address',
      addressLine2: d.addressLine2,
      city: d.city || 'City',
      state: d.state || 'State',
      postalCode: d.postalCode || '380001',
      country: d.country || 'India',
      additionalAddresses: [],
      brandsSupplied: [] as string[],
      deliveryLocations: undefined,
      paymentTerms: d.paymentTerms,
      creditPeriodDays: d.creditPeriodDays,
      creditLimit: d.creditLimit ? new Decimal(d.creditLimit).toFixed(2) : undefined,
      preferredCurrency: d.preferredCurrency ?? 'INR',
      typicalLeadTimeDays: d.typicalLeadTimeDays,
      minimumOrderValue: d.minimumOrderValue
        ? new Decimal(d.minimumOrderValue).toFixed(2)
        : undefined,
      internalNotes: undefined,
      approvalStatus: 'active' as const,
      bankAccounts,
      status: d.status,
    };

    if (item.action === 'update' && item.existingId && item.existingVersion) {
      await mastersService.updateVendorInTx(
        tx,
        principal,
        item.existingId,
        {
          ...basePayload,
          expectedVersion: item.existingVersion,
          additionalContacts: undefined,
          additionalAddresses: undefined,
          bankAccounts: d.bankAccountNumber ? bankAccounts : undefined,
        },
        requestId,
        'data_exchange.vendor_updated',
      );
      return 'updated';
    }

    await mastersService.createVendorInTx(
      tx,
      principal,
      basePayload,
      requestId,
      'data_exchange.vendor_created',
    );
    return 'created';
  },

  async exportRows(executor, principal, filters, includePricing, maxRows) {
    const repo = createDataExchangeRepository(executor);
    const includeBankDetails =
      includePricing &&
      (hasPermission(principal, 'procurement.vendor.manage') ||
        hasPermission(principal, 'finance.vendor_bill.read'));
    return repo.listVendorsForExport(
      principal.companyId,
      {
        status: filters.status,
        approvalStatus: filters.approvalStatus,
        isArchived: filters.isArchived,
        vendorType: filters.vendorType,
        search: filters.search,
        sort: filters.sort && filters.sort !== 'displayOrder' ? filters.sort : 'name',
        direction: filters.direction ?? 'asc',
      },
      includeBankDetails,
      maxRows,
    );
  },
};

function rowsByTargetCustomerConflict(map: Map<string, number[]>, id: string): number[] {
  return map.get(id) ?? [];
}
