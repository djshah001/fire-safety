import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Link,
  useBlocker,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardCheck,
  Copy,
  Eye,
  FolderPlus,
  Layers,
  Loader2,
  PencilLine,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { currentUserQuery } from '@/api/auth';
import {
  amcChecklistTemplateDetailQuery,
  cloneAmcChecklistTemplate,
  createAmcChecklistTemplate,
  updateAmcChecklistTemplate,
  type AmcAssetCategory,
  type AmcChecklistItemType,
  type AmcChecklistModuleScope,
  type AmcChecklistTemplateItem,
  type AmcVisitChecklistResult,
} from '@/api/amc';
import { getApiErrorMessage } from '@/api/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Dialog,
  DialogBody,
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
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { amcStatusTone } from './amcFormat';
import {
  AMC_CATEGORY_OPTIONS,
  AMC_ITEM_TYPE_OPTIONS,
  AMC_SCOPE_OPTIONS,
  makeBuilderClientId,
  makeUniqueKey,
  slugifyKey,
  STARTER_SECTION_PRESETS,
  type BuilderSection,
  type BuilderTemplateItem,
  type SectionPreset,
} from './amcTemplatePresets';
import {
  buildDefaultChecklistFromTemplate,
  SectionedChecklistRunner,
} from './SectionedChecklistRunner';

function createEmptyCheck(
  section: BuilderSection,
  usedKeys: Set<string>,
  seedIndex: number,
): BuilderTemplateItem {
  const itemKey = makeUniqueKey(
    `${section.sectionKey}_check_${seedIndex}`,
    usedKeys,
  );
  return {
    clientId: makeBuilderClientId(),
    itemKey,
    keyLocked: false,
    sectionKey: section.sectionKey,
    sectionTitle: section.sectionTitle,
    itemType: 'boolean_status',
    title: '',
    description: '',
    acceptanceCriteria: 'Verified in satisfactory working condition.',
    unit: '',
    minValue: '',
    maxValue: '',
    optionsText: '',
    isMandatory: true,
    requirePhotoOnFail: false,
  };
}

