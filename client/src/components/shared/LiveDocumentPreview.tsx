import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FileText,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  SharedDocumentTemplate,
  type PdfHeaderMode,
  type PdfTemplateStyle,
  type SharedDocumentData,
} from "@fire-safety/shared/pdf-templates";

import { apiClient } from "@/api/client";
import type { DocumentBrandingPreviewConfig } from "@/api/engineering";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function fetchBrandingDataUrl(
  slot: "full_letterhead" | "full_footer" | "brochure_page" | "logo" | "signature" | "stamp",
): Promise<string | null> {
  try {
    const res = await apiClient.get<ArrayBuffer>(`/admin/company-settings/branding/${slot}`, {
      responseType: "arraybuffer",
    });
    const contentType = String(res.headers?.["content-type"] ?? "image/webp").split(";")[0]?.trim();
    const mime =
      contentType === "image/png" || contentType === "image/jpeg" || contentType === "image/webp"
        ? contentType
        : "image/webp";
    return `data:${mime};base64,${arrayBufferToBase64(res.data)}`;
  } catch {
    return null;
  }
}

export interface LiveDocumentPreviewProps {
  data: SharedDocumentData;
  template?: PdfTemplateStyle;
  headerMode?: PdfHeaderMode;
  sectionBandColor?: string;
  subSectionBandColor?: string;
  totalRowColor?: string;
  documentBranding?: DocumentBrandingPreviewConfig;
  className?: string;
}

/**
 * Continuous-scroll A4-width preview rendering the exact same pure React components
 * used by Puppeteer server-side (`@fire-safety/shared/pdf-templates`).
 *
 * Uses `useDeferredValue` + memoized sections so typing in BOQ/Quotation cells stays responsive,
 * and never applies fixed `aspect-[210/297]` clipping so 60+ item BOQs scroll cleanly.
 */
