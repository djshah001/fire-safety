import { describe, expect, it } from "vitest";
import {
  buildRfqInquiryMessage,
  buildWhatsAppInquiryUrl,
  normalizeIndianWhatsAppPhone,
} from "@/lib/rfqInquiryMessage";

describe("RFQ Copy Inquiry Message & WhatsApp helpers", () => {
  it("formats ready-to-paste inquiry message without internal target rates, BOQ rates, other vendors, or end-client name", () => {
    const msg = buildRfqInquiryMessage({
      companyName: "Kanha Fire Safety",
      inquiryCode: "PRI-000042",
      requiredByDate: "2026-12-30",
      deliveryCity: "Ahmedabad",
      submissionUrl: "https://erp.example.test/vendor-price/abc123",
      items: [
        {
          itemName: "GI B-Class Pipe 150 mm",
          specification: "IS 1239 Medium Duty",
          brandOffered: "Jindal",
          quantity: "120",
          unit: "MTR",
        },
        {
          itemName: "Landing Valve",
          specification: "Single Outlet Gunmetal",
          eligibleBrands: [{ id: "b1", name: "Newage", isPreferred: true }],
          quantity: "10",
          unit: "NOS",
        },
      ],
    });

    expect(msg).toContain("PRI-000042");
    expect(msg).toContain("Company: Kanha Fire Safety");
    expect(msg).toContain("Required By: 2026-12-30");
    expect(msg).toContain("Delivery City: Ahmedabad");
    expect(msg).toContain("1. GI B-Class Pipe 150 mm | Spec: IS 1239 Medium Duty | Brand: Jindal | Qty: 120 MTR");
    expect(msg).toContain("2. Landing Valve | Spec: Single Outlet Gunmetal | Brand: Newage | Qty: 10 NOS");
    expect(msg).toContain("https://erp.example.test/vendor-price/abc123");
    expect(msg).not.toContain("targetRate");
    expect(msg).not.toContain("sellingRate");
  });

  it("normalizes Indian 10-digit phone numbers to https://wa.me/91<phone>?text=...", () => {
    expect(normalizeIndianWhatsAppPhone("98765 43210")).toBe("919876543210");
    expect(normalizeIndianWhatsAppPhone("09876543210")).toBe("919876543210");
    expect(normalizeIndianWhatsAppPhone("+91 98765-43210")).toBe("919876543210");

    const url = buildWhatsAppInquiryUrl("9876543210", "Hello RFQ PRI-1");
    expect(url).toBe("https://wa.me/919876543210?text=Hello%20RFQ%20PRI-1");

    const noPhoneUrl = buildWhatsAppInquiryUrl(null, "Hello RFQ PRI-1");
    expect(noPhoneUrl).toBe("https://wa.me/?text=Hello%20RFQ%20PRI-1");
  });
});
