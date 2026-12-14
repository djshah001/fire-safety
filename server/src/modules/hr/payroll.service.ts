import { createHash, randomUUID } from 'node:crypto';
import { stat, writeFile } from 'node:fs/promises';
import { Decimal } from 'decimal.js';
import ExcelJS from 'exceljs';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  DEFAULT_TALLY_LEDGER_MAPPING,
  type HrAdvanceLedgerEntry,
  type HrEmployeeAdvance,
  type HrPayrollLine,
  type HrPayrollLineAdjustment,
  type HrPayrollRun,
  type HrPtSlab,
  type HrSalaryStructure,
  type HrStatutoryConfig,
  type PlannedAdvanceRecoveryItem,
  type TallyLedgerMapping,
} from '../../infrastructure/database/schema/hr.js';
import { getPdfTemplates } from '../../infrastructure/documents/templates/registry.js';
import { escapeHtml } from '../../infrastructure/documents/purchaseOrder.template.js';
import { resolvePrivateDocumentPath } from '../../infrastructure/storage/folderResolver.js';
import { removePrivateFile, resolvePrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { neutralizeSpreadsheetCell } from '../finance/tallyExport.service.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { getBusinessDayString } from '../platform/platform.businessDays.js';
import { acquireAttendanceMonthLocks, formatYearMonthKey } from './attendance.repository.js';
import { maskLast4 } from './hr.service.js';
import {
  buildBalancedTallySalaryVoucher,
  computePayrollLine,
  formatMoney,
  getEsicPeriodEndDate,
  getMonthDaysAndRange,
  isBasicBelowFiftyPercent,
  type PayrollPtSlabInput,
  type PayrollStatutoryConfigInput,
} from './payroll.calculator.js';
import { createPayrollRepository, type PayrollTransaction } from './payroll.repository.js';
import type {
  CancelAdvanceInput,
  CancelPayrollRunInput,
  CreateAdvanceInput,
  CreatePayrollAdjustmentInput,
  CreateSalaryStructureInput,
  DeactivateSalaryStructureInput,
  DecideAdvanceInput,
  DecidePayrollRunInput,
  GeneratePayrollRunInput,
  ListAdvancesQueryInput,
  ListPayrollRunsQueryInput,
  ListSalaryStructuresQueryInput,
  MarkPayrollPaidInput,
  RepayAdvanceInput,
  UpdatePayrollLineInput,
  UpdatePtSlabsInput,
  UpdateSalaryStructureInput,
  UpdateStatutoryConfigInput,
  WaiveAdvanceInput,
} from './payroll.schemas.js';

function getPgConstraint(error: unknown): { code?: string; constraint?: string } {
  const direct = error as { code?: string; constraint?: string; cause?: unknown };
  if (direct?.code || direct?.constraint) {
    return { code: direct.code, constraint: direct.constraint };
  }
  const cause = direct?.cause as { code?: string; constraint?: string } | undefined;
  return { code: cause?.code, constraint: cause?.constraint };
}

function toStatutoryConfigDto(row: HrStatutoryConfig) {
  return {
    id: row.id,
    companyId: row.companyId,
    epfEnabled: row.epfEnabled,
    epfWageCeiling: row.epfWageCeiling,
    epsWageCeiling: row.epsWageCeiling,
    epfEmployeeRate: row.epfEmployeeRate,
    epfEmployerRate: row.epfEmployerRate,
    epsEmployerRate: row.epsEmployerRate,
    edliRate: row.edliRate,
    epfAdminRate: row.epfAdminRate,
    esicEnabled: row.esicEnabled,
    esicWageCeiling: row.esicWageCeiling,
    esicDisabledWageCeiling: row.esicDisabledWageCeiling,
    esicEmployeeRate: row.esicEmployeeRate,
    esicEmployerRate: row.esicEmployerRate,
    ptEnabled: row.ptEnabled,
    ptStateCode: row.ptStateCode,
    applyLateMarkPenalty: row.applyLateMarkPenalty,
    overtimeWageBasis: row.overtimeWageBasis,
    overtimeRateMultiplier: row.overtimeRateMultiplier,
    holidayWorkMultiplier: row.holidayWorkMultiplier,
    weekOffWorkMultiplier: row.weekOffWorkMultiplier,
    tallyLedgerMapping: (row.tallyLedgerMappingJsonb ?? DEFAULT_TALLY_LEDGER_MAPPING) as TallyLedgerMapping,
    rowVersion: row.rowVersion,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function maskPanNumber(pan: string | null | undefined): string | null {
  if (!pan) return null;
  const trimmed = pan.trim();
  if (trimmed.length <= 4) return 'XXXX';
  return `${'X'.repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

function toPtSlabDto(row: HrPtSlab) {
  return {
    id: row.id,
    minGross: row.minGross,
    maxGross: row.maxGross,
    monthlyTax: row.monthlyTax,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
  };
}

function toSalaryStructureDto(
  row: HrSalaryStructure,
  meta: {
    employeeCode: string;
    employeeName: string;
    departmentName?: string | null;
    employmentStatus?: string;
  },
) {
  return {
    id: row.id,
    companyId: row.companyId,
    employeeId: row.employeeId,
    employeeCode: meta.employeeCode,
    employeeName: meta.employeeName,
    departmentName: meta.departmentName ?? null,
    employmentStatus: meta.employmentStatus,
    effectiveFrom: row.effectiveFrom,
    basicSalary: row.basicSalary,
    dearnessAllowance: row.dearnessAllowance,
    hra: row.hra,
    conveyanceAllowance: row.conveyanceAllowance,
    specialAllowance: row.specialAllowance,
    otherFixedAllowance: row.otherFixedAllowance,
    monthlyGross: row.monthlyGross,
    basicBelowFiftyPercent: isBasicBelowFiftyPercent(
      row.basicSalary,
      row.dearnessAllowance,
      row.monthlyGross,
    ),
    pfApplicable: row.pfApplicable,
    pfCappedAtCeiling: row.pfCappedAtCeiling,
    epsEligible: row.epsEligible,
    esicApplicable: row.esicApplicable,
    isDisabledEmployee: row.isDisabledEmployee,
    ptApplicable: row.ptApplicable,
    defaultPayoutMode: row.defaultPayoutMode,
    notes: row.notes,
    isActive: row.isActive,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAdvanceDto(
  adv: HrEmployeeAdvance,
  meta: {
    employeeCode: string;
    employeeName: string;
    employeeUserId: string | null;
    departmentName?: string | null;
    requestedByName?: string | null;
  },
) {
  return {
    id: adv.id,
    companyId: adv.companyId,
    advanceNumber: adv.advanceNumber,
    employeeId: adv.employeeId,
    employeeCode: meta.employeeCode,
    employeeName: meta.employeeName,
    employeeUserId: meta.employeeUserId,
    departmentName: meta.departmentName ?? null,
    principalAmount: adv.principalAmount,
    monthlyEmiAmount: adv.monthlyEmiAmount,
    remainingBalance: adv.remainingBalance,
    status: adv.status,
    disbursedAt: adv.disbursedAt,
    recoveryStartMonth: adv.recoveryStartMonth,
    reason: adv.reason,
    requestedByUserId: adv.requestedByUserId,
    requestedByName: meta.requestedByName ?? null,
    approvedByUserId: adv.approvedByUserId,
    approvedAt: adv.approvedAt ? adv.approvedAt.toISOString() : null,
    decisionReason: adv.decisionReason,
    rowVersion: adv.rowVersion,
    createdAt: adv.createdAt.toISOString(),
    updatedAt: adv.updatedAt.toISOString(),
  };
}

function toAdvanceLedgerDto(
  entry: HrAdvanceLedgerEntry,
  meta: { createdByName?: string | null; payrollRunNumber?: string | null },
) {
  return {
    id: entry.id,
    advanceId: entry.advanceId,
    entryType: entry.entryType,
    amountDelta: entry.amountDelta,
    balanceAfter: entry.balanceAfter,
    payrollRunId: entry.payrollRunId,
    payrollRunNumber: meta.payrollRunNumber ?? null,
    reason: entry.reason,
    createdByUserId: entry.createdByUserId,
    createdByName: meta.createdByName ?? null,
    createdAt: entry.createdAt.toISOString(),
  };
}

function computeMonthlyGross(parts: {
  basicSalary: string;
  dearnessAllowance: string;
  hra: string;
  conveyanceAllowance: string;
  specialAllowance: string;
  otherFixedAllowance: string;
}): string {
  const sum = new Decimal(parts.basicSalary)
    .plus(parts.dearnessAllowance)
    .plus(parts.hra)
    .plus(parts.conveyanceAllowance)
    .plus(parts.specialAllowance)
    .plus(parts.otherFixedAllowance);
  if (sum.lte(0)) {
    throw new AppError('VALIDATION_ERROR', 'Monthly gross salary must be greater than zero.', 422);
  }
  return sum.toFixed(2);
}

export class PayrollService {
  constructor(private readonly database: Database = db) {}

  private async audit(
    executor: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    requestId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown>,
  ) {
    await recordAuditEvent(executor, {
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action,
      targetType,
      targetId,
      requestId,
      metadata,
    });
  }

  // ---- Cross-Module Guards ----
  async acknowledgeOpenAdvancesForExitInTx(
    tx: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    employeeId: string,
    acknowledgeOpenAdvances: boolean,
    requestId: string,
  ): Promise<void> {
    const repo = createPayrollRepository(tx);
    const openAdvances = await repo.listActiveEmployeeAdvancesForExit(
      principal.companyId,
      employeeId,
    );
    if (openAdvances.length === 0) return;

    const totalRemainingBalance = openAdvances
      .reduce((acc, a) => acc.plus(a.remainingBalance), new Decimal(0))
      .toFixed(2);
    const advanceNumbers = openAdvances.map((a) => a.advanceNumber);

    if (!acknowledgeOpenAdvances) {
      throw new AppError(
        'OPEN_EMPLOYEE_ADVANCES_REQUIRE_ACKNOWLEDGMENT',
        `Employee has ${openAdvances.length} open salary advance(s) totaling ₹${totalRemainingBalance}. Acknowledge open advances to mark exited; balances will be settled in full up to available net pay in final payroll.`,
        409,
        {
          openAdvanceCount: openAdvances.length,
          totalRemainingBalance,
          advanceNumbers,
        },
      );
    }

    await this.audit(
      tx,
      principal,
      requestId,
      'hr.employee.exited_with_open_advances',
      'hr_employee',
      employeeId,
      {
        openAdvanceCount: openAdvances.length,
        totalRemainingBalance,
        advanceNumbers,
      },
    );
  }

  /** @deprecated Legacy hard-block alias retained cleanly; calls acknowledgeOpenAdvancesForExitInTx(ack=false). */
  async assertNoOpenAdvancesForExitInTx(
    tx: DatabaseExecutor,
    companyId: string,
    employeeId: string,
  ): Promise<void> {
    const repo = createPayrollRepository(tx);
    const hasOpen = await repo.hasOpenAdvancesForEmployee(companyId, employeeId);
    if (hasOpen) {
      throw new AppError(
        'OPEN_EMPLOYEE_ADVANCES_EXIST',
        'Cannot exit employee while active salary advances have a remaining balance. Settle via manual repayment or audited waiver first.',
        409,
      );
    }
  }

  // ---- Statutory Config & PT Slabs ----
  async getStatutoryConfig(principal: AuthenticatedPrincipal) {
    const repo = createPayrollRepository(this.database);
    const [config, ptSlabs, lastApprovedOrPaidMonthEnd] = await Promise.all([
      repo.getOrCreateStatutoryConfig(principal.companyId, principal.userId),
      repo.listPtSlabs(principal.companyId),
      repo.findLastApprovedOrPaidMonthEnd(principal.companyId),
    ]);
    return {
      config: toStatutoryConfigDto(config),
      ptSlabs: ptSlabs.map(toPtSlabDto),
      lastApprovedOrPaidMonthEnd,
    };
  }

  async updateStatutoryConfig(
    principal: AuthenticatedPrincipal,
    input: UpdateStatutoryConfigInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      await repo.getOrCreateStatutoryConfig(principal.companyId, principal.userId);
      const updated = await repo.updateStatutoryConfig(principal.companyId, input.expectedVersion, {
        epfEnabled: input.epfEnabled,
        epfWageCeiling: input.epfWageCeiling,
        epsWageCeiling: input.epsWageCeiling,
        epfEmployeeRate: input.epfEmployeeRate,
        epfEmployerRate: input.epfEmployerRate,
        epsEmployerRate: input.epsEmployerRate,
        edliRate: input.edliRate,
        epfAdminRate: input.epfAdminRate,
        esicEnabled: input.esicEnabled,
        esicWageCeiling: input.esicWageCeiling,
        esicDisabledWageCeiling: input.esicDisabledWageCeiling,
        esicEmployeeRate: input.esicEmployeeRate,
        esicEmployerRate: input.esicEmployerRate,
        ptEnabled: input.ptEnabled,
        ptStateCode: input.ptStateCode,
        applyLateMarkPenalty: input.applyLateMarkPenalty,
        overtimeWageBasis: input.overtimeWageBasis,
        overtimeRateMultiplier: input.overtimeRateMultiplier,
        holidayWorkMultiplier: input.holidayWorkMultiplier,
        weekOffWorkMultiplier: input.weekOffWorkMultiplier,
        ...(input.tallyLedgerMapping
          ? { tallyLedgerMappingJsonb: input.tallyLedgerMapping }
          : {}),
        updatedByUserId: principal.userId,
      });
      if (!updated) {
        throw new ConflictError(
          'Statutory configuration was modified concurrently. Refresh and try again.',
        );
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.payroll.statutory_config_updated',
        'hr_statutory_config',
        updated.id,
        {
          epfEnabled: updated.epfEnabled,
          epfWageCeiling: updated.epfWageCeiling,
          esicEnabled: updated.esicEnabled,
          esicWageCeiling: updated.esicWageCeiling,
          ptEnabled: updated.ptEnabled,
          applyLateMarkPenalty: updated.applyLateMarkPenalty,
        },
      );
      return toStatutoryConfigDto(updated);
    });
  }

  async updatePtSlabs(
    principal: AuthenticatedPrincipal,
    input: UpdatePtSlabsInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const sorted = [...input.slabs].sort((a, b) =>
        new Decimal(a.minGross).cmp(b.minGross),
      );
      const saved = await repo.replacePtSlabs(
        principal.companyId,
        sorted.map((s, idx) => ({
          minGross: s.minGross,
          maxGross: s.maxGross,
          monthlyTax: s.monthlyTax,
          isActive: s.isActive,
          sortOrder: idx + 1,
        })),
      );
      await this.audit(
        tx,
        principal,
        requestId,
        'hr.payroll.pt_slabs_updated',
        'hr_pt_slabs',
        principal.companyId,
        { slabCount: saved.length },
      );
      return saved.map(toPtSlabDto);
    });
  }

  // ---- Salary Structures ----
  async listSalaryStructures(
    principal: AuthenticatedPrincipal,
    query: ListSalaryStructuresQueryInput,
  ) {
    const repo = createPayrollRepository(this.database);
    const [rows, lastApprovedOrPaidMonthEnd] = await Promise.all([
      repo.listSalaryStructures({
        companyId: principal.companyId,
        employeeId: query.employeeId,
        activeOnly: query.activeOnly,
        search: query.search,
      }),
      repo.findLastApprovedOrPaidMonthEnd(principal.companyId),
    ]);

    return {
      items: rows.map((r) =>
        toSalaryStructureDto(r.structure, {
          employeeCode: r.employeeCode,
          employeeName: r.employeeName,
          departmentName: r.departmentName,
          employmentStatus: r.employmentStatus,
        }),
      ),
      lastApprovedOrPaidMonthEnd,
    };
  }

  async createSalaryStructureInTx(
    tx: PayrollTransaction,
    principal: AuthenticatedPrincipal,
    input: CreateSalaryStructureInput,
    requestId: string,
  ) {
    const repo = createPayrollRepository(tx);
    const empRow = await repo.findEmployeeById(principal.companyId, input.employeeId);
    if (!empRow) {
      throw new NotFoundError('HR employee profile not found.');
    }

    const isSelfEdit = empRow.emp.userId !== null && empRow.emp.userId === principal.userId;
    if (isSelfEdit && !isAdministrator(principal)) {
      throw new ForbiddenError(
        'Non-administrators cannot create or modify their own salary structure.',
      );
    }

    const lastPaidEnd = await repo.findLastApprovedOrPaidMonthEnd(principal.companyId);
    if (lastPaidEnd && input.effectiveFrom <= lastPaidEnd) {
      throw new AppError(
        'SALARY_EFFECTIVE_DATE_IN_PAID_PERIOD',
        `Effective from date (${input.effectiveFrom}) falls on or before approved/paid payroll period ending ${lastPaidEnd}. Choose the 1st of an open month and pay arrears via adjustments.`,
        409,
        { lastApprovedOrPaidMonthEnd: lastPaidEnd },
      );
    }

    const monthlyGross = computeMonthlyGross(input);

    let created: HrSalaryStructure;
    try {
      created = await repo.insertSalaryStructure({
        companyId: principal.companyId,
        employeeId: input.employeeId,
        effectiveFrom: input.effectiveFrom,
        basicSalary: input.basicSalary,
        dearnessAllowance: input.dearnessAllowance,
        hra: input.hra,
        conveyanceAllowance: input.conveyanceAllowance,
        specialAllowance: input.specialAllowance,
        otherFixedAllowance: input.otherFixedAllowance,
        monthlyGross,
        pfApplicable: input.pfApplicable,
        pfCappedAtCeiling: input.pfCappedAtCeiling,
        epsEligible: input.epsEligible,
        esicApplicable: input.esicApplicable,
        isDisabledEmployee: input.isDisabledEmployee,
        ptApplicable: input.ptApplicable,
        defaultPayoutMode: input.defaultPayoutMode,
        notes: input.notes ?? null,
        isActive: true,
        createdByUserId: principal.userId,
        updatedByUserId: principal.userId,
      });
    } catch (error) {
      const pg = getPgConstraint(error);
      if (pg.code === '23505' && pg.constraint === 'hr_salary_structures_emp_eff_active_uidx') {
        throw new ConflictError(
          `An active salary structure effective ${input.effectiveFrom} already exists for ${empRow.emp.employeeCode}.`,
        );
      }
      throw error;
    }

    await this.audit(
      tx,
      principal,
      requestId,
      'hr.salary_structure_created',
      'hr_salary_structure',
      created.id,
      {
        employeeId: created.employeeId,
        employeeCode: empRow.emp.employeeCode,
        effectiveFrom: created.effectiveFrom,
        monthlyGross: created.monthlyGross,
        ...(isSelfEdit ? { administratorOverride: true } : {}),
      },
    );

    return toSalaryStructureDto(created, {
      employeeCode: empRow.emp.employeeCode,
      employeeName: empRow.emp.fullName,
      departmentName: empRow.departmentName,
      employmentStatus: empRow.emp.employmentStatus,
    });
  }

  async createSalaryStructure(
    principal: AuthenticatedPrincipal,
    input: CreateSalaryStructureInput,
    requestId: string,
  ) {
    return this.database.transaction((tx) =>
      this.createSalaryStructureInTx(tx, principal, input, requestId),
    );
  }

  async updateSalaryStructure(
    principal: AuthenticatedPrincipal,
    id: string,
    input: UpdateSalaryStructureInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const existing = await repo.findSalaryStructureById(principal.companyId, id);
      if (!existing) {
        throw new NotFoundError('Salary structure not found.');
      }

      const isSelfEdit =
        existing.employeeUserId !== null && existing.employeeUserId === principal.userId;
      if (isSelfEdit && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot create or modify their own salary structure.',
        );
      }

      const targetEffectiveFrom = input.effectiveFrom ?? existing.structure.effectiveFrom;
      const lastPaidEnd = await repo.findLastApprovedOrPaidMonthEnd(principal.companyId);
      if (
        lastPaidEnd &&
        (existing.structure.effectiveFrom <= lastPaidEnd || targetEffectiveFrom <= lastPaidEnd)
      ) {
        throw new AppError(
          'SALARY_EFFECTIVE_DATE_IN_PAID_PERIOD',
          `Salary structure (${existing.structure.effectiveFrom}) falls within approved/paid payroll periods ending ${lastPaidEnd}. Create a new effective-dated revision for an open month instead.`,
          409,
          { lastApprovedOrPaidMonthEnd: lastPaidEnd },
        );
      }

      const lockedInPayroll = await repo.isSalaryStructureLockedInPayroll(principal.companyId, id);
      if (lockedInPayroll) {
        throw new AppError(
          'SALARY_STRUCTURE_IN_USE',
          'This salary structure is referenced by a submitted, approved, or paid payroll run. Create a new effective-dated revision instead.',
          409,
        );
      }

      const mergedComponents = {
        basicSalary: input.basicSalary ?? existing.structure.basicSalary,
        dearnessAllowance: input.dearnessAllowance ?? existing.structure.dearnessAllowance,
        hra: input.hra ?? existing.structure.hra,
        conveyanceAllowance: input.conveyanceAllowance ?? existing.structure.conveyanceAllowance,
        specialAllowance: input.specialAllowance ?? existing.structure.specialAllowance,
        otherFixedAllowance: input.otherFixedAllowance ?? existing.structure.otherFixedAllowance,
      };
      const monthlyGross = computeMonthlyGross(mergedComponents);

      let updated: HrSalaryStructure | null;
      try {
        updated = await repo.updateSalaryStructure(
          principal.companyId,
          id,
          input.expectedVersion,
          {
            effectiveFrom: targetEffectiveFrom,
            ...mergedComponents,
            monthlyGross,
            ...(input.pfApplicable !== undefined ? { pfApplicable: input.pfApplicable } : {}),
            ...(input.pfCappedAtCeiling !== undefined
              ? { pfCappedAtCeiling: input.pfCappedAtCeiling }
              : {}),
            ...(input.epsEligible !== undefined ? { epsEligible: input.epsEligible } : {}),
            ...(input.esicApplicable !== undefined
              ? { esicApplicable: input.esicApplicable }
              : {}),
            ...(input.isDisabledEmployee !== undefined
              ? { isDisabledEmployee: input.isDisabledEmployee }
              : {}),
            ...(input.ptApplicable !== undefined ? { ptApplicable: input.ptApplicable } : {}),
            ...(input.defaultPayoutMode !== undefined
              ? { defaultPayoutMode: input.defaultPayoutMode }
              : {}),
            ...(input.notes !== undefined ? { notes: input.notes ?? null } : {}),
            updatedByUserId: principal.userId,
          },
        );
      } catch (error) {
        const pg = getPgConstraint(error);
        if (pg.code === '23505' && pg.constraint === 'hr_salary_structures_emp_eff_active_uidx') {
          throw new ConflictError(
            `An active salary structure effective ${targetEffectiveFrom} already exists for ${existing.employeeCode}.`,
          );
        }
        throw error;
      }

      if (!updated) {
        throw new ConflictError('Salary structure was modified concurrently. Refresh and try again.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.salary_structure_updated',
        'hr_salary_structure',
        id,
        {
          employeeId: updated.employeeId,
          employeeCode: existing.employeeCode,
          effectiveFrom: updated.effectiveFrom,
          monthlyGross: updated.monthlyGross,
          ...(isSelfEdit ? { administratorOverride: true } : {}),
        },
      );

      return toSalaryStructureDto(updated, {
        employeeCode: existing.employeeCode,
        employeeName: existing.employeeName,
        departmentName: existing.departmentName,
      });
    });
  }

  async deactivateSalaryStructure(
    principal: AuthenticatedPrincipal,
    id: string,
    input: DeactivateSalaryStructureInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const existing = await repo.findSalaryStructureById(principal.companyId, id);
      if (!existing) {
        throw new NotFoundError('Salary structure not found.');
      }

      const isSelfEdit =
        existing.employeeUserId !== null && existing.employeeUserId === principal.userId;
      if (isSelfEdit && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot deactivate their own salary structure.',
        );
      }

      const lastPaidEnd = await repo.findLastApprovedOrPaidMonthEnd(principal.companyId);
      if (lastPaidEnd && existing.structure.effectiveFrom <= lastPaidEnd) {
        throw new AppError(
          'SALARY_EFFECTIVE_DATE_IN_PAID_PERIOD',
          `Cannot deactivate salary structure effective ${existing.structure.effectiveFrom} within approved/paid payroll periods ending ${lastPaidEnd}.`,
          409,
        );
      }

      const lockedInPayroll = await repo.isSalaryStructureLockedInPayroll(principal.companyId, id);
      if (lockedInPayroll) {
        throw new AppError(
          'SALARY_STRUCTURE_IN_USE',
          'Cannot deactivate a salary structure referenced by a submitted, approved, or paid payroll run.',
          409,
        );
      }

      const updated = await repo.updateSalaryStructure(principal.companyId, id, input.expectedVersion, {
        isActive: false,
        updatedByUserId: principal.userId,
      });
      if (!updated) {
        throw new ConflictError('Salary structure was modified concurrently. Refresh and try again.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.salary_structure_deactivated',
        'hr_salary_structure',
        id,
        {
          employeeId: updated.employeeId,
          employeeCode: existing.employeeCode,
          effectiveFrom: updated.effectiveFrom,
          reason: input.reason?.trim() || null,
          ...(isSelfEdit ? { administratorOverride: true } : {}),
        },
      );

      return toSalaryStructureDto(updated, {
        employeeCode: existing.employeeCode,
        employeeName: existing.employeeName,
        departmentName: existing.departmentName,
      });
    });
  }

  // ---- Employee Advances & Append-Only Ledger ----
  async listAdvances(principal: AuthenticatedPrincipal, query: ListAdvancesQueryInput) {
    const repo = createPayrollRepository(this.database);
    const rows = await repo.listAdvances({
      companyId: principal.companyId,
      status: query.status,
      employeeId: query.employeeId,
      search: query.search,
    });
    return {
      items: rows.map((r) =>
        toAdvanceDto(r.advance, {
          employeeCode: r.employeeCode,
          employeeName: r.employeeName,
          employeeUserId: r.employeeUserId,
          departmentName: r.departmentName,
          requestedByName: r.requestedByName,
        }),
      ),
    };
  }

  async listMyAdvances(principal: AuthenticatedPrincipal) {
    const repo = createPayrollRepository(this.database);
    const emp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
    if (!emp) {
      return { linkedEmployee: null, items: [] };
    }
    const rows = await repo.listAdvances({
      companyId: principal.companyId,
      employeeId: emp.id,
    });
    return {
      linkedEmployee: { id: emp.id, employeeCode: emp.employeeCode, fullName: emp.fullName },
      items: rows.map((r) =>
        toAdvanceDto(r.advance, {
          employeeCode: r.employeeCode,
          employeeName: r.employeeName,
          employeeUserId: r.employeeUserId,
          departmentName: r.departmentName,
          requestedByName: r.requestedByName,
        }),
      ),
    };
  }

  async getAdvanceLedger(principal: AuthenticatedPrincipal, advanceId: string) {
    const repo = createPayrollRepository(this.database);
    const found = await repo.findAdvanceById(principal.companyId, advanceId);
    if (!found) {
      throw new NotFoundError('Employee advance not found.');
    }

    const canManageOrRead =
      isAdministrator(principal) ||
      hasPermission(principal, 'hr.payroll.read') ||
      hasPermission(principal, 'hr.payroll.prepare') ||
      hasPermission(principal, 'hr.advance.manage') ||
      hasPermission(principal, 'hr.advance.approve');
    const isSelf =
      found.employeeUserId !== null && found.employeeUserId === principal.userId;

    if (!canManageOrRead && !(isSelf && hasPermission(principal, 'hr.payslip.self.read'))) {
      throw new ForbiddenError();
    }

    const entries = await repo.listAdvanceLedgerEntries(principal.companyId, advanceId);
    return {
      advance: toAdvanceDto(found.advance, {
        employeeCode: found.employeeCode,
        employeeName: found.employeeName,
        employeeUserId: found.employeeUserId,
        departmentName: found.departmentName,
        requestedByName: found.requestedByName,
      }),
      entries: entries.map((e) =>
        toAdvanceLedgerDto(e.entry, {
          createdByName: e.createdByName,
          payrollRunNumber: e.payrollRunNumber,
        }),
      ),
    };
  }

  async createAdvance(
    principal: AuthenticatedPrincipal,
    input: CreateAdvanceInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const empRow = await repo.findEmployeeById(principal.companyId, input.employeeId);
      if (!empRow) {
        throw new NotFoundError('HR employee profile not found.');
      }
      if (empRow.emp.employmentStatus === 'exited') {
        throw new AppError(
          'EMPLOYEE_EXITED',
          'Cannot create a salary advance for an exited employee.',
          409,
        );
      }

      const excludeUserIds = Array.from(
        new Set([principal.userId, ...(empRow.emp.userId ? [empRow.emp.userId] : [])]),
      );
      const eligibleApprovers = await repo.listEligibleApproverUserIdsByPermission(
        principal.companyId,
        'hr.advance.approve',
        excludeUserIds,
      );
      if (eligibleApprovers.length === 0 && !isAdministrator(principal)) {
        throw new AppError(
          'NO_ELIGIBLE_APPROVER',
          'No eligible approver holds hr.advance.approve for this request. Assign hr.advance.approve to another active user.',
          422,
        );
      }

      const todayIst = getBusinessDayString(new Date());
      const fiscalYear = Number(todayIst.slice(0, 4));
      const advanceNumber = await repo.allocateDocumentNumber(
        principal.companyId,
        'HR_EMPLOYEE_ADVANCE',
        'ADV',
        fiscalYear,
        5,
      );

      const created = await repo.insertAdvance({
        companyId: principal.companyId,
        advanceNumber,
        employeeId: input.employeeId,
        principalAmount: input.principalAmount,
        monthlyEmiAmount: input.monthlyEmiAmount,
        remainingBalance: input.principalAmount,
        status: 'pending',
        disbursedAt: null,
        recoveryStartMonth: input.recoveryStartMonth,
        reason: input.reason.trim(),
        requestedByUserId: principal.userId,
      });

      await repo.insertNotifications(
        eligibleApprovers.map((recipientUserId) => ({
          companyId: principal.companyId,
          recipientUserId,
          type: 'hr.advance.pending_approval',
          severity: 'info',
          title: `Advance ${advanceNumber} awaiting approval`,
          message: `Employee advance ${advanceNumber} for ${empRow.emp.employeeCode} is awaiting approval.`,
          link: '/hr/advances',
          targetType: 'hr_employee_advance',
          targetId: created.id,
          dedupKey: `hr-adv-req:${created.id}:${recipientUserId}`,
        })),
      );

      await this.audit(tx, principal, requestId, 'hr.advance.requested', 'hr_employee_advance', created.id, {
        advanceNumber,
        employeeId: created.employeeId,
        employeeCode: empRow.emp.employeeCode,
        principalAmount: created.principalAmount,
        monthlyEmiAmount: created.monthlyEmiAmount,
        recoveryStartMonth: created.recoveryStartMonth,
      });

      return toAdvanceDto(created, {
        employeeCode: empRow.emp.employeeCode,
        employeeName: empRow.emp.fullName,
        employeeUserId: empRow.emp.userId,
        departmentName: empRow.departmentName,
        requestedByName: principal.name,
      });
    });
  }

  async decideAdvance(
    principal: AuthenticatedPrincipal,
    advanceId: string,
    input: DecideAdvanceInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const locked = await repo.lockAdvanceById(tx, principal.companyId, advanceId);
      if (!locked) {
        throw new NotFoundError('Employee advance not found.');
      }
      if (locked.status !== 'pending') {
        throw new ConflictError(`Advance ${locked.advanceNumber} is already ${locked.status}.`);
      }
      if (locked.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Employee advance was modified concurrently. Refresh and try again.');
      }

      const empRow = await repo.findEmployeeById(principal.companyId, locked.employeeId);
      if (!empRow) {
        throw new NotFoundError('HR employee profile not found.');
      }

      const isSelfApproval =
        principal.userId === locked.requestedByUserId ||
        (empRow.emp.userId !== null && principal.userId === empRow.emp.userId);
      if (isSelfApproval && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot approve or reject an advance they requested or belong to.',
        );
      }

      const now = new Date();
      let administratorOverride = isAdministrator(principal) && isSelfApproval;
      let countersignId: string | null = null;

      if (input.decision === 'approved') {
        if (empRow.emp.employmentStatus === 'exited') {
          throw new AppError(
            'EMPLOYEE_EXITED',
            'Cannot disburse an advance to an exited employee.',
            409,
          );
        }

        if (administratorOverride) {
          const dualApproval = await assertAdminDualApprovalInTx(tx, {
            companyId: principal.companyId,
            initiatorUserId: principal.userId,
            entityType: 'hr_employee_advance',
            entityId: locked.id,
            action: 'hr.advance.approved',
            amount: locked.principalAmount,
            currency: 'INR',
            payload: {
              advanceId: locked.id,
              principalAmount: locked.principalAmount,
              monthlyEmiAmount: locked.monthlyEmiAmount,
              recoveryStartMonth: locked.recoveryStartMonth,
              expectedVersion: input.expectedVersion,
            },
            reason: input.decisionReason,
            requestId,
            now,
          });
          countersignId = dualApproval.countersignId;
        }

        const disbursedAt = input.disbursedAt ?? getBusinessDayString(now);
        if (disbursedAt < empRow.emp.joiningDate) {
          throw new AppError(
            'VALIDATION_ERROR',
            `Disbursement date (${disbursedAt}) cannot precede employee joining date (${empRow.emp.joiningDate}).`,
            422,
          );
        }

        const updated = await repo.updateAdvance(
          principal.companyId,
          locked.id,
          input.expectedVersion,
          {
            status: 'active',
            disbursedAt,
            remainingBalance: locked.principalAmount,
            approvedByUserId: principal.userId,
            approvedAt: now,
            decisionReason: input.decisionReason?.trim() || null,
          },
        );
        if (!updated) {
          throw new ConflictError('Employee advance changed concurrently.');
        }

        await repo.insertAdvanceLedgerEntry({
          companyId: principal.companyId,
          advanceId: updated.id,
          employeeId: updated.employeeId,
          entryType: 'disbursement',
          amountDelta: updated.principalAmount,
          balanceAfter: updated.principalAmount,
          payrollRunId: null,
          reason: input.decisionReason?.trim() || `Advance ${updated.advanceNumber} approved & disbursed`,
          createdByUserId: principal.userId,
          createdAt: now,
        });

        await this.audit(
          tx,
          principal,
          requestId,
          'hr.advance.approved',
          'hr_employee_advance',
          updated.id,
          {
            advanceNumber: updated.advanceNumber,
            employeeCode: empRow.emp.employeeCode,
            principalAmount: updated.principalAmount,
            disbursedAt,
            ...(administratorOverride ? { administratorOverride: true } : {}),
            ...(countersignId ? { countersignId } : {}),
          },
        );

        return toAdvanceDto(updated, {
          employeeCode: empRow.emp.employeeCode,
          employeeName: empRow.emp.fullName,
          employeeUserId: empRow.emp.userId,
          departmentName: empRow.departmentName,
        });
      }

      const updated = await repo.updateAdvance(
        principal.companyId,
        locked.id,
        input.expectedVersion,
        {
          status: 'rejected',
          remainingBalance: '0.00',
          approvedByUserId: principal.userId,
          approvedAt: now,
          decisionReason: input.decisionReason!.trim(),
        },
      );
      if (!updated) {
        throw new ConflictError('Employee advance changed concurrently.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.advance.rejected',
        'hr_employee_advance',
        updated.id,
        {
          advanceNumber: updated.advanceNumber,
          employeeCode: empRow.emp.employeeCode,
          decisionReason: updated.decisionReason,
          ...(administratorOverride ? { administratorOverride: true } : {}),
        },
      );

      return toAdvanceDto(updated, {
        employeeCode: empRow.emp.employeeCode,
        employeeName: empRow.emp.fullName,
        employeeUserId: empRow.emp.userId,
        departmentName: empRow.departmentName,
      });
    });
  }

  async cancelAdvance(
    principal: AuthenticatedPrincipal,
    advanceId: string,
    input: CancelAdvanceInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const locked = await repo.lockAdvanceById(tx, principal.companyId, advanceId);
      if (!locked) {
        throw new NotFoundError('Employee advance not found.');
      }
      if (locked.status !== 'pending') {
        throw new ConflictError(`Only pending advances can be cancelled (current: ${locked.status}).`);
      }
      if (locked.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Employee advance was modified concurrently. Refresh and try again.');
      }

      const empRow = await repo.findEmployeeById(principal.companyId, locked.employeeId);
      const updated = await repo.updateAdvance(
        principal.companyId,
        locked.id,
        input.expectedVersion,
        {
          status: 'cancelled',
          remainingBalance: '0.00',
          decisionReason: input.reason?.trim() || 'Cancelled before approval',
        },
      );
      if (!updated) {
        throw new ConflictError('Employee advance changed concurrently.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.advance.cancelled',
        'hr_employee_advance',
        updated.id,
        {
          advanceNumber: updated.advanceNumber,
          employeeCode: empRow?.emp.employeeCode ?? null,
          reason: updated.decisionReason,
        },
      );

      return toAdvanceDto(updated, {
        employeeCode: empRow?.emp.employeeCode ?? '',
        employeeName: empRow?.emp.fullName ?? '',
        employeeUserId: empRow?.emp.userId ?? null,
        departmentName: empRow?.departmentName ?? null,
      });
    });
  }

  async repayAdvance(
    principal: AuthenticatedPrincipal,
    advanceId: string,
    input: RepayAdvanceInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const locked = await repo.lockAdvanceById(tx, principal.companyId, advanceId);
      if (!locked) {
        throw new NotFoundError('Employee advance not found.');
      }
      if (locked.status !== 'active') {
        throw new ConflictError(`Only active advances accept repayments (current: ${locked.status}).`);
      }
      if (locked.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Employee advance was modified concurrently. Refresh and try again.');
      }

      const empRow = await repo.findEmployeeById(principal.companyId, locked.employeeId);
      if (!empRow) {
        throw new NotFoundError('HR employee profile not found.');
      }
      const isSelf = empRow.emp.userId !== null && empRow.emp.userId === principal.userId;
      if (isSelf && !isAdministrator(principal)) {
        throw new ForbiddenError('Non-administrators cannot record repayments on their own advance.');
      }

      const currentBal = new Decimal(locked.remainingBalance);
      const repayAmt = new Decimal(input.amount);
      if (repayAmt.gt(currentBal)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Repayment amount (${repayAmt.toFixed(2)}) exceeds remaining balance (${currentBal.toFixed(2)}).`,
          422,
        );
      }

      const nextBalance = currentBal.minus(repayAmt);
      const nextStatus = nextBalance.eq(0) ? 'settled' : 'active';
      const now = new Date();

      const updated = await repo.updateAdvance(
        principal.companyId,
        locked.id,
        input.expectedVersion,
        {
          remainingBalance: nextBalance.toFixed(2),
          status: nextStatus,
        },
      );
      if (!updated) {
        throw new ConflictError('Employee advance changed concurrently.');
      }

      await repo.insertAdvanceLedgerEntry({
        companyId: principal.companyId,
        advanceId: updated.id,
        employeeId: updated.employeeId,
        entryType: 'manual_repayment',
        amountDelta: `-${repayAmt.toFixed(2)}`,
        balanceAfter: nextBalance.toFixed(2),
        payrollRunId: null,
        reason: input.reason.trim(),
        createdByUserId: principal.userId,
        createdAt: now,
      });

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.advance.manual_repayment',
        'hr_employee_advance',
        updated.id,
        {
          advanceNumber: updated.advanceNumber,
          employeeCode: empRow.emp.employeeCode,
          repaidAmount: repayAmt.toFixed(2),
          balanceAfter: nextBalance.toFixed(2),
          status: nextStatus,
          ...(isSelf ? { administratorOverride: true } : {}),
        },
      );

      return toAdvanceDto(updated, {
        employeeCode: empRow.emp.employeeCode,
        employeeName: empRow.emp.fullName,
        employeeUserId: empRow.emp.userId,
        departmentName: empRow.departmentName,
      });
    });
  }

  async waiveAdvance(
    principal: AuthenticatedPrincipal,
    advanceId: string,
    input: WaiveAdvanceInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const locked = await repo.lockAdvanceById(tx, principal.companyId, advanceId);
      if (!locked) {
        throw new NotFoundError('Employee advance not found.');
      }
      if (locked.status !== 'active') {
        throw new ConflictError(`Only active advances can be waived (current: ${locked.status}).`);
      }
      if (locked.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Employee advance was modified concurrently. Refresh and try again.');
      }

      const empRow = await repo.findEmployeeById(principal.companyId, locked.employeeId);
      if (!empRow) {
        throw new NotFoundError('HR employee profile not found.');
      }

      const isSelf =
        principal.userId === locked.requestedByUserId ||
        (empRow.emp.userId !== null && principal.userId === empRow.emp.userId);
      if (isSelf && !isAdministrator(principal)) {
        throw new ForbiddenError('Non-administrators cannot waive their own advance or an advance they requested.');
      }

      const currentBal = new Decimal(locked.remainingBalance);
      const waiveAmt = input.amount ? new Decimal(input.amount) : currentBal;
      if (waiveAmt.lte(0) || waiveAmt.gt(currentBal)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Waiver amount (${waiveAmt.toFixed(2)}) must be between 0.01 and ${currentBal.toFixed(2)}.`,
          422,
        );
      }

      const now = new Date();
      let countersignId: string | null = null;
      const administratorOverride = isAdministrator(principal) && isSelf;
      if (administratorOverride) {
        const dualApproval = await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'hr_employee_advance',
          entityId: locked.id,
          action: 'hr.advance.waived',
          amount: waiveAmt.toFixed(2),
          currency: 'INR',
          payload: {
            advanceId: locked.id,
            waiveAmount: waiveAmt.toFixed(2),
            expectedVersion: input.expectedVersion,
          },
          reason: input.reason,
          requestId,
          now,
        });
        countersignId = dualApproval.countersignId;
      }

      const nextBalance = currentBal.minus(waiveAmt);
      const nextStatus = nextBalance.eq(0) ? 'settled' : 'active';

      const updated = await repo.updateAdvance(
        principal.companyId,
        locked.id,
        input.expectedVersion,
        {
          remainingBalance: nextBalance.toFixed(2),
          status: nextStatus,
        },
      );
      if (!updated) {
        throw new ConflictError('Employee advance changed concurrently.');
      }

      await repo.insertAdvanceLedgerEntry({
        companyId: principal.companyId,
        advanceId: updated.id,
        employeeId: updated.employeeId,
        entryType: 'waiver',
        amountDelta: `-${waiveAmt.toFixed(2)}`,
        balanceAfter: nextBalance.toFixed(2),
        payrollRunId: null,
        reason: input.reason.trim(),
        createdByUserId: principal.userId,
        createdAt: now,
      });

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.advance.waived',
        'hr_employee_advance',
        updated.id,
        {
          advanceNumber: updated.advanceNumber,
          employeeCode: empRow.emp.employeeCode,
          waivedAmount: waiveAmt.toFixed(2),
          balanceAfter: nextBalance.toFixed(2),
          reason: input.reason.trim(),
          ...(administratorOverride ? { administratorOverride: true } : {}),
          ...(countersignId ? { countersignId } : {}),
        },
      );

      return toAdvanceDto(updated, {
        employeeCode: empRow.emp.employeeCode,
        employeeName: empRow.emp.fullName,
        employeeUserId: empRow.emp.userId,
        departmentName: empRow.departmentName,
      });
    });
  }

  // ---- Stage 4b2: Payroll Run Lifecycle, NEFT & Balanced Tally Exports ----

  private toStatutoryRuleInput(cfg: HrStatutoryConfig): PayrollStatutoryConfigInput {
    return {
      epfEnabled: cfg.epfEnabled,
      epfWageCeiling: cfg.epfWageCeiling,
      epsWageCeiling: cfg.epsWageCeiling,
      epfEmployeeRate: cfg.epfEmployeeRate,
      epfEmployerRate: cfg.epfEmployerRate,
      epsEmployerRate: cfg.epsEmployerRate,
      edliRate: cfg.edliRate,
      epfAdminRate: cfg.epfAdminRate,
      esicEnabled: cfg.esicEnabled,
      esicWageCeiling: cfg.esicWageCeiling,
      esicDisabledWageCeiling: cfg.esicDisabledWageCeiling,
      esicEmployeeRate: cfg.esicEmployeeRate,
      esicEmployerRate: cfg.esicEmployerRate,
      ptEnabled: cfg.ptEnabled,
      ptStateCode: cfg.ptStateCode,
      applyLateMarkPenalty: cfg.applyLateMarkPenalty,
      overtimeWageBasis: cfg.overtimeWageBasis as 'basic' | 'gross',
      overtimeRateMultiplier: cfg.overtimeRateMultiplier,
      holidayWorkMultiplier: cfg.holidayWorkMultiplier,
      weekOffWorkMultiplier: cfg.weekOffWorkMultiplier,
    };
  }

  private toPayrollRunSummaryDto(row: HrPayrollRun, preparedByName?: string | null) {
    return {
      id: row.id,
      companyId: row.companyId,
      runNumber: row.runNumber,
      year: row.year,
      month: row.month,
      yearMonth: formatYearMonthKey(row.year, row.month),
      runType: row.runType,
      status: row.status,
      employeeCount: row.employeeCount,
      totalGrossEarnings: row.totalGrossEarnings,
      totalEmployeeDeductions: row.totalEmployeeDeductions,
      totalAdvanceRecoveries: row.totalAdvanceRecoveries,
      totalNetPay: row.totalNetPay,
      totalEmployerContributions: row.totalEmployerContributions,
      preparedByUserId: row.preparedByUserId,
      preparedByName: preparedByName ?? null,
      submittedByUserId: row.submittedByUserId,
      submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
      approvedByUserId: row.approvedByUserId,
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
      approvalNotes: row.approvalNotes,
      paidByUserId: row.paidByUserId,
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      paymentDate: row.paymentDate,
      paymentReference: row.paymentReference,
      cancelledByUserId: row.cancelledByUserId,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      cancelReason: row.cancelReason,
      rowVersion: row.rowVersion,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toPayrollLineDto(
    row: {
      line: HrPayrollLine;
      employeeCode: string;
      employeeName: string;
      departmentName: string | null;
      designationName: string | null;
    },
    adjustments: readonly HrPayrollLineAdjustment[],
  ) {
    const l = row.line;
    const netBeforeAdvance = new Decimal(l.netBeforeAdvance);

    return {
      id: l.id,
      payrollRunId: l.payrollRunId,
      employeeId: l.employeeId,
      employeeCode: l.employeeCodeSnapshot || row.employeeCode,
      employeeName: l.employeeNameSnapshot || row.employeeName,
      departmentName: l.departmentNameSnapshot ?? row.departmentName,
      designationName: l.designationNameSnapshot ?? row.designationName,
      salaryStructureId: l.salaryStructureId,
      daysInMonth: l.daysInMonth,
      employedDays: l.employedDays,
      nonEmployedDays: l.nonEmployedDays,
      payableDays: l.payableDays,
      lopDays: l.lopDays,
      paidLeaveDays: l.paidLeaveDays,
      unpaidLeaveDays: l.unpaidLeaveDays,
      latePenaltyDays: l.latePenaltyDays,
      unresolvedMissedPunchDays: l.unresolvedMissedPunchDays,
      overtimeMinutes: l.overtimeMinutes,
      workedOnHolidayDays: l.workedOnHolidayDays,
      workedOnWeekOffDays: l.workedOnWeekOffDays,
      earnedBasic: l.earnedBasic,
      earnedDa: l.earnedDa,
      earnedHra: l.earnedHra,
      earnedConveyance: l.earnedConveyance,
      earnedSpecial: l.earnedSpecial,
      earnedOtherFixed: l.earnedOtherFixed,
      overtimePay: l.overtimePay,
      holidayWorkPay: l.holidayWorkPay,
      weekOffWorkPay: l.weekOffWorkPay,
      positiveAdjustmentsTotal: l.positiveAdjustmentsTotal,
      grossEarnings: l.grossEarnings,
      pfWages: l.pfWages,
      epsWages: l.epsWages,
      edliWages: l.edliWages,
      empEpf: l.empEpf,
      esicWages: l.esicWages,
      empEsic: l.empEsic,
      ptAmount: l.ptAmount,
      tdsAmount: l.tdsAmount,
      negativeAdjustmentsTotal: l.negativeAdjustmentsTotal,
      netBeforeAdvance: netBeforeAdvance.toFixed(2),
      isNegativeNetBeforeAdvance: netBeforeAdvance.lt(0),
      advanceRecoveryAmount: l.advanceRecoveryAmount,
      totalDeductions: l.totalDeductions,
      netPay: l.netPay,
      emprEpf: l.emprEpf,
      emprEps: l.emprEps,
      emprEdli: l.emprEdli,
      epfAdminCharges: l.epfAdminCharges,
      emprEsic: l.emprEsic,
      totalEmployerContributions: l.totalEmployerContributions,
      plannedAdvanceRecoveries: l.plannedAdvanceRecoveriesJsonb ?? [],
      payoutMode: l.payoutMode,
      holdReason: l.holdReason,
      bankVerificationStatusSnapshot: l.bankVerificationStatusSnapshot,
      bankMaskedSnapshot: l.bankMaskedSnapshot,
      hasPayslipPdf: Boolean(l.payslipStorageName),
      payslipGeneratedAt: l.payslipGeneratedAt ? l.payslipGeneratedAt.toISOString() : null,
      rowVersion: l.rowVersion,
      adjustments: adjustments.map((a) => ({
        id: a.id,
        adjustmentType: a.adjustmentType,
        direction: a.direction,
        isEsicTaxable: a.isEsicTaxable,
        amount: a.amount,
        description: a.description,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  private async buildPayrollRunDetail(
    executor: DatabaseExecutor,
    companyId: string,
    run: HrPayrollRun,
  ) {
    const repo = createPayrollRepository(executor);
    const linesWithMeta = await repo.listPayrollLinesForRun(companyId, run.id);
    const adjustments = await repo.listAdjustmentsForRun(
      companyId,
      linesWithMeta.map((l) => l.line.id),
    );
    const adjByLine = new Map<string, HrPayrollLineAdjustment[]>();
    for (const adj of adjustments) {
      const list = adjByLine.get(adj.payrollLineId) ?? [];
      list.push(adj);
      adjByLine.set(adj.payrollLineId, list);
    }

    const lineDtos = linesWithMeta.map((item) =>
      this.toPayrollLineDto(item, adjByLine.get(item.line.id) ?? []),
    );
    const missingSalaryEmployees = lineDtos
      .filter((l) => l.payoutMode !== 'hold' && !l.salaryStructureId)
      .map((l) => ({ employeeId: l.employeeId, employeeCode: l.employeeCode, employeeName: l.employeeName }));
    const missedPunchEmployees = lineDtos
      .filter((l) => l.payoutMode !== 'hold' && l.unresolvedMissedPunchDays > 0)
      .map((l) => ({
        employeeId: l.employeeId,
        employeeCode: l.employeeCode,
        employeeName: l.employeeName,
        unresolvedMissedPunchDays: l.unresolvedMissedPunchDays,
      }));
    const unverifiedBankEmployees = lineDtos
      .filter(
        (l) =>
          l.payoutMode === 'bank_transfer' &&
          l.bankVerificationStatusSnapshot !== 'verified',
      )
      .map((l) => ({
        employeeId: l.employeeId,
        employeeCode: l.employeeCode,
        employeeName: l.employeeName,
        bankVerificationStatus: l.bankVerificationStatusSnapshot,
      }));
    const negativeNetEmployees = lineDtos
      .filter((l) => l.isNegativeNetBeforeAdvance)
      .map((l) => ({
        employeeId: l.employeeId,
        employeeCode: l.employeeCode,
        employeeName: l.employeeName,
        netBeforeAdvance: l.netBeforeAdvance,
      }));

    const snap = run.statutoryConfigSnapshotJsonb as {
      excludedNoStructureEmployees?: Array<{
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        employmentType: string;
      }>;
      statutorySwitchWarnings?: Array<{
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        disabledCompanySwitches: Array<'EPF' | 'ESIC' | 'PT'>;
      }>;
    };

    return {
      run: {
        ...this.toPayrollRunSummaryDto(run),
        statutoryConfigSnapshot: run.statutoryConfigSnapshotJsonb,
      },
      lines: lineDtos,
      warnings: {
        missingSalaryEmployees,
        missedPunchEmployees,
        unverifiedBankEmployees,
        negativeNetEmployees,
        excludedNoStructureEmployees: snap.excludedNoStructureEmployees ?? [],
        statutorySwitchWarnings: snap.statutorySwitchWarnings ?? [],
      },
    };
  }

  private summarizePayrollRunTotals(
    lines: readonly Pick<
      HrPayrollLine,
      | 'grossEarnings'
      | 'totalDeductions'
      | 'advanceRecoveryAmount'
      | 'netPay'
      | 'totalEmployerContributions'
    >[],
  ) {
    let gross = new Decimal(0);
    let deductions = new Decimal(0);
    let advanceRecoveries = new Decimal(0);
    let netPay = new Decimal(0);
    let employer = new Decimal(0);
    for (const l of lines) {
      gross = gross.plus(l.grossEarnings);
      deductions = deductions.plus(l.totalDeductions);
      advanceRecoveries = advanceRecoveries.plus(l.advanceRecoveryAmount);
      netPay = netPay.plus(l.netPay);
      employer = employer.plus(l.totalEmployerContributions);
    }
    return {
      employeeCount: lines.length,
      totalGrossEarnings: formatMoney(gross),
      totalEmployeeDeductions: formatMoney(deductions),
      totalAdvanceRecoveries: formatMoney(advanceRecoveries),
      totalNetPay: formatMoney(netPay),
      totalEmployerContributions: formatMoney(employer),
    };
  }

  private async recalculateRunTotalsInTx(
    tx: PayrollTransaction,
    companyId: string,
    runId: string,
    expectedVersion: number,
  ) {
    const repo = createPayrollRepository(tx);
    const lines = await repo.listPayrollLinesForRun(companyId, runId);
    const summary = this.summarizePayrollRunTotals(lines.map((l) => l.line));
    const updated = await repo.updatePayrollRun(companyId, runId, expectedVersion, summary);
    if (!updated) {
      throw new ConflictError('Payroll run was modified concurrently. Refresh and try again.');
    }
    return updated;
  }

  async listPayrollRuns(principal: AuthenticatedPrincipal, query: ListPayrollRunsQueryInput) {
    const repo = createPayrollRepository(this.database);
    const rows = await repo.listPayrollRuns({
      companyId: principal.companyId,
      year: query.year,
      status: query.status,
    });
    return {
      items: rows.map((r) => this.toPayrollRunSummaryDto(r.run, r.preparedByName)),
    };
  }

  async getPayrollRun(principal: AuthenticatedPrincipal, runId: string) {
    const repo = createPayrollRepository(this.database);
    const run = await repo.findPayrollRunById(principal.companyId, runId);
    if (!run) {
      throw new NotFoundError('Payroll run not found.');
    }
    return this.buildPayrollRunDetail(this.database, principal.companyId, run);
  }

  async generatePayrollRun(
    principal: AuthenticatedPrincipal,
    input: GeneratePayrollRunInput,
    requestId: string,
  ) {
    const yearMonth = formatYearMonthKey(input.year, input.month);

    return this.database.transaction(async (tx) => {
      await acquireAttendanceMonthLocks(tx, principal.companyId, [yearMonth], 'exclusive');
      const repo = createPayrollRepository(tx);

      const monthLock = await repo.findAttendanceMonthLock(
        principal.companyId,
        input.year,
        input.month,
      );
      if (!monthLock || monthLock.status !== 'locked') {
        throw new AppError(
          'ATTENDANCE_MONTH_NOT_LOCKED',
          `Lock monthly attendance for ${yearMonth} before generating payroll.`,
          409,
          { year: input.year, month: input.month },
        );
      }

      if (input.runType === 'regular') {
        const existingRegular = await repo.hasNonCancelledRegularPayrollRunForMonth(
          principal.companyId,
          input.year,
          input.month,
        );
        if (existingRegular) {
          throw new AppError(
            'PAYROLL_RUN_ALREADY_EXISTS',
            `A regular payroll run already exists for ${yearMonth}. Open or cancel it before generating another.`,
            409,
            { year: input.year, month: input.month },
          );
        }
      }

      const [configRow, ptSlabs, monthData] = await Promise.all([
        repo.getOrCreateStatutoryConfig(principal.companyId, principal.userId),
        repo.listPtSlabs(principal.companyId),
        repo.listEmployeesAndInputsForMonth(principal.companyId, input.year, input.month),
      ]);

      if (monthData.employees.length === 0) {
        throw new AppError(
          'VALIDATION_ERROR',
          `No active HR employees found for ${yearMonth}.`,
          422,
        );
      }

      const statConfig = this.toStatutoryRuleInput(configRow);
      const slabInputs: PayrollPtSlabInput[] = ptSlabs.map((s) => ({
        minGross: s.minGross,
        maxGross: s.maxGross,
        monthlyTax: s.monthlyTax,
        isActive: s.isActive,
        sortOrder: s.sortOrder,
      }));

      const shiftMap = new Map(monthData.shifts.map((s) => [s.id, s]));
      const defaultShift =
        monthData.shifts.find((s) => s.isDefault && s.isActive) ?? monthData.shifts[0];

      const structureByEmp = new Map<string, HrSalaryStructure>();
      for (const s of monthData.structures) {
        if (!structureByEmp.has(s.employeeId)) {
          structureByEmp.set(s.employeeId, s);
        }
      }

      const attByEmp = new Map<string, (typeof monthData.attendanceRows)[number][]>();
      for (const a of monthData.attendanceRows) {
        const list = attByEmp.get(a.employeeId) ?? [];
        list.push(a);
        attByEmp.set(a.employeeId, list);
      }

      const advByEmp = new Map<string, HrEmployeeAdvance[]>();
      for (const adv of monthData.activeAdvances) {
        const list = advByEmp.get(adv.employeeId) ?? [];
        list.push(adv);
        advByEmp.set(adv.employeeId, list);
      }

      const runNumber = await repo.allocateDocumentNumber(
        principal.companyId,
        'HR_PAYROLL_RUN',
        'PAY',
        input.year,
        5,
      );

      let createdRun: HrPayrollRun;
      try {
        createdRun = await repo.insertPayrollRun({
          companyId: principal.companyId,
          runNumber,
          year: input.year,
          month: input.month,
          runType: input.runType,
          status: 'draft',
          statutoryConfigSnapshotJsonb: {
            config: toStatutoryConfigDto(configRow),
            ptSlabs: ptSlabs.map(toPtSlabDto),
          },
          preparedByUserId: principal.userId,
        });
      } catch (error) {
        const pg = getPgConstraint(error);
        if (pg.code === '23505' && pg.constraint === 'hr_payroll_runs_regular_month_uidx') {
          throw new AppError(
            'PAYROLL_RUN_ALREADY_EXISTS',
            `A regular payroll run already exists for ${yearMonth}.`,
            409,
          );
        }
        throw error;
      }

      const lineInserts: Array<typeof import('../../infrastructure/database/schema/hr.js').hrPayrollLines.$inferInsert> = [];
      const excludedNoStructureEmployees: Array<{
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        employmentType: string;
      }> = [];
      const statutorySwitchWarnings: Array<{
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        disabledCompanySwitches: Array<'EPF' | 'ESIC' | 'PT'>;
      }> = [];

      for (const emp of monthData.employees) {
        const structure = structureByEmp.get(emp.id) ?? null;
        if (!structure && !monthData.employeeIdsWithAnyStructure.has(emp.id)) {
          excludedNoStructureEmployees.push({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            employmentType: emp.employmentType,
          });
          continue;
        }

        if (structure) {
          const disabledSwitches: Array<'EPF' | 'ESIC' | 'PT'> = [];
          if (structure.pfApplicable && !statConfig.epfEnabled) disabledSwitches.push('EPF');
          if (structure.esicApplicable && !statConfig.esicEnabled) disabledSwitches.push('ESIC');
          if (structure.ptApplicable && !statConfig.ptEnabled) disabledSwitches.push('PT');
          if (disabledSwitches.length > 0) {
            statutorySwitchWarnings.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.fullName,
              disabledCompanySwitches: disabledSwitches,
            });
          }
        }

        const empShift = (emp.defaultShiftId ? shiftMap.get(emp.defaultShiftId) : undefined) ?? defaultShift;
        const empAtt = attByEmp.get(emp.id) ?? [];
        const lateMarksPerHalfDay = empShift?.lateMarksPerHalfDay ?? 3;
        const lateCount = empAtt.filter(
          (a) =>
            a.isLate &&
            a.attendanceDate >= emp.joiningDate &&
            (!emp.exitDate || a.attendanceDate <= emp.exitDate),
        ).length;
        const lateMarkPenaltyDays =
          lateMarksPerHalfDay > 0 ? Math.floor(lateCount / lateMarksPerHalfDay) * 0.5 : 0;

        const empAdvances = advByEmp.get(emp.id) ?? [];

        const computed = computePayrollLine({
          year: input.year,
          month: input.month,
          joiningDate: emp.joiningDate,
          exitDate: emp.exitDate,
          employeeEsicCoveredUntilPeriodEnd: emp.esicCoveredUntilPeriodEnd,
          salaryStructure: structure
            ? {
                id: structure.id,
                basicSalary: structure.basicSalary,
                dearnessAllowance: structure.dearnessAllowance,
                hra: structure.hra,
                conveyanceAllowance: structure.conveyanceAllowance,
                specialAllowance: structure.specialAllowance,
                otherFixedAllowance: structure.otherFixedAllowance,
                monthlyGross: structure.monthlyGross,
                pfApplicable: structure.pfApplicable,
                pfCappedAtCeiling: structure.pfCappedAtCeiling,
                epsEligible: structure.epsEligible,
                esicApplicable: structure.esicApplicable,
                isDisabledEmployee: structure.isDisabledEmployee,
                ptApplicable: structure.ptApplicable,
                defaultPayoutMode: structure.defaultPayoutMode as 'bank_transfer' | 'cheque_cash',
              }
            : null,
          statutoryConfig: statConfig,
          ptSlabs: slabInputs,
          attendanceDays: empAtt.map((a) => ({
            attendanceDate: a.attendanceDate,
            status: a.status as import('../../infrastructure/database/schema/hr.js').HrDailyAttendanceStatus,
            paidLeaveFraction: a.paidLeaveFraction,
            unpaidLeaveFraction: a.unpaidLeaveFraction,
            overtimeMinutes: a.overtimeMinutes,
            workedOnHoliday: a.workedOnHoliday,
            workedOnWeekOff: a.workedOnWeekOff,
          })),
          lateMarkPenaltyDays,
          shiftOvertimeEligible: empShift?.overtimeEligible ?? false,
          adjustments: [],
          activeAdvances: empAdvances.map((a) => ({
            id: a.id,
            advanceNumber: a.advanceNumber,
            monthlyEmiAmount: a.monthlyEmiAmount,
            remainingBalance: a.remainingBalance,
            disbursedAt: a.disbursedAt,
            recoveryStartMonth: a.recoveryStartMonth,
          })),
          tdsAmount: '0.00',
        });

        const maskedBank = emp.bankAccountNumber
          ? `${emp.bankName ?? 'Bank'} ${maskLast4(emp.bankAccountNumber)}${emp.bankIfscCode ? ` (${emp.bankIfscCode})` : ''}`
          : null;

        lineInserts.push({
          companyId: principal.companyId,
          payrollRunId: createdRun.id,
          employeeId: emp.id,
          salaryStructureId: structure?.id ?? null,
          daysInMonth: computed.daysInMonth,
          employedDays: computed.employedDays,
          nonEmployedDays: computed.nonEmployedDays,
          payableDays: computed.payableDays,
          lopDays: computed.lopDays,
          paidLeaveDays: computed.paidLeaveDays,
          unpaidLeaveDays: computed.unpaidLeaveDays,
          latePenaltyDays: computed.latePenaltyDays,
          unresolvedMissedPunchDays: computed.unresolvedMissedPunchDays,
          overtimeMinutes: computed.overtimeMinutes,
          workedOnHolidayDays: computed.workedOnHolidayDays,
          workedOnWeekOffDays: computed.workedOnWeekOffDays,
          earnedBasic: computed.earnedBasic,
          earnedDa: computed.earnedDa,
          earnedHra: computed.earnedHra,
          earnedConveyance: computed.earnedConveyance,
          earnedSpecial: computed.earnedSpecial,
          earnedOtherFixed: computed.earnedOtherFixed,
          overtimePay: computed.overtimePay,
          holidayWorkPay: computed.holidayWorkPay,
          weekOffWorkPay: computed.weekOffWorkPay,
          positiveAdjustmentsTotal: computed.positiveAdjustmentsTotal,
          grossEarnings: computed.grossEarnings,
          pfWages: computed.pfWages,
          epsWages: computed.epsWages,
          edliWages: computed.edliWages,
          empEpf: computed.empEpf,
          esicWages: computed.esicWages,
          empEsic: computed.empEsic,
          ptAmount: computed.ptAmount,
          tdsAmount: computed.tdsAmount,
          negativeAdjustmentsTotal: computed.negativeAdjustmentsTotal,
          netBeforeAdvance: computed.netBeforeAdvance,
          advanceRecoveryAmount: computed.advanceRecoveryAmount,
          totalDeductions: computed.totalDeductions,
          netPay: computed.netPay,
          emprEpf: computed.emprEpf,
          emprEps: computed.emprEps,
          emprEdli: computed.emprEdli,
          epfAdminCharges: computed.epfAdminCharges,
          emprEsic: computed.emprEsic,
          totalEmployerContributions: computed.totalEmployerContributions,
          plannedAdvanceRecoveriesJsonb: computed.plannedAdvanceRecoveries,
          payoutMode: computed.payoutMode,
          holdReason: computed.holdReason,
          employeeCodeSnapshot: emp.employeeCode,
          employeeNameSnapshot: emp.fullName,
          departmentNameSnapshot:
            (emp.departmentId ? monthData.departmentNameById?.get(emp.departmentId) : null) ?? null,
          designationNameSnapshot:
            (emp.designationId ? monthData.designationNameById?.get(emp.designationId) : null) ?? null,
          panSnapshot: emp.pan,
          pfUanSnapshot: emp.pfUan,
          esicNumberSnapshot: emp.esicNumber,
          bankVerificationStatusSnapshot: emp.bankVerificationStatus,
          bankMaskedSnapshot: maskedBank,
        });
      }

      const insertedLines = await repo.insertPayrollLines(lineInserts);
      const summary = this.summarizePayrollRunTotals(insertedLines);
      const updatedRun = await repo.updatePayrollRun(
        principal.companyId,
        createdRun.id,
        createdRun.rowVersion,
        {
          ...summary,
          statutoryConfigSnapshotJsonb: {
            config: toStatutoryConfigDto(configRow),
            ptSlabs: ptSlabs.map(toPtSlabDto),
            excludedNoStructureEmployees,
            statutorySwitchWarnings,
          },
        },
      );

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.payroll.run_generated',
        'hr_payroll_run',
        createdRun.id,
        {
          runNumber: createdRun.runNumber,
          year: createdRun.year,
          month: createdRun.month,
          runType: createdRun.runType,
          employeeCount: summary.employeeCount,
          totalNetPay: summary.totalNetPay,
        },
      );

      return this.buildPayrollRunDetail(tx, principal.companyId, updatedRun ?? createdRun);
    });
  }

  async recalculatePayrollRun(
    principal: AuthenticatedPrincipal,
    runId: string,
    expectedVersion: number | undefined,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      const yearMonth = formatYearMonthKey(preRun.year, preRun.month);
      await acquireAttendanceMonthLocks(tx, principal.companyId, [yearMonth], 'exclusive');

      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');
      if (lockedRun.status !== 'draft') {
        throw new ConflictError(`Only draft payroll runs can be recalculated (status: ${lockedRun.status}).`);
      }
      if (expectedVersion !== undefined && lockedRun.rowVersion !== expectedVersion) {
        throw new ConflictError('Payroll run was modified concurrently. Refresh and try again.');
      }

      const [configRow, ptSlabs, monthData, existingLinesWithMeta] = await Promise.all([
        repo.getOrCreateStatutoryConfig(principal.companyId, principal.userId),
        repo.listPtSlabs(principal.companyId),
        repo.listEmployeesAndInputsForMonth(principal.companyId, lockedRun.year, lockedRun.month),
        repo.listPayrollLinesForRun(principal.companyId, lockedRun.id),
      ]);

      const adjustments = await repo.listAdjustmentsForRun(
        principal.companyId,
        existingLinesWithMeta.map((l) => l.line.id),
      );
      const adjByLine = new Map<string, HrPayrollLineAdjustment[]>();
      for (const adj of adjustments) {
        const list = adjByLine.get(adj.payrollLineId) ?? [];
        list.push(adj);
        adjByLine.set(adj.payrollLineId, list);
      }

      const statConfig = this.toStatutoryRuleInput(configRow);
      const slabInputs: PayrollPtSlabInput[] = ptSlabs.map((s) => ({
        minGross: s.minGross,
        maxGross: s.maxGross,
        monthlyTax: s.monthlyTax,
        isActive: s.isActive,
        sortOrder: s.sortOrder,
      }));

      const shiftMap = new Map(monthData.shifts.map((s) => [s.id, s]));
      const defaultShift =
        monthData.shifts.find((s) => s.isDefault && s.isActive) ?? monthData.shifts[0];
      const structureByEmp = new Map<string, HrSalaryStructure>();
      for (const s of monthData.structures) {
        if (!structureByEmp.has(s.employeeId)) structureByEmp.set(s.employeeId, s);
      }
      const attByEmp = new Map<string, (typeof monthData.attendanceRows)[number][]>();
      for (const a of monthData.attendanceRows) {
        const list = attByEmp.get(a.employeeId) ?? [];
        list.push(a);
        attByEmp.set(a.employeeId, list);
      }
      const advByEmp = new Map<string, HrEmployeeAdvance[]>();
      for (const adv of monthData.activeAdvances) {
        const list = advByEmp.get(adv.employeeId) ?? [];
        list.push(adv);
        advByEmp.set(adv.employeeId, list);
      }

      const existingLineByEmp = new Map(existingLinesWithMeta.map((l) => [l.line.employeeId, l]));
      const updatedLines: HrPayrollLine[] = [];
      const excludedNoStructureEmployees: Array<{
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        employmentType: string;
      }> = [];
      const statutorySwitchWarnings: Array<{
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        disabledCompanySwitches: Array<'EPF' | 'ESIC' | 'PT'>;
      }> = [];

      for (const emp of monthData.employees) {
        const structure = structureByEmp.get(emp.id) ?? null;
        if (!structure && !monthData.employeeIdsWithAnyStructure.has(emp.id)) {
          excludedNoStructureEmployees.push({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            employmentType: emp.employmentType,
          });
          continue;
        }

        if (structure) {
          const disabledSwitches: Array<'EPF' | 'ESIC' | 'PT'> = [];
          if (structure.pfApplicable && !statConfig.epfEnabled) disabledSwitches.push('EPF');
          if (structure.esicApplicable && !statConfig.esicEnabled) disabledSwitches.push('ESIC');
          if (structure.ptApplicable && !statConfig.ptEnabled) disabledSwitches.push('PT');
          if (disabledSwitches.length > 0) {
            statutorySwitchWarnings.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.fullName,
              disabledCompanySwitches: disabledSwitches,
            });
          }
        }

        const existingItem = existingLineByEmp.get(emp.id);
        const existingLine = existingItem?.line;
        const empShift = (emp.defaultShiftId ? shiftMap.get(emp.defaultShiftId) : undefined) ?? defaultShift;
        const empAtt = attByEmp.get(emp.id) ?? [];
        const lateMarksPerHalfDay = empShift?.lateMarksPerHalfDay ?? 3;
        const lateCount = empAtt.filter(
          (a) =>
            a.isLate &&
            a.attendanceDate >= emp.joiningDate &&
            (!emp.exitDate || a.attendanceDate <= emp.exitDate),
        ).length;
        const lateMarkPenaltyDays =
          lateMarksPerHalfDay > 0 ? Math.floor(lateCount / lateMarksPerHalfDay) * 0.5 : 0;

        const lineAdj = existingLine ? (adjByLine.get(existingLine.id) ?? []) : [];
        const skipMap: Record<string, string | undefined> = {};
        if (existingLine) {
          for (const rec of existingLine.plannedAdvanceRecoveriesJsonb ?? []) {
            if (
              rec.skippedReason &&
              rec.skippedReason !== 'Clamped to prevent negative net pay' &&
              new Decimal(rec.actualAmount).eq(0)
            ) {
              skipMap[rec.advanceId] = rec.skippedReason;
            }
          }
        }

        const computed = computePayrollLine({
          year: lockedRun.year,
          month: lockedRun.month,
          joiningDate: emp.joiningDate,
          exitDate: emp.exitDate,
          employeeEsicCoveredUntilPeriodEnd: emp.esicCoveredUntilPeriodEnd,
          salaryStructure: structure
            ? {
                id: structure.id,
                basicSalary: structure.basicSalary,
                dearnessAllowance: structure.dearnessAllowance,
                hra: structure.hra,
                conveyanceAllowance: structure.conveyanceAllowance,
                specialAllowance: structure.specialAllowance,
                otherFixedAllowance: structure.otherFixedAllowance,
                monthlyGross: structure.monthlyGross,
                pfApplicable: structure.pfApplicable,
                pfCappedAtCeiling: structure.pfCappedAtCeiling,
                epsEligible: structure.epsEligible,
                esicApplicable: structure.esicApplicable,
                isDisabledEmployee: structure.isDisabledEmployee,
                ptApplicable: structure.ptApplicable,
                defaultPayoutMode: structure.defaultPayoutMode as 'bank_transfer' | 'cheque_cash',
              }
            : null,
          statutoryConfig: statConfig,
          ptSlabs: slabInputs,
          attendanceDays: empAtt.map((a) => ({
            attendanceDate: a.attendanceDate,
            status: a.status as import('../../infrastructure/database/schema/hr.js').HrDailyAttendanceStatus,
            paidLeaveFraction: a.paidLeaveFraction,
            unpaidLeaveFraction: a.unpaidLeaveFraction,
            overtimeMinutes: a.overtimeMinutes,
            workedOnHoliday: a.workedOnHoliday,
            workedOnWeekOff: a.workedOnWeekOff,
          })),
          lateMarkPenaltyDays,
          shiftOvertimeEligible: empShift?.overtimeEligible ?? false,
          adjustments: lineAdj.map((a) => ({
            direction: a.direction as 'earning' | 'deduction',
            isEsicTaxable: a.isEsicTaxable,
            amount: a.amount,
          })),
          activeAdvances: (advByEmp.get(emp.id) ?? []).map((a) => ({
            id: a.id,
            advanceNumber: a.advanceNumber,
            monthlyEmiAmount: a.monthlyEmiAmount,
            remainingBalance: a.remainingBalance,
            disbursedAt: a.disbursedAt,
            recoveryStartMonth: a.recoveryStartMonth,
          })),
          tdsAmount: existingLine?.tdsAmount ?? '0.00',
          payoutModeOverride: existingLine
            ? (existingLine.payoutMode as 'bank_transfer' | 'cheque_cash' | 'hold')
            : undefined,
          holdReason: existingLine?.holdReason ?? null,
          advanceSkipReasons: skipMap,
        });

        const maskedBank = emp.bankAccountNumber
          ? `${emp.bankName ?? 'Bank'} ${maskLast4(emp.bankAccountNumber)}${emp.bankIfscCode ? ` (${emp.bankIfscCode})` : ''}`
          : null;

        const saved = await repo.upsertPayrollLineInRun({
          companyId: principal.companyId,
          payrollRunId: lockedRun.id,
          employeeId: emp.id,
          salaryStructureId: structure?.id ?? null,
          daysInMonth: computed.daysInMonth,
          employedDays: computed.employedDays,
          nonEmployedDays: computed.nonEmployedDays,
          payableDays: computed.payableDays,
          lopDays: computed.lopDays,
          paidLeaveDays: computed.paidLeaveDays,
          unpaidLeaveDays: computed.unpaidLeaveDays,
          latePenaltyDays: computed.latePenaltyDays,
          unresolvedMissedPunchDays: computed.unresolvedMissedPunchDays,
          overtimeMinutes: computed.overtimeMinutes,
          workedOnHolidayDays: computed.workedOnHolidayDays,
          workedOnWeekOffDays: computed.workedOnWeekOffDays,
          earnedBasic: computed.earnedBasic,
          earnedDa: computed.earnedDa,
          earnedHra: computed.earnedHra,
          earnedConveyance: computed.earnedConveyance,
          earnedSpecial: computed.earnedSpecial,
          earnedOtherFixed: computed.earnedOtherFixed,
          overtimePay: computed.overtimePay,
          holidayWorkPay: computed.holidayWorkPay,
          weekOffWorkPay: computed.weekOffWorkPay,
          positiveAdjustmentsTotal: computed.positiveAdjustmentsTotal,
          grossEarnings: computed.grossEarnings,
          pfWages: computed.pfWages,
          epsWages: computed.epsWages,
          edliWages: computed.edliWages,
          empEpf: computed.empEpf,
          esicWages: computed.esicWages,
          empEsic: computed.empEsic,
          ptAmount: computed.ptAmount,
          tdsAmount: computed.tdsAmount,
          negativeAdjustmentsTotal: computed.negativeAdjustmentsTotal,
          netBeforeAdvance: computed.netBeforeAdvance,
          advanceRecoveryAmount: computed.advanceRecoveryAmount,
          totalDeductions: computed.totalDeductions,
          netPay: computed.netPay,
          emprEpf: computed.emprEpf,
          emprEps: computed.emprEps,
          emprEdli: computed.emprEdli,
          epfAdminCharges: computed.epfAdminCharges,
          emprEsic: computed.emprEsic,
          totalEmployerContributions: computed.totalEmployerContributions,
          plannedAdvanceRecoveriesJsonb: computed.plannedAdvanceRecoveries,
          payoutMode: computed.payoutMode,
          holdReason: computed.holdReason,
          employeeCodeSnapshot: emp.employeeCode,
          employeeNameSnapshot: emp.fullName,
          departmentNameSnapshot:
            (emp.departmentId ? monthData.departmentNameById?.get(emp.departmentId) : null) ?? null,
          designationNameSnapshot:
            (emp.designationId ? monthData.designationNameById?.get(emp.designationId) : null) ?? null,
          panSnapshot: emp.pan,
          pfUanSnapshot: emp.pfUan,
          esicNumberSnapshot: emp.esicNumber,
          bankVerificationStatusSnapshot: emp.bankVerificationStatus,
          bankMaskedSnapshot: maskedBank,
        });
        updatedLines.push(saved);
      }

      const summary = this.summarizePayrollRunTotals(updatedLines);
      const updatedRun = await repo.updatePayrollRun(
        principal.companyId,
        lockedRun.id,
        lockedRun.rowVersion,
        {
          ...summary,
          statutoryConfigSnapshotJsonb: {
            config: toStatutoryConfigDto(configRow),
            ptSlabs: ptSlabs.map(toPtSlabDto),
            excludedNoStructureEmployees,
            statutorySwitchWarnings,
          },
        },
      );
      if (!updatedRun) {
        throw new ConflictError('Payroll run was modified concurrently. Refresh and try again.');
      }

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.payroll.run_recalculated',
        'hr_payroll_run',
        lockedRun.id,
        {
          runNumber: lockedRun.runNumber,
          employeeCount: summary.employeeCount,
          totalNetPay: summary.totalNetPay,
        },
      );

      return this.buildPayrollRunDetail(tx, principal.companyId, updatedRun);
    });
  }

  private async recomputeSingleLineInTx(
    tx: PayrollTransaction,
    companyId: string,
    run: HrPayrollRun,
    lineId: string,
    overrides: {
      tdsAmount?: string;
      payoutMode?: 'bank_transfer' | 'cheque_cash' | 'hold';
      holdReason?: string | null;
      advanceSkipReasons?: Record<string, string | undefined>;
    },
  ) {
    const repo = createPayrollRepository(tx);
    const [foundLine, monthData, configRow, ptSlabs, lineAdj] = await Promise.all([
      repo.findPayrollLineById(companyId, run.id, lineId),
      repo.listEmployeesAndInputsForMonth(companyId, run.year, run.month),
      repo.getOrCreateStatutoryConfig(companyId),
      repo.listPtSlabs(companyId),
      repo.listAdjustmentsForRun(companyId, [lineId]),
    ]);
    if (!foundLine) throw new NotFoundError('Payroll line not found.');

    const line = foundLine.line;
    const structure =
      (line.salaryStructureId
        ? monthData.structures.find((s) => s.id === line.salaryStructureId)
        : undefined) ?? monthData.structures.find((s) => s.employeeId === line.employeeId) ?? null;

    const shiftMap = new Map(monthData.shifts.map((s) => [s.id, s]));
    const defaultShift =
      monthData.shifts.find((s) => s.isDefault && s.isActive) ?? monthData.shifts[0];
    const empShift =
      (foundLine.employeeDefaultShiftId ? shiftMap.get(foundLine.employeeDefaultShiftId) : undefined) ??
      defaultShift;

    const empAtt = monthData.attendanceRows.filter((a) => a.employeeId === line.employeeId);
    const lateMarksPerHalfDay = empShift?.lateMarksPerHalfDay ?? 3;
    const lateCount = empAtt.filter(
      (a) =>
        a.isLate &&
        a.attendanceDate >= foundLine.employeeJoiningDate &&
        (!foundLine.employeeExitDate || a.attendanceDate <= foundLine.employeeExitDate),
    ).length;
    const lateMarkPenaltyDays =
      lateMarksPerHalfDay > 0 ? Math.floor(lateCount / lateMarksPerHalfDay) * 0.5 : 0;

    const existingSkips: Record<string, string | undefined> = {};
    for (const rec of line.plannedAdvanceRecoveriesJsonb ?? []) {
      if (
        rec.skippedReason &&
        rec.skippedReason !== 'Clamped to prevent negative net pay' &&
        new Decimal(rec.actualAmount).eq(0)
      ) {
        existingSkips[rec.advanceId] = rec.skippedReason;
      }
    }

    const effectiveSkips = overrides.advanceSkipReasons
      ? { ...existingSkips, ...overrides.advanceSkipReasons }
      : existingSkips;
    for (const [k, v] of Object.entries(effectiveSkips)) {
      if (!v || !v.trim()) delete effectiveSkips[k];
    }

    const empAdvances = monthData.activeAdvances.filter((a) => a.employeeId === line.employeeId);
    const computed = computePayrollLine({
      year: run.year,
      month: run.month,
      joiningDate: foundLine.employeeJoiningDate,
      exitDate: foundLine.employeeExitDate,
      employeeEsicCoveredUntilPeriodEnd: foundLine.employeeEsicCoveredUntilPeriodEnd,
      salaryStructure: structure
        ? {
            id: structure.id,
            basicSalary: structure.basicSalary,
            dearnessAllowance: structure.dearnessAllowance,
            hra: structure.hra,
            conveyanceAllowance: structure.conveyanceAllowance,
            specialAllowance: structure.specialAllowance,
            otherFixedAllowance: structure.otherFixedAllowance,
            monthlyGross: structure.monthlyGross,
            pfApplicable: structure.pfApplicable,
            pfCappedAtCeiling: structure.pfCappedAtCeiling,
            epsEligible: structure.epsEligible,
            esicApplicable: structure.esicApplicable,
            isDisabledEmployee: structure.isDisabledEmployee,
            ptApplicable: structure.ptApplicable,
            defaultPayoutMode: structure.defaultPayoutMode as 'bank_transfer' | 'cheque_cash',
          }
        : null,
      statutoryConfig: this.toStatutoryRuleInput(configRow),
      ptSlabs: ptSlabs.map((s) => ({
        minGross: s.minGross,
        maxGross: s.maxGross,
        monthlyTax: s.monthlyTax,
        isActive: s.isActive,
        sortOrder: s.sortOrder,
      })),
      attendanceDays: empAtt.map((a) => ({
        attendanceDate: a.attendanceDate,
        status: a.status as import('../../infrastructure/database/schema/hr.js').HrDailyAttendanceStatus,
        paidLeaveFraction: a.paidLeaveFraction,
        unpaidLeaveFraction: a.unpaidLeaveFraction,
        overtimeMinutes: a.overtimeMinutes,
        workedOnHoliday: a.workedOnHoliday,
        workedOnWeekOff: a.workedOnWeekOff,
      })),
      lateMarkPenaltyDays,
      shiftOvertimeEligible: empShift?.overtimeEligible ?? false,
      adjustments: lineAdj.map((a) => ({
        direction: a.direction as 'earning' | 'deduction',
        isEsicTaxable: a.isEsicTaxable,
        amount: a.amount,
      })),
      activeAdvances: empAdvances.map((a) => ({
        id: a.id,
        advanceNumber: a.advanceNumber,
        monthlyEmiAmount: a.monthlyEmiAmount,
        remainingBalance: a.remainingBalance,
        disbursedAt: a.disbursedAt,
        recoveryStartMonth: a.recoveryStartMonth,
      })),
      tdsAmount: overrides.tdsAmount ?? line.tdsAmount,
      payoutModeOverride:
        overrides.payoutMode ?? (line.payoutMode as 'bank_transfer' | 'cheque_cash' | 'hold'),
      holdReason: overrides.holdReason !== undefined ? overrides.holdReason : line.holdReason,
      advanceSkipReasons: effectiveSkips,
    });

    await repo.updatePayrollLine(companyId, line.id, {
      salaryStructureId: structure?.id ?? null,
      positiveAdjustmentsTotal: computed.positiveAdjustmentsTotal,
      grossEarnings: computed.grossEarnings,
      pfWages: computed.pfWages,
      epsWages: computed.epsWages,
      edliWages: computed.edliWages,
      empEpf: computed.empEpf,
      esicWages: computed.esicWages,
      empEsic: computed.empEsic,
      ptAmount: computed.ptAmount,
      tdsAmount: computed.tdsAmount,
      negativeAdjustmentsTotal: computed.negativeAdjustmentsTotal,
      netBeforeAdvance: computed.netBeforeAdvance,
      advanceRecoveryAmount: computed.advanceRecoveryAmount,
      totalDeductions: computed.totalDeductions,
      netPay: computed.netPay,
      emprEpf: computed.emprEpf,
      emprEps: computed.emprEps,
      emprEdli: computed.emprEdli,
      epfAdminCharges: computed.epfAdminCharges,
      emprEsic: computed.emprEsic,
      totalEmployerContributions: computed.totalEmployerContributions,
      plannedAdvanceRecoveriesJsonb: computed.plannedAdvanceRecoveries,
      payoutMode: computed.payoutMode,
      holdReason: computed.holdReason,
      employeeCodeSnapshot: foundLine.employeeCode,
      employeeNameSnapshot: foundLine.employeeName,
      departmentNameSnapshot: foundLine.departmentName,
      designationNameSnapshot: foundLine.designationName,
      panSnapshot: foundLine.employeePan,
      pfUanSnapshot: foundLine.employeePfUan,
      esicNumberSnapshot: foundLine.employeeEsicNumber,
    });

    return this.recalculateRunTotalsInTx(tx, companyId, run.id, run.rowVersion);
  }

  async updatePayrollLine(
    principal: AuthenticatedPrincipal,
    runId: string,
    lineId: string,
    input: UpdatePayrollLineInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      await acquireAttendanceMonthLocks(
        tx,
        principal.companyId,
        [formatYearMonthKey(preRun.year, preRun.month)],
        'exclusive',
      );
      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');
      if (lockedRun.status !== 'draft') {
        throw new ConflictError(`Only draft payroll runs can be edited (status: ${lockedRun.status}).`);
      }

      const foundLine = await repo.findPayrollLineById(principal.companyId, runId, lineId);
      if (!foundLine) throw new NotFoundError('Payroll line not found.');
      if (foundLine.line.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Payroll line was modified concurrently. Refresh and try again.');
      }

      const updatedRun = await this.recomputeSingleLineInTx(tx, principal.companyId, lockedRun, lineId, {
        tdsAmount: input.tdsAmount,
        payoutMode: input.payoutMode,
        holdReason: input.holdReason,
        advanceSkipReasons: input.advanceSkipReasons,
      });

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.payroll.line_updated',
        'hr_payroll_line',
        lineId,
        {
          runId,
          runNumber: lockedRun.runNumber,
          employeeCode: foundLine.employeeCode,
          tdsAmount: input.tdsAmount ?? foundLine.line.tdsAmount,
          payoutMode: input.payoutMode ?? foundLine.line.payoutMode,
        },
      );

      return this.buildPayrollRunDetail(tx, principal.companyId, updatedRun);
    });
  }

  async addPayrollAdjustment(
    principal: AuthenticatedPrincipal,
    runId: string,
    lineId: string,
    input: CreatePayrollAdjustmentInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      await acquireAttendanceMonthLocks(
        tx,
        principal.companyId,
        [formatYearMonthKey(preRun.year, preRun.month)],
        'exclusive',
      );
      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');
      if (lockedRun.status !== 'draft') {
        throw new ConflictError('Adjustments can only be added to draft payroll runs.');
      }

      const foundLine = await repo.findPayrollLineById(principal.companyId, runId, lineId);
      if (!foundLine) throw new NotFoundError('Payroll line not found.');

      const adj = await repo.insertPayrollAdjustment({
        companyId: principal.companyId,
        payrollLineId: lineId,
        adjustmentType: input.adjustmentType,
        direction: input.direction,
        isEsicTaxable: input.isEsicTaxable,
        amount: input.amount,
        description: input.description.trim(),
        createdByUserId: principal.userId,
      });

      const updatedRun = await this.recomputeSingleLineInTx(
        tx,
        principal.companyId,
        lockedRun,
        lineId,
        {},
      );

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.payroll.adjustment_added',
        'hr_payroll_line_adjustment',
        adj.id,
        {
          runId,
          runNumber: lockedRun.runNumber,
          employeeCode: foundLine.employeeCode,
          adjustmentType: adj.adjustmentType,
          direction: adj.direction,
          amount: adj.amount,
        },
      );

      return this.buildPayrollRunDetail(tx, principal.companyId, updatedRun);
    });
  }

  async deletePayrollAdjustment(
    principal: AuthenticatedPrincipal,
    runId: string,
    lineId: string,
    adjId: string,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      await acquireAttendanceMonthLocks(
        tx,
        principal.companyId,
        [formatYearMonthKey(preRun.year, preRun.month)],
        'exclusive',
      );
      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');
      if (lockedRun.status !== 'draft') {
        throw new ConflictError('Adjustments can only be removed from draft payroll runs.');
      }

      const foundLine = await repo.findPayrollLineById(principal.companyId, runId, lineId);
      if (!foundLine) throw new NotFoundError('Payroll line not found.');

      const deleted = await repo.deletePayrollAdjustment(principal.companyId, lineId, adjId);
      if (!deleted) throw new NotFoundError('Payroll line adjustment not found.');

      const updatedRun = await this.recomputeSingleLineInTx(
        tx,
        principal.companyId,
        lockedRun,
        lineId,
        {},
      );

      await this.audit(
        tx,
        principal,
        requestId,
        'hr.payroll.adjustment_removed',
        'hr_payroll_line_adjustment',
        adjId,
        {
          runId,
          runNumber: lockedRun.runNumber,
          employeeCode: foundLine.employeeCode,
          adjustmentType: deleted.adjustmentType,
          amount: deleted.amount,
        },
      );

      return this.buildPayrollRunDetail(tx, principal.companyId, updatedRun);
    });
  }

  async submitPayrollRun(
    principal: AuthenticatedPrincipal,
    runId: string,
    expectedVersion: number,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      const yearMonth = formatYearMonthKey(preRun.year, preRun.month);
      await acquireAttendanceMonthLocks(tx, principal.companyId, [yearMonth], 'exclusive');

      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');
      if (lockedRun.status !== 'draft') {
        throw new ConflictError(`Only draft payroll runs can be submitted (status: ${lockedRun.status}).`);
      }
      if (lockedRun.rowVersion !== expectedVersion) {
        throw new ConflictError('Payroll run was modified concurrently. Refresh and try again.');
      }

      const monthLock = await repo.findAttendanceMonthLock(
        principal.companyId,
        lockedRun.year,
        lockedRun.month,
      );
      if (!monthLock || monthLock.status !== 'locked') {
        throw new AppError(
          'ATTENDANCE_MONTH_NOT_LOCKED',
          `Attendance for ${yearMonth} must remain locked before submitting payroll.`,
          409,
        );
      }

      const detail = await this.buildPayrollRunDetail(tx, principal.companyId, lockedRun);
      if (detail.warnings.missingSalaryEmployees.length > 0) {
        throw new AppError(
          'MISSING_SALARY_STRUCTURES',
          `Assign effective salary structures or put lines on hold before submitting: ${detail.warnings.missingSalaryEmployees.map((e) => e.employeeCode).join(', ')}.`,
          422,
          { employees: detail.warnings.missingSalaryEmployees },
        );
      }
      if (detail.warnings.missedPunchEmployees.length > 0) {
        throw new AppError(
          'UNRESOLVED_MISSED_PUNCHES',
          `Resolve missed punches in HR attendance or put lines on hold before submitting: ${detail.warnings.missedPunchEmployees.map((e) => e.employeeCode).join(', ')}.`,
          422,
          { employees: detail.warnings.missedPunchEmployees },
        );
      }
      if (detail.warnings.negativeNetEmployees.length > 0) {
        throw new AppError(
          'NEGATIVE_NET_BEFORE_ADVANCE',
          `Negative net pay before advance recovery on: ${detail.warnings.negativeNetEmployees.map((e) => e.employeeCode).join(', ')}. Adjust deductions or TDS first.`,
          422,
          { employees: detail.warnings.negativeNetEmployees },
        );
      }

      const eligibleApprovers = await repo.listEligibleApproverUserIdsByPermission(
        principal.companyId,
        'hr.payroll.approve',
        [principal.userId, lockedRun.preparedByUserId],
      );
      if (eligibleApprovers.length === 0 && !isAdministrator(principal)) {
        throw new AppError(
          'NO_ELIGIBLE_APPROVER',
          'No eligible approver holds hr.payroll.approve. Assign hr.payroll.approve to another active user.',
          422,
        );
      }

      const now = new Date();
      const updated = await repo.updatePayrollRun(
        principal.companyId,
        lockedRun.id,
        expectedVersion,
        {
          status: 'submitted',
          submittedByUserId: principal.userId,
          submittedAt: now,
        },
      );
      if (!updated) {
        throw new ConflictError('Payroll run changed concurrently.');
      }

      await repo.insertNotifications(
        eligibleApprovers.map((recipientUserId) => ({
          companyId: principal.companyId,
          recipientUserId,
          type: 'hr.payroll.pending_approval',
          severity: 'info',
          title: `Payroll ${updated.runNumber} awaiting approval`,
          message: `Payroll run ${updated.runNumber} (${yearMonth}) is submitted for approval.`,
          link: `/hr/payroll/${updated.id}`,
          targetType: 'hr_payroll_run',
          targetId: updated.id,
          dedupKey: `hr-pay-sub:${updated.id}:${updated.rowVersion}:${recipientUserId}`,
        })),
      );

      await this.audit(tx, principal, requestId, 'hr.payroll.submitted', 'hr_payroll_run', updated.id, {
        runNumber: updated.runNumber,
        yearMonth,
        employeeCount: updated.employeeCount,
      });

      return this.buildPayrollRunDetail(tx, principal.companyId, updated);
    });
  }

  async decidePayrollRun(
    principal: AuthenticatedPrincipal,
    runId: string,
    input: DecidePayrollRunInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      const yearMonth = formatYearMonthKey(preRun.year, preRun.month);
      await acquireAttendanceMonthLocks(tx, principal.companyId, [yearMonth], 'exclusive');

      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');
      if (lockedRun.status !== 'submitted') {
        throw new ConflictError(`Only submitted payroll runs can be decided (status: ${lockedRun.status}).`);
      }
      if (lockedRun.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Payroll run was modified concurrently. Refresh and try again.');
      }

      const isCreatorOrApprover =
        principal.userId === lockedRun.preparedByUserId ||
        (lockedRun.submittedByUserId !== null && principal.userId === lockedRun.submittedByUserId) ||
        (lockedRun.approvedByUserId !== null && principal.userId === lockedRun.approvedByUserId);
      if (isCreatorOrApprover && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot mark a payroll run paid if they prepared, submitted, or approved it.',
        );
      }

      const isSelfApproval =
        principal.userId === lockedRun.preparedByUserId ||
        (lockedRun.submittedByUserId !== null && principal.userId === lockedRun.submittedByUserId);
      if (isSelfApproval && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot approve or reject a payroll run they prepared or submitted.',
        );
      }

      const now = new Date();
      if (input.decision === 'rejected') {
        const updated = await repo.updatePayrollRun(
          principal.companyId,
          lockedRun.id,
          input.expectedVersion,
          {
            status: 'draft',
            approvalNotes: input.reason!.trim(),
          },
        );
        if (!updated) throw new ConflictError('Payroll run changed concurrently.');

        await this.audit(tx, principal, requestId, 'hr.payroll.rejected', 'hr_payroll_run', updated.id, {
          runNumber: updated.runNumber,
          reason: updated.approvalNotes,
          ...(isSelfApproval ? { administratorOverride: true } : {}),
        });

        return this.buildPayrollRunDetail(tx, principal.companyId, updated);
      }

      const monthLock = await repo.findAttendanceMonthLock(
        principal.companyId,
        lockedRun.year,
        lockedRun.month,
      );
      if (!monthLock || monthLock.status !== 'locked') {
        throw new AppError(
          'ATTENDANCE_MONTH_NOT_LOCKED',
          `Attendance for ${yearMonth} must be locked to approve payroll.`,
          409,
        );
      }

      const administratorOverride = isAdministrator(principal) && isSelfApproval;
      let countersignId: string | null = null;
      if (administratorOverride) {
        const dualApproval = await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'hr_payroll_run',
          entityId: lockedRun.id,
          action: 'hr.payroll.approved',
          amount: lockedRun.totalNetPay,
          currency: 'INR',
          payload: {
            runId: lockedRun.id,
            runNumber: lockedRun.runNumber,
            year: lockedRun.year,
            month: lockedRun.month,
            totalNetPay: lockedRun.totalNetPay,
            expectedVersion: input.expectedVersion,
          },
          reason: input.reason,
          requestId,
          now,
        });
        countersignId = dualApproval.countersignId;
      }

      const linesWithMeta = await repo.listPayrollLinesForRun(principal.companyId, lockedRun.id);
      const recoveryItems: Array<PlannedAdvanceRecoveryItem & { employeeId: string; employeeCode: string }> = [];
      const esicCoveredEmployeeIds: string[] = [];
      const plannedIdsByEmployee = new Map<string, Set<string>>();

      for (const item of linesWithMeta) {
        if (new Decimal(item.line.esicWages).gt(0)) {
          esicCoveredEmployeeIds.push(item.line.employeeId);
        }
        const plannedSet = new Set<string>();
        for (const rec of item.line.plannedAdvanceRecoveriesJsonb ?? []) {
          plannedSet.add(rec.advanceId);
          recoveryItems.push({
            ...rec,
            employeeId: item.line.employeeId,
            employeeCode: item.line.employeeCodeSnapshot || item.employeeCode,
          });
        }
        plannedIdsByEmployee.set(item.line.employeeId, plannedSet);
      }

      const [lockedPlannedAdvances, lockedEligibleAdvances] = await Promise.all([
        recoveryItems.length > 0
          ? repo.lockAdvancesByIdsSorted(
              tx,
              principal.companyId,
              recoveryItems.map((r) => r.advanceId),
            )
          : Promise.resolve([]),
        repo.lockEligibleAdvancesForPeriodSorted(tx, principal.companyId, yearMonth),
      ]);

      const advMap = new Map<string, HrEmployeeAdvance>();
      for (const a of lockedPlannedAdvances) advMap.set(a.id, a);
      for (const a of lockedEligibleAdvances) advMap.set(a.id, a);

      const mismatches: Array<{ employeeCode: string; advanceNumber: string; reason: string }> = [];
      for (const rec of recoveryItems) {
        const adv = advMap.get(rec.advanceId);
        const hasPlannedAmt = new Decimal(rec.actualAmount).gt(0);
        if (!adv || adv.status !== 'active') {
          if (hasPlannedAmt) {
            mismatches.push({
              employeeCode: rec.employeeCode,
              advanceNumber: rec.advanceNumber,
              reason: `Advance status changed (${adv?.status ?? 'missing'}).`,
            });
          }
          continue;
        }
        if (
          rec.expectedRemainingBalance !== undefined &&
          new Decimal(adv.remainingBalance).toFixed(2) !==
            new Decimal(rec.expectedRemainingBalance).toFixed(2)
        ) {
          mismatches.push({
            employeeCode: rec.employeeCode,
            advanceNumber: rec.advanceNumber,
            reason: `Balance changed from ${rec.expectedRemainingBalance} to ${adv.remainingBalance}.`,
          });
          continue;
        }
        if (new Decimal(rec.actualAmount).gt(adv.remainingBalance)) {
          mismatches.push({
            employeeCode: rec.employeeCode,
            advanceNumber: rec.advanceNumber,
            reason: `Planned recovery (${rec.actualAmount}) exceeds balance (${adv.remainingBalance}).`,
          });
        }
      }

      for (const item of linesWithMeta) {
        const empCode = item.line.employeeCodeSnapshot || item.employeeCode;
        const plannedSet = plannedIdsByEmployee.get(item.line.employeeId) ?? new Set<string>();
        for (const activeAdv of lockedEligibleAdvances) {
          if (activeAdv.employeeId === item.line.employeeId && !plannedSet.has(activeAdv.id)) {
            mismatches.push({
              employeeCode: empCode,
              advanceNumber: activeAdv.advanceNumber,
              reason: 'Newly eligible active advance was not included in draft calculation.',
            });
          }
        }
      }

      if (mismatches.length > 0) {
        throw new AppError(
          'ADVANCE_BALANCE_CHANGED',
          `Advance balances changed since draft calculation (${mismatches.map((m) => `${m.employeeCode}:${m.advanceNumber}`).join(', ')}). Reject to draft and recalculate payroll before approving.`,
          409,
          { mismatches },
        );
      }

      for (const rec of recoveryItems) {
        if (!new Decimal(rec.actualAmount).gt(0)) continue;
        const adv = advMap.get(rec.advanceId)!;
        const currentBal = new Decimal(adv.remainingBalance);
        const recoverAmt = new Decimal(rec.actualAmount);
        const nextBalance = currentBal.minus(recoverAmt);
        const nextStatus = nextBalance.eq(0) ? 'settled' : 'active';
        const updatedAdv = await repo.updateAdvance(
          principal.companyId,
          adv.id,
          adv.rowVersion,
          {
            remainingBalance: nextBalance.toFixed(2),
            status: nextStatus,
          },
        );
        if (!updatedAdv) {
          throw new ConflictError(`Advance ${adv.advanceNumber} changed concurrently.`);
        }
        advMap.set(adv.id, updatedAdv);

        await repo.insertAdvanceLedgerEntry({
          companyId: principal.companyId,
          advanceId: adv.id,
          employeeId: rec.employeeId,
          entryType: 'payroll_recovery',
          amountDelta: `-${recoverAmt.toFixed(2)}`,
          balanceAfter: nextBalance.toFixed(2),
          payrollRunId: lockedRun.id,
          reason: `Payroll recovery in ${lockedRun.runNumber} (${yearMonth})`,
          createdByUserId: principal.userId,
          createdAt: now,
        });
      }

      if (esicCoveredEmployeeIds.length > 0) {
        await repo.extendEmployeeEsicCoverage(
          principal.companyId,
          esicCoveredEmployeeIds,
          getEsicPeriodEndDate(lockedRun.year, lockedRun.month),
        );
      }

      const updated = await repo.updatePayrollRun(
        principal.companyId,
        lockedRun.id,
        input.expectedVersion,
        {
          status: 'approved',
          approvedByUserId: principal.userId,
          approvedAt: now,
          approvalNotes: input.reason?.trim() || null,
        },
      );
      if (!updated) throw new ConflictError('Payroll run changed concurrently.');

      await this.audit(tx, principal, requestId, 'hr.payroll.approved', 'hr_payroll_run', updated.id, {
        runNumber: updated.runNumber,
        yearMonth,
        totalNetPay: updated.totalNetPay,
        totalAdvanceRecoveries: updated.totalAdvanceRecoveries,
        ...(administratorOverride ? { administratorOverride: true } : {}),
        ...(countersignId ? { countersignId } : {}),
      });

      return this.buildPayrollRunDetail(tx, principal.companyId, updated);
    });
  }

  async cancelPayrollRun(
    principal: AuthenticatedPrincipal,
    runId: string,
    input: CancelPayrollRunInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      await acquireAttendanceMonthLocks(
        tx,
        principal.companyId,
        [formatYearMonthKey(preRun.year, preRun.month)],
        'exclusive',
      );
      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');

      if (lockedRun.status !== 'draft' && lockedRun.status !== 'submitted') {
        throw new ConflictError(
          `Only draft or submitted payroll runs can be cancelled (current status: ${lockedRun.status}).`,
        );
      }
      if (lockedRun.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Payroll run was modified concurrently. Refresh and try again.');
      }

      const isCreatorOrApprover =
        principal.userId === lockedRun.preparedByUserId ||
        (lockedRun.submittedByUserId !== null && principal.userId === lockedRun.submittedByUserId) ||
        (lockedRun.approvedByUserId !== null && principal.userId === lockedRun.approvedByUserId);
      if (isCreatorOrApprover && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot mark a payroll run paid if they prepared, submitted, or approved it.',
        );
      }

      const now = new Date();
      const updated = await repo.updatePayrollRun(
        principal.companyId,
        lockedRun.id,
        input.expectedVersion,
        {
          status: 'cancelled',
          cancelledByUserId: principal.userId,
          cancelledAt: now,
          cancelReason: input.reason.trim(),
        },
      );
      if (!updated) throw new ConflictError('Payroll run changed concurrently.');

      await this.audit(tx, principal, requestId, 'hr.payroll.cancelled', 'hr_payroll_run', updated.id, {
        runNumber: updated.runNumber,
        cancelReason: updated.cancelReason,
      });

      return this.buildPayrollRunDetail(tx, principal.companyId, updated);
    });
  }

  async markPayrollPaid(
    principal: AuthenticatedPrincipal,
    runId: string,
    input: MarkPayrollPaidInput,
    requestId: string,
  ) {
    return this.database.transaction(async (tx) => {
      const repo = createPayrollRepository(tx);
      const preRun = await repo.findPayrollRunById(principal.companyId, runId);
      if (!preRun) throw new NotFoundError('Payroll run not found.');

      await acquireAttendanceMonthLocks(
        tx,
        principal.companyId,
        [formatYearMonthKey(preRun.year, preRun.month)],
        'exclusive',
      );
      const lockedRun = await repo.lockPayrollRunById(tx, principal.companyId, runId);
      if (!lockedRun) throw new NotFoundError('Payroll run not found.');
      if (lockedRun.status !== 'approved') {
        throw new ConflictError(
          `Only approved payroll runs can be marked paid (current status: ${lockedRun.status}).`,
        );
      }
      if (lockedRun.rowVersion !== input.expectedVersion) {
        throw new ConflictError('Payroll run was modified concurrently. Refresh and try again.');
      }

      const isCreatorOrApprover =
        principal.userId === lockedRun.preparedByUserId ||
        (lockedRun.submittedByUserId !== null && principal.userId === lockedRun.submittedByUserId) ||
        (lockedRun.approvedByUserId !== null && principal.userId === lockedRun.approvedByUserId);
      if (isCreatorOrApprover && !isAdministrator(principal)) {
        throw new ForbiddenError(
          'Non-administrators cannot mark a payroll run paid if they prepared, submitted, or approved it.',
        );
      }

      const { monthStart } = getMonthDaysAndRange(lockedRun.year, lockedRun.month);
      if (input.paymentDate < monthStart) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Payment date (${input.paymentDate}) cannot precede payroll month start (${monthStart}).`,
          422,
        );
      }

      const now = new Date();
      const updated = await repo.updatePayrollRun(
        principal.companyId,
        lockedRun.id,
        input.expectedVersion,
        {
          status: 'paid',
          paidByUserId: principal.userId,
          paidAt: now,
          paymentDate: input.paymentDate,
          paymentReference: input.paymentReference?.trim() || null,
        },
      );
      if (!updated) throw new ConflictError('Payroll run changed concurrently.');

      await repo.insertOutboxJob({
        companyId: principal.companyId,
        type: 'hr.payslip.generate_batch',
        payloadVersion: 1,
        payload: { payrollRunId: updated.id },
        dedupKey: `hr-payslip-batch:${updated.id}`,
        dueAt: now,
      });

      await this.audit(tx, principal, requestId, 'hr.payroll.paid', 'hr_payroll_run', updated.id, {
        runNumber: updated.runNumber,
        paymentDate: updated.paymentDate,
        paymentReference: updated.paymentReference,
        totalNetPay: updated.totalNetPay,
      });

      return this.buildPayrollRunDetail(tx, principal.companyId, updated);
    });
  }

  async exportNeftPayout(
    principal: AuthenticatedPrincipal,
    runId: string,
    format: 'xlsx' | 'csv',
    requestId: string,
  ) {
    const repo = createPayrollRepository(this.database);
    const run = await repo.findPayrollRunById(principal.companyId, runId);
    if (!run) throw new NotFoundError('Payroll run not found.');
    if (run.status !== 'approved' && run.status !== 'paid') {
      throw new ConflictError(
        `NEFT bank payout export is only available for approved or paid payroll runs (current: ${run.status}).`,
      );
    }

    const lines = await repo.listPayrollLinesForRun(principal.companyId, run.id);
    const eligibleRows: typeof lines = [];
    const skippedUnverifiedEmployees: Array<{ employeeCode: string; reason: string }> = [];
    let skippedUnverifiedCount = 0;
    let skippedChangedAfterApprovalCount = 0;
    let skippedHoldOrCashCount = 0;
    let totalTransfer = new Decimal(0);

    for (const item of lines) {
      const empCode = item.line.employeeCodeSnapshot || item.employeeCode;
      if (item.line.payoutMode !== 'bank_transfer') {
        skippedHoldOrCashCount += 1;
        continue;
      }
      if (
        item.employeeBankVerificationStatus !== 'verified' ||
        !item.employeeBankAccountNumber ||
        !item.employeeBankIfscCode
      ) {
        skippedUnverifiedCount += 1;
        const changedAfterApproval = item.line.bankVerificationStatusSnapshot === 'verified';
        if (changedAfterApproval) {
          skippedChangedAfterApprovalCount += 1;
        }
        skippedUnverifiedEmployees.push({
          employeeCode: empCode,
          reason: changedAfterApproval
            ? `Bank changed/reset after approval (live status: ${item.employeeBankVerificationStatus})`
            : `Live status: ${item.employeeBankVerificationStatus}`,
        });
        continue;
      }
      if (new Decimal(item.line.netPay).lte(0)) {
        continue;
      }
      eligibleRows.push(item);
      totalTransfer = totalTransfer.plus(item.line.netPay);
    }

    const yearMonth = formatYearMonthKey(run.year, run.month);
    const narration = `Salary ${yearMonth} ${run.runNumber}`;
    let bytes: Buffer;

    if (format === 'csv') {
      const escapeCsv = (val: string | number | null | undefined) => {
        const safe = neutralizeSpreadsheetCell(val);
        return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const csvLines = [
        [
          'Employee Code',
          'Beneficiary Name',
          'Bank Name',
          'Account Number',
          'IFSC Code',
          'Amount (INR)',
          'Narration',
          'Payroll Run No',
        ]
          .map(escapeCsv)
          .join(','),
      ];
      for (const item of eligibleRows) {
        csvLines.push(
          [
            item.employeeCode,
            item.employeeBankAccountHolderName || item.employeeName,
            item.employeeBankName || '',
            item.employeeBankAccountNumber || '',
            item.employeeBankIfscCode || '',
            item.line.netPay,
            narration,
            run.runNumber,
          ]
            .map(escapeCsv)
            .join(','),
        );
      }
      bytes = Buffer.from(csvLines.join('\r\n'), 'utf8');
    } else {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = activeCompanyProfile.defaults.defaultErpName;
      workbook.created = new Date();

      const payoutSheet = workbook.addWorksheet('NEFT Payout', {
        views: [{ state: 'frozen', ySplit: 1 }],
      });
      payoutSheet.addRow([
        'Employee Code',
        'Beneficiary Name',
        'Bank Name',
        'Account Number',
        'IFSC Code',
        'Amount (INR)',
        'Narration',
        'Payroll Run No',
      ]);
      payoutSheet.getRow(1).font = { bold: true };
      payoutSheet.getColumn(4).numFmt = '@';

      for (const item of eligibleRows) {
        const row = payoutSheet.addRow([
          neutralizeSpreadsheetCell(item.employeeCode),
          neutralizeSpreadsheetCell(item.employeeBankAccountHolderName || item.employeeName),
          neutralizeSpreadsheetCell(item.employeeBankName || ''),
          neutralizeSpreadsheetCell(item.employeeBankAccountNumber || ''),
          neutralizeSpreadsheetCell(item.employeeBankIfscCode || ''),
          Number(item.line.netPay),
          neutralizeSpreadsheetCell(narration),
          neutralizeSpreadsheetCell(run.runNumber),
        ]);
        row.getCell(4).numFmt = '@';
        row.getCell(6).numFmt = '#,##0.00';
      }
      payoutSheet.columns.forEach((col) => {
        col.width = 22;
      });

      const summarySheet = workbook.addWorksheet('Summary');
      summarySheet.addRows([
        ['Payroll Run', neutralizeSpreadsheetCell(run.runNumber)],
        ['Period', yearMonth],
        ['Eligible Verified Transfers', eligibleRows.length],
        ['Total Transfer Amount (INR)', totalTransfer.toFixed(2)],
        ['Skipped (Unverified / Missing Bank)', skippedUnverifiedCount],
        ['Skipped (Bank Changed After Approval)', skippedChangedAfterApprovalCount],
        ['Skipped (Hold / Cheque / Cash)', skippedHoldOrCashCount],
        [],
        ['Skipped Employee Code', 'Reason'],
        ...skippedUnverifiedEmployees.map((s) => [
          neutralizeSpreadsheetCell(s.employeeCode),
          neutralizeSpreadsheetCell(s.reason),
        ]),
      ]);
      bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    }

    await this.audit(
      this.database,
      principal,
      requestId,
      'hr.payroll.payout_exported',
      'hr_payroll_run',
      run.id,
      {
        runNumber: run.runNumber,
        yearMonth,
        format,
        exportedLineCount: eligibleRows.length,
        totalTransferAmount: totalTransfer.toFixed(2),
        skippedUnverifiedCount,
        skippedChangedAfterApprovalCount,
        skippedEmployeeCodes: skippedUnverifiedEmployees.map((s) => s.employeeCode),
        skippedHoldOrCashCount,
      },
    );

    return {
      bytes,
      filename: `${run.runNumber}-NEFT-Payout.${format}`,
      mimeType:
        format === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      exportedCount: eligibleRows.length,
      skippedUnverifiedCount,
      skippedChangedAfterApprovalCount,
      skippedHoldOrCashCount,
      skippedUnverifiedEmployees,
    };
  }

  async exportTallyVoucher(
    principal: AuthenticatedPrincipal,
    runId: string,
    format: 'tally_xml' | 'xlsx' | 'csv',
    requestId: string,
  ) {
    const repo = createPayrollRepository(this.database);
    const run = await repo.findPayrollRunById(principal.companyId, runId);
    if (!run) throw new NotFoundError('Payroll run not found.');
    if (run.status !== 'approved' && run.status !== 'paid') {
      throw new ConflictError(
        `Tally salary voucher export is only available for approved or paid payroll runs (current: ${run.status}).`,
      );
    }

    const [linesWithMeta, configRow] = await Promise.all([
      repo.listPayrollLinesForRun(principal.companyId, run.id),
      repo.getOrCreateStatutoryConfig(principal.companyId),
    ]);
    const ledgerMapping = (configRow.tallyLedgerMappingJsonb ??
      DEFAULT_TALLY_LEDGER_MAPPING) as TallyLedgerMapping;
    const voucher = buildBalancedTallySalaryVoucher(
      {
        runNumber: run.runNumber,
        year: run.year,
        month: run.month,
        paymentDate: run.paymentDate,
      },
      linesWithMeta.map((l) => ({
        grossEarnings: l.line.grossEarnings,
        empEpf: l.line.empEpf,
        empEsic: l.line.empEsic,
        ptAmount: l.line.ptAmount,
        tdsAmount: l.line.tdsAmount,
        negativeAdjustmentsTotal: l.line.negativeAdjustmentsTotal,
        advanceRecoveryAmount: l.line.advanceRecoveryAmount,
        netPay: l.line.netPay,
        emprEpf: l.line.emprEpf,
        emprEps: l.line.emprEps,
        emprEdli: l.line.emprEdli,
        epfAdminCharges: l.line.epfAdminCharges,
        emprEsic: l.line.emprEsic,
        payoutMode: l.line.payoutMode as 'bank_transfer' | 'cheque_cash' | 'hold',
      })),
      ledgerMapping,
    );

    if (!voucher.isBalanced || voucher.totalDebits !== voucher.totalCredits) {
      throw new ConflictError(
        `Tally salary voucher is unbalanced (Debits ${voucher.totalDebits} vs Credits ${voucher.totalCredits}).`,
      );
    }

    let ext: 'xml' | 'xlsx' | 'csv';
    let bytes: Buffer;
    const { monthStart, monthEnd } = getMonthDaysAndRange(run.year, run.month);

    if (format === 'xlsx') {
      ext = 'xlsx';
      const workbook = new ExcelJS.Workbook();
      workbook.creator = activeCompanyProfile.defaults.defaultErpName;
      workbook.created = new Date();
      const sheet = workbook.addWorksheet('Salary Journal Voucher', {
        views: [{ state: 'frozen', ySplit: 1 }],
      });
      sheet.addRow(['Voucher No', 'Voucher Date', 'Ledger Name', 'Side', 'Debit (INR)', 'Credit (INR)', 'Narration']);
      sheet.getRow(1).font = { bold: true };
      for (const entry of voucher.entries) {
        sheet.addRow([
          neutralizeSpreadsheetCell(voucher.voucherNumber),
          voucher.voucherDate,
          neutralizeSpreadsheetCell(entry.ledgerName),
          entry.side.toUpperCase(),
          entry.side === 'debit' ? Number(entry.amount) : 0,
          entry.side === 'credit' ? Number(entry.amount) : 0,
          neutralizeSpreadsheetCell(voucher.narration),
        ]);
      }
      sheet.addRow([
        'TOTAL',
        '',
        'Balanced Check',
        '',
        Number(voucher.totalDebits),
        Number(voucher.totalCredits),
        voucher.isBalanced ? 'BALANCED' : 'UNBALANCED',
      ]);
      sheet.columns.forEach((c) => {
        c.width = 24;
      });
      bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    } else if (format === 'csv') {
      ext = 'csv';
      const escCsv = (val: string | number | null | undefined) => {
        const safe = neutralizeSpreadsheetCell(val);
        return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const csvRows = [
        ['VoucherNo', 'VoucherDate', 'LedgerName', 'Side', 'Debit', 'Credit', 'Narration']
          .map(escCsv)
          .join(','),
        ...voucher.entries.map((entry) =>
          [
            voucher.voucherNumber,
            voucher.voucherDate,
            entry.ledgerName,
            entry.side.toUpperCase(),
            entry.side === 'debit' ? entry.amount : '0.00',
            entry.side === 'credit' ? entry.amount : '0.00',
            voucher.narration,
          ]
            .map(escCsv)
            .join(','),
        ),
        ['TOTAL', '', 'Balanced Check', '', voucher.totalDebits, voucher.totalCredits, 'BALANCED']
          .map(escCsv)
          .join(','),
      ];
      bytes = Buffer.from(csvRows.join('\r\n'), 'utf8');
    } else {
      ext = 'xml';
      const tallyDate = voucher.voucherDate.replace(/-/g, '');
      const ledgerXml = voucher.entries
        .map((entry) => {
          const isDebit = entry.side === 'debit';
          const signedAmount = isDebit ? `-${entry.amount}` : entry.amount;
          return `          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeHtml(entry.ledgerName)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${isDebit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
            <AMOUNT>${escapeHtml(signedAmount)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`;
        })
        .join('\n');
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Journal" ACTION="Create">
            <DATE>${escapeHtml(tallyDate)}</DATE>
            <VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeHtml(voucher.voucherNumber)}</VOUCHERNUMBER>
            <NARRATION>${escapeHtml(voucher.narration)}</NARRATION>
${ledgerXml}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
      bytes = Buffer.from(xml, 'utf8');
    }

    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName: 'Tally_Exports',
      subfolder: 'finance',
      generatedFilename: `${randomUUID()}.${ext}`,
    });
    const checksumSha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(absolutePath, bytes);

    try {
      const exportRun = await this.database.transaction(async (tx) => {
        const txRepo = createPayrollRepository(tx);
        const exportNumber = await txRepo.allocateDocumentNumber(
          principal.companyId,
          'TALLY_EXPORT',
          'EXP-TALLY',
          run.year,
          5,
        );
        const createdExport = await txRepo.insertAccountingExportRun({
          exportNumber,
          companyId: principal.companyId,
          dateFrom: monthStart,
          dateTo: monthEnd,
          exportFormat: format,
          recordCountsJson: {
            invoices: 0,
            creditNotes: 0,
            receipts: 0,
            cashReceipts: 0,
            nonCashReceipts: 0,
            vendorBills: 0,
            vendorPayments: 0,
          },
          fileStorageName: storageName,
          fileChecksumSha256: checksumSha256,
          generatedByUserId: principal.userId,
        });

        await this.audit(
          tx,
          principal,
          requestId,
          'hr.payroll.tally_exported',
          'accounting_export_run',
          createdExport.id,
          {
            exportNumber,
            payrollRunId: run.id,
            payrollRunNumber: run.runNumber,
            format,
            totalDebits: voucher.totalDebits,
            totalCredits: voucher.totalCredits,
            fileChecksumSha256: checksumSha256,
          },
        );
        return createdExport;
      });

      return {
        bytes,
        exportRun: {
          id: exportRun.id,
          exportNumber: exportRun.exportNumber,
          format,
          totalDebits: voucher.totalDebits,
          totalCredits: voucher.totalCredits,
          isBalanced: voucher.isBalanced,
        },
        filename: `${run.runNumber}-${exportRun.exportNumber}.${ext}`,
        mimeType:
          format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : format === 'csv'
              ? 'text/csv; charset=utf-8'
              : 'application/xml; charset=utf-8',
      };
    } catch (error) {
      await removePrivateFile(storageName).catch(() => undefined);
      throw error;
    }
  }

  // ---- Stage 4c: Payslip PDFs (Lazy Render + Private SHA-256 Cache + Batch Worker) ----

  private buildPayslipPdfPayload(
    run: HrPayrollRun,
    foundLine: NonNullable<
      Awaited<ReturnType<ReturnType<typeof createPayrollRepository>['findPayrollLineById']>>
    >,
    adjustments: readonly HrPayrollLineAdjustment[],
    maskPan: boolean,
  ) {
    const line = foundLine.line;
    const empCode = line.employeeCodeSnapshot || foundLine.employeeCode;
    const empName = line.employeeNameSnapshot || foundLine.employeeName;
    const deptName = line.departmentNameSnapshot ?? foundLine.departmentName;
    const desigName = line.designationNameSnapshot ?? foundLine.designationName;
    const rawPan = line.panSnapshot;

    return {
      companyName: activeCompanyProfile.defaults.defaultTradeName,
      runNumber: run.runNumber,
      year: run.year,
      month: run.month,
      paymentDate: run.paymentDate,
      paymentReference: run.paymentReference,
      employeeCode: empCode,
      employeeName: empName,
      departmentName: deptName,
      designationName: desigName,
      panMaskedOrStat: maskPan ? maskPanNumber(rawPan) : rawPan,
      pfUan: line.pfUanSnapshot,
      esicNumber: line.esicNumberSnapshot,
      bankAccountMasked: line.bankMaskedSnapshot,
      bankIfscCode: null,
      bankName: null,
      daysInMonth: line.daysInMonth,
      employedDays: line.employedDays,
      payableDays: line.payableDays,
      lopDays: line.lopDays,
      paidLeaveDays: line.paidLeaveDays,
      earnedBasic: line.earnedBasic,
      earnedDa: line.earnedDa,
      earnedHra: line.earnedHra,
      earnedConveyance: line.earnedConveyance,
      earnedSpecial: line.earnedSpecial,
      earnedOtherFixed: line.earnedOtherFixed,
      overtimePay: line.overtimePay,
      holidayWorkPay: line.holidayWorkPay,
      weekOffWorkPay: line.weekOffWorkPay,
      positiveAdjustmentsTotal: line.positiveAdjustmentsTotal,
      grossEarnings: line.grossEarnings,
      empEpf: line.empEpf,
      empEsic: line.empEsic,
      ptAmount: line.ptAmount,
      tdsAmount: line.tdsAmount,
      negativeAdjustmentsTotal: line.negativeAdjustmentsTotal,
      advanceRecoveryAmount: line.advanceRecoveryAmount,
      totalDeductions: line.totalDeductions,
      netPay: line.netPay,
      emprEpf: line.emprEpf,
      emprEps: line.emprEps,
      emprEdli: line.emprEdli,
      epfAdminCharges: line.epfAdminCharges,
      emprEsic: line.emprEsic,
      totalEmployerContributions: line.totalEmployerContributions,
      adjustments: adjustments.map((a) => ({
        adjustmentType: a.adjustmentType,
        direction: a.direction as 'earning' | 'deduction',
        amount: a.amount,
        description: a.description,
      })),
    };
  }

  async generateAndCachePayslipPdf(companyId: string, runId: string, lineId: string) {
    const repo = createPayrollRepository(this.database);
    const [run, foundLine, adjustments] = await Promise.all([
      repo.findPayrollRunById(companyId, runId),
      repo.findPayrollLineById(companyId, runId, lineId),
      repo.listAdjustmentsForRun(companyId, [lineId]),
    ]);
    if (!run || !foundLine) {
      throw new NotFoundError('Payroll line not found.');
    }

    const line = foundLine.line;
    const empCode = line.employeeCodeSnapshot || foundLine.employeeCode;
    const empName = line.employeeNameSnapshot || foundLine.employeeName;
    const yearMonth = formatYearMonthKey(run.year, run.month);
    const downloadFilename = `${yearMonth}-${empCode}-Payslip.pdf`;

    if (line.payslipStorageName) {
      const existingStat = await stat(resolvePrivateFile(line.payslipStorageName)).catch(() => null);
      if (existingStat && existingStat.isFile()) {
        return {
          storageName: line.payslipStorageName,
          filename: downloadFilename,
          mimeType: 'application/pdf',
          employeeUserId: foundLine.employeeUserId,
          employeeId: line.employeeId,
          employeeCode: empCode,
          bytes: undefined as Buffer | undefined,
        };
      }
    }

    const pdfBytes = await getPdfTemplates().payslipPdf(
      this.buildPayslipPdfPayload(run, foundLine, adjustments, false),
      companyId,
    );

    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName: `${empCode}_${empName}`,
      subfolder: 'hr_payslips',
      generatedFilename: `${yearMonth}_${randomUUID()}.pdf`,
    });
    const checksum = createHash('sha256').update(pdfBytes).digest('hex');
    await writeFile(absolutePath, pdfBytes);

    try {
      const saved = await repo.updatePayslipCacheIfUnset(companyId, line.id, {
        payslipStorageName: storageName,
        payslipChecksumSha256: checksum,
        payslipGeneratedAt: new Date(),
      });
      if (!saved) {
        const refetched = await repo.findPayrollLineById(companyId, runId, lineId);
        if (refetched?.line.payslipStorageName) {
          await removePrivateFile(storageName).catch(() => undefined);
          return {
            storageName: refetched.line.payslipStorageName,
            filename: downloadFilename,
            mimeType: 'application/pdf',
            employeeUserId: foundLine.employeeUserId,
            employeeId: line.employeeId,
            employeeCode: empCode,
            bytes: undefined as Buffer | undefined,
          };
        }
      }
      return {
        storageName,
        filename: downloadFilename,
        mimeType: 'application/pdf',
        employeeUserId: foundLine.employeeUserId,
        employeeId: line.employeeId,
        employeeCode: empCode,
        bytes: undefined as Buffer | undefined,
      };
    } catch (error) {
      await removePrivateFile(storageName).catch(() => undefined);
      throw error;
    }
  }

  async generateMissingPayslipsForRunBatch(
    companyId: string,
    payrollRunId: string,
    onProgress?: () => Promise<void>,
  ) {
    const repo = createPayrollRepository(this.database);
    const run = await repo.findPayrollRunById(companyId, payrollRunId);
    if (!run || run.status !== 'paid') return { generated: 0 };

    const lines = await repo.listPayrollLinesForRun(companyId, payrollRunId);
    let generated = 0;
    for (const item of lines) {
      if (item.line.payslipStorageName) {
        const exists = await stat(resolvePrivateFile(item.line.payslipStorageName))
          .then((s) => s.isFile())
          .catch(() => false);
        if (exists) continue;
      }
      await this.generateAndCachePayslipPdf(companyId, payrollRunId, item.line.id);
      generated += 1;
      if (onProgress) {
        await onProgress();
      }
    }
    return { generated };
  }

  async getRunPayslipFile(
    principal: AuthenticatedPrincipal,
    runId: string,
    lineId: string,
    requestId: string,
  ) {
    const repo = createPayrollRepository(this.database);
    const [run, foundLine, adjustments] = await Promise.all([
      repo.findPayrollRunById(principal.companyId, runId),
      repo.findPayrollLineById(principal.companyId, runId, lineId),
      repo.listAdjustmentsForRun(principal.companyId, [lineId]),
    ]);
    if (!run || !foundLine) throw new NotFoundError('Payroll line not found.');
    if (run.status !== 'approved' && run.status !== 'paid') {
      throw new ConflictError(
        `Payslip PDFs are only available for approved or paid payroll runs (current: ${run.status}).`,
      );
    }

    const line = foundLine.line;
    const empCode = line.employeeCodeSnapshot || foundLine.employeeCode;
    const isOwner =
      foundLine.employeeUserId !== null && foundLine.employeeUserId === principal.userId;
    const canSeeFullPan =
      isOwner ||
      isAdministrator(principal) ||
      hasPermission(principal, 'hr.employee.sensitive.read');

    let result: {
      storageName?: string;
      bytes?: Buffer;
      filename: string;
      mimeType: string;
    };

    if (!canSeeFullPan) {
      const yearMonth = formatYearMonthKey(run.year, run.month);
      const maskedBytes = await getPdfTemplates().payslipPdf(
        this.buildPayslipPdfPayload(run, foundLine, adjustments, true),
        principal.companyId,
      );
      result = {
        bytes: maskedBytes,
        filename: `${yearMonth}-${empCode}-Payslip.pdf`,
        mimeType: 'application/pdf',
      };
    } else {
      const cached = await this.generateAndCachePayslipPdf(principal.companyId, runId, lineId);
      result = {
        storageName: cached.storageName,
        filename: cached.filename,
        mimeType: cached.mimeType,
      };
    }

    if (!isOwner) {
      await this.audit(
        this.database,
        principal,
        requestId,
        'hr.payslip.downloaded',
        'hr_payroll_line',
        lineId,
        {
          payrollRunId: runId,
          runNumber: run.runNumber,
          payrollLineId: lineId,
          employeeId: line.employeeId,
          employeeCode: empCode,
          panMasked: !canSeeFullPan,
        },
      );
    }
    return result;
  }

  async listMyPaidPayslips(principal: AuthenticatedPrincipal, year?: number) {
    const repo = createPayrollRepository(this.database);
    const emp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
    if (!emp) {
      return { linkedEmployee: null, items: [] };
    }
    const rows = await repo.listMyPaidPayslips(principal.companyId, emp.id, year);
    return {
      linkedEmployee: { id: emp.id, employeeCode: emp.employeeCode, fullName: emp.fullName },
      items: rows.map((r) => ({
        lineId: r.line.id,
        payrollRunId: r.line.payrollRunId,
        runNumber: r.runNumber,
        year: r.year,
        month: r.month,
        yearMonth: formatYearMonthKey(r.year, r.month),
        runType: r.runType,
        paymentDate: r.paymentDate,
        paymentReference: r.paymentReference,
        daysInMonth: r.line.daysInMonth,
        payableDays: r.line.payableDays,
        lopDays: r.line.lopDays,
        grossEarnings: r.line.grossEarnings,
        totalDeductions: r.line.totalDeductions,
        advanceRecoveryAmount: r.line.advanceRecoveryAmount,
        netPay: r.line.netPay,
        payoutMode: r.line.payoutMode,
        bankMaskedSnapshot: r.line.bankMaskedSnapshot,
        hasPayslipPdf: Boolean(r.line.payslipStorageName),
      })),
    };
  }

  async getMyPayslipFile(principal: AuthenticatedPrincipal, lineId: string) {
    const repo = createPayrollRepository(this.database);
    const emp = await repo.findEmployeeByUserId(principal.companyId, principal.userId);
    if (!emp) {
      throw new NotFoundError('Payslip not found.');
    }
    const found = await repo.findMyPaidPayslipByLineId(principal.companyId, emp.id, lineId);
    if (!found) {
      throw new NotFoundError('Payslip not found.');
    }
    return this.generateAndCachePayslipPdf(
      principal.companyId,
      found.run.id,
      found.line.id,
    );
  }
}

export const payrollService = new PayrollService();
