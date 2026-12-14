import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  Clock3,
  Download,
  Edit,
  Eye,
  FileCheck,
  Mail,
  Phone,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  archiveHrEmployeeDocument,
  canManageHrDocuments,
  canManageHrEmployees,
  canReadHrDocuments,
  canReadHrSensitive,
  canVerifyHrBank,
  hrEmployeeDetailQuery,
  hrEmployeeDocumentsQuery,
  hrEmployeeDocumentUrl,
  verifyHrEmployeeBank,
  type HrDocumentType,
  type HrEmployeeDetail,
  type HrEmployeeDocument,
} from '@/api/hr';
import { isImageFile, UploadedFilePreviewDialog } from '@/components/ImagePreview';
import { UploadDropzone } from '@/components/UploadDropzone';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useFileUpload } from '@/hooks/useFileUpload';

const HR_DOCUMENT_TYPE_LABELS: Record<HrDocumentType, string> = {
  offer_letter: 'Offer Letter',
  appointment_letter: 'Appointment Letter',
  pan_card: 'PAN Card',
  aadhaar_card: 'Aadhaar Card',
  cancelled_cheque: 'Cancelled Cheque',
  safety_certificate: 'Safety Certificate',
  police_verification: 'Police Verification',
  experience_letter: 'Experience Letter',
  other: 'Other Document',
};