export function LiveDocumentPreview({
  data,
  template,
  headerMode,
  sectionBandColor,
  subSectionBandColor,
  totalRowColor,
  documentBranding,
  className,
}: LiveDocumentPreviewProps) {
  const deferredData = useDeferredValue(data);

  const needsRemoteAssets = Boolean(
    documentBranding &&
      (documentBranding.hasFullLetterhead ||
        documentBranding.hasFullFooter ||
        documentBranding.hasBrochurePage ||
        documentBranding.hasLogo ||
        documentBranding.hasSignature ||
        documentBranding.hasStamp) &&
      !deferredData.fullLetterheadDataUrl &&
      !deferredData.fullFooterDataUrl &&
      !deferredData.brochureDataUrl &&
      !deferredData.logoDataUrl &&
      !deferredData.signatureDataUrl &&
      !deferredData.stampDataUrl,
  );

  const assetsQuery = useQuery({
    queryKey: [
      "platform",
      "document-branding-data-urls",
      documentBranding?.brandingVersion ?? 0,
      Boolean(documentBranding?.hasFullLetterhead),
      Boolean(documentBranding?.hasFullFooter),
      Boolean(documentBranding?.hasBrochurePage),
      Boolean(documentBranding?.hasLogo),
      Boolean(documentBranding?.hasSignature),
      Boolean(documentBranding?.hasStamp),
    ] as const,
    enabled: needsRemoteAssets,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [
        fullLetterheadDataUrl,
        fullFooterDataUrl,
        brochureDataUrl,
        logoDataUrl,
        signatureDataUrl,
        stampDataUrl,
      ] = await Promise.all([
        documentBranding?.hasFullLetterhead ? fetchBrandingDataUrl("full_letterhead") : null,
        documentBranding?.hasFullFooter ? fetchBrandingDataUrl("full_footer") : null,
        documentBranding?.hasBrochurePage ? fetchBrandingDataUrl("brochure_page") : null,
        documentBranding?.hasLogo ? fetchBrandingDataUrl("logo") : null,
        documentBranding?.hasSignature ? fetchBrandingDataUrl("signature") : null,
        documentBranding?.hasStamp ? fetchBrandingDataUrl("stamp") : null,
      ]);
      return {
        fullLetterheadDataUrl,
        fullFooterDataUrl,
        brochureDataUrl,
        logoDataUrl,
        signatureDataUrl,
        stampDataUrl,
      };
    },
  });

  const resolvedTemplate: PdfTemplateStyle =
    template ?? deferredData.template ?? documentBranding?.defaultPdfTemplate ?? "professional";

  const mergedDoc = useMemo<SharedDocumentData>(() => {
    const senderContact =
      deferredData.details?.senderContact ??
      documentBranding?.senderContact ??
      undefined;
    return {
      ...deferredData,
      template: resolvedTemplate,
      headerMode: headerMode ?? deferredData.headerMode ?? documentBranding?.headerMode,
      sectionBandColor:
        sectionBandColor ??
        deferredData.sectionBandColor ??
        documentBranding?.sectionBandColor,
      subSectionBandColor:
        subSectionBandColor ??
        deferredData.subSectionBandColor ??
        documentBranding?.subSectionBandColor,
      totalRowColor:
        totalRowColor ??
        deferredData.totalRowColor ??
        documentBranding?.totalRowColor,
      pdfColumns: deferredData.pdfColumns ?? documentBranding?.pdfColumns,
      showFooterBanner:
        deferredData.showFooterBanner ?? documentBranding?.showFooterBanner,
      showSummaryCover:
        deferredData.showSummaryCover ??
        (template && template !== documentBranding?.defaultPdfTemplate
          ? template === "professional"
          : documentBranding?.showSummaryCover),
      showBrochurePage:
        deferredData.showBrochurePage ?? documentBranding?.showBrochurePage,
      brochurePlacement:
        deferredData.brochurePlacement ?? documentBranding?.brochurePlacement,
      repeatLetterheadMode:
        deferredData.repeatLetterheadMode ?? documentBranding?.repeatLetterheadMode,
      repeatMetaBoxMode:
        deferredData.repeatMetaBoxMode ?? documentBranding?.repeatMetaBoxMode,
      termsPlacement:
        deferredData.termsPlacement ?? documentBranding?.termsPlacement,
      titles: deferredData.titles ?? documentBranding?.titles,
      labels: deferredData.labels ?? documentBranding?.labels,
      fullLetterheadDataUrl:
        deferredData.fullLetterheadDataUrl ?? assetsQuery.data?.fullLetterheadDataUrl ?? undefined,
      fullFooterDataUrl:
        deferredData.fullFooterDataUrl ?? assetsQuery.data?.fullFooterDataUrl ?? undefined,
      brochureDataUrl:
        deferredData.brochureDataUrl ?? assetsQuery.data?.brochureDataUrl ?? undefined,
      logoDataUrl: deferredData.logoDataUrl ?? assetsQuery.data?.logoDataUrl ?? undefined,
      signatureDataUrl:
        deferredData.signatureDataUrl ?? assetsQuery.data?.signatureDataUrl ?? undefined,
      stampDataUrl: deferredData.stampDataUrl ?? assetsQuery.data?.stampDataUrl ?? undefined,
      details: {
        ...deferredData.details,
        senderName: deferredData.details?.senderName || documentBranding?.senderName,
        senderTagline:
          deferredData.details?.senderTagline || documentBranding?.senderTagline || undefined,
        senderAddress:
          deferredData.details?.senderAddress || documentBranding?.senderAddress || undefined,
        senderGstin:
          deferredData.details?.senderGstin || documentBranding?.senderGstin || undefined,
        senderContact,
      },
    };
  }, [
    deferredData,
    resolvedTemplate,
    headerMode,
    sectionBandColor,
    subSectionBandColor,
    totalRowColor,
    documentBranding,
    assetsQuery.data,
  ]);

  return (
    <div
      data-testid="live-document-preview"
      className={cn("flex flex-col gap-3", className)}
    >
      <div className="mx-auto w-full max-w-[794px] rounded-sm border border-border bg-white p-5 text-black shadow-sm sm:p-7">
        <SharedDocumentTemplate
          doc={mergedDoc}
          template={resolvedTemplate}
          continuousScroll={true}
        />
      </div>
      <p className="mx-auto w-full max-w-[794px] text-center text-xs text-muted-foreground">
        Continuous-scroll A4-width preview (210mm). Exact page breaks and Page X of Y footers are applied on PDF export.
      </p>
    </div>
  );
}


