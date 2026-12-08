import { z } from 'zod';
import { DATA_EXCHANGE_MODULE_KEYS } from './dataExchange.types.js';

export const MAX_IMPORT_ROWS = 500;
export const MAX_EXPORT_ROWS = 5000;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_DECOMPRESSED_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 200;
export const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const moduleParamsSchema = z.object({
  module: z.enum(DATA_EXCHANGE_MODULE_KEYS),
});

export const importQuerySchema = z.object({
  dryRun: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .optional()
    .transform((value) => {
      if (value === undefined) return true;
      return value === true || value === 'true';
    }),
  confirmAdminGrant: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .optional()
    .transform((value) => value === true || value === 'true'),
});

export const CODE_REGEX = /^[A-Za-z0-9_-]+$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const PHONE_10_DIGIT_REGEX = /^\d{10}$/;
export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const CURRENCY_REGEX = /^[A-Z]{3}$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const DECIMAL_4_REGEX = /^\d{1,14}(?:\.\d{1,4})?$/;
export const DECIMAL_2_REGEX = /^\d{1,14}(?:\.\d{1,2})?$/;

export const optionalTrimmedText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((val) => {
      const trimmed = val?.trim();
      return trimmed ? trimmed : undefined;
    });

export const optionalUppercaseText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((val) => {
      const trimmed = val?.trim().toUpperCase();
      return trimmed ? trimmed : undefined;
    });
