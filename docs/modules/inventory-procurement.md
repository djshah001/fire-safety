# Inventory, Store & Procurement Invariants (`B-26`, `B-31`, `B-32`)

## Sourcing, Offer Selection & Substitution (`B-26`, `B-10`, `B-11`)

- Project requisitions bind to an **Accepted Quotation** revision and its line snapshots (`quotation_revision_id`, `quotation_line_id`, `brand_offering_id`, `brand_name_snapshot`, `model_sku_snapshot`), rejecting non-accepted revisions (`409 Conflict`), or fulfill open Store Replenishment Requests (`SRR-YYYY-XXXXX`).
- Requisition previews calculate `(warehouse_id, item_id, brand_offering_id)`-exact free store stock (`storeFreeAvailableQty`), pending MIR demand, open requisitions/POs, and suggested net order quantities.
- Offer selection defaults to >= 2 valid vendor offers (fewer requires a recorded purchase-manager exception reason). Split awards generate 1 draft PO per winning vendor. Technical substitution reviews are advisory and do not block offer selection.

## Store Separation & Stock Alerts (`B-31`)

- **Strict RBAC separation:** Storekeepers and Site Engineers cannot create RFQs/requisitions/POs (`403`) and raise `SRR` requests; Purchase uses `inventory.stock.read` and `inventory.request.create` (`MIR-YYYY-XXXXX`).
- **`MAIN`-only low-stock episodes:** `evaluateLowStockThresholds` computes `Effective = MainFree = max(0, MainOnHand - MainReserved)` strictly at the warehouse `MAIN` location for `(warehouse_id, item_id, brand_offering_id)`. Outbound `IN_TRANSIT`, `SITE` stock, and open POs are excluded from `Effective`. One notification + `inventory.low_stock_alert` outbox job fires when `MainFree < min_stock` and `low_stock_alert_active = false`, resetting to `false` only when `MainFree >= min_stock`.
- **MIR -> DC -> POD:** Dispatching an MIR moves stock `MAIN` -> `IN_TRANSIT` and generates a Delivery Challan (`DC`). Site POD requires photo evidence upload and blocks non-admin self-verification (`403`); damaged/short delivery locks DC in `discrepancy_pending` until resolved. Split-PO GRNs auto-reserve `project_allocation_qty` and leave `store_replenishment_qty` free.

## PO Lifecycle, GRNs & Supplier Returns (`B-32`)

- **Short closure:** Issued or partially delivered POs may be formally short-closed with a mandatory reason, blocking further GRNs, excluding unreceived balances from open-PO projections, and re-evaluating Store Min/Max alerts.
- **Deliberate dispatch:** Issued PO PDFs are dispatched deliberately via Email PDF or MSG91 WhatsApp (manual `wa.me` fallback) and logged in `purchase_order_dispatches`.
- **Overdelivery & RTV:** GRN quantity exceeding remaining PO balance fails (`422 OVERDELIVERY_REQUIRES_APPROVAL`) unless authorized via `procurement.purchase_order.approve` with `excessApprovalReason` (non-admin creators blocked from self-approving). Rejected GRN quantities enter Supplier Returns (`RTV-YYYY-XXXXX`) with Challan PDF, replacement tracking, or credit-note settlement (`settleSupplierReturnCredit` gated by `procurement.purchase_order.approve` and segregation of duties).