export function HrEmployeeDetailSheet({
  employeeId,
  open,
  onOpenChange,
  onEdit,
}: {
  employeeId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: (employee: HrEmployeeDetail) => void;
}) {
  const queryClient = useQueryClient();
  const { data: currentUser } = useQuery(currentUserQuery);
  const perms = currentUser?.permissions;

  const canManage = canManageHrEmployees(perms);
  const canSensitive = canReadHrSensitive(perms);
  const canVerifyBank = canVerifyHrBank(perms);
  const canReadDocs = canReadHrDocuments(perms);
  const canManageDocs = canManageHrDocuments(perms);

  const detailQuery = useQuery({
    ...hrEmployeeDetailQuery(employeeId ?? undefined),
    enabled: open && Boolean(employeeId),
  });
  const docsQuery = useQuery({
    ...hrEmployeeDocumentsQuery(employeeId ?? undefined, open && canReadDocs),
  });

  const employee = detailQuery.data;
  const documents = docsQuery.data ?? [];

  const [activeTab, setActiveTab] = useState<'overview' | 'sensitive' | 'documents'>('overview');
  const [verifyDialogOpen, setVerifyDialogOpen] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const [docType, setDocType] = useState<HrDocumentType>('pan_card');
  const [docTitle, setDocTitle] = useState('');
  const [docIssuedDate, setDocIssuedDate] = useState('');
  const [docExpiryDate, setDocExpiryDate] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);

  const [previewDoc, setPreviewDoc] = useState<HrEmployeeDocument | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<HrEmployeeDocument | null>(null);

  const fileUpload = useFileUpload({ policyKey: 'hr_kyc' });

  const verifyBankMutation = useMutation({
    mutationFn: () => verifyHrEmployeeBank(employee!.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['hr', 'employees'] }),
        queryClient.invalidateQueries({ queryKey: ['hr', 'employees', 'detail', employee?.id] }),
      ]);
      toast.success('Salary bank account verified.');
      setVerifyDialogOpen(false);
      setVerifyError(null);
    },
    onError: (err) => {
      setVerifyError(getApiErrorMessage(err, 'Failed to verify bank account.'));
    },
  });

  const archiveDocMutation = useMutation({
    mutationFn: (docId: string) => archiveHrEmployeeDocument(employee!.id, docId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['hr', 'employees', employee?.id ?? '', 'documents'],
      });
      toast.success('KYC document archived.');
      setArchiveTarget(null);
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to archive document.'));
    },
  });

  const handleUploadSubmit = async () => {
    if (!employee || selectedFiles.length === 0 || !docTitle.trim()) return;
    try {
      await fileUpload.upload({
        url: `/hr/employees/${employee.id}/documents`,
        files: selectedFiles,
        extraFields: {
          documentType: docType,
          title: docTitle.trim(),
          ...(docIssuedDate ? { issuedDate: docIssuedDate } : {}),
          ...(docExpiryDate ? { expiryDate: docExpiryDate } : {}),
        },
      });
      await queryClient.invalidateQueries({
        queryKey: ['hr', 'employees', employee.id, 'documents'],
      });
      toast.success('KYC document uploaded.');
      setUploadDialogOpen(false);
      setSelectedFiles([]);
      setDocTitle('');
      setDocIssuedDate('');
      setDocExpiryDate('');
      fileUpload.clearError();
    } catch {
      // Error displayed inside UploadDropzone
    }
  };

  if (!open) return null;

  const hasSensitivePayload =
    canSensitive &&
    employee &&
    ('bankVerificationStatus' in employee || 'pan' in employee || 'dateOfBirth' in employee);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="w-full sm:max-w-4xl h-full flex flex-col p-0 gap-0">
          {detailQuery.isLoading || !employee ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Loading HR employee profile...
            </div>
          ) : (
            <>
              <SheetHeader className="p-6 border-b shrink-0 pr-14 space-y-3 bg-card">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <SheetTitle className="text-xl font-bold">{employee.fullName}</SheetTitle>
                      <Badge variant="outline" className="font-mono text-xs">
                        {employee.employeeCode}
                      </Badge>
                    </div>
                    <SheetDescription className="text-xs text-muted-foreground mt-0.5">
                      {[
                        employee.designationName,
                        employee.departmentName,
                        employee.branchName,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'HR Employee Profile'}
                    </SheetDescription>
                  </div>
                  <div className="flex flex-wrap gap-1.5 justify-end">
                    <Badge
                      variant={
                        employee.employmentStatus === 'exited'
                          ? 'destructive'
                          : employee.employmentStatus === 'active'
                            ? 'default'
                            : 'secondary'
                      }
                      className="capitalize"
                    >
                      {employee.employmentStatus.replace(/_/g, ' ')}
                    </Badge>
                    <Badge variant="outline" className="capitalize">
                      {employee.employmentType.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                </div>

                {canManage && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={() => onEdit(employee)}>
                      <Edit className="mr-1.5 size-3.5" />
                      Edit Profile
                    </Button>
                  </div>
                )}
              </SheetHeader>

              <div className="flex items-center gap-2 border-b bg-muted/20 px-6 py-2 text-xs shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    activeTab === 'overview'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  Overview
                </button>
                {hasSensitivePayload && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('sensitive')}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                      activeTab === 'sensitive'
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    Statutory &amp; Bank
                  </button>
                )}
                {canReadDocs && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('documents')}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                      activeTab === 'documents'
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    KYC Documents ({documents.length})
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-5">
                {activeTab === 'overview' && (
                  <div className="space-y-5">
                    {employee.exitedWithActiveLogin && (
                      <Alert variant="destructive">
                        <AlertTriangle className="size-4" />
                        <AlertDescription className="text-xs font-medium">
                          Exited but ERP account active — disable this user&apos;s login in Administration -&gt; Employees.
                        </AlertDescription>
                      </Alert>
                    )}

                    {employee.linkedUserCodeMismatch && (
                      <Alert>
                        <AlertTriangle className="size-4" />
                        <AlertDescription className="text-xs">
                          Employee code differs from linked ERP user code (
                          <span className="font-mono font-semibold">
                            {employee.linkedUserEmployeeCode}
                          </span>
                          ).
                        </AlertDescription>
                      </Alert>
                    )}

                    <div className="grid grid-cols-2 gap-4 text-sm rounded-lg border p-4 bg-muted/20">
                      <div>
                        <p className="text-xs text-muted-foreground">Department</p>
                        <p className="font-medium">{employee.departmentName || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Designation</p>
                        <p className="font-medium">{employee.designationName || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Branch</p>
                        <p className="font-medium">{employee.branchName || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Default Shift</p>
                        <p className="font-medium">
                          {employee.defaultShiftCode
                            ? `${employee.defaultShiftCode} · ${employee.defaultShiftName}`
                            : '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Reporting Manager</p>
                        <p className="font-medium">
                          {employee.reportingManagerName
                            ? `${employee.reportingManagerCode} · ${employee.reportingManagerName}`
                            : '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Biometric User ID</p>
                        <p className="font-mono font-medium">
                          {employee.biometricUserId || '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Work Email</p>
                        <p className="font-medium flex items-center gap-1.5">
                          <Mail className="size-3.5 text-muted-foreground" />
                          {employee.workEmail || '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Phone</p>
                        <p className="font-medium flex items-center gap-1.5">
                          <Phone className="size-3.5 text-muted-foreground" />
                          {employee.phone || '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Joining Date</p>
                        <p className="font-mono font-medium">{employee.joiningDate}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Linked ERP Login</p>
                        <p className="font-medium">
                          {employee.hasLinkedUser
                            ? `${employee.linkedUserName} (${employee.linkedUserEmail})`
                            : 'No ERP Login'}
                        </p>
                      </div>
                      {employee.resignationDate && (
                        <div>
                          <p className="text-xs text-muted-foreground">Resignation Date</p>
                          <p className="font-mono font-medium">{employee.resignationDate}</p>
                        </div>
                      )}
                      {employee.exitDate && (
                        <div>
                          <p className="text-xs text-muted-foreground">Exit Date</p>
                          <p className="font-mono font-medium">{employee.exitDate}</p>
                        </div>
                      )}
                    </div>

                    {employee.notes && (
                      <div>
                        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                          Internal HR Notes
                        </h4>
                        <div className="rounded-md border p-3 text-xs bg-muted/30 whitespace-pre-wrap">
                          {employee.notes}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'sensitive' && hasSensitivePayload && (
                  <div className="space-y-6">
                    <div>
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                        Statutory &amp; Personal Identity
                      </h4>
                      <div className="grid grid-cols-2 gap-4 text-sm rounded-lg border p-4 bg-muted/20">
                        <div>
                          <p className="text-xs text-muted-foreground">PAN</p>
                          <p className="font-mono font-medium">{employee.pan || '—'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Aadhaar Last 4</p>
                          <p className="font-mono font-medium">
                            {employee.aadhaarLast4 ? `•••• •••• ${employee.aadhaarLast4}` : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">PF UAN</p>
                          <p className="font-mono font-medium">{employee.pfUan || '—'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">ESIC Number</p>
                          <p className="font-mono font-medium">{employee.esicNumber || '—'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Date of Birth</p>
                          <p className="font-mono font-medium">{employee.dateOfBirth || '—'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Personal Email</p>
                          <p className="font-medium">{employee.personalEmail || '—'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Emergency Contact</p>
                          <p className="font-medium">
                            {employee.emergencyContactName
                              ? `${employee.emergencyContactName}${employee.emergencyContactRelation ? ` (${employee.emergencyContactRelation})` : ''} · ${employee.emergencyContactPhone || ''}`
                              : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Current Address</p>
                          <p className="text-xs">{employee.currentAddress || '—'}</p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            Salary Bank Account
                          </h4>
                          {employee.bankVerificationStatus === 'pending_verification' ? (
                            <Badge
                              variant="secondary"
                              className="gap-1 text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            >
                              <Clock3 className="size-3" />
                              Pending Verification
                            </Badge>
                          ) : employee.bankVerificationStatus === 'verified' ? (
                            <Badge
                              variant="secondary"
                              className="gap-1 text-[10px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            >
                              <ShieldCheck className="size-3" />
                              Verified
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              Unprovided
                            </Badge>
                          )}
                        </div>

                        {employee.bankVerificationStatus === 'pending_verification' &&
                          canVerifyBank && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setVerifyError(null);
                                setVerifyDialogOpen(true);
                              }}
                            >
                              <ShieldCheck className="mr-1.5 size-3.5" />
                              Verify Bank Account
                            </Button>
                          )}
                      </div>

                      {employee.hasBankDetails ? (
                        <div className="grid grid-cols-2 gap-3 text-xs rounded-lg border p-4 bg-muted/10">
                          <div>
                            <p className="text-muted-foreground">Account Holder</p>
                            <p className="font-medium">{employee.bankAccountHolderName || '—'}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">Bank Name</p>
                            <p className="font-medium">{employee.bankName || '—'}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">Account Number</p>
                            <p className="font-mono font-medium">
                              {employee.bankAccountNumberMasked || '—'}
                            </p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">IFSC Code</p>
                            <p className="font-mono font-medium">{employee.bankIfscCode || '—'}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">Branch</p>
                            <p className="font-medium">{employee.bankBranch || '—'}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">UPI ID</p>
                            <p className="font-mono">{employee.upiId || '—'}</p>
                          </div>
                        </div>
                      ) : (
                        <Alert>
                          <AlertDescription className="text-xs">
                            No salary bank details stored for this employee.
                          </AlertDescription>
                        </Alert>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'documents' && canReadDocs && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          Private KYC Document Vault
                        </h4>
                        <p className="text-xs text-muted-foreground">
                          Stored privately with SHA-256 deduplication and download auditing.
                        </p>
                      </div>
                      {canManageDocs && (
                        <Button size="sm" onClick={() => setUploadDialogOpen(true)}>
                          <Upload className="mr-1.5 size-3.5" />
                          Upload KYC Document
                        </Button>
                      )}
                    </div>

                    {documents.length > 0 ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {documents.map((doc) => {
                          const isImage = isImageFile(doc.mimeType, doc.originalName);
                          const inlineUrl = hrEmployeeDocumentUrl(employee.id, doc.id, true);
                          const downloadUrl = hrEmployeeDocumentUrl(employee.id, doc.id, false);
                          return (
                            <div
                              key={doc.id}
                              className="rounded-lg border p-3 flex flex-col justify-between gap-2.5"
                            >
                              {isImage && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewDoc(doc)}
                                  className="overflow-hidden rounded border bg-muted/20"
                                >
                                  <img
                                    src={inlineUrl}
                                    alt={doc.title}
                                    className="h-32 w-full object-cover"
                                  />
                                </button>
                              )}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {!isImage && (
                                    <FileCheck className="size-5 text-emerald-600 shrink-0" />
                                  )}
                                  <div className="text-xs min-w-0">
                                    <p className="font-medium truncate">{doc.title}</p>
                                    <p className="text-[11px] text-muted-foreground truncate">
                                      {HR_DOCUMENT_TYPE_LABELS[doc.documentType]} ·{' '}
                                      {(doc.sizeBytes / 1024).toFixed(0)} KB
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-7"
                                    onClick={() => setPreviewDoc(doc)}
                                    title="Preview document"
                                  >
                                    <Eye className="size-3.5" />
                                  </Button>
                                  <Button
                                    asChild
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-7"
                                    title="Download document"
                                  >
                                    <a href={downloadUrl} download={doc.originalName}>
                                      <Download className="size-3.5" />
                                    </a>
                                  </Button>
                                  {canManageDocs && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="size-7 text-destructive hover:bg-destructive/10"
                                      onClick={() => setArchiveTarget(doc)}
                                      title="Archive document"
                                    >
                                      <Archive className="size-3.5" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-lg border p-6 text-center text-xs text-muted-foreground">
                        No KYC documents uploaded yet.
                      </div>
                    )}
                  </div>
                )}
              </div>

              <SheetFooter className="px-6 py-3 border-t bg-card shrink-0 flex flex-row items-center justify-between sm:justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  Employee Code:{' '}
                  <strong className="font-mono text-foreground">{employee.employeeCode}</strong>
                </span>
                <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Verify Bank Account Dialog */}
      <Dialog
        open={verifyDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !verifyBankMutation.isPending) {
            setVerifyDialogOpen(false);
            setVerifyError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-primary" />
              Verify Salary Bank Account
            </DialogTitle>
            <DialogDescription>
              Confirm these bank details against the employee&apos;s cancelled cheque or passbook before marking them verified.
            </DialogDescription>
          </DialogHeader>
          {employee && (
            <div className="space-y-3 py-2">
              {verifyError && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">{verifyError}</AlertDescription>
                </Alert>
              )}
              <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3 text-xs">
                <div>
                  <p className="text-muted-foreground">Account Holder</p>
                  <p className="font-medium">{employee.bankAccountHolderName || '—'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Bank Name</p>
                  <p className="font-medium">{employee.bankName || '—'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Account Number</p>
                  <p className="font-mono font-medium">
                    {employee.bankAccountNumberMasked || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">IFSC Code</p>
                  <p className="font-mono font-medium">{employee.bankIfscCode || '—'}</p>
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={verifyBankMutation.isPending}
              onClick={() => setVerifyDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={verifyBankMutation.isPending}
              onClick={() => verifyBankMutation.mutate()}
            >
              {verifyBankMutation.isPending ? 'Verifying...' : 'Confirm Verification'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upload KYC Document Dialog */}
      <Dialog
        open={uploadDialogOpen}
        onOpenChange={(nextOpen) => {
          setUploadDialogOpen(nextOpen);
          if (!nextOpen) {
            setSelectedFiles([]);
            fileUpload.clearError();
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Upload KYC Document</DialogTitle>
            <DialogDescription>
              Attach private PDF, PNG, JPEG, or WebP KYC files up to 20 MiB.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label htmlFor="hr-kyc-type">Document Type</Label>
              <Select
                value={docType}
                onValueChange={(v) => setDocType(v as HrDocumentType)}
              >
                <SelectTrigger id="hr-kyc-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(HR_DOCUMENT_TYPE_LABELS).map(([val, label]) => (
                    <SelectItem key={val} value={val}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="hr-kyc-title">Document Title *</Label>
              <Input
                id="hr-kyc-title"
                placeholder="e.g. Signed Offer Letter"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="hr-kyc-issued">Issued Date</Label>
                <Input
                  id="hr-kyc-issued"
                  type="date"
                  value={docIssuedDate}
                  onChange={(e) => setDocIssuedDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="hr-kyc-expiry">Expiry Date</Label>
                <Input
                  id="hr-kyc-expiry"
                  type="date"
                  value={docExpiryDate}
                  onChange={(e) => setDocExpiryDate(e.target.value)}
                />
              </div>
            </div>
            <UploadDropzone
              id="hr-kyc-dropzone"
              policyKey="hr_kyc"
              label="Drag & drop KYC document or click to browse"
              hint="PDF, JPEG, PNG, or WebP up to 20 MiB"
              files={selectedFiles}
              onFilesChange={setSelectedFiles}
              uploading={fileUpload.uploading}
              progress={fileUpload.progress}
              serverError={fileUpload.error}
              onAbort={fileUpload.abort}
              compact
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={
                fileUpload.uploading || selectedFiles.length === 0 || docTitle.trim().length < 2
              }
              onClick={() => void handleUploadSubmit()}
            >
              {fileUpload.uploading ? 'Uploading...' : 'Upload Document'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Archive Confirmation Dialog */}
      <Dialog
        open={Boolean(archiveTarget)}
        onOpenChange={(nextOpen) => !nextOpen && setArchiveTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Archive KYC Document</DialogTitle>
            <DialogDescription>
              Archive <strong>{archiveTarget?.title}</strong>? Archived metadata is hidden from active lists while retaining the private file for audit integrity.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={archiveDocMutation.isPending}
              onClick={() => setArchiveTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={archiveDocMutation.isPending}
              onClick={() => archiveTarget && archiveDocMutation.mutate(archiveTarget.id)}
            >
              {archiveDocMutation.isPending ? 'Archiving...' : 'Archive Document'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview Dialog */}
      <UploadedFilePreviewDialog
        open={Boolean(previewDoc)}
        onOpenChange={(nextOpen) => !nextOpen && setPreviewDoc(null)}
        title={previewDoc?.title ?? previewDoc?.originalName}
        description="Private HR KYC document preview"
        src={
          previewDoc && employee
            ? hrEmployeeDocumentUrl(employee.id, previewDoc.id, true)
            : undefined
        }
        mimeType={previewDoc?.mimeType}
        downloadHref={
          previewDoc && employee
            ? hrEmployeeDocumentUrl(employee.id, previewDoc.id, false)
            : undefined
        }
      />
    </>
  );
}
