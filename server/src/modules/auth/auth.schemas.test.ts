import { describe, expect, it } from 'vitest';
import {
  changePasswordSchema,
  loginSchema,
  passwordResetConfirmSchema,
  passwordSchema,
} from './auth.schemas.js';
import { adminPasswordResetSchema, createUserSchema } from '../admin/admin.schemas.js';

describe('employee password length policy (6 to 8 characters)', () => {
  it('accepts 6 to 8 character passwords with uppercase, lowercase, and digit', () => {
    expect(passwordSchema.safeParse('Abc123').success).toBe(true);
    expect(passwordSchema.safeParse('Abcd123').success).toBe(true);
    expect(passwordSchema.safeParse('Abcd1234').success).toBe(true);
  });

  it('rejects passwords shorter than 6 or longer than 8 characters', () => {
    expect(passwordSchema.safeParse('Abc12').success).toBe(false);
    expect(passwordSchema.safeParse('Abcde1234').success).toBe(false);
    expect(passwordSchema.safeParse('LegacyLongPassword123').success).toBe(false);
  });

  it('applies 6 to 8 character validation across admin and auth password mutations without breaking login', () => {
    const validUser = createUserSchema.safeParse({
      name: 'Aarav Mehta',
      email: 'aarav@example.test',
      temporaryPassword: 'Temp12A',
      roleIds: ['10000000-0000-4000-8000-000000000001'],
    });
    expect(validUser.success).toBe(true);

    const tooLongUser = createUserSchema.safeParse({
      name: 'Aarav Mehta',
      email: 'aarav@example.test',
      temporaryPassword: 'TooLongPass12',
      roleIds: ['10000000-0000-4000-8000-000000000001'],
    });
    expect(tooLongUser.success).toBe(false);

    expect(
      adminPasswordResetSchema.safeParse({
        rowVersion: 1,
        temporaryPassword: 'Reset9A',
        reason: 'Employee forgot password',
      }).success,
    ).toBe(true);

    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'LegacyLongPassword123',
        password: 'NewPass1',
      }).success,
    ).toBe(true);

    expect(
      passwordResetConfirmSchema.safeParse({
        token: 'a'.repeat(32),
        password: 'Reset123',
      }).success,
    ).toBe(true);

    expect(
      loginSchema.safeParse({
        email: 'aarav@example.test',
        password: 'LegacyLongPassword123',
      }).success,
    ).toBe(true);
  });
});
