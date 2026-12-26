import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarDays,
  ExternalLink,
  Loader2,
  Plus,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import { ProjectLocationPicker } from '@/components/site-layout/ProjectLocationPicker';
import {
  createPunchItemFromQualityFailure,
  createTestReport,
  projectTestReportsQueryOptions,
  type QualityTestReport,
  type TestReportStatus,
  type TestReportType,
} from '@/api/quality';
import { projectTasksQuery, systemPacksQuery } from '@/api/execution';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { projectPrivateFileDownloadUrl } from '@/api/projects';
import { PrivateProjectFileInput } from '../components/PrivateProjectFileInput';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const testTypeNames: Record<TestReportType, string> = {
  hydrostatic_pressure: 'Hydrostatic Pressure Test',
  flushing: 'Pipe Flushing & Cleaning',
  smoke_detector_response: 'Smoke Detector Response Time',
  sounder_db_level: 'Alarm Sounder dB Level',
  insulation_resistance: 'Electrical Insulation Resistance',
  pump_flow_head: 'Fire Pump Flow & Head Test',
  other: 'Other Protocol Test',
};

const reportStatusBadges: Record<
  TestReportStatus,
  { label: string; tone: SemanticTone }
> = {
  draft: { label: 'Draft', tone: 'neutral' },
  verified: { label: 'Verified', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
};

export function TestReportsTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [isLogOpen, setIsLogOpen] = useState(false);

  // Form states
  const [testType, setTestType] = useState<TestReportType>(
    'hydrostatic_pressure',
  );
  const [testDate, setTestDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [testLocation, setTestLocation] = useState('');
  const [projectStructureId, setProjectStructureId] = useState<string | null>(null);
  const [projectFloorId, setProjectFloorId] = useState<string | null>(null);
  const [witnessedBy, setWitnessedBy] = useState('');
  const [certificateFileId, setCertificateFileId] = useState<string | null>(null);
  const [linkedTaskId, setLinkedTaskId] = useState<string>('none');
  const [systemPackCode, setSystemPackCode] = useState<string>('none');
  const [remarks, setRemarks] = useState('');
  const [testResult, setTestResult] = useState<'pass' | 'fail'>('pass');

  // Punch creation from failed test report
  const [punchSourceReport, setPunchSourceReport] =
    useState<QualityTestReport | null>(null);
  const [punchTitle, setPunchTitle] = useState('');
  const [punchDescription, setPunchDescription] = useState('');
  const [punchSeverity, setPunchSeverity] = useState<
    'critical' | 'major' | 'minor'
  >('critical');

  // Specific parameters for hydrostatic pressure
  const [pressureBar, setPressureBar] = useState('10.5');
  const [durationHours, setDurationHours] = useState('2.0');
  const [pressureDropBar, setPressureDropBar] = useState('0.05');

  // Specific parameters for sounder dB
  const [ambientDb, setAmbientDb] = useState('55');
  const [alarmDb, setAlarmDb] = useState('85');

  const testReportsQuery = useQuery(projectTestReportsQueryOptions(projectId));
  const tasksQuery = useQuery(projectTasksQuery(projectId));
  const packsQuery = useQuery(systemPacksQuery());

  const logMutation = useMutation({
    mutationFn: (payload: {
      testType: TestReportType;
      testDate: string;
      testLocation: string;
      linkedTaskId?: string | null;
      systemPackCode?: string | null;
      parameters: Record<string, unknown>;
      witnessedBy?: string | null;
      certificateFileId?: string | null;
      certificateUrl?: string | null;
      remarks?: string | null;
      status: TestReportStatus;
      projectStructureId?: string | null;
      projectFloorId?: string | null;
    }) => createTestReport(projectId, payload),
    onSuccess: () => {
      toast.success('Protocol test report logged successfully');
      setIsLogOpen(false);
      setTestLocation('');
      setProjectStructureId(null);
      setProjectFloorId(null);
      setWitnessedBy('');
      setCertificateFileId(null);
      setLinkedTaskId('none');
      setSystemPackCode('none');
      setRemarks('');
      setTestResult('pass');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'test-reports'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to log test report'));
    },
  });

  const createPunchMutation = useMutation({
    mutationFn: (payload: {
      sourceTestReportId: string;
      title: string;
      description: string;
      location: string;
      severity: 'critical' | 'major' | 'minor';
    }) => createPunchItemFromQualityFailure(projectId, payload),
    onSuccess: () => {
      toast.success('Punch item created & linked to failed test report');
      setPunchSourceReport(null);
      setPunchTitle('');
      setPunchDescription('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'punch-items'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create punch item'));
    },
  });

  const testReports = testReportsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight">
            Protocol Test Reports
          </h2>
          <p className="text-xs text-muted-foreground">
            Hydrostatic pressure, flushing, sounder dB, and detector response
            certifications.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 gap-1.5 text-xs"
          onClick={() => setIsLogOpen(true)}
        >
          <Plus className="size-3.5" />
          Log Test Report
        </Button>
      </div>

      {testReports.length === 0 ? (
        <div className="rounded-md border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            No test reports recorded
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Log hydrostatic pressure, flushing, sounder dB, and detector
            commissioning certificates.
          </p>
          <Button
            size="sm"
            className="mt-4 h-8 text-xs"
            onClick={() => setIsLogOpen(true)}
          >
            <Plus className="mr-1.5 size-3.5" />
            Log Test Report
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {testReports.map((tr) => {
            const badge = reportStatusBadges[tr.status] ?? {
              label: tr.status,
              tone: 'neutral' as SemanticTone,
            };
            const isFailed =
              tr.status === 'rejected' || tr.parameters?.result === 'fail';

            return (
              <Card key={tr.id} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-semibold text-primary tabular-nums">
                        {tr.reportNumber}
                      </p>
                      <CardTitle className="mt-0.5 text-sm font-semibold">
                        {testTypeNames[tr.testType] ?? tr.testType}
                      </CardTitle>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium',
                          SEMANTIC_BADGE_CLASSES[badge.tone],
                        )}
                      >
                        {badge.label}
                      </Badge>
                      {tr.computedResult && tr.computedResult !== 'pending' && (
                        <Badge
                          variant="outline"
                          className={cn(
                            'rounded-md px-1.5 py-0 text-xs uppercase',
                            tr.computedResult === 'pass'
                              ? SEMANTIC_BADGE_CLASSES.success
                              : SEMANTIC_BADGE_CLASSES.danger,
                          )}
                        >
                          Criteria: {tr.computedResult}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs">
                    <span className="flex items-center gap-1 font-mono tabular-nums">
                      <CalendarDays className="size-3" />
                      {tr.testDate}
                    </span>
                    <span className="flex items-center gap-1">
                      <User className="size-3" />
                      {tr.conductedByName ?? 'Engineer'}
                    </span>
                    {tr.witnessedBy && <span>Witness: {tr.witnessedBy}</span>}
                    {tr.systemPackCode && (
                      <Badge variant="outline" className="rounded-md px-1.5 py-0 font-mono text-xs">
                        {tr.systemPackCode}
                      </Badge>
                    )}
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-3">
                  <div className="space-y-1.5 rounded-md border bg-muted/40 p-2.5 text-xs">
                    <p className="font-medium text-foreground">
                      Location: {tr.testLocation}
                    </p>
                    {tr.parameters && Object.keys(tr.parameters).length > 0 && (
                      <div className="mt-1 grid grid-cols-2 gap-1 border-t border-border pt-1.5 text-muted-foreground">
                        {Object.entries(tr.parameters).map(([k, v]) => (
                          <div key={k}>
                            <span className="font-medium capitalize">
                              {k.replace(/([A-Z])/g, ' $1')}:{' '}
                            </span>
                            <span className="font-mono text-foreground tabular-nums">
                              {String(v)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {tr.remarks && (
                      <p className="pt-1 italic text-muted-foreground">
                        {tr.remarks}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {tr.certificateFileId || tr.certificateUrl ? (
                      <a
                        href={
                          tr.certificateFileId
                            ? projectPrivateFileDownloadUrl(projectId, tr.certificateFileId)
                            : tr.certificateUrl!
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        <ExternalLink className="size-3" />
                        View Signed Certificate
                      </a>
                    ) : (
                      <span />
                    )}

                    {isFailed && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-8 text-xs"
                        onClick={() => {
                          setPunchSourceReport(tr);
                          setPunchTitle(
                            `Failed ${testTypeNames[tr.testType]} (${tr.reportNumber})`,
                          );
                          setPunchDescription(
                            tr.remarks ||
                              `Rectify protocol failure at ${tr.testLocation} and submit a verified passing re-test.`,
                          );
                          setPunchSeverity('critical');
                        }}
                      >
                        <AlertTriangle className="mr-1 size-3.5" />
                        Log Punch Item
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Log Test Report Sheet */}
      <Sheet open={isLogOpen} onOpenChange={setIsLogOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Log Protocol Test Report
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record hydrostatic, sounder, or detector testing parameters.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-3.5 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Test Protocol</Label>
              <Select
                value={testType}
                onValueChange={(val) => setTestType(val as TestReportType)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hydrostatic_pressure" className="text-xs">
                    Hydrostatic Pressure Test
                  </SelectItem>
                  <SelectItem value="flushing" className="text-xs">
                    Pipe Flushing & Cleaning
                  </SelectItem>
                  <SelectItem value="sounder_db_level" className="text-xs">
                    Alarm Sounder dB Level
                  </SelectItem>
                  <SelectItem
                    value="smoke_detector_response"
                    className="text-xs"
                  >
                    Smoke Detector Response Time
                  </SelectItem>
                  <SelectItem
                    value="insulation_resistance"
                    className="text-xs"
                  >
                    Electrical Insulation Resistance
                  </SelectItem>
                  <SelectItem value="pump_flow_head" className="text-xs">
                    Fire Pump Flow & Head
                  </SelectItem>
                  <SelectItem value="other" className="text-xs">
                    Other Protocol
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Test Location / Section
              </Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. Tower A - Riser 1 (Floors 1 to 10)"
                value={testLocation}
                onChange={(e) => setTestLocation(e.target.value)}
              />
            </div>

            <ProjectLocationPicker
              projectId={projectId}
              structureId={projectStructureId}
              floorId={projectFloorId}
              onChange={(next) => {
                setProjectStructureId(next.projectStructureId);
                setProjectFloorId(next.projectFloorId);
              }}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">System Pack Scope (Optional)</Label>
                <SearchableSelect
                  value={systemPackCode}
                  onValueChange={setSystemPackCode}
                  placeholder="All / General"
                  searchPlaceholder="Search pack..."
                  options={[
                    { value: 'none', label: 'Unscoped / General' },
                    ...(packsQuery.data ?? []).map((p) => ({
                      value: p.code,
                      label: p.name,
                      meta: p.code,
                    })),
                  ]}
                  triggerClassName="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Quality-Gate Task (Optional)</Label>
                <SearchableSelect
                  value={linkedTaskId}
                  onValueChange={setLinkedTaskId}
                  placeholder="Link to task..."
                  searchPlaceholder="Search task..."
                  options={[
                    { value: 'none', label: 'None (Pack-level scope)' },
                    ...(tasksQuery.data?.tasks ?? [])
                      .filter((t) => (t.requiredTestTypes?.length ?? 0) > 0 || t.taskType === 'quality_gate')
                      .map((t) => ({
                        value: t.id,
                        label: `${t.taskNumber} — ${t.title}`,
                        meta: t.milestoneName ?? undefined,
                      })),
                  ]}
                  triggerClassName="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Test Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={testDate}
                  onChange={(e) => setTestDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Test Outcome *</Label>
                <Select
                  value={testResult}
                  onValueChange={(val) => setTestResult(val as 'pass' | 'fail')}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pass" className="text-xs">
                      Passed (Verified)
                    </SelectItem>
                    <SelectItem value="fail" className="text-xs">
                      Failed (Rejected)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {testType === 'hydrostatic_pressure' && (
              <div className="space-y-2.5 rounded-md border bg-muted/40 p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Hydrostatic Parameters
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">
                      Pressure (Bar)
                    </Label>
                    <Input
                      value={pressureBar}
                      onChange={(e) => setPressureBar(e.target.value)}
                      className="h-8 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">
                      Duration (Hr)
                    </Label>
                    <Input
                      value={durationHours}
                      onChange={(e) => setDurationHours(e.target.value)}
                      className="h-8 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">
                      Drop (Bar)
                    </Label>
                    <Input
                      value={pressureDropBar}
                      onChange={(e) => setPressureDropBar(e.target.value)}
                      className="h-8 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>
              </div>
            )}

            {testType === 'sounder_db_level' && (
              <div className="space-y-2.5 rounded-md border bg-muted/40 p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Sound Level Parameters
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">
                      Ambient dB
                    </Label>
                    <Input
                      value={ambientDb}
                      onChange={(e) => setAmbientDb(e.target.value)}
                      className="h-8 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">
                      Alarm Sounder dB
                    </Label>
                    <Input
                      value={alarmDb}
                      onChange={(e) => setAlarmDb(e.target.value)}
                      className="h-8 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Witnessed By (Optional)
              </Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. Chief Fire Consultant"
                value={witnessedBy}
                onChange={(e) => setWitnessedBy(e.target.value)}
              />
            </div>

            <PrivateProjectFileInput
              projectId={projectId}
              category="test_certificate"
              label="Signed Certificate File (Optional)"
              fileId={certificateFileId}
              onFileIdChange={setCertificateFileId}
            />

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Remarks / Observations
              </Label>
              <Textarea
                rows={2}
                className="text-sm"
                placeholder="Test observations, pressure gauges calibrated, etc."
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
              />
            </div>
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsLogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={!testLocation.trim() || logMutation.isPending}
              onClick={() => {
                let params: Record<string, unknown> = { result: testResult };
                if (testType === 'hydrostatic_pressure') {
                  params = {
                    testPressureBar: parseFloat(pressureBar) || 10.5,
                    durationHours: parseFloat(durationHours) || 2.0,
                    pressureDropBar: parseFloat(pressureDropBar) || 0.05,
                    result: testResult,
                  };
                } else if (testType === 'sounder_db_level') {
                  params = {
                    ambientDb: parseFloat(ambientDb) || 55,
                    alarmDb: parseFloat(alarmDb) || 85,
                    result: testResult,
                  };
                }

                logMutation.mutate({
                  testType,
                  testDate,
                  testLocation: testLocation.trim(),
                  linkedTaskId: linkedTaskId !== 'none' ? linkedTaskId : null,
                  systemPackCode: systemPackCode !== 'none' ? systemPackCode : null,
                  parameters: params,
                  witnessedBy: witnessedBy.trim() || null,
                  certificateFileId: certificateFileId || null,
                  remarks: remarks.trim() || null,
                  status: testResult === 'fail' ? 'rejected' : 'verified',
                  projectStructureId,
                  projectFloorId,
                });
              }}
            >
              {logMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {logMutation.isPending ? 'Logging...' : 'Log & Certify'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Log Punch Item from Failed Test Sheet */}
      <Sheet
        open={Boolean(punchSourceReport)}
        onOpenChange={(open) => !open && setPunchSourceReport(null)}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-lg"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Log Punch Item from Failed Test
            </SheetTitle>
            <SheetDescription className="text-xs">
              Link a tracked snag directly to{' '}
              <span className="font-mono">
                {punchSourceReport?.reportNumber}
              </span>
              . Closing it will require a verified passing re-test.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Snag Title *</Label>
              <Input
                className="h-9 text-sm"
                value={punchTitle}
                onChange={(e) => setPunchTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Severity *</Label>
              <Select
                value={punchSeverity}
                onValueChange={(val) =>
                  setPunchSeverity(val as typeof punchSeverity)
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="critical" className="text-xs">
                    Critical
                  </SelectItem>
                  <SelectItem value="major" className="text-xs">
                    Major
                  </SelectItem>
                  <SelectItem value="minor" className="text-xs">
                    Minor
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Description *</Label>
              <Textarea
                rows={3}
                className="text-sm"
                value={punchDescription}
                onChange={(e) => setPunchDescription(e.target.value)}
              />
            </div>
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setPunchSourceReport(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !punchTitle.trim() ||
                !punchDescription.trim() ||
                createPunchMutation.isPending
              }
              onClick={() => {
                if (!punchSourceReport) return;
                createPunchMutation.mutate({
                  sourceTestReportId: punchSourceReport.id,
                  title: punchTitle.trim(),
                  description: punchDescription.trim(),
                  location: punchSourceReport.testLocation,
                  severity: punchSeverity,
                });
              }}
            >
              {createPunchMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createPunchMutation.isPending
                ? 'Creating...'
                : 'Create Linked Punch Item'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
