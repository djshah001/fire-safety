import { env } from '../../config/env.js';

export type UploadPolicyKey =
  | 'companyFullLetterhead'
  | 'companyFullFooter'
  | 'companyBrochurePage'
  | 'companyLogo'
  | 'companySignature'
  | 'companyStamp'
  | 'crmAttachment'
  | 'crmImport'
  | 'masterImport'
  | 'dataExchangeImport'
  | 'boqExcelImport'
  | 'engineeringCad'
  | 'engineeringPdf'
  | 'engineeringSurvey'
  | 'vendorDocument'
  | 'publicOnboardingDocument'
  | 'financeProof'
  | 'inventoryPod'
  | 'projectEvidence'
  | 'amcVisitPhoto'
  | 'hr_kyc'
  | 'hr_attendance_photo'
  | 'hr_leave_attachment';

export type UploadPolicySpec = {
  key: UploadPolicyKey;
  label: string;
  allowedMimeTypes: ReadonlySet<string>;
  allowedExtensions: readonly string[];
  maxFileBytes: number;
  maxFileBytesByExtension?: Readonly<Record<string, number>>;
  maxFiles: number;
};

const MIB = 1024 * 1024;

export const UPLOAD_POLICIES: Readonly<Record<UploadPolicyKey, UploadPolicySpec>> = {
  companyFullLetterhead: {
    key: 'companyFullLetterhead',
    label: 'Full Letterhead Banner',
    allowedMimeTypes: new Set(['image/png', 'image/jpeg', 'image/webp']),
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  companyFullFooter: {
    key: 'companyFullFooter',
    label: 'Full Footer Banner',
    allowedMimeTypes: new Set(['image/png', 'image/jpeg', 'image/webp']),
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  companyBrochurePage: {
    key: 'companyBrochurePage',
    label: 'Brochure Cover / Back Page',
    allowedMimeTypes: new Set(['image/png', 'image/jpeg', 'image/webp']),
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  companyLogo: {
    key: 'companyLogo',
    label: 'Company Logo',
    allowedMimeTypes: new Set(['image/png', 'image/jpeg', 'image/webp']),
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  companySignature: {
    key: 'companySignature',
    label: 'Authorized Signature',
    allowedMimeTypes: new Set(['image/png', 'image/jpeg', 'image/webp']),
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  companyStamp: {
    key: 'companyStamp',
    label: 'Company Stamp',
    allowedMimeTypes: new Set(['image/png', 'image/jpeg', 'image/webp']),
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  crmAttachment: {
    key: 'crmAttachment',
    label: 'Opportunity Attachment',
    allowedMimeTypes: new Set([
      'application/pdf',
      'image/jpeg',
      'image/png',
      'application/acad',
      'application/x-acad',
      'application/autocad_dwg',
      'application/dwg',
      'application/dxf',
      'image/vnd.dwg',
      'image/vnd.dxf',
      'application/octet-stream',
    ]),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.dwg', '.dxf'],
    maxFileBytes: 20 * MIB,
    maxFileBytesByExtension: {
      '.pdf': 20 * MIB,
      '.jpg': 20 * MIB,
      '.jpeg': 20 * MIB,
      '.png': 20 * MIB,
      '.dwg': 100 * MIB,
      '.dxf': 100 * MIB,
    },
    maxFiles: 10,
  },
  crmImport: {
    key: 'crmImport',
    label: 'CRM Excel Import',
    allowedMimeTypes: new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ]),
    allowedExtensions: ['.xlsx'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  masterImport: {
    key: 'masterImport',
    label: 'Master Excel Import',
    allowedMimeTypes: new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ]),
    allowedExtensions: ['.xlsx'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  dataExchangeImport: {
    key: 'dataExchangeImport',
    label: 'Data Exchange Workbook',
    allowedMimeTypes: new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ]),
    allowedExtensions: ['.xlsx'],
    maxFileBytes: 5 * MIB,
    maxFiles: 1,
  },
  boqExcelImport: {
    key: 'boqExcelImport',
    label: 'BOQ Excel Import',
    allowedMimeTypes: new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ]),
    allowedExtensions: ['.xlsx'],
    maxFileBytes: 10 * MIB,
    maxFiles: 1,
  },
  engineeringCad: {
    key: 'engineeringCad',
    label: 'CAD Drawing',
    allowedMimeTypes: new Set([
      'application/acad',
      'application/x-acad',
      'application/autocad_dwg',
      'application/dwg',
      'application/dxf',
      'image/vnd.dwg',
      'image/vnd.dxf',
      'application/octet-stream',
    ]),
    allowedExtensions: ['.dwg', '.dxf', '.dwf'],
    maxFileBytes: 100 * MIB,
    maxFiles: 1,
  },
  engineeringPdf: {
    key: 'engineeringPdf',
    label: 'Design Package PDF',
    allowedMimeTypes: new Set(['application/pdf']),
    allowedExtensions: ['.pdf'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  engineeringSurvey: {
    key: 'engineeringSurvey',
    label: 'Site Survey Document',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  vendorDocument: {
    key: 'vendorDocument',
    label: 'Vendor Document',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  publicOnboardingDocument: {
    key: 'publicOnboardingDocument',
    label: 'Vendor Onboarding Document',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  financeProof: {
    key: 'financeProof',
    label: 'Payment / Bill Proof',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  inventoryPod: {
    key: 'inventoryPod',
    label: 'Delivery POD Photo',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  projectEvidence: {
    key: 'projectEvidence',
    label: 'Project Document / Site Evidence',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  amcVisitPhoto: {
    key: 'amcVisitPhoto',
    label: 'AMC Visit Photo',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 20 * MIB,
    maxFiles: 5,
  },
  hr_kyc: {
    key: 'hr_kyc',
    label: 'HR Employee KYC Document',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 20 * MIB,
    maxFiles: 1,
  },
  hr_attendance_photo: {
    key: 'hr_attendance_photo',
    label: 'HR Attendance Field Photo',
    allowedMimeTypes: new Set(['image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 10 * MIB,
    maxFiles: 1,
  },
  hr_leave_attachment: {
    key: 'hr_leave_attachment',
    label: 'HR Leave Supporting Document',
    allowedMimeTypes: new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.webp'],
    maxFileBytes: 10 * MIB,
    maxFiles: 1,
  },
};

export type PublicUploadPolicyPayload = {
  policies: Record<
    UploadPolicyKey,
    {
      key: UploadPolicyKey;
      label: string;
      allowedMimeTypes: string[];
      allowedExtensions: string[];
      accept: string;
      maxFileBytes: number;
      maxFileBytesByExtension?: Record<string, number>;
      maxFiles: number;
    }
  >;
  quotas: {
    maxConcurrentPerUser: number;
    dailyMaxFilesPerUser: number;
    dailyMaxBytesPerUser: number;
  };
  avMode: 'disabled' | 'clamav' | 'hook';
};

export function getPublicUploadPolicy(): PublicUploadPolicyPayload {
  const entries = Object.values(UPLOAD_POLICIES).map((policy) => [
    policy.key,
    {
      key: policy.key,
      label: policy.label,
      allowedMimeTypes: [...policy.allowedMimeTypes],
      allowedExtensions: [...policy.allowedExtensions],
      accept: policy.allowedExtensions.join(','),
      maxFileBytes: policy.maxFileBytes,
      ...(policy.maxFileBytesByExtension
        ? { maxFileBytesByExtension: { ...policy.maxFileBytesByExtension } }
        : {}),
      maxFiles: policy.maxFiles,
    },
  ]);

  return {
    policies: Object.fromEntries(entries) as PublicUploadPolicyPayload['policies'],
    quotas: {
      maxConcurrentPerUser: env.UPLOAD_USER_MAX_CONCURRENT,
      dailyMaxFilesPerUser: env.UPLOAD_USER_DAILY_QUOTA_FILES,
      dailyMaxBytesPerUser: env.UPLOAD_USER_DAILY_QUOTA_BYTES,
    },
    avMode: env.UPLOAD_AV_MODE,
  };
}
