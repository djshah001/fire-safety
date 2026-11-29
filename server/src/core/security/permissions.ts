export const permissionCatalog = {
  "system.access.all":
    "Administrator access to all company records and operations.",
  "identity.users.read": "View employee accounts and their access status.",
  "identity.users.manage":
    "Create, enable, disable, and reset employee accounts.",
  "identity.roles.manage": "Configure roles and employee role assignments.",
  "configuration.manage": "Manage non-commercial company configuration.",
  "jobs.read": "View background job state and failures.",
  "crm.service_category.read": "Use active CRM service categories.",
  "crm.service_category.manage":
    "Create and deactivate CRM service categories.",
  "crm.customer.read":
    "View customers, contacts, addresses, and sites in an assigned context.",
  "crm.customer_master.manage":
    "Create and update customer, contact, address, and site records in scope.",
  "crm.lead.read": "View explicitly assigned leads.",
  "crm.lead.write": "Create and edit explicitly assigned leads.",
  "crm.lead.assign": "Assign eligible employees to managed leads.",
  "crm.lead.qualify": "Qualify an assigned lead into an opportunity.",
  "crm.lead.authorize_design":
    "Authorize free design for a qualified assigned lead and create its design handoff.",
  "crm.opportunity.read": "View explicitly assigned opportunities.",
  "engineering.design.write": "Work on explicitly assigned design jobs.",
  "engineering.design.assign_engineer":
    "Assign an eligible design engineer to a design job where the employee is the assigned design head.",
  "engineering.design.review":
    "Review explicitly assigned design jobs; authors cannot review their own revisions.",
  "engineering.design.customer_decision":
    "Record customer decisions and evidence for design jobs linked to assigned CRM work.",
  "engineering.estimate.read":
    "View internal cost estimates for assigned engineering work.",
  "engineering.estimate.write":
    "Prepare internal cost estimates for assigned engineering work.",
  "engineering.boq.template.manage":
    "Configure sector-based BOQ item and approval templates.",
  "engineering.boq.purchase_review":
    "Review a costed BOQ as its explicitly assigned purchase head.",
  "engineering.boq.final_review":
    "Perform the final BOQ review as its explicitly assigned administrative approver.",
  "engineering.quotation.read":
    "View quotation revisions for assigned opportunities.",
  "engineering.quotation.write":
    "Prepare quotation revisions for assigned opportunities.",
  "engineering.quotation.approve":
    "Approve quotation revisions prepared by a different employee.",
  "engineering.quotation.issue":
    "Issue approved quotation revisions using the configured document mode.",
  "engineering.quotation.customer_decision":
    "Record customer quotation decisions and evidence.",
  "engineering.payment_plan.read":
    "View cash and non-cash payment plans for assigned opportunities.",
  "engineering.payment_plan.write":
    "Configure cash and non-cash payment plans for assigned opportunities.",
  "project.read":
    "View projects where the employee is an explicit project member.",
  "project.start":
    "Start one project from an exact customer-approved design in assigned scope.",
  "project.member.manage":
    "Add, update, or remove assigned team members on a project.",
  "procurement.vendor.read":
    "View operational vendor identity and contact fields.",
  "procurement.vendor.manage":
    "Create, update, and deactivate vendor master records.",
  "procurement.item.read": "View item, category, and unit master records.",
  "procurement.item.manage":
    "Create, update, and deactivate item, category, and unit master records.",
  "procurement.item_rate.manage":
    "Create immutable effective supply, labour, and miscellaneous rate versions for catalogue variants.",
  "procurement.sourcing.read":
    "View explicitly assigned requisitions, RFQs, vendor offers, and comparisons.",
  "procurement.requisition.create":
    "Create immutable project demand from approved BOQ lines in assigned project scope.",
  "procurement.rfq.manage": "Create RFQs for explicitly assigned requisitions.",
  "procurement.offer.manage":
    "Record submitted vendor offers for explicitly assigned RFQs.",
  "procurement.comparison.select":
    "Select a technically equivalent vendor offer as the assigned purchase manager.",
  "procurement.substitution.review":
    "Approve or reject technical offer deviations as the assigned project design head.",
  "procurement.purchase_order.read":
    "View purchase orders in assigned project or purchasing scope.",
  "procurement.purchase_order.create":
    "Create purchase order drafts from selected sourcing offers or demand.",
  "procurement.purchase_order.approve":
    "Approve purchase order revisions prepared by another employee.",
  "procurement.purchase_order.issue":
    "Issue approved purchase orders with immutable document snapshot.",
  "procurement.purchase_order.amend":
    "Create an amendment revision for an issued purchase order.",
  "procurement.goods_receipt.read":
    "View goods receipts and delivery records in assigned scope.",
  "procurement.goods_receipt.manage":
    "Record goods receipts against issued purchase orders.",
  "procurement.goods_receipt.inspect":
    "Inspect received material and record accepted or rejected quantities.",
  "inventory.warehouse.read": "View warehouse and stock location directories.",
  "inventory.warehouse.manage": "Create and configure warehouses and stock locations.",
  "inventory.stock.read": "View real-time stock balances, transactions, and movements.",
  "inventory.receipt.post": "Post inspected and accepted goods receipts into warehouse stock ledger.",
  "inventory.transfer.create": "Create inter-warehouse and site transfer challans.",
  "inventory.transfer.dispatch": "Dispatch material for transit between warehouses or to project sites.",
  "inventory.transfer.receive": "Receive dispatched transit material at destination warehouse or project site.",
  "inventory.reservation.manage": "Allocate or release warehouse stock reservations for project BOQ requirements.",
  "inventory.site_issue.create": "Issue stock to project sites for execution and consumption.",
  "inventory.site_return.create": "Return unused or defective stock from project sites back to warehouse.",
  "inventory.adjustment.manage": "Perform stock adjustments and write-offs with mandatory business reasons.",
  "inventory.threshold.manage": "Configure warehouse item minimum and maximum stock thresholds.",
  "inventory.request.create": "Submit material issue requests against available warehouse stock for accepted quotations.",
  "inventory.dispatch.execute": "Dispatch material issue requests and generate delivery challans.",
  "inventory.pod.verify": "Verify site delivery challans and upload proof of delivery.",
  "inventory.discrepancy.resolve": "Resolve transit and delivery challan discrepancies.",
  "inventory.replenishment.request": "Submit store replenishment requests to the purchase queue.",
  "project.execution.read": "View project tasks, milestones, daily reports, delays, and variations in assigned project scope.",
  "project.task.manage": "Create, update, and manage project milestones, tasks, and schedules in assigned project scope.",
  "project.daily_report.create": "Draft, submit, and revise daily progress reports as assigned site engineer.",
  "project.daily_report.review": "Review, approve, or return submitted daily progress reports as assigned project manager.",
  "project.delay.manage": "Record and manage site delay notices and impact assessments.",
  "project.delay.review": "Review and approve schedule impact and revised target dates for reported delays.",
  "project.variation.create": "Initiate site variations and scope deviations for project changes.",
  "project.variation.review": "Review engineering and commercial impact of proposed variations.",
  "project.variation.approve": "Record customer approval and update project baseline for variations.",
  "project.expense.manage": "Record and submit site project expenses.",
  "project.expense.review": "Approve or reject submitted site project expenses.",
  "project.quality.read": "View quality checklist templates, inspections, protocol test reports, and punch items.",
  "project.quality.manage": "Create, schedule, execute inspections, and log test reports in assigned project scope.",
  "project.quality.review": "Review and sign off quality inspections and protocol test reports.",
  "project.punch_item.manage": "Log and rectify punch items.",
  "project.punch_item.close": "Verify and sign off closure of punch items.",
  "project.handover.manage": "Upload and manage statutory clearance, NOC, and practical completion handover documents.",
  "project.handover.certify": "Certify statutory compliance and grant operational completion.",
  "project.closure.execute": "Authorize commercial and final project closure.",
  "finance.invoice.read": "View customer invoices and credit notes in finance or assigned project scope.",
  "finance.invoice.manage": "Create, edit, and submit draft customer invoices and credit notes.",
  "finance.invoice.approve": "Approve and issue customer invoices and credit notes.",
  "finance.receipt.read": "View customer cash and non-cash receipts and allocations.",
  "finance.receipt.manage": "Record customer cash/non-cash receipts and allocate them to issued invoices.",
  "finance.receipt.verify": "Independently verify or reverse recorded customer receipts.",
  "finance.vendor_bill.read": "View vendor bills, 3-way match results, and vendor payments.",
  "finance.vendor_bill.manage": "Create vendor bills from purchase orders/GRNs and record vendor payments.",
  "finance.vendor_bill.approve": "Approve vendor bills (including 3-way match variances) and verify vendor payments.",
  "finance.pnl.read": "View project profitability, margin, contract baseline, and cost rollups.",
  "finance.export.execute": "Generate and download accounting exports for Tally.",
} as const;

