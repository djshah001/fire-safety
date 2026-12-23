import { describe, expect, it } from "vitest";
import {
  filterAndSortProjectBoqStatusRows,
  summarizeProjectBoqStatusRows,
  type ProjectBoqStatusItem,
} from "./boqStatus.service.js";

function mkRow(overrides: Partial<ProjectBoqStatusItem>): ProjectBoqStatusItem {
  return {
    projectId: "proj-1",
    quotationRevisionId: "qrev-1",
    quotationLineIds: ["ql-1"],
    variationLineIds: [],
    isVariationOnly: false,
    itemId: "item-1",
    itemCode: "ITM-001",
    itemName: "Hydrant Valve",
    unitId: "unit-1",
    unitSymbol: "Nos",
    section: "Hydrant",
    brandOfferingId: null,
    brandId: null,
    brandName: "Audco",
    baseApproved: "10.0000",
    variationApproved: "0.0000",
    approved: "10.0000",
    grossDelivered: "4.0000",
    usableReturned: "0.0000",
    damagedReturned: "0.0000",
    returned: "0.0000",
    netDelivered: "4.0000",
    pending: "2.0000",
    requestable: "4.0000",
    consumed: "1.0000",
    onSite: "3.0000",
    requested: "2.0000",
    inTransit: "0.0000",
    disputedQty: "0.0000",
    onOrder: "1.0000",
    storeAvailable: "1.0000",
    remainingQty: "6.0000",
    shortageQty: "3.0000",
    deliveryPct: 40,
    status: "partial",
    ...overrides,
  };
}

describe("Project BOQ Status filtering, sorting & summary helpers", () => {
  const rows: ProjectBoqStatusItem[] = [
    mkRow({
      itemId: "i1",
      itemCode: "PMP-ELC-001",
      itemName: "Main Electric Pump",
      section: "Pump House",
      approved: "2.0000",
      netDelivered: "2.0000",
      requestable: "0.0000",
      shortageQty: "0.0000",
      deliveryPct: 100,
      status: "complete",
    }),
    mkRow({
      itemId: "i2",
      itemCode: "PIP-GI-050",
      itemName: "GI Pipe 50mm",
      section: "Hydrant",
      approved: "100.0000",
      netDelivered: "20.0000",
      requestable: "80.0000",
      storeAvailable: "10.0000",
      shortageQty: "70.0000",
      deliveryPct: 20,
      status: "partial",
    }),
    mkRow({
      itemId: "i3",
      itemCode: "VAL-NRV-080",
      itemName: "NRV Valve",
      section: "Hydrant",
      approved: "5.0000",
      netDelivered: "0.0000",
      requestable: "5.0000",
      storeAvailable: "0.0000",
      shortageQty: "5.0000",
      disputedQty: "0.0000",
      deliveryPct: 0,
      status: "awaiting_purchase",
    }),
  ];

  it("summarizes distinct sections, status counts, actionable rows, and average delivery pct", () => {
    const { sections, summary } = summarizeProjectBoqStatusRows(rows);
    expect(sections).toEqual(["Pump House", "Hydrant"]);
    expect(summary.totalLines).toBe(3);
    expect(summary.actionableCount).toBe(2);
    expect(summary.overallDeliveryPct).toBe(40);
    expect(summary.statusCounts).toEqual({
      complete: 1,
      available: 0,
      partial: 1,
      pending_delivery: 0,
      disputed: 0,
      awaiting_purchase: 1,
    });
  });

  it("filters by section, hideComplete, and sorts by shortage descending", () => {
    const filtered = filterAndSortProjectBoqStatusRows(rows, {
      section: "Hydrant",
      hideComplete: true,
      sort: "shortage",
      direction: "desc",
    });
    expect(filtered.map((r) => r.itemCode)).toEqual(["PIP-GI-050", "VAL-NRV-080"]);

    const byStatusAsc = filterAndSortProjectBoqStatusRows(rows, {
      sort: "status",
      direction: "asc",
    });
    expect(byStatusAsc.map((r) => r.status)).toEqual([
      "awaiting_purchase",
      "partial",
      "complete",
    ]);
  });
});
