import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, ConflictError, ForbiddenError } from '../../core/errors/appError.js';
import { errorHandler } from '../../core/http/errorHandler.js';
import { requireEnabledModule } from '../../core/http/moduleGate.js';
import { activeCompanyProfile, type CompanyProfile } from '../../config/profiles/index.js';
import { hrManagerPermissionCodes } from '../../core/security/permissions.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { authService } from '../auth/auth.service.js';
import { csrfCookieName, sessionCookieName } from '../auth/auth.middleware.js';
import { createHrRouter } from './hr.routes.js';
import {
  hrEmployeeCreateSchema,
  hrShiftCreateSchema,
} from './hr.schemas.js';
import {
  HrService,
  hrService,
  resolveBankStateForPatch,
  sanitizeEmployeeAuditChanges,
} from './hr.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const HR_USER_ID = '22222222-2222-4222-8222-222222222222';
const ACCOUNTANT_USER_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_USER_ID = '44444444-4444-4444-8444-444444444444';
const LINKED_USER_ID = '55555555-5555-4555-8555-555555555555';
const SHIFT_ID = '66666666-6666-4666-8666-666666666666';

function makePrincipal(
  userId: string,
  permissions: readonly string[],
  overrides: Partial<AuthenticatedPrincipal> = {},
): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: 'Test Actor',
    email: 'actor@example.test',
    mustChangePassword: false,
    sessionId: 'sess-1',
    grants: permissions.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
    ...overrides,
  };
}