export function useIsDesktopXl(): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return true;
    }
    return window.matchMedia("(min-width: 1280px)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(min-width: 1280px)");
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return matches;
}

export function isFullscreenEscapeAllowed(activeEl: Element | null, doc: Document): boolean {
  if (activeEl) {
    const tag = activeEl.tagName?.toLowerCase();
    if (
      tag === "input" ||
      tag === "textarea" ||
      tag === "select" ||
      (activeEl as HTMLElement).isContentEditable
    ) {
      return false;
    }
  }
  const hasOpenPortalOverlay = Boolean(
    doc.querySelector('[role="dialog"], [role="menu"], [role="listbox"]'),
  );
  return !hasOpenPortalOverlay;
}

export function useFullscreenEscapeExit(
  isFullscreen: boolean,
  onExit: () => void,
) {
  useEffect(() => {
    if (!isFullscreen || typeof document === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isFullscreenEscapeAllowed(document.activeElement, document)) {
        event.preventDefault();
        onExit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen, onExit]);
}

export function DocumentTemplateSwitcher({
  value,
  onChange,
  disabled = false,
}: {
  value: PdfTemplateStyle;
  onChange: (next: PdfTemplateStyle) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="PDF Template Style"
      className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
    >
      {(
        [
          { key: "professional", label: "Professional" },
          { key: "local", label: "Local" },
        ] as const
      ).map((opt) => (
        <button
          key={opt.key}
          type="button"
          disabled={disabled}
          onClick={() => onChange(opt.key)}
          className={cn(
            "rounded px-2 py-1 text-xs font-medium transition-colors",
            value === opt.key
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function LivePreviewToggleButton({
  active,
  onToggle,
}: {
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      type="button"
      variant={active ? "secondary" : "outline"}
      size="sm"
      className="h-8 text-xs"
      onClick={onToggle}
    >
      {active ? (
        <EyeOff className="mr-1.5 size-3.5" />
      ) : (
        <Eye className="mr-1.5 size-3.5" />
      )}
      {active ? "Hide Preview" : "Live Preview"}
    </Button>
  );
}

export function FullscreenToggleButton({
  isFullscreen,
  onToggle,
}: {
  isFullscreen: boolean;
  onToggle: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={isFullscreen ? "secondary" : "outline"}
          size="sm"
          aria-label={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
          className="h-8 px-2.5 text-xs"
          onClick={onToggle}
        >
          {isFullscreen ? (
            <Minimize2 className="size-3.5" />
          ) : (
            <Maximize2 className="size-3.5" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-xs">
        {isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen Workspace"}
      </TooltipContent>
    </Tooltip>
  );
}

export function ExportPdfTemplateMenu({
  label = "Export PDF",
  professionalUrl,
  localUrl,
  extraItems,
}: {
  label?: string;
  professionalUrl: string;
  localUrl: string;
  extraItems?: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs">
          <Download className="mr-1.5 size-3.5" />
          {label}
          <ChevronDown className="ml-1 size-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem asChild>
          <a href={professionalUrl} target="_blank" rel="noreferrer">
            <FileText className="mr-2 size-3.5" />
            Export Professional PDF
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={localUrl} target="_blank" rel="noreferrer">
            <FileText className="mr-2 size-3.5" />
            Export Local PDF
          </a>
        </DropdownMenuItem>
        {extraItems}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
