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

  it('enforces per-extension limits (20 MiB PDF vs 100 MiB .dwg/.dxf) on crmAttachment policy', () => {
    const crmPolicy: UploadPolicyEntry = {
      key: 'crmAttachment',
      label: 'Opportunity Document / CAD',
      allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'application/acad', 'application/dxf'],
      allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.dwg', '.dxf'],
      accept: '.pdf,.jpg,.jpeg,.png,.dwg,.dxf',
      maxFileBytes: 100 * 1024 * 1024,
      maxFileBytesByExtension: {
        '.pdf': 20 * 1024 * 1024,
        '.jpg': 20 * 1024 * 1024,
        '.jpeg': 20 * 1024 * 1024,
        '.png': 20 * 1024 * 1024,
        '.dwg': 100 * 1024 * 1024,
        '.dxf': 100 * 1024 * 1024,
      },
      maxFiles: 10,
    };

    const bigPdf = new File([new Uint8Array(10)], 'large.pdf', { type: 'application/pdf' });
    Object.defineProperty(bigPdf, 'size', { value: 25 * 1024 * 1024 });
    expect(validateFilesAgainstPolicy([bigPdf], crmPolicy)).toContain('20.0 MiB');

    const validDwg = new File([new Uint8Array(10)], 'layout.dwg', { type: '' });
    Object.defineProperty(validDwg, 'size', { value: 25 * 1024 * 1024 });
    expect(validateFilesAgainstPolicy([validDwg], crmPolicy)).toBeNull();

    const oversizedDxf = new File([new Uint8Array(10)], 'huge.dxf', { type: 'application/dxf' });
    Object.defineProperty(oversizedDxf, 'size', { value: 105 * 1024 * 1024 });
    expect(validateFilesAgainstPolicy([oversizedDxf], crmPolicy)).toContain('100.0 MiB');

    const octetDwg = new File([new Uint8Array(10)], 'layout.dwg', { type: 'application/octet-stream' });
    Object.defineProperty(octetDwg, 'size', { value: 1024 });
    expect(validateFilesAgainstPolicy([octetDwg], crmPolicy)).toBeNull();
  });
});