function createFakeHrDatabase() {
  type EmployeeRow = {
    id: string;
    companyId: string;
    userId: string | null;
    employeeCode: string;
    biometricUserId: string | null;
    fullName: string;
    workEmail: string | null;
    personalEmail: string | null;
    phone: string | null;
    alternatePhone: string | null;
    emergencyContactName: string | null;
    emergencyContactPhone: string | null;
    emergencyContactRelation: string | null;
    dateOfBirth: string | null;
    gender: string | null;
    currentAddress: string | null;
    permanentAddress: string | null;
    branchId: string | null;
    departmentId: string | null;
    designationId: string | null;
    reportingManagerEmployeeId: string | null;
    defaultShiftId: string | null;
    employmentType: string;
    employmentStatus: string;
    joiningDate: string;
    probationEndDate: string | null;
    confirmationDate: string | null;
    resignationDate: string | null;
    exitDate: string | null;
    pan: string | null;
    aadhaarLast4: string | null;
    pfUan: string | null;
    esicNumber: string | null;
    bankAccountHolderName: string | null;
    bankName: string | null;
    bankBranch: string | null;
    bankAccountNumber: string | null;
    bankIfscCode: string | null;
    upiId: string | null;
    bankVerificationStatus: string;
    bankUpdatedByUserId: string | null;
    bankVerifiedByUserId: string | null;
    bankVerifiedAt: Date | null;
    notes: string | null;
    rowVersion: number;
    createdByUserId: string | null;
    updatedByUserId: string | null;
    createdAt: Date;
    updatedAt: Date;
  };

  type ShiftRow = {
    id: string;
    companyId: string;
    code: string;
    name: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
    breakMinutes: number;
    graceMinutes: number;
    lateMarksPerHalfDay: number;
    minHalfDayMinutes: number;
    minFullDayMinutes: number;
    overtimeEligible: boolean;
    overtimeThresholdMinutes: number;
    isDefault: boolean;
    isActive: boolean;
    rowVersion: number;
    createdByUserId: string | null;
    updatedByUserId: string | null;
    createdAt: Date;
    updatedAt: Date;
  };

  type DocRow = {
    id: string;
    companyId: string;
    employeeId: string;
    documentType: string;
    title: string;
    originalName: string;
    storageName: string;
    mimeType: string;
    sizeBytes: number;
    checksumSha256: string;
    issuedDate: string | null;
    expiryDate: string | null;
    isArchived: boolean;
    uploadedByUserId: string | null;
    createdAt: Date;
  };

  const state = {
    employees: new Map<string, EmployeeRow>(),
    shifts: new Map<string, ShiftRow>([
      [
        SHIFT_ID,
        {
          id: SHIFT_ID,
          companyId: COMPANY_ID,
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
          rowVersion: 1,
          createdByUserId: ADMIN_USER_ID,
          updatedByUserId: ADMIN_USER_ID,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    ]),
    users: new Map<
      string,
      {
        id: string;
        companyId: string;
        employeeCode: string | null;
        name: string;
        email: string;
        status: 'active' | 'disabled';
        disabledAt: Date | null;
      }
    >([
      [
        HR_USER_ID,
        {
          id: HR_USER_ID,
          companyId: COMPANY_ID,
          employeeCode: 'USR-HR',
          name: 'HR Manager',
          email: 'hr@example.test',
          status: 'active',
          disabledAt: null,
        },
      ],
      [
        LINKED_USER_ID,
        {
          id: LINKED_USER_ID,
          companyId: COMPANY_ID,
          employeeCode: 'USR-LINK',
          name: 'Field Lead',
          email: 'field.lead@example.test',
          status: 'active',
          disabledAt: null,
        },
      ],
      [
        ACCOUNTANT_USER_ID,
        {
          id: ACCOUNTANT_USER_ID,
          companyId: COMPANY_ID,
          employeeCode: 'USR-ACC',
          name: 'Accountant',
          email: 'acc@example.test',
          status: 'active',
          disabledAt: null,
        },
      ],
      [
        ADMIN_USER_ID,
        {
          id: ADMIN_USER_ID,
          companyId: COMPANY_ID,
          employeeCode: 'USR-ADM',
          name: 'System Admin',
          email: 'admin@example.test',
          status: 'active',
          disabledAt: null,
        },
      ],
    ]),
    documents: new Map<string, DocRow>(),
    audits: [] as Array<{
      action: string;
      targetType: string;
      targetId: string | null;
      metadata: Record<string, unknown>;
      actorUserId: string | null;
    }>,
    advisoryLocks: [] as string[],
  };

  let idSeq = 1;
  const nextUuid = () => {
    const hex = String(idSeq++).padStart(12, '0');
    return `aaaaaaaa-aaaa-4aaa-8aaa-${hex}`;
  };

  function getTableName(table: unknown): string {
    return String((table as Record<symbol, unknown>)[Symbol.for('drizzle:Name')] ?? '');
  }

  function extractParamsFromSql(node: unknown): unknown[] {
    if (
      typeof node === 'string' ||
      typeof node === 'number' ||
      typeof node === 'boolean'
    ) {
      return [node];
    }
    if (!node || typeof node !== 'object') return [];
    const chunks = (node as { queryChunks?: unknown[] }).queryChunks;
    if (!Array.isArray(chunks)) return [];
    const out: unknown[] = [];
    for (const chunk of chunks) {
      if (chunk && typeof chunk === 'object' && 'value' in chunk && !('queryChunks' in chunk)) {
        out.push((chunk as { value: unknown }).value);
      } else {
        out.push(...extractParamsFromSql(chunk));
      }
    }
    return out;
  }

  function makeExecutor() {
    const exec = {
      execute: async (query: unknown) => {
        const params = extractParamsFromSql(query);
        const lockKey = params.find((p) => typeof p === 'string' && p.startsWith('hr-manager-graph:'));
        if (typeof lockKey === 'string') {
          state.advisoryLocks.push(lockKey);
        }
        return { rows: [] };
      },
      insert: (table: unknown) => {
        const tableName = getTableName(table);
        return {
          values: (val: Record<string, unknown>) => {
            const doInsert = () => {
              if (tableName === 'audit_events') {
                state.audits.push({
                  action: String(val.action),
                  targetType: String(val.targetType),
                  targetId: (val.targetId as string | null) ?? null,
                  metadata: (val.metadata as Record<string, unknown>) ?? {},
                  actorUserId: (val.actorUserId as string | null) ?? null,
                });
                return [{ id: nextUuid() }];
              }
              if (tableName === 'hr_employees') {
                const now = new Date();
                const row: EmployeeRow = {
                  id: nextUuid(),
                  companyId: String(val.companyId),
                  userId: (val.userId as string | null) ?? null,
                  employeeCode: String(val.employeeCode),
                  biometricUserId: (val.biometricUserId as string | null) ?? null,
                  fullName: String(val.fullName),
                  workEmail: (val.workEmail as string | null) ?? null,
                  personalEmail: (val.personalEmail as string | null) ?? null,
                  phone: (val.phone as string | null) ?? null,
                  alternatePhone: (val.alternatePhone as string | null) ?? null,
                  emergencyContactName: (val.emergencyContactName as string | null) ?? null,
                  emergencyContactPhone: (val.emergencyContactPhone as string | null) ?? null,
                  emergencyContactRelation: (val.emergencyContactRelation as string | null) ?? null,
                  dateOfBirth: (val.dateOfBirth as string | null) ?? null,
                  gender: (val.gender as string | null) ?? null,
                  currentAddress: (val.currentAddress as string | null) ?? null,
                  permanentAddress: (val.permanentAddress as string | null) ?? null,
                  branchId: (val.branchId as string | null) ?? null,
                  departmentId: (val.departmentId as string | null) ?? null,
                  designationId: (val.designationId as string | null) ?? null,
                  reportingManagerEmployeeId:
                    (val.reportingManagerEmployeeId as string | null) ?? null,
                  defaultShiftId: (val.defaultShiftId as string | null) ?? null,
                  employmentType: String(val.employmentType ?? 'permanent'),
                  employmentStatus: String(val.employmentStatus ?? 'active'),
                  joiningDate: String(val.joiningDate),
                  probationEndDate: (val.probationEndDate as string | null) ?? null,
                  confirmationDate: (val.confirmationDate as string | null) ?? null,
                  resignationDate: (val.resignationDate as string | null) ?? null,
                  exitDate: (val.exitDate as string | null) ?? null,
                  pan: (val.pan as string | null) ?? null,
                  aadhaarLast4: (val.aadhaarLast4 as string | null) ?? null,
                  pfUan: (val.pfUan as string | null) ?? null,
                  esicNumber: (val.esicNumber as string | null) ?? null,
                  bankAccountHolderName: (val.bankAccountHolderName as string | null) ?? null,
                  bankName: (val.bankName as string | null) ?? null,
                  bankBranch: (val.bankBranch as string | null) ?? null,
                  bankAccountNumber: (val.bankAccountNumber as string | null) ?? null,
                  bankIfscCode: (val.bankIfscCode as string | null) ?? null,
                  upiId: (val.upiId as string | null) ?? null,
                  bankVerificationStatus: String(val.bankVerificationStatus ?? 'unprovided'),
                  bankUpdatedByUserId: (val.bankUpdatedByUserId as string | null) ?? null,
                  bankVerifiedByUserId: (val.bankVerifiedByUserId as string | null) ?? null,
                  bankVerifiedAt: (val.bankVerifiedAt as Date | null) ?? null,
                  notes: (val.notes as string | null) ?? null,
                  rowVersion: 1,
                  createdByUserId: (val.createdByUserId as string | null) ?? null,
                  updatedByUserId: (val.updatedByUserId as string | null) ?? null,
                  createdAt: now,
                  updatedAt: now,
                };
                state.employees.set(row.id, row);
                return [row];
              }
              return [{ id: nextUuid(), ...val }];
            };
            const promise = Promise.resolve(doInsert());
            return Object.assign(promise, {
              returning: () => promise,
              onConflictDoNothing: () => ({ returning: () => promise }),
            });
          },
        };
      },
      select: (fields?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const tableName = getTableName(table);
          const buildChain = () => {
            let whereNode: unknown = null;
            const chain = {
              leftJoin: () => chain,
              innerJoin: () => chain,
              where: (w: unknown) => {
                whereNode = w;
                return chain;
              },
              orderBy: () => chain,
              limit: () => chain,
              offset: () => chain,
              // oxlint-disable-next-line unicorn/no-thenable
              then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
                const params = extractParamsFromSql(whereNode);
                const evaluate = () => {
                  if (tableName === 'hr_shifts') {
                    const idParam = params.find(
                      (p) => typeof p === 'string' && state.shifts.has(p),
                    );
                    return idParam ? [state.shifts.get(String(idParam))!] : [...state.shifts.values()];
                  }
                  if (tableName === 'users') {
                    const userIdParam = params.find(
                      (p) => typeof p === 'string' && state.users.has(p),
                    );
                    return userIdParam ? [state.users.get(String(userIdParam))!] : [];
                  }
                  if (tableName === 'hr_employee_documents') {
                    return [];
                  }
                  if (tableName === 'hr_employees') {
                    if (fields && 'total' in fields) {
                      return [{ total: 0 }];
                    }
                    const employees = [...state.employees.values()];
                    // Check if querying by employee id, userId, biometricUserId, or employeeCode
                    const matchedById = employees.find((e) => params.includes(e.id));
                    const matchedByCode = employees.find((e) => params.includes(e.employeeCode));
                    const matchedByBio = employees.find(
                      (e) => e.biometricUserId && params.includes(e.biometricUserId),
                    );
                    const matchedByUser = employees.find(
                      (e) => e.userId && params.includes(e.userId),
                    );
                    // Exclude self when ne(id, excludeId) is used: params contains [companyId, value, excludeId]
                    const matched = [matchedById, matchedByCode, matchedByBio, matchedByUser].find(
                      (candidate) => candidate && !(params.length >= 3 && params[2] === candidate.id),
                    );
                    if (!matched) return [];

                    if (fields && 'employee' in fields) {
                      const linkedUser = matched.userId
                        ? state.users.get(matched.userId)
                        : undefined;
                      const mgr = matched.reportingManagerEmployeeId
                        ? state.employees.get(matched.reportingManagerEmployeeId)
                        : undefined;
                      return [
                        {
                          employee: matched,
                          branchCode: null,
                          branchName: null,
                          departmentCode: null,
                          departmentName: null,
                          designationCode: null,
                          designationName: null,
                          defaultShiftCode: null,
                          defaultShiftName: null,
                          reportingManagerCode: mgr?.employeeCode ?? null,
                          reportingManagerName: mgr?.fullName ?? null,
                          linkedUserEmployeeCode: linkedUser?.employeeCode ?? null,
                          linkedUserName: linkedUser?.name ?? null,
                          linkedUserEmail: linkedUser?.email ?? null,
                          linkedUserStatus: linkedUser?.status ?? null,
                          linkedUserDisabledAt: linkedUser?.disabledAt ?? null,
                          bankUpdatedByName: null,
                          bankVerifiedByName: null,
                        },
                      ];
                    }
                    return [matched];
                  }
                  return [];
                };
                return Promise.resolve(evaluate()).then(resolve, reject);
              },
            };
            return chain;
          };
          return buildChain();
        },
      }),
      update: (table: unknown) => {
        const tableName = getTableName(table);
        return {
          set: (patch: Record<string, unknown>) => ({
            where: (w: unknown) => {
              const params = extractParamsFromSql(w);
              const doUpdate = () => {
                if (tableName === 'hr_employees') {
                  const emp = [...state.employees.values()].find((e) => params.includes(e.id));
                  if (!emp) return [];
                  const updated: EmployeeRow = {
                    ...emp,
                    ...patch,
                    rowVersion: emp.rowVersion + 1,
                    updatedAt: new Date(),
                  };
                  state.employees.set(emp.id, updated);
                  return [updated];
                }
                return [];
              };
              const p = Promise.resolve(doUpdate());
              return Object.assign(p, { returning: () => p });
            },
          }),
        };
      },
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(exec),
    };
    return exec;
  }

  return { state, db: makeExecutor() };
}

