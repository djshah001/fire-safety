import * as React from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type SearchableSelectOption = {
  value: string;
  label: string;
  meta?: string;
  keywords?: string[];
  disabled?: boolean;
};

export function filterSearchableSelectOptions(
  options: readonly SearchableSelectOption[],
  query: string,
): SearchableSelectOption[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...options];
  const terms = normalized.split(/\s+/).filter(Boolean);
  return options.filter((opt) => {
    const haystack = [opt.label, opt.meta ?? "", ...(opt.keywords ?? [])]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export type SearchableSelectProps = {
  value?: string | null;
  onValueChange: (value: string) => void;
  options: readonly SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  allowClear?: boolean;
  clearLabel?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  required?: boolean;
  "aria-label"?: string;
  triggerClassName?: string;
  contentClassName?: string;
  renderOption?: (
    option: SearchableSelectOption,
    selected: boolean,
  ) => React.ReactNode;
  onSearchChange?: (search: string) => void;
};

export function SearchableSelect({
  value,
  onValueChange,
  options,
  placeholder = "Select option…",
  searchPlaceholder = "Search…",
  emptyText = "No matching options found.",
  allowClear = false,
  clearLabel = "Clear selection",
  disabled = false,
  id,
  name,
  required,
  "aria-label": ariaLabel,
  triggerClassName,
  contentClassName,
  renderOption,
  onSearchChange,
}: SearchableSelectProps) {
  const [open, setOpen] = React.useState(false);
  const resolvedValue = value ?? "";
  const selected = options.find((opt) => opt.value === resolvedValue);
  const showClear = allowClear && Boolean(resolvedValue) && !disabled;

  return (
    <div className="relative w-full min-w-0">
      {name && (
        <input
          type="hidden"
          name={name}
          value={resolvedValue}
          required={required}
        />
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label={ariaLabel}
            disabled={disabled}
            className={cn(
              "h-9 w-full min-w-0 justify-between px-2.5 text-left font-normal",
              !selected && "text-muted-foreground",
              showClear && "pr-12",
              triggerClassName,
            )}
          >
            <span className="min-w-0 flex-1 truncate text-xs sm:text-sm">
              {selected ? (
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate text-foreground">
                    {selected.label}
                  </span>
                  {selected.meta && (
                    <span className="hidden sm:inline shrink-0 truncate font-mono text-[11px] text-muted-foreground max-w-[140px]">
                      {selected.meta}
                    </span>
                  )}
                </span>
              ) : (
                placeholder
              )}
            </span>
            <ChevronsUpDown className="ml-1.5 size-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className={cn(
            "w-[var(--radix-popover-trigger-width)] min-w-[260px] max-w-[min(480px,calc(100vw-2rem))] p-0",
            contentClassName,
          )}
        >
          <Command>
            <CommandInput
              placeholder={searchPlaceholder}
              onValueChange={onSearchChange}
            />
            <CommandList className="max-h-72 overflow-y-auto">
              <CommandEmpty>{emptyText}</CommandEmpty>
              <CommandGroup>
                {options.map((opt) => {
                  const isSelected = opt.value === resolvedValue;
                  const searchableText = [
                    opt.label,
                    opt.meta ?? "",
                    ...(opt.keywords ?? []),
                    opt.value,
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <CommandItem
                      key={opt.value}
                      value={searchableText}
                      disabled={opt.disabled}
                      onSelect={() => {
                        onValueChange(opt.value);
                        setOpen(false);
                      }}
                      className="flex items-start justify-between gap-2 py-2"
                    >
                      {renderOption ? (
                        renderOption(opt, isSelected)
                      ) : (
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-foreground">
                            {opt.label}
                          </p>
                          {opt.meta && (
                            <p className="truncate font-mono text-[11px] text-muted-foreground">
                              {opt.meta}
                            </p>
                          )}
                        </div>
                      )}
                      <Check
                        className={cn(
                          "mt-0.5 size-3.5 shrink-0 text-primary",
                          isSelected ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {showClear && (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onValueChange("");
          }}
          className="absolute right-7 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export type SearchableMultiSelectProps = {
  values: readonly string[];
  onValuesChange: (values: string[]) => void;
  options: readonly SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  triggerClassName?: string;
  contentClassName?: string;
  renderOption?: (
    option: SearchableSelectOption,
    selected: boolean,
  ) => React.ReactNode;
  onSearchChange?: (search: string) => void;
};

export function SearchableMultiSelect({
  values,
  onValuesChange,
  options,
  placeholder = "Select options…",
  searchPlaceholder = "Search…",
  emptyText = "No matching options found.",
  disabled = false,
  id,
  "aria-label": ariaLabel,
  triggerClassName,
  contentClassName,
  renderOption,
  onSearchChange,
}: SearchableMultiSelectProps) {
  const [open, setOpen] = React.useState(false);
  const selectedSet = React.useMemo(() => new Set(values), [values]);
  const selectedOptions = options.filter((opt) => selectedSet.has(opt.value));

  const toggleValue = (val: string) => {
    if (selectedSet.has(val)) {
      onValuesChange(values.filter((v) => v !== val));
    } else {
      onValuesChange([...values, val]);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "h-9 w-full justify-between px-3 font-normal text-xs",
            selectedOptions.length === 0 && "text-muted-foreground",
            triggerClassName,
          )}
        >
          <span className="truncate text-left">
            {selectedOptions.length === 0
              ? placeholder
              : selectedOptions.length <= 2
                ? selectedOptions.map((o) => o.label).join(", ")
                : `${selectedOptions.length} selected`}
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          "w-[var(--radix-popover-trigger-width)] min-w-[260px] max-w-[min(480px,calc(100vw-2rem))] p-0",
          contentClassName,
        )}
      >
        <Command>
          <CommandInput
            placeholder={searchPlaceholder}
            onValueChange={onSearchChange}
          />
          <CommandList className="max-h-72 overflow-y-auto">
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {options.map((opt) => {
                const isSelected = selectedSet.has(opt.value);
                const searchableText = [
                  opt.label,
                  opt.meta ?? "",
                  ...(opt.keywords ?? []),
                  opt.value,
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <CommandItem
                    key={opt.value}
                    value={searchableText}
                    disabled={opt.disabled}
                    onSelect={() => toggleValue(opt.value)}
                    className="flex items-start justify-between gap-2 py-2"
                  >
                    {renderOption ? (
                      renderOption(opt, isSelected)
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-foreground">
                          {opt.label}
                        </p>
                        {opt.meta && (
                          <p className="truncate font-mono text-[11px] text-muted-foreground">
                            {opt.meta}
                          </p>
                        )}
                      </div>
                    )}
                    <Check
                      className={cn(
                        "mt-0.5 size-3.5 shrink-0 text-primary",
                        isSelected ? "opacity-100" : "opacity-0",
                      )}
                    />
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