export type PermissionCode = keyof typeof permissionCatalog;

export const systemAdminPermissionCodes = Object.keys(
  permissionCatalog,
) as PermissionCode[];

export const salesExecutivePermissionCodes: PermissionCode[] = [
  "crm.service_category.read",
  "crm.customer.read",
  "crm.customer_master.manage",
  "crm.lead.read",
  "crm.lead.write",
  "crm.lead.qualify",
  "crm.opportunity.read",
  "engineering.design.customer_decision",
  "engineering.quotation.read",
  "engineering.quotation.issue",
  "engineering.quotation.customer_decision",
  "project.read",
];

export const salesManagerPermissionCodes: PermissionCode[] = [
  ...salesExecutivePermissionCodes,
  "crm.service_category.manage",
  "crm.lead.assign",
  "crm.lead.authorize_design",
  "engineering.quotation.approve",
  "engineering.payment_plan.read",
  "engineering.payment_plan.write",
  "project.start",
];

export const designEngineerPermissionCodes: PermissionCode[] = [
  "engineering.design.write",
  "project.read",
  "project.execution.read",
];

export const designHeadPermissionCodes: PermissionCode[] = [
  "engineering.design.write",
  "engineering.design.assign_engineer",
  "engineering.design.review",
  "engineering.quotation.read",
  "project.read",
  "project.execution.read",
  "procurement.substitution.review",
  "project.variation.review",
  "project.quality.read",
  "project.quality.review",
  "project.handover.manage",
];

