import { useState } from "react";
import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  RefreshCw,
} from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import type { DocumentTreeEntry, DocumentTreeResponse } from "@/api/platform";
import {
  isImageFile,
  UploadedFilePreviewDialog,
} from "@/components/ImagePreview";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

function formatBytes(bytes: number | null) {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileIconFor(entry: DocumentTreeEntry) {
  if (isImageFile(entry.mimeType, entry.displayName)) return ImageIcon;
  if (
    entry.mimeType.includes("spreadsheet") ||
    entry.mimeType.includes("excel") ||
    entry.displayName.toLowerCase().endsWith(".xlsx")
  ) {
    return FileSpreadsheet;
  }
  if (entry.mimeType.includes("pdf") || entry.displayName.toLowerCase().endsWith(".pdf")) {
    return FileText;
  }
  return FileIcon;
}

function canPreviewFile(entry: DocumentTreeEntry) {
  return (
    entry.mimeType.includes("pdf") ||
    isImageFile(entry.mimeType, entry.displayName)
  );
}

export function DocumentFolderBrowser({
  title = "Documents",
  description = "Lifecycle attachments and immutable PDFs organized by module folder.",
  data,
  isLoading,
  isError,
  error,
  onRetry,
  selectedFolderKey,
  onSelectFolderKey,
  page,
  pageSize = 50,
  onPageChange,
}: {
  title?: string;
  description?: string;
  data?: DocumentTreeResponse;
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  onRetry?: () => void;
  selectedFolderKey?: string;
  onSelectFolderKey?: (folder: string) => void;
  page?: number;
  pageSize?: number;
  onPageChange?: (nextPage: number) => void;
}) {
  const folders = data?.folders ?? [];
  const isServerPaginated = Boolean(onSelectFolderKey || onPageChange || Array.isArray(data?.items));
  const defaultFolder = isServerPaginated
    ? "all"
    : (folders.find((f) => f.count > 0)?.subfolder ?? folders[0]?.subfolder ?? "");
  const [internalSubfolder, setInternalSubfolder] = useState<string>("");
  const [previewFile, setPreviewFile] = useState<DocumentTreeEntry | null>(null);

  const activeKey = selectedFolderKey ?? (internalSubfolder || defaultFolder);
  const selectedFolder =
    activeKey === "all"
      ? null
      : (folders.find((f) => f.subfolder === activeKey) ??
        (!isServerPaginated ? folders[0] : null));

  const displayedFiles: DocumentTreeEntry[] = isServerPaginated && Array.isArray(data?.items)
    ? data.items
    : (selectedFolder?.files ?? []);
  const totalFiles = folders.reduce((sum, f) => sum + f.count, 0);
  const totalItemCount = isServerPaginated ? (data?.totalCount ?? displayedFiles.length) : displayedFiles.length;
  const currentPage = data?.page ?? page ?? 1;
  const currentSize = data?.pageSize ?? pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItemCount / Math.max(1, currentSize)));

  const handleFolderClick = (key: string) => {
    if (onSelectFolderKey) {
      onSelectFolderKey(key);
    } else {
      setInternalSubfolder(key);
    }
  };

  if (isLoading) {
    return (
      <Card className="shadow-2xs">
        <CardHeader>
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-72" />
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-[240px_1fr]">
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-56 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Unable to load document folders</AlertTitle>
        <AlertDescription className="flex items-center justify-between gap-3">
          <span>{getApiErrorMessage(error, "Could not fetch scoped documents.")}</span>
          {onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RefreshCw className="mr-1.5 size-3.5" />
              Retry
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <>
      <Card className="shadow-2xs overflow-hidden">
        <CardHeader className="border-b bg-card/60 p-4 pb-3 flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <FolderOpen className="size-4 text-primary" />
              {title}
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              {description}{" "}
              {data?.entitySlug ? (
                <span className="font-mono text-xs text-muted-foreground">
                  Root: /{data.entitySlug}/
                </span>
              ) : null}
            </CardDescription>
          </div>
          <Badge variant="secondary" className="rounded-md font-mono text-xs">
            {totalFiles} file{totalFiles === 1 ? "" : "s"}
          </Badge>
        </CardHeader>

        <CardContent className="p-0">
          {folders.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No accessible document folders yet. Lifecycle files and PDFs will appear here once uploaded or issued.
            </div>
          ) : (
            <div className="grid md:grid-cols-[260px_minmax(0,1fr)]">
              {/* Folder Sidebar */}
              <div className="border-b bg-muted/20 p-3 md:border-r md:border-b-0">
                <p className="mb-2 px-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Folders ({folders.length})
                </p>
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 md:grid-cols-1">
                  {isServerPaginated && (
                    <button
                      type="button"
                      onClick={() => handleFolderClick("all")}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                        activeKey === "all"
                          ? "bg-muted font-medium text-foreground border-l-2 border-primary"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FolderOpen className="size-3.5 shrink-0" />
                        <span className="truncate">All Permitted Folders</span>
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {totalFiles}
                      </span>
                    </button>
                  )}
                  {folders.map((folder) => {
                    const isSelected = activeKey === folder.subfolder || (!isServerPaginated && selectedFolder?.subfolder === folder.subfolder);
                    const Icon = isSelected ? FolderOpen : Folder;
                    return (
                      <button
                        key={folder.subfolder}
                        type="button"
                        onClick={() => handleFolderClick(folder.subfolder)}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                          isSelected
                            ? "bg-muted font-medium text-foreground border-l-2 border-primary"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Icon className="size-3.5 shrink-0" />
                          <span className="truncate">{folder.label}</span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {folder.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Files List */}
              <div className="min-w-0 p-4">
                {(selectedFolder || isServerPaginated) ? (
                  <>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">
                          {selectedFolder ? selectedFolder.label : "All Permitted Documents"}
                        </h3>
                        <p className="font-mono text-xs text-muted-foreground">
                          /{data?.entitySlug}/{selectedFolder ? `${selectedFolder.subfolder}/` : ""}
                        </p>
                      </div>
                      <Badge variant="outline" className="rounded-md font-mono text-xs">
                        {totalItemCount} item{totalItemCount === 1 ? "" : "s"}
                      </Badge>
                    </div>

                    {displayedFiles.length === 0 ? (
                      <div className="rounded-md border py-8 text-center text-xs text-muted-foreground">
                        No files recorded in {selectedFolder ? selectedFolder.label : "this project"} yet.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="overflow-x-auto rounded-md border">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="text-xs">Document</TableHead>
                                <TableHead className="text-xs">Uploaded by</TableHead>
                                <TableHead className="text-xs">Date</TableHead>
                                <TableHead className="text-xs text-right">Size</TableHead>
                                <TableHead className="text-xs text-right">Actions</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {displayedFiles.map((file) => {
                              const Icon = fileIconFor(file);
                              const previewable = canPreviewFile(file);
                              return (
                                <TableRow key={file.id}>
                                  <TableCell className="max-w-xs">
                                    <div className="flex items-center gap-2">
                                      <Icon className="size-4 shrink-0 text-primary" />
                                      <span
                                        className="truncate text-xs font-medium"
                                        title={file.displayName}
                                      >
                                        {file.displayName}
                                      </span>
                                    </div>
                                  </TableCell>
                                  <TableCell className="text-xs text-muted-foreground">
                                    {file.uploadedBy ?? "System"}
                                  </TableCell>
                                  <TableCell className="text-xs text-muted-foreground tabular-nums">
                                    {new Date(file.createdAt).toLocaleDateString()}
                                  </TableCell>
                                  <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                                    {formatBytes(file.sizeBytes)}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    <div className="inline-flex items-center gap-1">
                                      {previewable && (
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="ghost"
                                          onClick={() => setPreviewFile(file)}
                                        >
                                          <Eye className="mr-1 size-3" />
                                          Preview
                                        </Button>
                                      )}
                                      <Button
                                        asChild
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                      >
                                        <a
                                          href={file.downloadUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          download={file.displayName}
                                        >
                                          <Download className="mr-1 size-3" />
                                          Download
                                        </a>
                                      </Button>
                                    </div>
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                        </div>
                        {onPageChange && totalPages > 1 && (
                          <div className="flex items-center justify-between text-xs text-muted-foreground">
                            <span className="font-mono tabular-nums">
                              Page {currentPage} of {totalPages} ({totalItemCount} total)
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={currentPage <= 1}
                                onClick={() => onPageChange(currentPage - 1)}
                              >
                                <ChevronLeft className="mr-1 size-3" />
                                Previous
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={currentPage >= totalPages}
                                onClick={() => onPageChange(currentPage + 1)}
                              >
                                Next
                                <ChevronRight className="ml-1 size-3" />
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <UploadedFilePreviewDialog
        open={Boolean(previewFile)}
        onOpenChange={(open) => {
          if (!open) setPreviewFile(null);
        }}
        title={previewFile?.displayName}
        src={previewFile?.downloadUrl}
        mimeType={previewFile?.mimeType}
        downloadHref={previewFile?.downloadUrl}
      />
    </>
  );
}

export function ConnectedDocumentFolderBrowser<
  TQueryKey extends readonly unknown[],
>({
  queryOptionsFn,
  title,
  description,
  selectedFolderKey,
  onSelectFolderKey,
  page,
  pageSize,
  onPageChange,
}: {
  queryOptionsFn: UseQueryOptions<
    DocumentTreeResponse,
    Error,
    DocumentTreeResponse,
    TQueryKey
  >;
  title?: string;
  description?: string;
  selectedFolderKey?: string;
  onSelectFolderKey?: (folder: string) => void;
  page?: number;
  pageSize?: number;
  onPageChange?: (nextPage: number) => void;
}) {
  const query = useQuery(queryOptionsFn);
  return (
    <DocumentFolderBrowser
      title={title}
      description={description}
      data={query.data}
      isLoading={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => query.refetch()}
      selectedFolderKey={selectedFolderKey}
      onSelectFolderKey={onSelectFolderKey}
      page={page}
      pageSize={pageSize}
      onPageChange={onPageChange}
    />
  );
}