export function AmcChecklistTemplateBuilderPage() {
  const { templateId } = useParams<{ templateId?: string }>();
  const isEdit = Boolean(templateId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const userQuery = useQuery(currentUserQuery);
  const canManage =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('amc.contract.manage');

  const detailQuery = useQuery(amcChecklistTemplateDetailQuery(templateId));

  // Metadata fields
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [category, setCategory] = useState<AmcAssetCategory>('general');
  const [moduleScope, setModuleScope] =
    useState<AmcChecklistModuleScope>('amc_pm');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);

  // Sections & items state
  const [sections, setSections] = useState<BuilderSection[]>([
    { sectionKey: 'general_checks', sectionTitle: 'General Inspection Checks' },
  ]);
  const [activeSectionKey, setActiveSectionKey] = useState('general_checks');
  const [showAllSections, setShowAllSections] = useState(false);
  const [items, setItems] = useState<BuilderTemplateItem[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  // Inline UI controls
  const [metaOpen, setMetaOpen] = useState(!isEdit);
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [renamingSectionKey, setRenamingSectionKey] = useState<string | null>(
    null,
  );
  const [renameDraft, setRenameDraft] = useState('');
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewResults, setPreviewResults] = useState<
    AmcVisitChecklistResult[]
  >([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  const initializedRef = useRef<string | null>(null);
  const skipBlockerRef = useRef(false);
  const newSectionRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (addingSection) newSectionRef.current?.focus();
  }, [addingSection]);

  useEffect(() => {
    if (!isEdit) {
      if (initializedRef.current !== '__new__') {
        initializedRef.current = '__new__';
        setTitle('');
        setCode('');
        setCategory('general');
        setModuleScope('amc_pm');
        setDescription('');
        setIsActive(true);
        setSections([
          {
            sectionKey: 'general_checks',
            sectionTitle: 'General Inspection Checks',
          },
        ]);
        setActiveSectionKey('general_checks');
        setItems([]);
        setIsDirty(false);
        setMetaOpen(true);
        setValidationError(null);
      }
      return;
    }

    const loaded = detailQuery.data;
    if (!loaded) return;
    const key = `${loaded.id}:${loaded.rowVersion}`;
    if (initializedRef.current === key) return;
    initializedRef.current = key;

    setTitle(loaded.title);
    setCode(loaded.code);
    setCategory(loaded.category);
    setModuleScope(loaded.moduleScope);
    setDescription(loaded.description ?? '');
    setIsActive(loaded.isActive);
    setMetaOpen(false);
    setValidationError(null);

    const rawItems = Array.isArray(loaded.items) ? loaded.items : [];
    const seenSections = new Map<string, BuilderSection>();
    const mappedItems: BuilderTemplateItem[] = rawItems.map((it) => {
      const sTitle =
        it.sectionTitle?.trim() || 'General Inspection Checks';
      const sKey = it.sectionKey?.trim() || slugifyKey(sTitle, 'section');
      if (!seenSections.has(sKey)) {
        seenSections.set(sKey, { sectionKey: sKey, sectionTitle: sTitle });
      }
      return {
        clientId: makeBuilderClientId(),
        itemKey: it.itemKey,
        keyLocked: true,
        sectionKey: sKey,
        sectionTitle: sTitle,
        itemType: it.itemType ?? 'boolean_status',
        title: it.title,
        description: it.description ?? '',
        acceptanceCriteria: it.acceptanceCriteria ?? 'Verified OK',
        unit: it.unit ?? '',
        minValue:
          it.minValue !== undefined && it.minValue !== null
            ? String(it.minValue)
            : '',
        maxValue:
          it.maxValue !== undefined && it.maxValue !== null
            ? String(it.maxValue)
            : '',
        optionsText: Array.isArray(it.options) ? it.options.join(', ') : '',
        isMandatory: Boolean(it.isMandatory ?? true),
        requirePhotoOnFail: Boolean(it.requirePhotoOnFail ?? false),
      };
    });

    const sectionList =
      seenSections.size > 0
        ? [...seenSections.values()]
        : [
            {
              sectionKey: 'general_checks',
              sectionTitle: 'General Inspection Checks',
            },
          ];
    setSections(sectionList);
    setActiveSectionKey(sectionList[0]!.sectionKey);
    setItems(mappedItems);
    setIsDirty(false);
  }, [isEdit, detailQuery.data]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !skipBlockerRef.current &&
      isDirty &&
      currentLocation.pathname !== nextLocation.pathname,
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payloadItems = items.map((it) => {
        const parsedOptions = it.optionsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          itemKey: it.itemKey.trim(),
          sectionKey: it.sectionKey.trim(),
          sectionTitle: it.sectionTitle.trim(),
          itemType: it.itemType,
          title: it.title.trim(),
          description: it.description.trim() || undefined,
          acceptanceCriteria: it.acceptanceCriteria.trim(),
          unit:
            it.itemType === 'numeric_reading' && it.unit.trim()
              ? it.unit.trim()
              : undefined,
          minValue:
            it.itemType === 'numeric_reading' && it.minValue.trim()
              ? Number(it.minValue)
              : null,
          maxValue:
            it.itemType === 'numeric_reading' && it.maxValue.trim()
              ? Number(it.maxValue)
              : null,
          options: it.itemType === 'select' ? parsedOptions : undefined,
          isMandatory: it.isMandatory,
          requirePhotoOnFail: it.requirePhotoOnFail,
        };
      });

      if (isEdit && templateId) {
        return updateAmcChecklistTemplate(templateId, {
          code: code.trim().toUpperCase(),
          title: title.trim(),
          category,
          moduleScope,
          description: description.trim() ? description.trim() : null,
          isActive,
          expectedVersion: detailQuery.data?.rowVersion,
          items: payloadItems,
        });
      }
      return createAmcChecklistTemplate({
        code: code.trim() ? code.trim().toUpperCase() : undefined,
        title: title.trim(),
        category,
        moduleScope,
        description: description.trim() ? description.trim() : null,
        isActive,
        items: payloadItems,
      });
    },
    async onSuccess(saved) {
      skipBlockerRef.current = true;
      initializedRef.current = null;
      setIsDirty(false);
      setValidationError(null);
      await queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(
        isEdit
          ? `Saved "${saved.title}" (v${saved.version}).`
          : `Created checking template "${saved.code}".`,
      );
      navigate(`/amc/templates/${saved.id}/edit`, { replace: true });
      window.setTimeout(() => {
        skipBlockerRef.current = false;
      }, 0);
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setValidationError(msg);
      toast.error(msg);
    },
  });

  const cloneMutation = useMutation({
    mutationFn: async () => {
      if (!templateId) throw new Error('Template ID missing');
      return cloneAmcChecklistTemplate(templateId);
    },
    async onSuccess(cloned) {
      skipBlockerRef.current = true;
      initializedRef.current = null;
      await queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(`Cloned "${cloned.title}".`);
      navigate(`/amc/templates/${cloned.id}/edit`);
      window.setTimeout(() => {
        skipBlockerRef.current = false;
      }, 0);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const activeSection = useMemo(
    () =>
      sections.find((s) => s.sectionKey === activeSectionKey) ?? sections[0]!,
    [sections, activeSectionKey],
  );

  const itemCountBySection = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      map.set(it.sectionKey, (map.get(it.sectionKey) ?? 0) + 1);
    }
    return map;
  }, [items]);

  const mandatoryCount = useMemo(
    () => items.filter((it) => it.isMandatory).length,
    [items],
  );
  const photoOnFailCount = useMemo(
    () => items.filter((it) => it.requirePhotoOnFail).length,
    [items],
  );

  const step1Done = title.trim().length >= 3;
  const step2Done = items.length > 0;
  const readyToSave = step1Done && step2Done;

  const previewTemplateItems: AmcChecklistTemplateItem[] = useMemo(
    () =>
      items.map((it) => ({
        itemKey: it.itemKey.trim() || it.clientId,
        sectionKey: it.sectionKey,
        sectionTitle: it.sectionTitle,
        itemType: it.itemType,
        title: it.title.trim() || 'Untitled check',
        description: it.description.trim() || undefined,
        acceptanceCriteria: it.acceptanceCriteria.trim() || undefined,
        unit: it.unit.trim() || undefined,
        minValue:
          it.itemType === 'numeric_reading' && it.minValue.trim()
            ? Number(it.minValue)
            : undefined,
        maxValue:
          it.itemType === 'numeric_reading' && it.maxValue.trim()
            ? Number(it.maxValue)
            : undefined,
        options:
          it.itemType === 'select'
            ? it.optionsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
        isMandatory: it.isMandatory,
        requirePhotoOnFail: it.requirePhotoOnFail,
      })),
    [items],
  );

  const markDirty = () => {
    setIsDirty(true);
    setValidationError(null);
  };

  function openLivePreview() {
    setPreviewResults(buildDefaultChecklistFromTemplate(previewTemplateItems));
    setPreviewOpen(true);
  }

  function handleAddSection() {
    const cleanTitle = newSectionTitle.trim();
    if (!cleanTitle) return;
    const used = new Set(sections.map((s) => s.sectionKey));
    const key = makeUniqueKey(cleanTitle, used);
    setSections((prev) => [
      ...prev,
      { sectionKey: key, sectionTitle: cleanTitle },
    ]);
    setActiveSectionKey(key);
    setNewSectionTitle('');
    setAddingSection(false);
    markDirty();
  }

  function handleRenameSectionCommit(sectionKey: string) {
    const nextTitle = renameDraft.trim();
    if (!nextTitle) {
      setRenamingSectionKey(null);
      return;
    }
    setSections((prev) =>
      prev.map((s) =>
        s.sectionKey === sectionKey ? { ...s, sectionTitle: nextTitle } : s,
      ),
    );
    setItems((prev) =>
      prev.map((it) =>
        it.sectionKey === sectionKey ? { ...it, sectionTitle: nextTitle } : it,
      ),
    );
    setRenamingSectionKey(null);
    markDirty();
  }

  function handleMoveSection(sectionKey: string, delta: -1 | 1) {
    const idx = sections.findIndex((s) => s.sectionKey === sectionKey);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= sections.length) return;
    const copy = [...sections];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved!);
    setSections(copy);

    // Keep items ordered cleanly by section order
    const orderMap = new Map(copy.map((s, i) => [s.sectionKey, i]));
    setItems((prev) =>
      [...prev].sort(
        (a, b) =>
          (orderMap.get(a.sectionKey) ?? 0) - (orderMap.get(b.sectionKey) ?? 0),
      ),
    );
    markDirty();
  }

  function handleDeleteSection(sectionKey: string) {
    if (sections.length <= 1) {
      toast.error('At least one section is required.');
      return;
    }
    const remainingSections = sections.filter(
      (s) => s.sectionKey !== sectionKey,
    );
    setSections(remainingSections);
    setItems((prev) => prev.filter((it) => it.sectionKey !== sectionKey));
    if (activeSectionKey === sectionKey) {
      setActiveSectionKey(remainingSections[0]!.sectionKey);
    }
    markDirty();
  }

  function handleAddCheckItem(section: BuilderSection) {
    const usedKeys = new Set(items.map((it) => it.itemKey));
    const sectionCount = (itemCountBySection.get(section.sectionKey) ?? 0) + 1;
    const created = createEmptyCheck(section, usedKeys, sectionCount);
    setItems((prev) => [...prev, created]);
    markDirty();
  }

  function handleInsertPreset(preset: SectionPreset) {
    const existingSection = sections.find(
      (s) =>
        s.sectionKey === preset.sectionKey ||
        s.sectionTitle.toLowerCase() === preset.sectionTitle.toLowerCase(),
    );
    const usedSectionKeys = new Set(sections.map((s) => s.sectionKey));
    const targetSec: BuilderSection = existingSection ?? {
      sectionKey: makeUniqueKey(preset.sectionKey, usedSectionKeys),
      sectionTitle: preset.sectionTitle,
    };
    if (!existingSection) {
      setSections((prev) => [...prev, targetSec]);
    }

    const usedItemKeys = new Set(items.map((it) => it.itemKey));
    const newItems: BuilderTemplateItem[] = preset.items.map((src) => {
      const uniqueKey = makeUniqueKey(src.itemKey, usedItemKeys);
      usedItemKeys.add(uniqueKey);
      return {
        clientId: makeBuilderClientId(),
        itemKey: uniqueKey,
        keyLocked: true,
        sectionKey: targetSec.sectionKey,
        sectionTitle: targetSec.sectionTitle,
        itemType: src.itemType,
        title: src.title,
        description: '',
        acceptanceCriteria: src.acceptanceCriteria,
        unit: src.unit ?? '',
        minValue: src.minValue ?? '',
        maxValue: src.maxValue ?? '',
        optionsText: src.optionsText ?? '',
        isMandatory: src.isMandatory,
        requirePhotoOnFail: src.requirePhotoOnFail,
      };
    });

    setItems((prev) => [...prev, ...newItems]);
    setActiveSectionKey(targetSec.sectionKey);
    markDirty();
    toast.success(
      `Inserted ${newItems.length} checks into "${targetSec.sectionTitle}".`,
    );
  }

  function updateItem(clientId: string, patch: Partial<BuilderTemplateItem>) {
    setItems((prev) =>
      prev.map((it) => (it.clientId === clientId ? { ...it, ...patch } : it)),
    );
    markDirty();
  }

  function duplicateItem(clientId: string) {
    const idx = items.findIndex((it) => it.clientId === clientId);
    if (idx < 0) return;
    const src = items[idx]!;
    const usedKeys = new Set(items.map((it) => it.itemKey));
    const dup: BuilderTemplateItem = {
      ...src,
      clientId: makeBuilderClientId(),
      itemKey: makeUniqueKey(`${src.itemKey}_copy`, usedKeys),
      title: src.title ? `${src.title} (Copy)` : '',
      keyLocked: false,
    };
    const next = [...items];
    next.splice(idx + 1, 0, dup);
    setItems(next);
    markDirty();
  }

  function moveItemWithinSection(clientId: string, delta: -1 | 1) {
    const idx = items.findIndex((it) => it.clientId === clientId);
    if (idx < 0) return;
    const sectionKey = items[idx]!.sectionKey;
    const sectionIndices = items
      .map((it, i) => (it.sectionKey === sectionKey ? i : -1))
      .filter((i) => i >= 0);
    const pos = sectionIndices.indexOf(idx);
    const swapPos = pos + delta;
    if (pos < 0 || swapPos < 0 || swapPos >= sectionIndices.length) return;
    const targetIdx = sectionIndices[swapPos]!;
    const next = [...items];
    const tmp = next[idx]!;
    next[idx] = next[targetIdx]!;
    next[targetIdx] = tmp;
    setItems(next);
    markDirty();
  }

  function removeItem(clientId: string) {
    setItems((prev) => prev.filter((it) => it.clientId !== clientId));
    markDirty();
  }

  function validateAndSave() {
    if (title.trim().length < 3) {
      setMetaOpen(true);
      const msg = 'Template title must be at least 3 characters.';
      setValidationError(msg);
      toast.error(msg);
      return;
    }
    if (items.length === 0) {
      const msg = 'Add at least one check item before saving.';
      setValidationError(msg);
      toast.error(msg);
      return;
    }
    const seenKeys = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.title.trim().length < 2) {
        setActiveSectionKey(it.sectionKey);
        const msg = `Check #${i + 1} in "${it.sectionTitle}" needs a title.`;
        setValidationError(msg);
        toast.error(msg);
        return;
      }
      if (!it.acceptanceCriteria.trim()) {
        setActiveSectionKey(it.sectionKey);
        const msg = `Check "${it.title}" needs acceptance criteria.`;
        setValidationError(msg);
        toast.error(msg);
        return;
      }
      const normKey = it.itemKey.trim().toLowerCase();
      if (!/^[a-z0-9_.-]+$/i.test(it.itemKey.trim())) {
        setActiveSectionKey(it.sectionKey);
        const msg = `Check key "${it.itemKey}" may only use letters, numbers, _, -, or .`;
        setValidationError(msg);
        toast.error(msg);
        return;
      }
      if (seenKeys.has(normKey)) {
        setActiveSectionKey(it.sectionKey);
        const msg = `Duplicate check key "${it.itemKey}". Each check key must be unique.`;
        setValidationError(msg);
        toast.error(msg);
        return;
      }
      seenKeys.add(normKey);

      if (it.itemType === 'numeric_reading') {
        const hasMin = it.minValue.trim() !== '';
        const hasMax = it.maxValue.trim() !== '';
        if (hasMin && Number.isNaN(Number(it.minValue))) {
          setValidationError(`Invalid minimum value on "${it.title}".`);
          return;
        }
        if (hasMax && Number.isNaN(Number(it.maxValue))) {
          setValidationError(`Invalid maximum value on "${it.title}".`);
          return;
        }
        if (hasMin && hasMax && Number(it.minValue) > Number(it.maxValue)) {
          setActiveSectionKey(it.sectionKey);
          const msg = `Min value cannot exceed Max value on "${it.title}".`;
          setValidationError(msg);
          toast.error(msg);
          return;
        }
      }
      if (it.itemType === 'select') {
        const opts = it.optionsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (opts.length === 0) {
          setActiveSectionKey(it.sectionKey);
          const msg = `Check "${it.title}" needs at least one dropdown option (comma-separated).`;
          setValidationError(msg);
          toast.error(msg);
          return;
        }
      }
    }

    setValidationError(null);
    saveMutation.mutate();
  }

  if (isEdit && detailQuery.isPending) {
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </main>
    );
  }

  if (isEdit && detailQuery.isError) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Alert variant="destructive">
          <AlertDescription>
            {getApiErrorMessage(detailQuery.error)}
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  const visibleSections = showAllSections
    ? sections
    : sections.filter((s) => s.sectionKey === activeSection.sectionKey);

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-4 p-4 pb-24 sm:p-6 lg:p-8">
      {/* 1. Sticky Unified Header Bar */}
      <div className="sticky top-0 z-20 -mx-4 border-b bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="-ml-2 shrink-0"
            >
              <Link to="/amc/templates">
                <ArrowLeft className="mr-1.5 size-4" />
                Checking Templates
              </Link>
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-semibold sm:text-xl">
                  {title.trim() ||
                    (isEdit
                      ? detailQuery.data?.title ?? 'Edit Checking Template'
                      : 'New Checking Template')}
                </h1>
                {(code.trim() || detailQuery.data?.code) && (
                  <Badge
                    variant="outline"
                    className="font-mono text-xs uppercase"
                  >
                    {code.trim() || detailQuery.data?.code}
                  </Badge>
                )}
                {isEdit && detailQuery.data && (
                  <Badge variant="secondary" className="font-mono text-xs">
                    v{detailQuery.data.version}
                  </Badge>
                )}
                <Badge
                  variant="outline"
                  className={cn(
                    'text-xs',
                    isActive ? amcStatusTone.active : amcStatusTone.cancelled,
                  )}
                >
                  {isActive ? 'Active' : 'Inactive'}
                </Badge>
                {isDirty && (
                  <Badge
                    variant="outline"
                    className="border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300"
                  >
                    Unsaved changes
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Build reusable sectioned PM inspection checklists for AMC site
                visits.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => setPresetsOpen(true)}
              >
                <Sparkles className="size-3.5 text-primary" />
                Starter Presets
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={items.length === 0}
              onClick={openLivePreview}
            >
              <Eye className="size-3.5" />
              Live Preview
            </Button>
            {isEdit && canManage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cloneMutation.isPending || saveMutation.isPending}
                onClick={() => cloneMutation.mutate()}
              >
                <Copy className="mr-1.5 size-3.5" />
                Clone
              </Button>
            )}
            {canManage && (
              <Button
                type="button"
                size="sm"
                disabled={!isDirty || saveMutation.isPending}
                onClick={validateAndSave}
              >
                {saveMutation.isPending ? (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                ) : (
                  <Save className="mr-1.5 size-3.5" />
                )}
                Save Template
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Guided Readiness & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMetaOpen(true)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium transition-colors',
              step1Done
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-primary/40 bg-primary/5 text-primary',
            )}
          >
            {step1Done ? (
              <CheckCircle2 className="size-3.5" />
            ) : (
              <Circle className="size-3.5" />
            )}
            1. Details &amp; Category
          </button>

          <button
            type="button"
            onClick={() => setPresetsOpen(true)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium transition-colors',
              step2Done
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground',
            )}
          >
            {step2Done ? (
              <CheckCircle2 className="size-3.5" />
            ) : (
              <Circle className="size-3.5" />
            )}
            2. Add Checks ({items.length})
          </button>

          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium',
              readyToSave
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border bg-muted/20 text-muted-foreground',
            )}
          >
            <ShieldCheck className="size-3.5" />
            {readyToSave ? '3. Ready to Save' : '3. Pending Setup'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <Badge variant="outline" className="text-xs font-normal">
            <Layers className="mr-1 size-3" />
            {sections.length} section{sections.length === 1 ? '' : 's'}
          </Badge>
          <Badge variant="outline" className="font-mono text-xs font-normal">
            {mandatoryCount} mandatory · {photoOnFailCount} fail-photo
          </Badge>
        </div>
      </div>

      {validationError && (
        <Alert variant="destructive">
          <AlertTitle className="text-xs font-semibold">
            Could not save template
          </AlertTitle>
          <AlertDescription className="text-xs">
            {validationError}
          </AlertDescription>
        </Alert>
      )}

      {/* 3. Smart Collapsible Template Details Card */}
      <Collapsible open={metaOpen} onOpenChange={setMetaOpen}>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 py-3.5">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <PencilLine className="size-4 text-primary" />
                Template Details
              </CardTitle>
              {!metaOpen ? (
                <CardDescription className="mt-0.5 truncate text-xs">
                  {title.trim() || 'Untitled template'} ·{' '}
                  {AMC_CATEGORY_OPTIONS.find((c) => c.value === category)
                    ?.label ?? category}{' '}
                  ·{' '}
                  {AMC_SCOPE_OPTIONS.find((s) => s.value === moduleScope)
                    ?.shortLabel ?? moduleScope}
                </CardDescription>
              ) : (
                <CardDescription className="mt-0.5 text-xs">
                  Configure template title, system category, module scope, and
                  instructions.
                </CardDescription>
              )}
            </div>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
              >
                {metaOpen ? (
                  <>
                    <ChevronUp className="mr-1 size-3.5" />
                    Collapse
                  </>
                ) : (
                  <>
                    <ChevronDown className="mr-1 size-3.5" />
                    Edit Details
                  </>
                )}
              </Button>
            </CollapsibleTrigger>
          </CardHeader>

          <CollapsibleContent>
            <CardContent className="grid gap-4 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="amc-tpl-title" className="text-xs font-semibold">
                  Template Title <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="amc-tpl-title"
                  disabled={!canManage}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    markDirty();
                  }}
                  placeholder="e.g. Monthly Fire Pump & Hydrant PM Checklist"
                  className="h-9 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="amc-tpl-code" className="text-xs font-semibold">
                  Code (optional)
                </Label>
                <Input
                  id="amc-tpl-code"
                  disabled={!canManage}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    markDirty();
                  }}
                  placeholder="Auto-generated if blank"
                  className="h-9 font-mono text-sm uppercase"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">System Category</Label>
                <Select
                  disabled={!canManage}
                  value={category}
                  onValueChange={(v) => {
                    setCategory(v as AmcAssetCategory);
                    markDirty();
                  }}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AMC_CATEGORY_OPTIONS.map((c) => (
                      <SelectItem
                        key={c.value}
                        value={c.value}
                        className="text-xs"
                      >
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">Where Available</Label>
                <Select
                  disabled={!canManage}
                  value={moduleScope}
                  onValueChange={(v) => {
                    setModuleScope(v as AmcChecklistModuleScope);
                    markDirty();
                  }}
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AMC_SCOPE_OPTIONS.map((s) => (
                      <SelectItem
                        key={s.value}
                        value={s.value}
                        className="text-xs"
                      >
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-end pb-1 sm:col-span-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                  <Checkbox
                    disabled={!canManage}
                    checked={isActive}
                    onCheckedChange={(checked) => {
                      setIsActive(checked === true);
                      markDirty();
                    }}
                  />
                  <span className="font-medium">
                    Active (selectable when assigning or completing PM visits)
                  </span>
                </label>
              </div>

              <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                <Label htmlFor="amc-tpl-desc" className="text-xs font-semibold">
                  Description / Technician Instructions (optional)
                </Label>
                <Textarea
                  id="amc-tpl-desc"
                  disabled={!canManage}
                  rows={2}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    markDirty();
                  }}
                  placeholder="Standard preventive maintenance procedure and safety instructions for field engineers…"
                  className="text-xs"
                />
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      {/* 4. Sectioned Check Items Editor */}
      <Card>
        <CardHeader className="space-y-3 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <ClipboardCheck className="size-4 text-primary" />
                Checklist Sections &amp; Inspection Checks
              </CardTitle>
              <CardDescription className="text-xs">
                Organize checks into collapsible sections. Numeric readings
                auto-fail outside min/max bounds on field visits.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={showAllSections ? 'secondary' : 'outline'}
                className="h-8 text-xs"
                onClick={() => setShowAllSections((v) => !v)}
              >
                {showAllSections ? 'Focus Active Section' : 'Show All Sections'}
              </Button>

              {canManage &&
                (addingSection ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      ref={newSectionRef}
                      value={newSectionTitle}
                      onChange={(e) => setNewSectionTitle(e.target.value)}
                      placeholder="Section title…"
                      className="h-8 w-44 text-xs"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddSection();
                        }
                        if (e.key === 'Escape') {
                          setAddingSection(false);
                          setNewSectionTitle('');
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={handleAddSection}
                    >
                      Add
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs"
                      onClick={() => {
                        setAddingSection(false);
                        setNewSectionTitle('');
                      }}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => setAddingSection(true)}
                  >
                    <FolderPlus className="size-3.5" />
                    New Section
                  </Button>
                ))}

              {canManage && (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => handleAddCheckItem(activeSection)}
                >
                  <Plus className="size-3.5" />
                  Add Check
                </Button>
              )}
            </div>
          </div>

          {/* Section Switcher Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <span className="shrink-0 text-xs font-medium text-muted-foreground">
              Sections:
            </span>
            {sections.map((sec) => {
              const count = itemCountBySection.get(sec.sectionKey) ?? 0;
              const isSelected =
                !showAllSections && activeSection.sectionKey === sec.sectionKey;
              return (
                <button
                  key={sec.sectionKey}
                  type="button"
                  onClick={() => {
                    setActiveSectionKey(sec.sectionKey);
                    setShowAllSections(false);
                  }}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                    isSelected
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-muted/30 text-foreground hover:bg-muted',
                  )}
                >
                  <span>{sec.sectionTitle}</span>
                  <span
                    className={cn(
                      'rounded-full px-1.5 font-mono text-xs tabular-nums',
                      isSelected
                        ? 'bg-primary-foreground/20 text-primary-foreground'
                        : 'bg-background text-muted-foreground',
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-0">
          {items.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-muted/15 px-6 py-8 text-center">
              <Sparkles className="size-8 text-primary/70" />
              <div className="space-y-1">
                <p className="text-sm font-semibold">
                  Add your first inspection checks
                </p>
                <p className="max-w-lg text-xs text-muted-foreground">
                  Insert pre-built Fire Safety section presets (Pump Room,
                  Hydrant, Sprinkler, Fire Alarm, Extinguishers) or create
                  custom checks below.
                </p>
              </div>
              {canManage && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => setPresetsOpen(true)}
                  >
                    <Sparkles className="size-3.5 text-primary" />
                    Browse Starter Presets
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => handleAddCheckItem(activeSection)}
                  >
                    <Plus className="size-3.5" />
                    Add Check to {activeSection.sectionTitle}
                  </Button>
                </div>
              )}
            </div>
          )}

          {visibleSections.map((sec) => {
            const secIdx = sections.findIndex(
              (s) => s.sectionKey === sec.sectionKey,
            );
            const secItems = items.filter(
              (it) => it.sectionKey === sec.sectionKey,
            );

            return (
              <div
                key={sec.sectionKey}
                className="overflow-hidden rounded-xl border bg-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {renamingSectionKey === sec.sectionKey ? (
                      <div className="flex items-center gap-1.5">
                        <Input
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          className="h-7 w-52 text-xs"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleRenameSectionCommit(sec.sectionKey);
                            }
                            if (e.key === 'Escape') setRenamingSectionKey(null);
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            handleRenameSectionCommit(sec.sectionKey)
                          }
                        >
                          Save
                        </Button>
                      </div>
                    ) : (
                      <>
                        <h2 className="text-sm font-semibold">
                          {sec.sectionTitle}
                        </h2>
                        <Badge
                          variant="secondary"
                          className="font-mono text-xs font-normal"
                        >
                          {secItems.length} check
                          {secItems.length === 1 ? '' : 's'}
                        </Badge>
                      </>
                    )}
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        disabled={secIdx <= 0}
                        onClick={() => handleMoveSection(sec.sectionKey, -1)}
                        title="Move section up"
                      >
                        <ArrowUp className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        disabled={secIdx >= sections.length - 1}
                        onClick={() => handleMoveSection(sec.sectionKey, 1)}
                        title="Move section down"
                      >
                        <ArrowDown className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          setRenamingSectionKey(sec.sectionKey);
                          setRenameDraft(sec.sectionTitle);
                        }}
                      >
                        Rename
                      </Button>
                      {sections.length > 1 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400"
                          onClick={() => handleDeleteSection(sec.sectionKey)}
                        >
                          Remove Section
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2.5 text-xs"
                        onClick={() => handleAddCheckItem(sec)}
                      >
                        <Plus className="size-3.5" />
                        Add Check
                      </Button>
                    </div>
                  )}
                </div>

                {secItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No checks in this section yet. Click{' '}
                    <strong>Add Check</strong> above or insert from Starter
                    Presets.
                  </div>
                ) : (
                  <div className="divide-y">
                    {secItems.map((item, idx) => (
                      <div key={item.clientId} className="space-y-3 p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge
                              variant="outline"
                              className="font-mono text-xs"
                            >
                              #{idx + 1}
                            </Badge>
                            <span className="font-mono text-xs text-muted-foreground">
                              {item.itemKey}
                            </span>
                            {item.isMandatory && (
                              <Badge
                                variant="outline"
                                className="border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300"
                              >
                                Mandatory
                              </Badge>
                            )}
                            {item.requirePhotoOnFail && (
                              <Badge
                                variant="outline"
                                className="gap-1 text-xs"
                              >
                                <Camera className="size-3" />
                                Photo on Fail
                              </Badge>
                            )}
                          </div>

                          {canManage && (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                disabled={idx === 0}
                                onClick={() =>
                                  moveItemWithinSection(item.clientId, -1)
                                }
                                title="Move up"
                              >
                                <ArrowUp className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                disabled={idx === secItems.length - 1}
                                onClick={() =>
                                  moveItemWithinSection(item.clientId, 1)
                                }
                                title="Move down"
                              >
                                <ArrowDown className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => duplicateItem(item.clientId)}
                                title="Duplicate check"
                              >
                                <Copy className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                onClick={() => removeItem(item.clientId)}
                                title="Delete check"
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          )}
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="space-y-1 sm:col-span-2">
                            <Label className="text-xs font-semibold">
                              Check Title{' '}
                              <span className="text-destructive">*</span>
                            </Label>
                            <Input
                              disabled={!canManage}
                              value={item.title}
                              onChange={(e) => {
                                const nextTitle = e.target.value;
                                const patch: Partial<BuilderTemplateItem> = {
                                  title: nextTitle,
                                };
                                if (!item.keyLocked && nextTitle.trim()) {
                                  const used = new Set(
                                    items
                                      .filter(
                                        (x) => x.clientId !== item.clientId,
                                      )
                                      .map((x) => x.itemKey),
                                  );
                                  patch.itemKey = makeUniqueKey(
                                    nextTitle,
                                    used,
                                  );
                                }
                                updateItem(item.clientId, patch);
                              }}
                              placeholder="e.g. Main / Jockey Pump Auto Mode Verification"
                              className="h-9 text-xs"
                            />
                          </div>

                          <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                              Response Type
                            </Label>
                            <Select
                              disabled={!canManage}
                              value={item.itemType}
                              onValueChange={(val) =>
                                updateItem(item.clientId, {
                                  itemType: val as AmcChecklistItemType,
                                })
                              }
                            >
                              <SelectTrigger className="h-9 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {AMC_ITEM_TYPE_OPTIONS.map((t) => (
                                  <SelectItem
                                    key={t.value}
                                    value={t.value}
                                    className="text-xs"
                                  >
                                    {t.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                              Unique Check Key
                            </Label>
                            <Input
                              disabled={!canManage}
                              value={item.itemKey}
                              onChange={(e) =>
                                updateItem(item.clientId, {
                                  itemKey: e.target.value,
                                  keyLocked: true,
                                })
                              }
                              className="h-9 font-mono text-xs"
                            />
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                              Acceptance Criteria{' '}
                              <span className="text-destructive">*</span>
                            </Label>
                            <Input
                              disabled={!canManage}
                              value={item.acceptanceCriteria}
                              onChange={(e) =>
                                updateItem(item.clientId, {
                                  acceptanceCriteria: e.target.value,
                                })
                              }
                              placeholder="Expected reading or visual standard…"
                              className="h-9 text-xs"
                            />
                          </div>

                          <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                              Helper Notes (optional)
                            </Label>
                            <Input
                              disabled={!canManage}
                              value={item.description}
                              onChange={(e) =>
                                updateItem(item.clientId, {
                                  description: e.target.value,
                                })
                              }
                              placeholder="Extra instructions for the technician…"
                              className="h-9 text-xs"
                            />
                          </div>
                        </div>

                        {item.itemType === 'numeric_reading' && (
                          <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-3">
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold">
                                Unit
                              </Label>
                              <Input
                                disabled={!canManage}
                                value={item.unit}
                                onChange={(e) =>
                                  updateItem(item.clientId, {
                                    unit: e.target.value,
                                  })
                                }
                                placeholder="e.g. kg/cm², V, bar"
                                className="h-8 text-xs"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold">
                                Minimum Allowed
                              </Label>
                              <Input
                                disabled={!canManage}
                                type="number"
                                step="any"
                                value={item.minValue}
                                onChange={(e) =>
                                  updateItem(item.clientId, {
                                    minValue: e.target.value,
                                  })
                                }
                                placeholder="e.g. 5.5"
                                className="h-8 font-mono text-xs"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold">
                                Maximum Allowed
                              </Label>
                              <Input
                                disabled={!canManage}
                                type="number"
                                step="any"
                                value={item.maxValue}
                                onChange={(e) =>
                                  updateItem(item.clientId, {
                                    maxValue: e.target.value,
                                  })
                                }
                                placeholder="e.g. 8.5"
                                className="h-8 font-mono text-xs"
                              />
                            </div>
                          </div>
                        )}

                        {item.itemType === 'select' && (
                          <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold">
                                Dropdown Options (comma-separated){' '}
                                <span className="text-destructive">*</span>
                              </Label>
                              <Input
                                disabled={!canManage}
                                value={item.optionsText}
                                onChange={(e) =>
                                  updateItem(item.clientId, {
                                    optionsText: e.target.value,
                                  })
                                }
                                placeholder="Full, 75%, 50%, Low"
                                className="h-8 text-xs"
                              />
                            </div>
                            {item.optionsText.trim() && (
                              <div className="flex flex-wrap gap-1.5">
                                {item.optionsText
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean)
                                  .map((opt) => (
                                    <Badge
                                      key={opt}
                                      variant="secondary"
                                      className="text-xs"
                                    >
                                      {opt}
                                    </Badge>
                                  ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-5 pt-0.5">
                          <label className="inline-flex cursor-pointer items-center gap-2">
                            <Checkbox
                              disabled={!canManage}
                              checked={item.isMandatory}
                              onCheckedChange={(checked) =>
                                updateItem(item.clientId, {
                                  isMandatory: checked === true,
                                })
                              }
                            />
                            <span className="text-xs font-medium">
                              Mandatory check
                            </span>
                          </label>

                          <label className="inline-flex cursor-pointer items-center gap-2">
                            <Checkbox
                              disabled={!canManage}
                              checked={item.requirePhotoOnFail}
                              onCheckedChange={(checked) =>
                                updateItem(item.clientId, {
                                  requirePhotoOnFail: checked === true,
                                })
                              }
                            />
                            <span className="text-xs font-medium">
                              Require site photo if marked Not OK
                            </span>
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* 5. Sticky Bottom Unsaved Changes Bar */}
      {isDirty && canManage && (
        <div className="fixed bottom-4 left-1/2 z-30 flex w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background/95 px-4 py-2.5 shadow-2xl backdrop-blur-md">
          <div className="flex items-center gap-2 text-xs">
            <span className="size-2 rounded-full bg-amber-500" />
            <span className="font-semibold">Unsaved changes</span>
            <span className="text-muted-foreground">
              · {sections.length} section{sections.length === 1 ? '' : 's'} ·{' '}
              {items.length} check{items.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              asChild
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs"
            >
              <Link to="/amc/templates">Cancel</Link>
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={saveMutation.isPending}
              onClick={validateAndSave}
            >
              {saveMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Save className="size-3.5" />
              )}
              Save Template
            </Button>
          </div>
        </div>
      )}

      {/* Starter Fire Safety Section Presets Drawer */}
      <Sheet open={presetsOpen} onOpenChange={setPresetsOpen}>
        <SheetContent side="right" size="md">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              Fire Safety Starter Presets
            </SheetTitle>
            <SheetDescription>
              Insert standard sections &amp; checks in one click, then customize
              ranges, criteria, or mandatory flags.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            {STARTER_SECTION_PRESETS.map((preset) => (
              <div
                key={preset.sectionKey}
                className="flex items-start justify-between gap-3 rounded-xl border p-3.5 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold">
                      {preset.sectionTitle}
                    </p>
                    <Badge variant="secondary" className="text-xs">
                      {preset.items.length} checks
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {preset.summary}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0 gap-1 text-xs"
                  onClick={() => handleInsertPreset(preset)}
                >
                  <Plus className="size-3.5" />
                  Insert
                </Button>
              </div>
            ))}
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setPresetsOpen(false)}
            >
              Done
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Live Technician Checklist Preview Drawer */}
      <Sheet open={previewOpen} onOpenChange={setPreviewOpen}>
        <SheetContent side="right" size="lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Eye className="size-4 text-primary" />
              Live Checklist Preview
            </SheetTitle>
            <SheetDescription>
              Test how field engineers will see and fill this template during PM
              visits (including out-of-range auto-fail and health score).
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <SectionedChecklistRunner
              results={previewResults}
              templateItems={previewTemplateItems}
              onChange={setPreviewResults}
            />
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPreviewOpen(false)}
            >
              Close Preview
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Unsaved Navigation Guard Dialog */}
      <Dialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open && blocker.state === 'blocked') blocker.reset();
        }}
      >
        <DialogContent size="sm" className="gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-border/80 px-6 py-4">
            <DialogTitle>Discard unsaved changes?</DialogTitle>
            <DialogDescription>
              You have unsaved edits to this AMC checking template. Leaving now
              will discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="py-4 text-xs text-muted-foreground">
            Click <strong>Stay on Page</strong> to keep editing and save your
            template.
          </DialogBody>
          <DialogFooter className="bg-muted/25 px-6 py-3.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => blocker.state === 'blocked' && blocker.reset()}
            >
              Stay on Page
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => blocker.state === 'blocked' && blocker.proceed()}
            >
              Leave &amp; Discard
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
