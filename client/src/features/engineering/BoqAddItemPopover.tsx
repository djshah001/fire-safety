import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Layers, PackagePlus, Plus } from "lucide-react";

import { boqCatalogQuery, type BoqCatalogItem } from "@/api/engineering";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export function BoqAddItemDialog({
  open,
  jobId,
  existingSections,
  busy,
  error,
  onClose,
  onAdd,
}: {
  open: boolean;
  jobId: string;
  existingSections: string[];
  busy: boolean;
  error?: string;
  onClose: () => void;
  onAdd: (input: { itemId: string; section?: string; quantity?: string }) => void;
}) {
  const catalog = useQuery({ ...boqCatalogQuery(jobId), enabled: open && Boolean(jobId) });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<BoqCatalogItem | null>(null);
  const [section, setSection] = useState("");
  const [quantity, setQuantity] = useState("1");

  const resetAndClose = () => {
    setSelectedItem(null);
    setSection("");
    setQuantity("1");
    setPickerOpen(false);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) resetAndClose();
      }}
    >
      <SheetContent side="right" size="md">
        <form
          className="flex h-full min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selectedItem) return;
            onAdd({
              itemId: selectedItem.id,
              section: section.trim() || selectedItem.categoryName,
              quantity: quantity.trim() || "1",
            });
          }}
        >
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <PackagePlus className="size-4 text-primary" />
              Add Catalogue Item to BOQ
            </SheetTitle>
            <SheetDescription>
              Search active master items by code, name, category, or family and
              assign a BOQ section with initial quantity.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Catalogue Item *</Label>
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={pickerOpen}
                    className="h-10 w-full justify-between text-sm font-normal"
                  >
                    {selectedItem ? (
                      <span className="truncate">
                        <span className="mr-2 font-mono text-xs text-muted-foreground">
                          {selectedItem.code}
                        </span>
                        {selectedItem.name}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        Search item by code, name, or category…
                      </span>
                    )}
                    <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-3rem)] p-0"
                  align="start"
                >
                  <Command>
                    <CommandInput placeholder="Search item code, name, family…" />
                    <CommandList className="max-h-72">
                      <CommandEmpty>
                        {catalog.isPending
                          ? "Loading catalogue items…"
                          : "No matching active items found."}
                      </CommandEmpty>
                      <CommandGroup>
                        {(catalog.data ?? []).map((item) => (
                          <CommandItem
                            key={item.id}
                            value={`${item.code} ${item.name} ${item.categoryName} ${item.familyName ?? ""}`}
                            onSelect={() => {
                              setSelectedItem(item);
                              if (!section) setSection(item.categoryName);
                              setPickerOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 size-4 shrink-0",
                                selectedItem?.id === item.id
                                  ? "opacity-100"
                                  : "opacity-0",
                              )}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs text-muted-foreground">
                                  {item.code}
                                </span>
                                <span className="truncate text-sm font-medium">
                                  {item.name}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                <span>{item.categoryName}</span>
                                {item.familyName && (
                                  <>
                                    <span>·</span>
                                    <span>{item.familyName}</span>
                                  </>
                                )}
                                <span>·</span>
                                <span className="font-mono">{item.unitSymbol}</span>
                                {!item.allowFractional && (
                                  <Badge variant="outline" className="h-5 px-1.5 text-xs">
                                    Whole
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>

            {selectedItem && (
              <div className="rounded-xl border bg-muted/30 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="font-mono text-xs">
                      {selectedItem.code}
                    </Badge>
                    <Badge variant="secondary" className="text-xs">
                      {selectedItem.unitSymbol}
                    </Badge>
                    {!selectedItem.allowFractional && (
                      <Badge variant="outline" className="text-xs">
                        Whole numbers only
                      </Badge>
                    )}
                  </div>
                  <span className="text-muted-foreground">
                    {selectedItem.categoryName}
                  </span>
                </div>
                <p className="mt-1.5 text-sm font-medium text-foreground">
                  {selectedItem.name}
                </p>
                {selectedItem.specification && (
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {selectedItem.specification}
                  </p>
                )}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="add-boq-section" className="text-xs font-semibold">
                  Section / Group
                </Label>
                <Input
                  id="add-boq-section"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder={selectedItem?.categoryName || "e.g. Pump house"}
                  list="boq-existing-sections"
                  className="h-9 text-sm"
                />
                <datalist id="boq-existing-sections">
                  {existingSections.map((sec) => (
                    <option key={sec} value={sec} />
                  ))}
                </datalist>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-boq-qty" className="text-xs font-semibold">
                  Initial Quantity{" "}
                  {selectedItem ? `(${selectedItem.unitSymbol})` : ""}
                </Label>
                <Input
                  id="add-boq-qty"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  inputMode="decimal"
                  placeholder="1"
                  className="h-9 font-mono text-sm tabular-nums"
                />
              </div>
            </div>

            {existingSections.length > 0 && (
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Layers className="size-3.5" />
                  Quick-assign existing section
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {existingSections.slice(0, 8).map((sec) => (
                    <Button
                      key={sec}
                      type="button"
                      size="sm"
                      variant={section === sec ? "secondary" : "outline"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setSection(sec)}
                    >
                      {sec}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {error && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}
          </SheetBody>

          <SheetFooter>
            <Button type="button" variant="outline" size="sm" onClick={resetAndClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || !selectedItem}>
              <Plus className="mr-1.5 size-4" />
              Add to BOQ
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
