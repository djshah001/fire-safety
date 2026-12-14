import { eq } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  hrDepartments,
  hrLeaveTypes,
  hrPtSlabs,
  hrShifts,
  hrStatutoryConfigs,
} from '../../infrastructure/database/schema/hr.js';

export const DEFAULT_HR_DEPARTMENTS: ReadonlyArray<{
  code: string;
  name: string;
  description: string;
}> = [
  { code: 'SALES', name: 'Sales', description: 'Business development, CRM, and client quotations' },
  { code: 'DESIGN', name: 'Design', description: 'CAD design, technical surveys, and BOQ engineering' },
  { code: 'PROCUREMENT', name: 'Procurement', description: 'Vendor sourcing, inquiries, and purchase orders' },
  { code: 'STORE', name: 'Store', description: 'Warehouse inventory, material issues, and logistics' },
  { code: 'EXECUTION', name: 'Execution', description: 'Site installation, commissioning, and quality handover' },
  { code: 'AMC', name: 'AMC', description: 'Preventive maintenance visits and service contracts' },
  { code: 'ACCOUNTS', name: 'Accounts', description: 'Invoicing, receipts, vendor billing, and Tally exports' },
  { code: 'HR_ADMIN', name: 'HR & Admin', description: 'People operations, administration, and compliance' },
] as const;

export const DEFAULT_HR_SHIFT = {
  code: 'GEN-DAY',
  name: 'General Day Shift',
  startTime: '09:30',
  endTime: '18:30',
  isOvernight: false,
  breakMinutes: 60,
  graceMinutes: 15,
  lateMarksPerHalfDay: 3,
  minHalfDayMinutes: 240,
  minFullDayMinutes: 480,
  overtimeEligible: false,
  overtimeThresholdMinutes: 540,
  isDefault: true,
  isActive: true,
} as const;

export const DEFAULT_HR_LEAVE_TYPES: ReadonlyArray<{
  code: string;
  name: string;
  description: string;
  isPaid: boolean;
  annualQuotaDays: string;
  allowHalfDay: boolean;
  allowNegativeBalance: boolean;
  includeSandwichedOffDays: boolean;
  maxCarryForwardDays: string;
  maxConsecutiveDays: number | null;
  requiresDocumentAfterDays: string | null;
}> = [
  {
    code: 'CL',
    name: 'Casual Leave',
    description: 'Editable delegated default casual leave policy.',
    isPaid: true,
    annualQuotaDays: '12.0',
    allowHalfDay: true,
    allowNegativeBalance: false,
    includeSandwichedOffDays: false,
    maxCarryForwardDays: '0.0',
    maxConsecutiveDays: 5,
    requiresDocumentAfterDays: null,
  },
  {
    code: 'SL',
    name: 'Sick Leave',
    description: 'Editable delegated default sick/medical leave policy.',
    isPaid: true,
    annualQuotaDays: '6.0',
    allowHalfDay: true,
    allowNegativeBalance: false,
    includeSandwichedOffDays: false,
    maxCarryForwardDays: '0.0',
    maxConsecutiveDays: null,
    requiresDocumentAfterDays: '2.0',
  },
  {
    code: 'EL',
    name: 'Earned Leave',
    description: 'Editable delegated default privilege/earned leave policy.',
    isPaid: true,
    annualQuotaDays: '15.0',
    allowHalfDay: false,
    allowNegativeBalance: false,
    includeSandwichedOffDays: true,
    maxCarryForwardDays: '15.0',
    maxConsecutiveDays: null,
    requiresDocumentAfterDays: null,
  },
  {
    code: 'COMP_OFF',
    name: 'Compensatory Off',
    description: 'Compensatory off credits granted via audited HR adjustment.',
    isPaid: true,
    annualQuotaDays: '0.0',
    allowHalfDay: true,
    allowNegativeBalance: false,
    includeSandwichedOffDays: false,
    maxCarryForwardDays: '0.0',
    maxConsecutiveDays: null,
    requiresDocumentAfterDays: null,
  },
  {
    code: 'LOP',
    name: 'Loss of Pay',
    description: 'Unpaid leave when paid leave balances are exhausted.',
    isPaid: false,
    annualQuotaDays: '0.0',
    allowHalfDay: true,
    allowNegativeBalance: true,
    includeSandwichedOffDays: false,
    maxCarryForwardDays: '0.0',
    maxConsecutiveDays: null,
    requiresDocumentAfterDays: null,
  },
] as const;

/**
 * Idempotently seeds baseline HR departments, the General Day Shift, and editable
 * default leave policies for a newly bootstrapped company without overwriting customizations.
 */
export async function seedDefaultHrMastersInTx(
  executor: DatabaseExecutor,
  params: {
    companyId: string;
    actorUserId?: string | null;
  },
): Promise<void> {
  await executor
    .insert(hrDepartments)
    .values(
      DEFAULT_HR_DEPARTMENTS.map((dept) => ({
        companyId: params.companyId,
        code: dept.code,
        name: dept.name,
        description: dept.description,
        isActive: true,
        createdByUserId: params.actorUserId ?? null,
        updatedByUserId: params.actorUserId ?? null,
      })),
    )
    .onConflictDoNothing();

  await executor
    .insert(hrShifts)
    .values({
      companyId: params.companyId,
      ...DEFAULT_HR_SHIFT,
      createdByUserId: params.actorUserId ?? null,
      updatedByUserId: params.actorUserId ?? null,
    })
    .onConflictDoNothing();

  await executor
    .insert(hrLeaveTypes)
    .values(
      DEFAULT_HR_LEAVE_TYPES.map((lt) => ({
        companyId: params.companyId,
        code: lt.code,
        name: lt.name,
        description: lt.description,
        isPaid: lt.isPaid,
        annualQuotaDays: lt.annualQuotaDays,
        allowHalfDay: lt.allowHalfDay,
        allowNegativeBalance: lt.allowNegativeBalance,
        includeSandwichedOffDays: lt.includeSandwichedOffDays,
        maxCarryForwardDays: lt.maxCarryForwardDays,
        maxConsecutiveDays: lt.maxConsecutiveDays,
        requiresDocumentAfterDays: lt.requiresDocumentAfterDays,
        isActive: true,
        createdByUserId: params.actorUserId ?? null,
        updatedByUserId: params.actorUserId ?? null,
      })),
    )
    .onConflictDoNothing();

  await executor
    .insert(hrStatutoryConfigs)
    .values({
      companyId: params.companyId,
      updatedByUserId: params.actorUserId ?? null,
    })
    .onConflictDoNothing();

  const existingPtSlabs = await executor
    .select({ id: hrPtSlabs.id })
    .from(hrPtSlabs)
    .where(eq(hrPtSlabs.companyId, params.companyId))
    .limit(1);
  if (existingPtSlabs.length === 0) {
    await executor.insert(hrPtSlabs).values([
      {
        companyId: params.companyId,
        minGross: '0.00',
        maxGross: '12000.00',
        monthlyTax: '0.00',
        isActive: true,
        sortOrder: 1,
      },
      {
        companyId: params.companyId,
        minGross: '12000.01',
        maxGross: null,
        monthlyTax: '200.00',
        isActive: true,
        sortOrder: 2,
      },
    ]);
  }
}
