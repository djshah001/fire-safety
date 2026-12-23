import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, SlidersHorizontal } from "lucide-react";

import type { BoqCatalogItem, ConfigurableFamilyInfo } from "@/api/engineering";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  filterConfigurableFamilies,
  searchCatalogItems,
  splitHighlightSegments,
} from "@/lib/catalogSearch";
import { cn } from "@/lib/utils";

const MAX_RENDERED_CATALOG_ITEMS = 50;

function HighlightedText({
  text,
  tokens,
}: {
  text: string;
  tokens: readonly string[];
}) {
  const segments = useMemo(
    () => splitHighlightSegments(text, tokens),
    [text, tokens],
  );
  return (
    <>
      {segments.map((seg, idx) =>
        seg.matched ? (
          <mark
            key={idx}
            className="rounded-xs bg-amber-200/80 px-0.5 text-foreground dark:bg-amber-500/35"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </>
  );
}

export interface CatalogItemComboboxProps {
  valueItemId?: string;
  valueItemCode?: string;
  valueItemName?: string;
  valueUnitSymbol?: string;
  catalogItems: readonly BoqCatalogItem[];
  configurableFamilies?: readonly ConfigurableFamilyInfo[];
  loading?: boolean;
  disabled?: boolean;
  autoFocusTrigger?: boolean;
  placeholder?: string;
  triggerClassName?: string;
  onSelectItem: (item: BoqCatalogItem) => void;
  onSelectConfigurableFamily?: (family: ConfigurableFamilyInfo) => void;
}

export function CatalogItemCombobox({
  valueItemId,
  valueItemCode,
  valueItemName,
  valueUnitSymbol,
  catalogItems,
  configurableFamilies = [],
  loading = false,
  disabled = false,
  autoFocusTrigger = false,
  placeholder = "Search or choose item…",
  triggerClassName,
  onSelectItem,
  onSelectConfigurableFamily,
}: CatalogItemComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (autoFocusTrigger && !disabled) {
      triggerRef.current?.focus();
    }
  }, [autoFocusTrigger, disabled]);

  const result = useMemo(
    () => searchCatalogItems(catalogItems, query, MAX_RENDERED_CATALOG_ITEMS),
    [catalogItems, query],
  );

  const matchedFamilies = useMemo(
    () =>
      onSelectConfigurableFamily
        ? filterConfigurableFamilies(configurableFamilies, query)
        : [],
    [configurableFamilies, query, onSelectConfigurableFamily],
  );

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [query, open]);

  if (disabled) {
    return (
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground truncate">
          {valueItemName || "Select item"}
        </p>
        <div className="flex items-center gap-1.5 mt-0.5">
          {valueItemCode && (
            <span className="font-mono text-[10px] text-muted-foreground">
              {valueItemCode}
            </span>
          )}
          {valueUnitSymbol && (
            <Badge variant="outline" className="h-4 px-1 text-[10px] font-normal">
              {valueUnitSymbol}
            </Badge>
          )}
        </div>
      </div>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setQuery("");
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn(
            "h-auto min-h-8 w-full justify-between px-2.5 py-1.5 text-left font-normal",
            !valueItemId && "border-dashed text-muted-foreground",
            triggerClassName,
          )}
        >
          <div className="min-w-0 flex-1 pr-1">
            {valueItemId ? (
              <>
                <p className="truncate text-xs font-medium text-foreground">
                  {valueItemName}
                </p>
                <p className="truncate font-mono text-[10px] text-muted-foreground">
                  {valueItemCode}
                  {valueUnitSymbol ? ` · ${valueUnitSymbol}` : ""}
                </p>
              </>
            ) : (
              <span className="text-xs">{placeholder}</span>
            )}
          </div>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(560px,calc(100vw-2rem))] sm:min-w-[460px] max-w-[600px] p-0"
        align="start"
      >
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Search by code, name, size (e.g. gi pipe 150)…"
            autoFocus
          />
          <CommandList ref={listRef} className="max-h-72 overflow-y-auto">
            <CommandEmpty>
              {loading
                ? "Loading catalogue items…"
                : "No active catalog items match."}
            </CommandEmpty>
            {matchedFamilies.length > 0 && onSelectConfigurableFamily && (
              <CommandGroup heading="Configure Variant Specs (Inline)">
                {matchedFamilies.map((family) => {
                  const summary =
                    family.specifications && family.specifications.length > 0
                      ? family.specifications
                          .slice()
                          .sort((a, b) => a.sortOrder - b.sortOrder)
                          .map((s) => s.unitLabel || s.label)
                          .join(" · ")
                      : "Flow · Head · HP";
                  return (
                    <CommandItem
                      key={`cfg-fam-${family.id}`}
                      value={`configure-family-${family.id}`}
                      onSelect={() => {
                        onSelectConfigurableFamily(family);
                        setOpen(false);
                        setQuery("");
                      }}
                      className="flex items-start justify-between gap-2 py-2 bg-primary/[0.03] border-b border-border/40 last:border-b-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="text-xs font-semibold text-foreground">
                            <HighlightedText text={family.name} tokens={result.tokens} />
                          </span>
                          <Badge variant="secondary" className="h-4 px-1.5 text-[9px] text-primary">
                            Configure
                          </Badge>
                        </div>
                        <p className="pl-5 text-[11px] text-muted-foreground">
                          Configure {summary} → Auto-match or create SKU
                        </p>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
            <CommandGroup heading={matchedFamilies.length > 0 ? "Existing Catalog SKUs" : undefined}>
              {result.items.map((item) => {
                const selected = item.id === valueItemId;
                const accessoryCount = item.defaultAccessories?.length ?? 0;
                return (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    onSelect={() => {
                      onSelectItem(item);
                      setOpen(false);
                      setQuery("");
                    }}
                    className="flex items-start justify-between gap-2 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Check
                          className={cn(
                            "h-3.5 w-3.5 shrink-0",
                            selected ? "opacity-100" : "opacity-0",
                          )}
                        />
                        <span className="font-mono text-[11px] font-semibold text-foreground">
                          <HighlightedText text={item.code} tokens={result.tokens} />
                        </span>
                        <Badge variant="outline" className="h-4 px-1 text-[9px]">
                          {item.unitSymbol}
                        </Badge>
                        {item.itemType === "consumable" && (
                          <Badge variant="secondary" className="h-4 px-1 text-[9px]">
                            Consumable
                          </Badge>
                        )}
                        {accessoryCount > 0 && (
                          <Badge variant="secondary" className="h-4 px-1 text-[9px]">
                            Kit +{accessoryCount}
                          </Badge>
                        )}
                      </div>
                      <p className="pl-5 text-xs font-medium text-foreground whitespace-normal break-words">
                        <HighlightedText text={item.name} tokens={result.tokens} />
                      </p>
                      <p className="pl-5 text-[10px] text-muted-foreground whitespace-normal break-words">
                        {item.categoryName}
                        {item.familyName ? ` · ${item.familyName}` : ""}
                      </p>
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
          {result.totalMatches > MAX_RENDERED_CATALOG_ITEMS && (
            <div className="border-t bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
              Showing top {MAX_RENDERED_CATALOG_ITEMS} of {result.totalMatches} — type size/code to narrow
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
