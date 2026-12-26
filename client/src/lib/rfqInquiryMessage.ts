import type { InquiryItem } from "@/api/priceInquiry";

export type RfqInquiryMessageInput = {
  companyName?: string | null;
  inquiryCode: string;
  requiredByDate?: string | null;
  deliveryCity?: string | null;
  items: InquiryItem[];
  submissionUrl?: string | null;
};

function resolveItemBrandText(item: InquiryItem): string | null {
  if (item.brandOffered?.trim()) return item.brandOffered.trim();
  const preferred = item.eligibleBrands?.find((b) => b.isPreferred)?.name;
  if (preferred?.trim()) return preferred.trim();
  const names = (item.eligibleBrands ?? [])
    .map((b) => b.name?.trim())
    .filter((n): n is string => Boolean(n));
  if (names.length > 0) return names.slice(0, 3).join(" / ");
  return null;
}

/**
 * Builds a clean, vendor-safe RFQ inquiry message for clipboard copy or WhatsApp.
 * Strictly excludes internal target rates, BOQ selling rates, other vendor names, and end-client name.
 */
export function buildRfqInquiryMessage(input: RfqInquiryMessageInput): string {
  const lines: string[] = [];
  const company = input.companyName?.trim() || "Our Team";
  lines.push(`*Request for Quotation — ${input.inquiryCode}*`);
  lines.push(`Company: ${company}`);
  if (input.requiredByDate?.trim()) {
    lines.push(`Required By: ${input.requiredByDate.trim()}`);
  }
  if (input.deliveryCity?.trim()) {
    lines.push(`Delivery City: ${input.deliveryCity.trim()}`);
  }
  lines.push("");
  lines.push("*Items Required:*");

  input.items.forEach((item, idx) => {
    const parts: string[] = [item.itemName.trim()];
    const spec = item.specification?.trim();
    if (spec) parts.push(`Spec: ${spec}`);
    const brand = resolveItemBrandText(item);
    if (brand) parts.push(`Brand: ${brand}`);
    const qty = item.quantity?.trim() || "1";
    const unit = item.unit?.trim() || "NOS";
    parts.push(`Qty: ${qty} ${unit}`);
    lines.push(`${idx + 1}. ${parts.join(" | ")}`);
  });

  if (input.submissionUrl?.trim()) {
    lines.push("");
    lines.push(`Submit Quote Online: ${input.submissionUrl.trim()}`);
  }
  lines.push("");
  lines.push("Please share your best rate, availability, and delivery timeline.");
  return lines.join("\n");
}

/**
 * Builds a clean plain-text email inquiry message for selected RFQ/requisition items.
 */
export function buildRfqEmailMessage(input: RfqInquiryMessageInput): string {
  const lines: string[] = [];
  const company = input.companyName?.trim() || "Our Team";
  lines.push(`Subject: Request for Quotation — ${input.inquiryCode}`);
  lines.push("");
  lines.push("Dear Sir/Madam,");
  lines.push("");
  lines.push(`Please share your best quotation for the following item(s) against ${input.inquiryCode}:`);
  if (input.requiredByDate?.trim()) {
    lines.push(`Required By: ${input.requiredByDate.trim()}`);
  }
  if (input.deliveryCity?.trim()) {
    lines.push(`Delivery Location: ${input.deliveryCity.trim()}`);
  }
  lines.push("");

  input.items.forEach((item, idx) => {
    const parts: string[] = [item.itemName.trim()];
    const spec = item.specification?.trim();
    if (spec) parts.push(`Spec: ${spec}`);
    const brand = resolveItemBrandText(item);
    if (brand) parts.push(`Make: ${brand}`);
    const qty = item.quantity?.trim() || "1";
    const unit = item.unit?.trim() || "NOS";
    parts.push(`Qty: ${qty} ${unit}`);
    lines.push(`${idx + 1}. ${parts.join(" | ")}`);
  });

  if (input.submissionUrl?.trim()) {
    lines.push("");
    lines.push(`You may submit your rates directly using this link: ${input.submissionUrl.trim()}`);
  }
  lines.push("");
  lines.push("Kindly include rate validity, delivery lead time, and payment terms.");
  lines.push("");
  lines.push("Regards,");
  lines.push(company);
  return lines.join("\n");
}

export function normalizeIndianWhatsAppPhone(phone?: string | null): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsAppInquiryUrl(
  phone: string | null | undefined,
  message: string,
): string {
  const normalizedPhone = normalizeIndianWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  return normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback for non-HTTPS / restricted contexts
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}
