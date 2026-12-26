import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { CheckCircle2, Loader2, AlertCircle, Calendar, Package, ArrowRight, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { publicPriceInquiryQuery, useSubmitPublicPriceResponse, type InquiryItem } from '@/api/priceInquiry';
import {
  FLOATING_BAR,
  STAGGER_CONTAINER,
  STAGGER_ITEM,
  TRANSITION_BASE,
} from '@/lib/motion';

type ResponseRow = {
  itemRef: InquiryItem;
  unitRate: string;
  brandOffered: string;
  isCustomBrand: boolean;
  currency: string;
  leadTimeDays: string;
  notes: string;
  moq: string;
};

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0]!;
}

export function PublicPriceSubmissionPage() {
  const { token } = useParams<{ token: string }>();
  const { data, isLoading, error } = useQuery(publicPriceInquiryQuery(token ?? ''));
  const submitMutation = useSubmitPublicPriceResponse(token ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [rows, setRows] = useState<ResponseRow[]>([]);
  const [rateValidUntil, setRateValidUntil] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (data?.inquiry?.items) {
      setRows(
        (data.inquiry.items as InquiryItem[]).map((item) => {
          const defaultBrand =
            item.eligibleBrands?.find((b) => b.isPreferred)?.name ??
            item.eligibleBrands?.[0]?.name ??
            item.brandOffered ??
            "";
          return {
            itemRef: item,
            unitRate: "",
            brandOffered: defaultBrand,
            isCustomBrand: false,
            currency: "INR",
            leadTimeDays: "",
            notes: "",
            moq: "",
          };
        }),
      );
    }
  }, [data]);

  function updateRow(idx: number, field: keyof Omit<ResponseRow, 'itemRef'>, value: string) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
    if (validationError) setValidationError(null);
  }

  async function handleSubmit() {
    const validRows = rows.filter((r) => r.unitRate.trim() && !isNaN(Number(r.unitRate)));

    if (validRows.length === 0) {
      setValidationError('Please enter a valid quoted unit rate for at least one item.');
      return;
    }

    const responses = validRows.map((r) => {
      const brand = r.brandOffered?.trim();
      const combinedNotes = [
        brand ? `Brand: ${brand}` : null,
        r.notes.trim() || null,
      ]
        .filter(Boolean)
        .join(' · ');

      return {
        itemRef: {
          ...r.itemRef,
          brandOffered: brand || undefined,
        },
        unitRate: r.unitRate.trim(),
        currency: r.currency || 'INR',
        leadTimeDays: r.leadTimeDays ? parseInt(r.leadTimeDays, 10) : undefined,
        notes: combinedNotes || undefined,
        moq: r.moq.trim() || undefined,
      };
    });

    try {
      await submitMutation.mutateAsync({
        rateValidUntil: rateValidUntil || undefined,
        responses,
        saveToPriceList: true,
      });
      setSubmitted(true);
    } catch {
      setValidationError('Failed to submit prices. Please check your network and try again.');
    }
  }

  if (!token) return null;

  if (isLoading) {
    return (
      <main className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
        <Loader2 className="h-10 w-10 animate-spin text-primary mb-3" />
        <p className="text-sm text-muted-foreground">Loading price inquiry details…</p>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="min-h-screen bg-muted/20 flex items-center justify-center p-6">
        <Card className="max-w-md w-full shadow-lg">
          <CardHeader className="text-center pb-2">
            <AlertCircle className="h-12 w-12 text-destructive mx-auto mb-2" />
            <CardTitle>Invitation Link Invalid or Expired</CardTitle>
            <CardDescription>
              This price inquiry link is no longer valid or has reached its expiration date.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center text-sm text-muted-foreground">
            Please contact our procurement team to receive an updated link.
          </CardContent>
        </Card>
      </main>
    );
  }

  if (submitted) {
    return (
      <main className="min-h-screen bg-muted/20 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={TRANSITION_BASE}
          className="w-full max-w-lg"
        >
          <Card className="w-full shadow-xl border-emerald-500/30 text-center">
            <CardHeader className="space-y-3 pb-4">
              <div className="h-16 w-16 bg-emerald-100 dark:bg-emerald-950/60 rounded-full flex items-center justify-center mx-auto text-emerald-600">
                <CheckCircle2 className="h-10 w-10" />
              </div>
              <CardTitle className="text-2xl">Quotation Submitted Successfully!</CardTitle>
              <CardDescription className="text-base text-foreground/80">
                Thank you, <strong>{data.vendor.displayName}</strong>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm text-muted-foreground">
              <p>
                Your prices for <strong>{data.inquiry.title}</strong> have been recorded in our system.
                Our purchase department will review your quotes and contact you regarding the purchase order.
              </p>
              <div className="rounded-lg bg-muted p-3 text-xs text-muted-foreground flex items-center justify-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span className="font-mono">Reference Code: {data.inquiry.inquiryCode}</span>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </main>
    );
  }

  if (data.invitationStatus === 'responded') {
    return (
      <main className="min-h-screen bg-muted/20 flex items-center justify-center p-6">
        <Card className="max-w-md w-full shadow-lg">
          <CardHeader className="text-center">
            <CheckCircle2 className="h-12 w-12 text-emerald-600 mx-auto mb-2" />
            <CardTitle>Prices Already Submitted</CardTitle>
            <CardDescription>
              You have already submitted prices for <strong>{data.inquiry.inquiryCode}</strong>.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center text-sm text-muted-foreground">
            If you need to revise your rates or terms, please get in touch with our purchase representative directly.
          </CardContent>
        </Card>
      </main>
    );
  }

  const items = (data.inquiry.items as InquiryItem[]) || [];

  const quotedCount = rows.filter(
    (r) => r.unitRate.trim() !== '' && !isNaN(Number(r.unitRate)) && Number(r.unitRate) >= 0,
  ).length;

  const estimatedGrandTotal = rows.reduce((sum, r, idx) => {
    const rate = Number(r.unitRate);
    if (r.unitRate.trim() === '' || isNaN(rate) || rate < 0) return sum;
    const item = items[idx] ?? r.itemRef;
    const qty = Number(item.quantity);
    const effectiveQty = !isNaN(qty) && qty > 0 ? qty : 1;
    return sum + rate * effectiveQty;
  }, 0);

  return (
    <main className="min-h-screen bg-muted/20 px-4 py-10 pb-28">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* Header banner */}
        <div className="space-y-2 text-center">
          <Badge variant="outline" className="px-3 py-1 text-xs uppercase tracking-wider">
            Vendor Self-Service Price Portal
          </Badge>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Price Quotation Submission
          </h1>
          <p className="text-sm text-muted-foreground">
            Invited Vendor: <strong className="text-foreground">{data.vendor.displayName}</strong>
            {data.vendor.code && (
              <span className="font-mono"> ({data.vendor.code})</span>
            )}
          </p>
        </div>

        {/* Inquiry Information Card */}
        <Card className="shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <span className="font-mono text-xs font-medium uppercase text-primary">
                  {data.inquiry.inquiryCode}
                </span>
                <CardTitle className="mt-0.5 text-xl">{data.inquiry.title}</CardTitle>
              </div>
              {data.inquiry.responseDueDate && (
                <div className="flex items-center rounded-md bg-muted px-2.5 py-1 font-mono text-xs tabular-nums text-muted-foreground">
                  <Calendar className="mr-1.5 size-3.5 text-primary" />
                  Due: {new Date(`${data.inquiry.responseDueDate}T00:00:00`).toLocaleDateString()}
                </div>
              )}
            </div>
            {data.inquiry.description && (
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {data.inquiry.description}
              </p>
            )}
          </CardHeader>
        </Card>

        {validationError && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" />
            <AlertTitle>Validation Notice</AlertTitle>
            <AlertDescription>{validationError}</AlertDescription>
          </Alert>
        )}

        {/* Quote Header: Single Common Offer / Rate Valid Until */}
        <Card className="shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Quote Header</CardTitle>
            <CardDescription className="text-xs">
              Set the common validity date for your quotation.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1.5 sm:max-w-xs flex-1">
              <Label htmlFor="quote-valid-until" className="text-xs font-medium">
                Offer / Rate Valid Until
              </Label>
              <Input
                id="quote-valid-until"
                type="date"
                value={rateValidUntil}
                onChange={(e) => setRateValidUntil(e.target.value)}
                className="h-9 font-mono text-xs tabular-nums"
              />
              <p className="text-[11px] text-muted-foreground">
                Applies to all quoted items in this offer.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pb-1">
              <span className="text-[11px] text-muted-foreground mr-1">Quick presets:</span>
              {[7, 15, 30].map((days) => {
                const presetDate = addDaysIso(days);
                const active = rateValidUntil === presetDate;
                return (
                  <Button
                    key={days}
                    type="button"
                    size="sm"
                    variant={active ? 'default' : 'outline'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setRateValidUntil(presetDate)}
                  >
                    +{days} days
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Price Entry List */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Package className="size-5 text-primary" />
              Requested Items (<span className="font-mono tabular-nums">{items.length}</span>)
            </h2>
            <p className="text-xs text-muted-foreground">
              Enter rates for items you can supply
            </p>
          </div>

          <motion.div
            variants={STAGGER_CONTAINER}
            initial="hidden"
            animate="show"
            className="space-y-4"
          >
            {rows.map((row, idx) => {
              const item = items[idx] ?? row.itemRef;
              const numericRate = Number(row.unitRate);
              const hasValidRate =
                row.unitRate.trim() !== '' && !isNaN(numericRate) && numericRate > 0;
              const numericQty = Number(item.quantity);
              const lineTotal = hasValidRate
                ? numericRate * (!isNaN(numericQty) && numericQty > 0 ? numericQty : 1)
                : null;

              return (
                <motion.div key={idx} variants={STAGGER_ITEM}>
                  <Card className="border-muted-foreground/20 shadow-xs">
                    <CardContent className="space-y-4 p-4 sm:p-5">
                      {/* Item header */}
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="flex size-5 items-center justify-center rounded-full bg-primary/10 font-mono text-[11px] font-bold tabular-nums text-primary">
                              {idx + 1}
                            </span>
                            <h3 className="text-base font-semibold text-foreground">
                              {item.itemName}
                            </h3>
                          </div>
                          {item.specification && (
                            <p className="pl-7 text-xs text-muted-foreground">
                              {item.specification}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 self-start pl-7 sm:pl-0">
                          {lineTotal !== null && (
                            <Badge
                              variant="outline"
                              className="border-emerald-500/20 bg-emerald-500/10 font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400"
                            >
                              Est: ₹
                              {lineTotal.toLocaleString('en-IN', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </Badge>
                          )}
                          {item.quantity && (
                            <Badge
                              variant="secondary"
                              className="font-mono text-xs font-medium tabular-nums"
                            >
                              Qty: {item.quantity} {item.unit || ''}
                            </Badge>
                          )}
                          {item.itemCode && (
                            <Badge variant="outline" className="font-mono text-xs">
                              {item.itemCode}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {/* Input Fields */}
                      <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2 md:grid-cols-4">
                        {/* Brand / Make Selection */}
                        {row.itemRef.eligibleBrands && row.itemRef.eligibleBrands.length > 0 ? (
                          <div className="space-y-1 sm:col-span-2">
                            <Label className="text-xs font-medium">
                              Brand / Make{' '}
                              <span className="text-[11px] text-muted-foreground">
                                (from catalogue)
                              </span>
                            </Label>
                            <Select
                              value={
                                row.isCustomBrand
                                  ? '__other__'
                                  : row.brandOffered || row.itemRef.eligibleBrands[0]?.name || ''
                              }
                              onValueChange={(val) => {
                                if (val === '__other__') {
                                  setRows((prev) =>
                                    prev.map((r, i) =>
                                      i === idx
                                        ? { ...r, isCustomBrand: true, brandOffered: '' }
                                        : r,
                                    ),
                                  );
                                } else {
                                  setRows((prev) =>
                                    prev.map((r, i) =>
                                      i === idx
                                        ? { ...r, isCustomBrand: false, brandOffered: val }
                                        : r,
                                    ),
                                  );
                                }
                              }}
                            >
                              <SelectTrigger className="h-9 text-xs">
                                <SelectValue placeholder="Select Brand / Make" />
                              </SelectTrigger>
                              <SelectContent>
                                {row.itemRef.eligibleBrands.map((b) => (
                                  <SelectItem key={b.id} value={b.name} className="text-xs">
                                    {b.name} {b.model ? `· ${b.model}` : ''}{' '}
                                    {b.isPreferred ? '★ (Preferred)' : ''}
                                  </SelectItem>
                                ))}
                                <SelectItem value="__other__" className="text-xs">
                                  Other / Alternative Make…
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            {row.isCustomBrand && (
                              <Input
                                placeholder="Type alternative brand / manufacturer…"
                                value={row.brandOffered}
                                onChange={(e) =>
                                  updateRow(idx, 'brandOffered', e.target.value)
                                }
                                className="mt-1.5 h-9 text-xs"
                              />
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1 sm:col-span-2">
                            <Label className="text-xs font-medium">Brand / Make</Label>
                            <Input
                              placeholder="e.g. Manufacturer / Make"
                              value={row.brandOffered}
                              onChange={(e) =>
                                updateRow(idx, 'brandOffered', e.target.value)
                              }
                              className="h-9 text-xs"
                            />
                          </div>
                        )}

                        <div className="space-y-1">
                          <Label className="text-xs font-medium">
                            Unit Rate (₹) <span className="text-destructive">*</span>
                          </Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0.00"
                            value={row.unitRate}
                            onChange={(e) => updateRow(idx, 'unitRate', e.target.value)}
                            className="h-9 font-mono text-sm font-semibold tabular-nums"
                          />
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs font-medium">Lead Time (days)</Label>
                          <Input
                            type="number"
                            min="0"
                            placeholder="e.g. 5"
                            value={row.leadTimeDays}
                            onChange={(e) =>
                              updateRow(idx, 'leadTimeDays', e.target.value)
                            }
                            className="h-9 font-mono text-sm tabular-nums"
                          />
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs font-medium">Min Order Qty (MOQ)</Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="e.g. 1"
                            value={row.moq}
                            onChange={(e) => updateRow(idx, 'moq', e.target.value)}
                            className="h-9 font-mono text-sm tabular-nums"
                          />
                        </div>

                        <div className="space-y-1 sm:col-span-2 md:col-span-4">
                          <Label className="text-xs font-medium">
                            Warranty & Commercial Notes (optional)
                          </Label>
                          <Textarea
                            placeholder="Specify warranty terms, exclusions, delivery conditions…"
                            value={row.notes}
                            onChange={(e) => updateRow(idx, 'notes', e.target.value)}
                            rows={1}
                            className="text-xs"
                          />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </motion.div>
              );
            })}
          </motion.div>
        </div>
      </div>

      {/* Floating Bottom Summary & Submission Bar */}
      <motion.div
        {...FLOATING_BAR}
        className="fixed bottom-4 left-1/2 z-30 w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 rounded-2xl border border-border/80 bg-background/95 px-4 py-3 shadow-2xl backdrop-blur-md"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-medium text-muted-foreground">
              Quoted{' '}
              <strong className="font-mono tabular-nums text-foreground">
                {quotedCount}
              </strong>{' '}
              of{' '}
              <strong className="font-mono tabular-nums text-foreground">
                {items.length}
              </strong>{' '}
              items
            </span>
            <span className="text-muted-foreground">
              Est. Total:{' '}
              <strong className="font-mono text-sm font-semibold tabular-nums text-foreground">
                ₹
                {estimatedGrandTotal.toLocaleString('en-IN', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </strong>
            </span>
          </div>
          <Button
            className="h-10 px-5 text-sm font-semibold"
            onClick={handleSubmit}
            disabled={submitMutation.isPending}
          >
            {submitMutation.isPending ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Submitting Rates…
              </>
            ) : (
              <>
                Submit Quotation Rates
                <ArrowRight className="ml-2 size-4" />
              </>
            )}
          </Button>
        </div>
      </motion.div>
    </main>
  );
}

