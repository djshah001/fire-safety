import { describe, expect, it } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { getApiErrorMessage } from '../src/api/client';
import type { UploadPolicyEntry } from '../src/api/platform';
import { validateFilesAgainstPolicy } from '../src/hooks/useFileUpload';

const pdfPolicy: UploadPolicyEntry = {
  key: 'engineeringPdf',
  label: 'Design Package PDF',
  allowedMimeTypes: ['application/pdf'],
  allowedExtensions: ['.pdf'],
  accept: '.pdf',
  maxFileBytes: 1024,
  maxFiles: 1,
};

describe('useFileUpload helpers & error mapping', () => {
  it('validates file type, size, and count against server policy', () => {
    const valid = new File([new Uint8Array(100)], 'drawing.pdf', { type: 'application/pdf' });
    const wrongExt = new File([new Uint8Array(100)], 'script.html', { type: 'text/html' });
    const tooLarge = new File([new Uint8Array(2048)], 'big.pdf', { type: 'application/pdf' });

    expect(validateFilesAgainstPolicy([valid], pdfPolicy)).toBeNull();
    expect(validateFilesAgainstPolicy([valid, valid], pdfPolicy)).toContain('at most 1 file');
    expect(validateFilesAgainstPolicy([wrongExt], pdfPolicy)).toContain('Unsupported file type');
    expect(validateFilesAgainstPolicy([tooLarge], pdfPolicy)).toContain('File size must be');
  });

  it('maps HTTP 413, 415, 429, 507 upload failures cleanly', () => {
    const makeErr = (status: number) =>
      new AxiosError(
        'Request failed',
        'ERR_BAD_RESPONSE',
        undefined,
        undefined,
        {
          status,
          statusText: 'Error',
          headers: new AxiosHeaders(),
          config: { headers: new AxiosHeaders() },
          data: {},
        },
      );

    expect(getApiErrorMessage(makeErr(413))).toContain('maximum allowed size');
    expect(getApiErrorMessage(makeErr(415))).toContain('rejected');
    expect(getApiErrorMessage(makeErr(429))).toContain('limit reached');
    expect(getApiErrorMessage(makeErr(507))).toContain('storage capacity');
  });
});