export const purchaseExecutivePermissionCodes: PermissionCode[] = [
  "engineering.quotation.read",
  "engineering.quotation.write",
  "engineering.quotation.issue",
  "procurement.vendor.read",
  "procurement.vendor.manage",
  "procurement.item.read",
  "procurement.item.manage",
  "engineering.estimate.read",
  "engineering.estimate.write",
  "project.read",
  "procurement.sourcing.read",
  "procurement.requisition.create",
  "procurement.rfq.manage",
  "procurement.offer.manage",
  "procurement.purchase_order.read",
  "procurement.purchase_order.create",
  "procurement.goods_receipt.read",
  "inventory.warehouse.read",
  "inventory.stock.read",
  "inventory.request.create",
];

export const purchaseManagerPermissionCodes: PermissionCode[] = [
  "engineering.quotation.read",
  "engineering.quotation.write",
  "engineering.quotation.approve",
  "engineering.quotation.issue",
  "procurement.vendor.read",
  "procurement.vendor.manage",
  "procurement.item.read",
  "procurement.item.manage",
  "procurement.item_rate.manage",
  "engineering.estimate.read",
  "engineering.boq.template.manage",
  "engineering.boq.purchase_review",
  "project.read",
  "procurement.sourcing.read",
  "procurement.comparison.select",
  "procurement.purchase_order.read",
  "procurement.purchase_order.create",
  "procurement.purchase_order.approve",
  "procurement.purchase_order.issue",
  "procurement.purchase_order.amend",
  "procurement.goods_receipt.read",
  "procurement.goods_receipt.manage",
  "procurement.goods_receipt.inspect",
  "inventory.warehouse.read",
  "inventory.stock.read",
  "inventory.reservation.manage",
  "inventory.threshold.manage",
  "inventory.request.create",
  "inventory.discrepancy.resolve",
];

export const boqAdminApproverPermissionCodes: PermissionCode[] = [
  "engineering.estimate.read",
  "engineering.boq.final_review",
];

