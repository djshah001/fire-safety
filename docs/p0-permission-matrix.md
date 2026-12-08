# Permission and Field-Scope Matrix

> **Auto-generated** from [`server/src/core/security/permissions.ts`](../server/src/core/security/permissions.ts) by `server/src/scripts/generateDocs.ts`. Do not edit manually; run `npm run docs:generate`.

Policy: deny by default. Every API endpoint and job enforces action permission, record scope, workflow state, field redaction, and non-admin self-approval checks.

- **Total defined permissions:** 122
- **System role templates:** 14

## 1. System role templates

| Role Code | Role Name | Granted Count | Default Scope & Notes |
| --- | --- | ---: | --- |
| `system_admin` | System Administrator | 122 | COMPANY (audited admin override; >= threshold / identity actions require dual-approval countersign) |
| `management` | Management / Director | 34 | COMPANY / PORTFOLIO + dual-approval countersignature & override reports |
| `sales_executive` | Sales Executive | 14 | ASSIGNED leads, opportunities, customer decisions & quotation issue |
| `sales_manager` | Sales Manager | 22 | PORTFOLIO / ASSIGNED / QUEUE (quote approval, payment plans, project start) |
| `design_engineer` | Design Engineer | 3 | ASSIGNED design jobs & projects |
| `design_head` | Design Head | 11 | ASSIGNED design jobs, substitution & quality reviews |
| `purchase_executive` | Purchase Executive | 24 | ASSIGNED projects & purchasing queue (masters, RFQs, offers, PO drafts) |
| `purchase_manager` | Purchase Manager | 33 | COMPANY / QUEUE (rates, BOQ purchase review, selection, PO approve/issue/amend) |
| `boq_admin_approver` | BOQ Admin Approver | 2 | ASSIGNED BOQ final review (legacy/optional) |
| `receiver` | Receiver | 19 | WAREHOUSE + linked delivery scope |
| `storekeeper` | Storekeeper | 22 | WAREHOUSE (stock, opening stock, reservations, dispatches, SRR) |
| `site_engineer` | Site Engineer | 20 | ASSIGNED projects, POD verify, AMC field visits/tickets |
| `project_manager` | Project Manager | 46 | ASSIGNED projects, execution, quality, handover & AMC |
| `accountant` | Accountant | 24 | COMPANY / PORTFOLIO finance scope (invoices, receipts, vendor bills, Tally export) |

## 2. Complete permission catalog

