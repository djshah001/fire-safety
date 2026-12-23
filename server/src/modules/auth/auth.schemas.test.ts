import { describe, expect, it } from 'vitest';
import {
  changePasswordSchema,
  loginSchema,
  passwordResetConfirmSchema,
  passwordSchema,
} from './auth.schemas.js';
import { adminPasswordResetSchema, createUserSchema } from '../admin/admin.schemas.js';

describe('employee password length policy (8 to 128 characters)', () => {
  it('accepts 8 to 128 character passwords with uppercase, lowercase, and digit', () => {
    expect(passwordSchema.safeParse('Abcd1234').success).toBe(true);
    expect(passwordSchema.safeParse('StrongPassword123').success).toBe(true);
    expect(passwordSchema.safeParse(`Ab1${'x'.repeat(125)}`).success).toBe(true);
  });

  it('rejects passwords shorter than 8 or longer than 128 characters', () => {
    expect(passwordSchema.safeParse('Abc123').success).toBe(false);
    expect(passwordSchema.safeParse('Abcd123').success).toBe(false);
    expect(passwordSchema.safeParse(`Ab1${'x'.repeat(126)}`).success).toBe(false);
  });

  it('applies 8 to 128 character validation across admin and auth password mutations without breaking login', () => {
    const validUser = createUserSchema.safeParse({
      name: 'Aarav Mehta',
      email: 'aarav@example.test',
      temporaryPassword: 'Temp12A8',
      roleIds: ['10000000-0000-4000-8000-000000000001'],
    });
    expect(validUser.success).toBe(true);

    const tooLongUser = createUserSchema.safeParse({
      name: 'Aarav Mehta',
      email: 'aarav@example.test',
      temporaryPassword: `TooLong1${'a'.repeat(121)}`,
      roleIds: ['10000000-0000-4000-8000-000000000001'],
    });
    expect(tooLongUser.success).toBe(false);

    expect(
      adminPasswordResetSchema.safeParse({
        rowVersion: 1,
        temporaryPassword: 'Reset9A8',
        reason: 'Employee forgot password',
      }).success,
    ).toBe(true);

    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'Legacy6',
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
        password: 'Legacy6',
      }).success,
    ).toBe(true);
  });
});