export const receiverPermissionCodes: PermissionCode[] = [
  "procurement.vendor.read",
  "procurement.item.read",
  "project.read",
  "procurement.purchase_order.read",
  "procurement.goods_receipt.read",
  "procurement.goods_receipt.manage",
  "inventory.warehouse.read",
  "inventory.warehouse.manage",
  "inventory.stock.read",
  "inventory.receipt.post",
  "inventory.transfer.create",
  "inventory.transfer.dispatch",
  "inventory.transfer.receive",
  "inventory.site_issue.create",
  "inventory.site_return.create",
  "inventory.adjustment.manage",
  "inventory.threshold.manage",
  "inventory.dispatch.execute",
  "inventory.replenishment.request",
];

export const storekeeperPermissionCodes: PermissionCode[] = [
  "procurement.vendor.read",
  "procurement.item.read",
  "project.read",
  "procurement.purchase_order.read",
  "procurement.goods_receipt.read",
  "procurement.goods_receipt.manage",
  "inventory.warehouse.read",
  "inventory.warehouse.manage",
  "inventory.stock.read",
  "inventory.receipt.post",
  "inventory.transfer.create",
  "inventory.transfer.dispatch",
  "inventory.transfer.receive",
  "inventory.reservation.manage",
  "inventory.site_issue.create",
  "inventory.site_return.create",
  "inventory.adjustment.manage",
  "inventory.threshold.manage",
  "inventory.dispatch.execute",
  "inventory.replenishment.request",
];

export const siteEngineerPermissionCodes: PermissionCode[] = [
  "project.read",
  "project.execution.read",
  "project.task.manage",
  "project.daily_report.create",
  "project.delay.manage",
  "project.variation.create",
  "project.expense.manage",
  "project.quality.read",
  "project.quality.manage",
  "project.punch_item.manage",
  "inventory.warehouse.read",
  "inventory.stock.read",
  "inventory.pod.verify",
  "inventory.site_return.create",
];

export const managementPermissionCodes: PermissionCode[] = [
  "project.read",
  "project.start",
  "project.member.manage",
  "inventory.warehouse.read",
  "inventory.stock.read",
  "inventory.discrepancy.resolve",
  "project.execution.read",
  "project.delay.review",
  "project.variation.approve",
  "project.expense.review",
  "project.quality.read",
  "project.handover.certify",
  "project.closure.execute",
  "finance.invoice.read",
  "finance.invoice.approve",
  "finance.receipt.read",
  "finance.receipt.verify",
  "finance.vendor_bill.read",
  "finance.vendor_bill.approve",
  "finance.pnl.read",
  "finance.export.execute",
];
export const accountantPermissionCodes: PermissionCode[] = [
  "crm.customer.read",
  "procurement.vendor.read",
  "procurement.purchase_order.read",
  "procurement.goods_receipt.read",
  "project.read",
  "project.execution.read",
  "finance.invoice.read",
  "finance.invoice.manage",
  "finance.invoice.approve",
  "finance.receipt.read",
  "finance.receipt.manage",
  "finance.receipt.verify",
  "finance.vendor_bill.read",
  "finance.vendor_bill.manage",
  "finance.vendor_bill.approve",
  "finance.pnl.read",
  "finance.export.execute",
];
export const projectManagerPermissionCodes: PermissionCode[] = [
  "project.read",
  "project.member.manage",
  "procurement.purchase_order.read",
  "procurement.goods_receipt.read",
  "procurement.goods_receipt.inspect",
  "inventory.warehouse.read",
  "inventory.stock.read",
  "inventory.reservation.manage",
  "inventory.transfer.receive",
  "inventory.site_issue.create",
  "inventory.site_return.create",
  "inventory.pod.verify",
  "inventory.discrepancy.resolve",
  "project.execution.read",
  "project.task.manage",
  "project.daily_report.create",
  "project.daily_report.review",
  "project.delay.manage",
  "project.delay.review",
  "project.variation.create",
  "project.variation.review",
  "project.variation.approve",
  "project.expense.manage",
  "project.expense.review",
  "project.quality.read",
  "project.quality.manage",
  "project.quality.review",
  "project.punch_item.manage",
  "project.punch_item.close",
  "project.handover.manage",
  "project.handover.certify",
  "finance.invoice.read",
  "finance.receipt.read",
  "finance.vendor_bill.read",
  "finance.pnl.read",
];
