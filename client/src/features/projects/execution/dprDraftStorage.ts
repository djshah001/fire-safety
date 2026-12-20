export type DprDraftPayload = {
  workAreaOrShift: string;
  weatherCondition: string;
  workSummary: string;
  obstacles: string;
  correctiveActions: string;
  manpowerCount: string;
  skilLabor: string;
  unskilledLabor: string;
  equipmentList: string;
  selectedTaskId: string;
  taskWorkDone: string;
  taskProgressPct: string;
  consumedQtys: Record<string, string>;
  uploadedPhotos: Array<{ fileId: string; url: string; caption: string }>;
};

export function buildDprDraftStorageKey(
  userId: string,
  projectId: string,
  reportDate: string,
): string {
  return `dpr-draft:${userId}:${projectId}:${reportDate}`;
}

export function loadDprDraft(storageKey: string): DprDraftPayload | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    return JSON.parse(raw) as DprDraftPayload;
  } catch {
    return null;
  }
}

export function saveDprDraft(storageKey: string, draft: DprDraftPayload): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearDprDraft(storageKey: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors cleanly
  }
}
