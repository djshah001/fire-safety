import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../core/errors/appError.js';
import { resolvePrivateDocumentPath, sanitizeEntityFolderSlug } from './folderResolver.js';
import { resolvePrivateFile } from './localFileStorage.js';

describe('local private file storage', () => {
  it('resolves legacy flat UUID storage names and new hierarchical subfolder keys inside uploads root', () => {
    const legacy = resolvePrivateFile('00000000-0000-4000-8000-000000000000.pdf');
    expect(path.basename(legacy)).toBe('00000000-0000-4000-8000-000000000000.pdf');
    expect(path.basename(path.dirname(legacy))).toBe('uploads');

    const nested = resolvePrivateFile('Reliance_Retail_Pvt_Ltd/quotations/00000000-0000-4000-8000-000000000001.pdf');
    expect(nested).toContain(path.join('Reliance_Retail_Pvt_Ltd', 'quotations', '00000000-0000-4000-8000-000000000001.pdf'));

    const hrKyc = resolvePrivateFile('EMP_001_Aarav/hr_kyc/00000000-0000-4000-8000-000000000003.pdf');
    expect(hrKyc).toContain(path.join('EMP_001_Aarav', 'hr_kyc', '00000000-0000-4000-8000-000000000003.pdf'));

    const hrAtt = resolvePrivateFile('EMP_001_Aarav/hr_attendance/00000000-0000-4000-8000-000000000004.jpg');
    expect(hrAtt).toContain(path.join('EMP_001_Aarav', 'hr_attendance', '00000000-0000-4000-8000-000000000004.jpg'));
  });

  it('rejects traversal, client-supplied flat names, and unallowlisted subfolders', () => {
    expect(() => resolvePrivateFile('../outside.pdf')).toThrow(AppError);
    expect(() => resolvePrivateFile('customer-file.pdf')).toThrow(AppError);
    expect(() => resolvePrivateFile('Reliance/etc/00000000-0000-4000-8000-000000000001.pdf')).toThrow(AppError);
    expect(() => resolvePrivateFile('../../quotations/00000000-0000-4000-8000-000000000001.pdf')).toThrow(AppError);
  });

  it('sanitizes entity folder slugs and builds valid hierarchical storage keys', async () => {
    expect(sanitizeEntityFolderSlug('  ABC   Industries / Unit-2 (West)!  ')).toBe('ABC_Industries_Unit_2_West');
    expect(sanitizeEntityFolderSlug('..')).toBe('Unassigned');

    const resolved = await resolvePrivateDocumentPath({
      entityName: 'Apex Pharma Pvt. Ltd.',
      subfolder: 'design',
      generatedFilename: '00000000-0000-4000-8000-000000000002.dwg',
    });
    expect(resolved.storageName).toBe('Apex_Pharma_Pvt_Ltd/design/00000000-0000-4000-8000-000000000002.dwg');
    expect(resolved.absolutePath).toContain(path.join('Apex_Pharma_Pvt_Ltd', 'design', '00000000-0000-4000-8000-000000000002.dwg'));
  });
});