| Permission Code | Description | Default Roles Holding Permission |
| --- | --- | --- |
| `system.access.all` | Administrator access to all company records and operations. | `system_admin` |
| `identity.users.read` | View employee accounts and their access status. | `system_admin` |
| `identity.users.manage` | Create, enable, disable, and reset employee accounts. | `system_admin` |
| `identity.employee.export` | Export employee accounts and role assignments to Excel (system administrator only). | `system_admin` |
| `identity.employee.import` | Import or update employee accounts and role assignments from Excel without passwords (system administrator only). | `system_admin` |
| `identity.roles.manage` | Configure roles and employee role assignments. | `system_admin` |
| `configuration.manage` | Manage non-commercial company configuration. | `system_admin` |
| `jobs.read` | View background job state and failures. | `system_admin` |
| `crm.service_category.read` | Use active CRM service categories. | `system_admin`, `sales_executive`, `sales_manager` |
| `crm.service_category.manage` | Create and deactivate CRM service categories. | `system_admin`, `sales_manager` |
| `crm.customer.read` | View customers, contacts, addresses, and sites in an assigned context. | `system_admin`, `sales_executive`, `sales_manager`, `accountant` |
| `crm.customer_master.manage` | Create and update customer, contact, address, and site records in scope. | `system_admin`, `sales_executive`, `sales_manager` |
| `crm.customer.merge` | Merge duplicate customer records cleanly into a surviving customer. | `system_admin`, `management`, `sales_manager` |
| `crm.customer.export` | Export scoped customer master records to Excel. | `system_admin`, `sales_executive`, `sales_manager`, `accountant` |
| `crm.customer.import` | Import and update customer master records from Excel. | `system_admin`, `sales_executive`, `sales_manager` |
| `crm.lead.read` | View explicitly assigned leads. | `system_admin`, `sales_executive`, `sales_manager` |
| `crm.lead.write` | Create and edit explicitly assigned leads. | `system_admin`, `sales_executive`, `sales_manager` |
| `crm.lead.assign` | Assign eligible employees to managed leads. | `system_admin`, `sales_manager` |
| `crm.lead.qualify` | Qualify an assigned lead into an opportunity. | `system_admin`, `sales_executive`, `sales_manager` |
| `crm.lead.authorize_design` | Authorize free design for a qualified assigned lead and create its design handoff. | `system_admin`, `sales_manager` |
| `crm.opportunity.read` | View explicitly assigned opportunities. | `system_admin`, `sales_executive`, `sales_manager` |
| `engineering.design.write` | Work on explicitly assigned design jobs. | `system_admin`, `design_engineer`, `design_head` |
| `engineering.design.assign_engineer` | Assign an eligible design engineer to a design job where the employee is the assigned design head. | `system_admin`, `design_head` |
| `engineering.design.review` | Review explicitly assigned design jobs; authors cannot review their own revisions. | `system_admin`, `design_head` |
| `engineering.design.customer_decision` | Record customer decisions and evidence for design jobs linked to assigned CRM work. | `system_admin`, `sales_executive`, `sales_manager` |
| `engineering.estimate.read` | View internal cost estimates for assigned engineering work. | `system_admin`, `purchase_executive`, `purchase_manager`, `boq_admin_approver` |
| `engineering.estimate.write` | Prepare internal cost estimates for assigned engineering work. | `system_admin`, `purchase_executive` |
| `engineering.boq.template.manage` | Configure sector-based BOQ item and approval templates. | `system_admin`, `purchase_manager` |
| `engineering.boq.purchase_review` | Review a costed BOQ as its explicitly assigned purchase head. | `system_admin`, `purchase_manager` |
| `engineering.boq.final_review` | Perform the final BOQ review as its explicitly assigned administrative approver. | `system_admin`, `boq_admin_approver` |
| `engineering.quotation.read` | View quotation revisions for assigned opportunities. | `system_admin`, `sales_executive`, `sales_manager`, `design_head`, `purchase_executive`, `purchase_manager` |
| `engineering.quotation.write` | Prepare quotation revisions for assigned opportunities. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `engineering.quotation.approve` | Approve quotation revisions prepared by a different employee. | `system_admin`, `sales_manager`, `purchase_manager` |
| `engineering.quotation.issue` | Issue approved quotation revisions using the configured document mode. | `system_admin`, `sales_executive`, `sales_manager`, `purchase_executive`, `purchase_manager` |
| `engineering.quotation.customer_decision` | Record customer quotation decisions and evidence. | `system_admin`, `sales_executive`, `sales_manager` |
| `engineering.payment_plan.read` | View cash and non-cash payment plans for assigned opportunities. | `system_admin`, `sales_manager` |
| `engineering.payment_plan.write` | Configure cash and non-cash payment plans for assigned opportunities. | `system_admin`, `sales_manager` |
| `project.read` | View projects where the employee is an explicit project member. | `system_admin`, `management`, `sales_executive`, `sales_manager`, `design_engineer`, `design_head`, `purchase_executive`, `purchase_manager`, `receiver`, `storekeeper`, `site_engineer`, `project_manager`, `accountant` |
| `project.start` | Start one project from an exact customer-approved design in assigned scope. | `system_admin`, `management`, `sales_manager` |
| `project.member.manage` | Add, update, or remove assigned team members on a project. | `system_admin`, `management`, `project_manager` |
| `procurement.vendor.read` | View operational vendor identity and contact fields. | `system_admin`, `purchase_executive`, `purchase_manager`, `receiver`, `storekeeper`, `accountant` |
| `procurement.vendor.manage` | Create, update, and deactivate vendor master records. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `masters.vendor.export` | Export vendor master records to Excel. | `system_admin`, `purchase_executive`, `purchase_manager`, `accountant` |
| `masters.vendor.import` | Import and update vendor master records from Excel. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `procurement.item.read` | View item, category, and unit master records. | `system_admin`, `purchase_executive`, `purchase_manager`, `receiver`, `storekeeper` |
| `procurement.item.manage` | Create, update, and deactivate item, category, and unit master records. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `masters.item.export` | Export catalogue items to Excel. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `masters.item.import` | Import and update catalogue items from Excel. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `procurement.item_rate.manage` | Create immutable effective supply, labour, and miscellaneous rate versions for catalogue variants. | `system_admin`, `purchase_manager` |
| `procurement.sourcing.read` | View explicitly assigned requisitions, RFQs, vendor offers, and comparisons. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `procurement.requisition.create` | Create immutable project demand from approved BOQ lines in assigned project scope. | `system_admin`, `purchase_executive` |
| `procurement.rfq.manage` | Create RFQs for explicitly assigned requisitions. | `system_admin`, `purchase_executive` |
| `procurement.offer.manage` | Record submitted vendor offers for explicitly assigned RFQs. | `system_admin`, `purchase_executive` |
| `procurement.comparison.select` | Select a technically equivalent vendor offer as the assigned purchase manager. | `system_admin`, `purchase_manager` |
| `procurement.substitution.review` | Approve or reject technical offer deviations as the assigned project design head. | `system_admin`, `design_head` |
| `procurement.purchase_order.read` | View purchase orders in assigned project or purchasing scope. | `system_admin`, `purchase_executive`, `purchase_manager`, `receiver`, `storekeeper`, `project_manager`, `accountant` |
| `procurement.purchase_order.create` | Create purchase order drafts from selected sourcing offers or demand. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `procurement.purchase_order.approve` | Approve purchase order revisions prepared by another employee. | `system_admin`, `purchase_manager` |
| `procurement.purchase_order.issue` | Issue approved purchase orders with immutable document snapshot. | `system_admin`, `purchase_manager` |
| `procurement.purchase_order.amend` | Create an amendment revision for an issued purchase order. | `system_admin`, `purchase_manager` |
| `procurement.goods_receipt.read` | View goods receipts and delivery records in assigned scope. | `system_admin`, `purchase_executive`, `purchase_manager`, `receiver`, `storekeeper`, `project_manager`, `accountant` |
| `procurement.goods_receipt.manage` | Record goods receipts against issued purchase orders. | `system_admin`, `purchase_manager`, `receiver`, `storekeeper` |
| `procurement.goods_receipt.inspect` | Inspect received material and record accepted or rejected quantities. | `system_admin`, `purchase_manager`, `project_manager` |
| `inventory.warehouse.read` | View warehouse and stock location directories. | `system_admin`, `management`, `purchase_executive`, `purchase_manager`, `receiver`, `storekeeper`, `site_engineer`, `project_manager` |
| `inventory.warehouse.manage` | Create and configure warehouses and stock locations. | `system_admin`, `receiver`, `storekeeper` |
| `inventory.stock.read` | View real-time stock balances, transactions, and movements. | `system_admin`, `management`, `purchase_executive`, `purchase_manager`, `receiver`, `storekeeper`, `site_engineer`, `project_manager` |
| `inventory.receipt.post` | Post inspected and accepted goods receipts into warehouse stock ledger. | `system_admin`, `receiver`, `storekeeper` |
| `inventory.transfer.create` | Create inter-warehouse and site transfer challans. | `system_admin`, `receiver`, `storekeeper` |
| `inventory.transfer.dispatch` | Dispatch material for transit between warehouses or to project sites. | `system_admin`, `receiver`, `storekeeper` |
| `inventory.transfer.receive` | Receive dispatched transit material at destination warehouse or project site. | `system_admin`, `receiver`, `storekeeper`, `project_manager` |
| `inventory.reservation.manage` | Allocate or release warehouse stock reservations for project BOQ requirements. | `system_admin`, `purchase_manager`, `storekeeper`, `project_manager` |
| `inventory.site_issue.create` | Issue stock to project sites for execution and consumption. | `system_admin`, `receiver`, `storekeeper`, `project_manager` |
| `inventory.site_return.create` | Return unused or defective stock from project sites back to warehouse. | `system_admin`, `receiver`, `storekeeper`, `site_engineer`, `project_manager` |
| `inventory.adjustment.manage` | Perform stock adjustments and write-offs with mandatory business reasons. | `system_admin`, `receiver`, `storekeeper` |
| `inventory.threshold.manage` | Configure warehouse item minimum and maximum stock thresholds. | `system_admin`, `purchase_manager`, `receiver`, `storekeeper` |
| `inventory.request.create` | Submit material issue requests against available warehouse stock for accepted quotations. | `system_admin`, `purchase_executive`, `purchase_manager` |
| `inventory.dispatch.execute` | Dispatch material issue requests and generate delivery challans. | `system_admin`, `receiver`, `storekeeper` |
| `inventory.pod.verify` | Verify site delivery challans and upload proof of delivery. | `system_admin`, `site_engineer`, `project_manager` |
| `inventory.discrepancy.resolve` | Resolve transit and delivery challan discrepancies. | `system_admin`, `management`, `purchase_manager`, `project_manager` |
| `inventory.replenishment.request` | Submit store replenishment requests to the purchase queue. | `system_admin`, `receiver`, `storekeeper` |
| `inventory.opening_stock.export` | Export warehouse stock balances and opening stock valuation data to Excel. | `system_admin`, `management`, `storekeeper`, `project_manager`, `accountant` |
| `inventory.opening_stock.import` | Import opening stock balances and quantity reconciliations via Excel. | `system_admin`, `management`, `storekeeper` |
| `project.execution.read` | View project tasks, milestones, daily reports, delays, and variations in assigned project scope. | `system_admin`, `management`, `design_engineer`, `design_head`, `site_engineer`, `project_manager`, `accountant` |
| `project.task.manage` | Create, update, and manage project milestones, tasks, and schedules in assigned project scope. | `system_admin`, `site_engineer`, `project_manager` |
| `project.daily_report.create` | Draft, submit, and revise daily progress reports as assigned site engineer. | `system_admin`, `site_engineer`, `project_manager` |
| `project.daily_report.review` | Review, approve, or return submitted daily progress reports as assigned project manager. | `system_admin`, `project_manager` |
| `project.delay.manage` | Record and manage site delay notices and impact assessments. | `system_admin`, `site_engineer`, `project_manager` |
| `project.delay.review` | Review and approve schedule impact and revised target dates for reported delays. | `system_admin`, `management`, `project_manager` |
| `project.variation.create` | Initiate site variations and scope deviations for project changes. | `system_admin`, `site_engineer`, `project_manager` |
| `project.variation.review` | Review engineering and commercial impact of proposed variations. | `system_admin`, `design_head`, `project_manager` |
| `project.variation.approve` | Record customer approval and update project baseline for variations. | `system_admin`, `management`, `project_manager` |
| `project.expense.manage` | Record and submit site project expenses. | `system_admin`, `site_engineer`, `project_manager` |
| `project.expense.review` | Approve or reject submitted site project expenses. | `system_admin`, `management`, `project_manager` |
| `project.quality.read` | View quality checklist templates, inspections, protocol test reports, and punch items. | `system_admin`, `management`, `design_head`, `site_engineer`, `project_manager` |
| `project.quality.manage` | Create, schedule, execute inspections, and log test reports in assigned project scope. | `system_admin`, `site_engineer`, `project_manager` |
| `project.quality.review` | Review and sign off quality inspections and protocol test reports. | `system_admin`, `design_head`, `project_manager` |
| `project.punch_item.manage` | Log and rectify punch items. | `system_admin`, `site_engineer`, `project_manager` |
| `project.punch_item.close` | Verify and sign off closure of punch items. | `system_admin`, `project_manager` |
| `project.handover.manage` | Upload and manage statutory clearance, NOC, and practical completion handover documents. | `system_admin`, `design_head`, `project_manager` |
| `project.handover.certify` | Certify statutory compliance and grant operational completion. | `system_admin`, `management`, `project_manager` |
| `project.closure.execute` | Authorize commercial and final project closure. | `system_admin`, `management` |
| `finance.invoice.read` | View customer invoices and credit notes in finance or assigned project scope. | `system_admin`, `management`, `project_manager`, `accountant` |
| `finance.invoice.manage` | Create, edit, and submit draft customer invoices and credit notes. | `system_admin`, `accountant` |
| `finance.invoice.approve` | Approve and issue customer invoices and credit notes. | `system_admin`, `management`, `accountant` |
| `finance.receipt.read` | View customer cash and non-cash receipts and allocations. | `system_admin`, `management`, `project_manager`, `accountant` |
| `finance.receipt.manage` | Record customer cash/non-cash receipts and allocate them to issued invoices. | `system_admin`, `accountant` |
| `finance.receipt.verify` | Independently verify or reverse recorded customer receipts. | `system_admin`, `management`, `accountant` |
| `finance.vendor_bill.read` | View vendor bills, 3-way match results, and vendor payments. | `system_admin`, `management`, `project_manager`, `accountant` |
| `finance.vendor_bill.manage` | Create vendor bills from purchase orders/GRNs and record vendor payments. | `system_admin`, `accountant` |
| `finance.vendor_bill.approve` | Approve vendor bills (including 3-way match variances) and verify vendor payments. | `system_admin`, `management`, `accountant` |
| `finance.pnl.read` | View project profitability, margin, contract baseline, and cost rollups. | `system_admin`, `management`, `project_manager`, `accountant` |
| `finance.export.execute` | Generate and download accounting exports for Tally. | `system_admin`, `management`, `accountant` |
| `amc.contract.read` | View AMC contracts, installed site assets, and billing schedules. | `system_admin`, `management`, `site_engineer`, `project_manager`, `accountant` |
| `amc.contract.manage` | Create, edit, activate, and renew AMC contracts and installed site assets. | `system_admin`, `management`, `project_manager` |
| `amc.visit.read` | View scheduled and completed preventive maintenance (PM) visits. | `system_admin`, `management`, `site_engineer`, `project_manager`, `accountant` |
| `amc.visit.execute` | Assign, execute, and complete preventive maintenance (PM) visits with checklists and photos. | `system_admin`, `management`, `site_engineer`, `project_manager` |
| `amc.visit.verify` | Independently verify completed PM visits and generate signed AMC service report PDFs. | `system_admin`, `management`, `project_manager` |
| `amc.ticket.read` | View AMC breakdown and reactive service tickets. | `system_admin`, `management`, `site_engineer`, `project_manager`, `accountant` |
| `amc.ticket.manage` | Log, assign, resolve, and close AMC breakdown service tickets. | `system_admin`, `management`, `site_engineer`, `project_manager` |
| `amc.spares.consume` | Consume warehouse spare parts on AMC PM visits or breakdown tickets. | `system_admin`, `management`, `site_engineer`, `project_manager` |
| `amc.contract.export` | Export AMC contracts in assigned scope to Excel. | `system_admin`, `management`, `project_manager`, `accountant` |
| `amc.contract.import` | Import or update draft AMC contracts via Excel. | `system_admin`, `management`, `project_manager` |