describe('HR Phase 1 service, RBAC, bank semantics, biometric & hierarchy invariants', () => {
  let fake: ReturnType<typeof createFakeHrDatabase>;
  let service: HrService;
  const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
  const readOnlyPrincipal = makePrincipal(HR_USER_ID, ['hr.employee.read']);
  const manageOnlyPrincipal = makePrincipal(HR_USER_ID, ['hr.employee.read', 'hr.employee.manage']);
  const accountantPrincipal = makePrincipal(ACCOUNTANT_USER_ID, ['hr.employee.bank.verify']);
  const adminPrincipal = makePrincipal(ADMIN_USER_ID, ['system.access.all']);

  beforeEach(() => {
    fake = createFakeHrDatabase();
    service = new HrService(fake.db as never);
  });

  it('creates employee with nullable userId, preserves leading-zero biometric ID, and blocks biometric reuse across exited staff', async () => {
    const created = await service.createEmployee(
      hrPrincipal,
      {
        employeeCode: 'TECH-001',
        fullName: 'Ramesh Field Fitter',
        employmentType: 'field_technician',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        biometricUserId: '0042',
        userId: null,
        notes: 'Internal supervisor note',
      },
      'req-1',
    );
    expect(created.userId).toBeNull();
    expect(created.biometricUserId).toBe('0042');

    // Mark TECH-001 exited
    await service.updateEmployee(
      hrPrincipal,
      created.id,
      {
        expectedVersion: created.rowVersion,
        employmentStatus: 'exited',
        exitDate: '2026-12-05',
      },
      'req-2',
    );

    // Attempt to reuse '0042' on a new employee -> 409 BIOMETRIC_ID_IN_USE naming TECH-001
    await expect(
      service.createEmployee(
        hrPrincipal,
        {
          employeeCode: 'TECH-002',
          fullName: 'Suresh Helper',
          employmentType: 'field_technician',
          employmentStatus: 'active',
          joiningDate: '2026-12-06',
          biometricUserId: '0042',
        },
        'req-3',
      ),
    ).rejects.toMatchObject({
      code: 'BIOMETRIC_ID_IN_USE',
      statusCode: 409,
      message: expect.stringContaining('TECH-001'),
    });
  });

  it('enforces user linking guards (rejects exited, rejects duplicate userId, audits link/unlink)', async () => {
    await expect(
      service.createEmployee(
        hrPrincipal,
        {
          employeeCode: 'EX-001',
          fullName: 'Exited Person',
          employmentType: 'permanent',
          employmentStatus: 'exited',
          joiningDate: '2026-11-01',
          exitDate: '2026-12-01',
          userId: LINKED_USER_ID,
        },
        'req-exit-link',
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const emp1 = await service.createEmployee(
      hrPrincipal,
      {
        employeeCode: 'EMP-10',
        fullName: 'Linked User One',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        userId: LINKED_USER_ID,
      },
      'req-link-1',
    );
    expect(fake.state.audits.some((a) => a.action === 'hr.employee.user_linked')).toBe(true);

    // Second employee cannot link the same userId
    await expect(
      service.createEmployee(
        hrPrincipal,
        {
          employeeCode: 'EMP-11',
          fullName: 'Duplicate Link',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: '2026-12-01',
          userId: LINKED_USER_ID,
        },
        'req-link-2',
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    // Unlink audits hr.employee.user_unlinked
    await service.updateEmployee(
      hrPrincipal,
      emp1.id,
      { expectedVersion: emp1.rowVersion, userId: null },
      'req-unlink',
    );
    expect(fake.state.audits.some((a) => a.action === 'hr.employee.user_unlinked')).toBe(true);
  });

  it('enforces sensitive read/write gating, masks PII in audit metadata, and audits other-person sensitive reads', async () => {
    await expect(
      service.createEmployee(
        manageOnlyPrincipal,
        {
          employeeCode: 'EMP-20',
          fullName: 'Sensitive Block',
          employmentType: 'permanent',
          employmentStatus: 'active',
          joiningDate: '2026-12-01',
          pan: 'ABCDE1234F',
        },
        'req-sens-write',
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const created = await service.createEmployee(
      hrPrincipal,
      {
        employeeCode: 'EMP-21',
        fullName: 'Sensitive Employee',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        userId: LINKED_USER_ID,
        pan: 'ABCDE1234F',
        aadhaarLast4: '4321',
        bankAccountHolderName: 'Sensitive Employee',
        bankName: 'State Bank of India',
        bankAccountNumber: '123456789012',
        bankIfscCode: 'SBIN0001234',
        notes: 'Confidential HR note',
      },
      'req-sens-create',
    );

    // Audit metadata must mask PAN & bank account number
    const createAudit = fake.state.audits.find((a) => a.action === 'hr.employee_created');
    expect(JSON.stringify(createAudit?.metadata)).not.toContain('ABCDE1234F');
    expect(JSON.stringify(createAudit?.metadata)).not.toContain('123456789012');
    expect(createAudit?.metadata.panMasked).toBe('••••••234F');
    expect(createAudit?.metadata.bankAccountNumberMasked).toBe('••••••••9012');

    // Read-only caller without sensitive permission sees omitted DTO
    const basicView = await service.getEmployee(readOnlyPrincipal, created.id, 'req-read-basic');
    expect('pan' in basicView).toBe(false);
    expect('bankAccountNumberMasked' in basicView).toBe(false);
    expect('aadhaarLast4' in basicView).toBe(false);

    // Caller with sensitive permission viewing another user's profile triggers hr.employee.sensitive_viewed audit
    const sensView = await service.getEmployee(hrPrincipal, created.id, 'req-read-sens');
    expect(sensView.bankAccountNumberMasked).toBe('••••••••9012');
    expect('bankAccountNumber' in sensView).toBe(false);
    expect(
      fake.state.audits.some(
        (a) => a.action === 'hr.employee.sensitive_viewed' && a.targetId === created.id,
      ),
    ).toBe(true);

    // GET /me returns own record with masked bank and NO notes
    const linkedPrincipal = makePrincipal(LINKED_USER_ID, []);
    const selfView = await service.getMyProfile(linkedPrincipal);
    expect(selfView).not.toBeNull();
    expect(selfView?.bankAccountNumberMasked).toBe('••••••••9012');
    expect('notes' in (selfView ?? {})).toBe(false);

    // Unlinked user gets null
    const unlinkedPrincipal = makePrincipal('99999999-9999-4999-8999-999999999999', []);
    expect(await service.getMyProfile(unlinkedPrincipal)).toBeNull();
  });

  it('implements strict bank PATCH semantics & segregation-of-duties verification', async () => {
    const emp = await service.createEmployee(
      hrPrincipal,
      {
        employeeCode: 'EMP-30',
        fullName: 'Bank Test',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        bankAccountHolderName: 'Bank Test',
        bankName: 'HDFC Bank',
        bankAccountNumber: '123456789012',
        bankIfscCode: 'HDFC0001234',
      },
      'req-bank-1',
    );
    expect(emp.bankVerificationStatus).toBe('pending_verification');

    // hr_manager cannot verify (lacks permission); non-admin updater cannot self-verify
    expect(hrManagerPermissionCodes).not.toContain('hr.employee.bank.verify');
    const hrPlusVerify = makePrincipal(HR_USER_ID, [
      ...hrManagerPermissionCodes,
      'hr.employee.bank.verify',
    ]);
    await expect(
      service.verifyEmployeeBank(hrPlusVerify, emp.id, 'req-self-verify'),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Accountant verifies successfully -> verified (without leaking sensitive DTO fields to non-sensitive verifier)
    const verified = await service.verifyEmployeeBank(
      accountantPrincipal,
      emp.id,
      'req-acc-verify',
    );
    expect(verified.pan).toBeUndefined();
    expect(verified.bankVerificationStatus).toBeUndefined();
    expect(fake.state.audits.some((a) => a.action === 'hr.employee.bank_verified')).toBe(true);

    const verifiedDetail = await service.getEmployee(hrPrincipal, emp.id, 'req-hr-read-verified');
    expect(verifiedDetail.bankVerificationStatus).toBe('verified');

    // Mask pattern rejected with 422 INVALID_MASKED_BANK_VALUE
    await expect(
      service.updateEmployee(
        hrPrincipal,
        emp.id,
        {
          expectedVersion: verified.rowVersion,
          bankAccountNumber: '••••••••9012',
        },
        'req-mask-reject',
      ),
    ).rejects.toMatchObject({ code: 'INVALID_MASKED_BANK_VALUE', statusCode: 422 });

    // Normalized identical values do NOT reset verification
    const normalizedPatch = await service.updateEmployee(
      hrPrincipal,
      emp.id,
      {
        expectedVersion: verified.rowVersion,
        bankAccountNumber: ' 1234 5678 9012 ',
        bankIfscCode: 'hdfc0001234',
      },
      'req-norm-same',
    );
    expect(normalizedPatch.bankVerificationStatus).toBe('verified');

    // Real bank change resets to pending_verification & sets bankUpdatedByUserId
    const changedBank = await service.updateEmployee(
      hrPrincipal,
      emp.id,
      {
        expectedVersion: normalizedPatch.rowVersion,
        bankAccountNumber: '999988887777',
      },
      'req-bank-change',
    );
    expect(changedBank.bankVerificationStatus).toBe('pending_verification');
    expect(changedBank.bankUpdatedByUserId).toBe(HR_USER_ID);

    // Explicit empty clears all bank fields -> unprovided
    const cleared = await service.updateEmployee(
      hrPrincipal,
      emp.id,
      {
        expectedVersion: changedBank.rowVersion,
        bankAccountHolderName: '',
        bankName: '',
        bankAccountNumber: '',
        bankIfscCode: '',
      },
      'req-bank-clear',
    );
    expect(cleared.bankVerificationStatus).toBe('unprovided');

    // System admin self-update + self-verify sets administratorOverride: true
    const adminCreated = await service.createEmployee(
      adminPrincipal,
      {
        employeeCode: 'EMP-31',
        fullName: 'Admin Bank',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        bankAccountHolderName: 'Admin Bank',
        bankName: 'ICICI',
        bankAccountNumber: '111122223333',
        bankIfscCode: 'ICIC0001234',
      },
      'req-adm-bank',
    );
    const adminVerified = await service.verifyEmployeeBank(
      adminPrincipal,
      adminCreated.id,
      'req-adm-verify',
    );
    expect(adminVerified.bankVerificationStatus).toBe('verified');
    const overrideAudit = fake.state.audits.find(
      (a) => a.action === 'hr.employee.bank_verified' && a.targetId === adminCreated.id,
    );
    expect(overrideAudit?.metadata.administratorOverride).toBe(true);
  });

  it('acquires reporting-manager advisory lock, blocks self-links/cycles, and enforces shift/timeline rules', async () => {
    const mgr = await service.createEmployee(
      hrPrincipal,
      {
        employeeCode: 'MGR-1',
        fullName: 'Manager One',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
      },
      'req-mgr',
    );
    const report = await service.createEmployee(
      hrPrincipal,
      {
        employeeCode: 'REP-1',
        fullName: 'Report One',
        employmentType: 'permanent',
        employmentStatus: 'active',
        joiningDate: '2026-12-01',
        reportingManagerEmployeeId: mgr.id,
      },
      'req-rep',
    );
    expect(fake.state.advisoryLocks).toContain(`hr-manager-graph:${COMPANY_ID}`);

    // Self-link rejected
    await expect(
      service.updateEmployee(
        hrPrincipal,
        mgr.id,
        { expectedVersion: mgr.rowVersion, reportingManagerEmployeeId: mgr.id },
        'req-self-mgr',
      ),
    ).rejects.toMatchObject({ statusCode: 422 });

    // Multi-hop cycle (MGR-1 -> REP-1 -> MGR-1) rejected
    await expect(
      service.updateEmployee(
        hrPrincipal,
        mgr.id,
        { expectedVersion: mgr.rowVersion, reportingManagerEmployeeId: report.id },
        'req-cycle-mgr',
      ),
    ).rejects.toMatchObject({ statusCode: 422 });

    // Default shift deactivation blocked with 409 DEFAULT_SHIFT_CANNOT_BE_DEACTIVATED
    await expect(
      service.toggleShiftActive(hrPrincipal, SHIFT_ID, { expectedVersion: 1 }, 'req-shift-def'),
    ).rejects.toMatchObject({
      code: 'DEFAULT_SHIFT_CANNOT_BE_DEACTIVATED',
      statusCode: 409,
    });

    // Shift & timeline Zod schemas reject invalid times, missing exitDate, and resignationDate < joiningDate
    expect(
      hrShiftCreateSchema.safeParse({
        code: 'BAD-SHIFT',
        name: 'Bad Shift',
        startTime: '18:00',
        endTime: '09:00',
        isOvernight: false,
      }).success,
    ).toBe(false);

    expect(
      hrEmployeeCreateSchema.safeParse({
        employeeCode: 'BAD-EXIT',
        fullName: 'No Exit Date',
        joiningDate: '2026-12-01',
        employmentStatus: 'exited',
      }).success,
    ).toBe(false);

    expect(
      hrEmployeeCreateSchema.safeParse({
        employeeCode: 'BAD-RES',
        fullName: 'Bad Resignation',
        joiningDate: '2026-12-10',
        resignationDate: '2026-12-01',
      }).success,
    ).toBe(false);
  });

  it('enforces GET /linkable-users requires hr.employee.manage (403 for read-only) and module gate', async () => {
    vi.spyOn(authService, 'authenticateToken').mockResolvedValue(readOnlyPrincipal);

    const app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use('/api/v1/hr', requireEnabledModule('hr'), createHrRouter());
    app.use(errorHandler);

    const res = await request(app)
      .get('/api/v1/hr/employees/linkable-users')
      .set('Cookie', [`${sessionCookieName}=tok`, `${csrfCookieName}=csrf`]);
    expect(res.status).toBe(403);

    // Module disabled returns 404 MODULE_DISABLED
    const prevHr = activeCompanyProfile.enabledModules.hr;
    (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = false;
    try {
      const disabledRes = await request(app)
        .get('/api/v1/hr/me')
        .set('Cookie', [`${sessionCookieName}=tok`]);
      expect(disabledRes.status).toBe(404);
      expect(disabledRes.body.error.code).toBe('MODULE_DISABLED');
    } finally {
      (activeCompanyProfile.enabledModules as CompanyProfile['enabledModules']).hr = prevHr;
    }

    expect(
      resolveBankStateForPatch(
        {
          bankAccountHolderName: 'A',
          bankName: 'B',
          bankBranch: null,
          bankAccountNumber: '12345678',
          bankIfscCode: 'SBIN0001234',
          upiId: null,
          bankVerificationStatus: 'verified',
          bankUpdatedByUserId: HR_USER_ID,
          bankVerifiedByUserId: ACCOUNTANT_USER_ID,
          bankVerifiedAt: new Date(),
        },
        {},
        HR_USER_ID,
      ).bankChanged,
    ).toBe(false);

    expect(
      sanitizeEmployeeAuditChanges(['pan', 'bankAccountNumber'], {
        pan: 'ABCDE1234F',
        bankAccountNumber: '123456789012',
      }),
    ).toEqual({
      changedFields: ['pan', 'bankAccountNumber'],
      panMasked: '••••••234F',
      bankAccountNumberMasked: '••••••••9012',
    });
    expect(hrService).toBeDefined();
    expect(AppError).toBeDefined();
  });
});
