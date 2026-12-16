import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";

import type { LeadServiceCategoryItem } from "@/api/crm";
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
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  mergeServiceOptions,
  type ServiceOption,
} from "./serviceCategoryHelpers";

export { mergeServiceOptions, type ServiceOption };

export function ServiceCategoryMultiSelect({
  id = "lead-service-categories",
  label = "Service Categories",
  options,
  value,
  onChange,
  placeholder = "Select one or more services…",
  disabled = false,
  required = false,
}: {
  id?: string;
  label?: string;
  options: ServiceOption[];
  value: string[];
  onChange: (nextIds: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const optionById = useMemo(
    () => new Map(options.map((opt) => [opt.id, opt])),
    [options],
  );

  const selectedSet = useMemo(() => new Set(value), [value]);

  const toggle = (optionId: string) => {
    if (selectedSet.has(optionId)) {
      onChange(value.filter((idItem) => idItem !== optionId));
    } else if (value.length < 25) {
      onChange([...value, optionId]);
    }
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold">
        {label}
        {required && <span className="text-destructive ml-0.5">*</span>}
      </Label>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="w-full justify-between min-h-9 h-auto py-1.5 px-3 font-normal text-xs"
          >
            <span className="truncate text-left">
              {value.length === 0 ? (
                <span className="text-muted-foreground">{placeholder}</span>
              ) : (
                `${value.length} service${value.length === 1 ? "" : "s"} selected`
              )}
            </span>
            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[340px] p-0" align="start">
          <Command>
            <CommandInput placeholder="Search services by name or code…" />
            <CommandList>
              <CommandEmpty>No matching service categories.</CommandEmpty>
              <CommandGroup>
                {options.map((opt) => {
                  const selected = selectedSet.has(opt.id);
                  return (
                    <CommandItem
                      key={opt.id}
                      value={`${opt.name} ${opt.code}`}
                      onSelect={() => toggle(opt.id)}
                      disabled={!opt.isActive && !selected}
                    >
                      <Check
                        className={cn(
                          "mr-2 h-3.5 w-3.5 shrink-0",
                          selected ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium">{opt.name}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {!opt.isActive && (
                            <Badge variant="outline" className="text-[10px] h-4 px-1 text-amber-600 border-amber-500/40">
                              Inactive
                            </Badge>
                          )}
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {opt.code}
                          </span>
                        </div>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Selected services">
          {value.map((selectedId, index) => {
            const opt = optionById.get(selectedId);
            const display = opt?.name ?? selectedId;
            return (
              <Badge
                key={selectedId}
                variant={opt && !opt.isActive ? "outline" : "secondary"}
                className={cn(
                  "gap-1 pr-1 text-[11px] font-normal",
                  opt && !opt.isActive && "border-amber-500/40 text-amber-700 dark:text-amber-400",
                )}
              >
                <span>{display}</span>
                {index === 0 && value.length > 1 && (
                  <span className="text-[9px] uppercase tracking-wider text-muted-foreground ml-0.5">
                    Primary
                  </span>
                )}
                {opt && !opt.isActive && (
                  <span className="text-[9px] uppercase tracking-wider opacity-80">
                    (Inactive)
                  </span>
                )}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(value.filter((item) => item !== selectedId))}
                  aria-label={`Remove ${display}`}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-muted-foreground/20 focus:outline-none"
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ServiceCategoryBadges({
  services,
  fallbackName,
  maxVisible = 2,
}: {
  services?: LeadServiceCategoryItem[];
  fallbackName?: string;
  maxVisible?: number;
}) {
  const list: Array<{ id: string; name: string; isActive?: boolean }> =
    services && services.length > 0
      ? services
      : fallbackName
        ? [{ id: "primary", name: fallbackName, isActive: true }]
        : [];

  if (list.length === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  const visible = list.slice(0, maxVisible);
  const overflow = list.slice(maxVisible);

  return (
    <div className="flex flex-wrap items-center gap-1">
      {visible.map((svc) => (
        <Badge
          key={svc.id}
          variant={svc.isActive === false ? "outline" : "secondary"}
          className="text-[10px] px-1.5 py-0 h-4.5 font-medium max-w-[140px] truncate"
        >
          {svc.name}
        </Badge>
      ))}
      {overflow.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge
              variant="outline"
              className="text-[10px] px-1.5 py-0 h-4.5 font-mono cursor-default"
            >
              +{overflow.length}
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="text-xs">
            {list.map((s) => s.name).join(", ")}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
