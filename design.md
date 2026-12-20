# Fire Safety — Product and Interface Design

Version: 1.4 · 2026-12-19 · Confirmed: desktop + mobile, light/dark theme, supplied shadcn preset (`b2pkVETXH`) + Framer Motion system · Consolidates `crm-design.md` anti-slop rules

## Reference quotation print layout — Updated 2026-11-26 (`boq-reference-v6-customer`)

Use the Puppeteer A4 portrait HTML/CSS template for quotation previews/new issues and scoped BOQ exports. Match the supplied reference's gold serif letterhead, thin red rule, recipient/contact boxes, black table borders, orange section bands, size variants under common scope, specification dividers and Page X of Y footer. Preserve configurable sender details rather than copying sample company/customer facts into production. An optional trusted local PNG/JPEG provides the original logo. Tagline and recipient contact/phone are editable per revision through the shadcn Document details dialog.

Customer-facing Quotation PDFs (`boq-reference-v6-customer`) render seven clean columns: serial, description/specification, selected make/model, unit, quantity, all-inclusive **Unit Rate**, and **Amount** — completely redacting **Supply**, **Installation**, **Markup**, and **Miscellaneous** columns and wording. Do not put price breakdowns inside descriptions or notes. Common scope/specifications have size subrows (`a, b, c...`); identical contiguous makes may share a merged cell, while distinct selected make/model/SKU values remain separate. Preserve exact decimals and Indian grouping in PDFs, orange sections and section/grand totals. Repeat PDF/table print headers, retain technical fields with units and split oversized descriptions without duplicating billing. Technical BOQ exports use a wider description column and omit all commercial content and terms. Draft previews say **PREVIEW - NOT ISSUED**, and old issued bytes are never regenerated.

Internal Excel (`quotation.excel.ts`) and authorized internal ERP views (`BoqWorkspacePage`, `QuotationWorkspacePage`) retain all eleven columns (including Supply, Installation, Markup %/Amount, Miscellaneous, Unit Rate, and Amount) plus Excel's visible Markup inputs sheet. Exact line-number lookups keep percentages/discounts attached to their products after sorting. Changing inputs recalculates markup, unit rate, billable amount, section totals and the full-value summary with explicit discounts/tax/rounding. These local workbook edits do not update ERP records. Keep all values typed, formulas cached and headings/terms editable; reject values outside Excel's numeric precision instead of silently rounding them.

Draft quotation action bars include **Document details** and **Preview PDF**. The shadcn details form uses labelled ordinary fields for letterhead, customer address/GSTIN, document date, bank details and signatory; no JSON editor is exposed. Purchase users prepare quotations; creation preloads editable workbook terms and milestone payment wording, and the header editor updates those values and 7-day default validity. Show the cash/non-cash **Configure** action only for accepted quotations.

Customer design decisions: label evidence as required with a 3–1,000 character limit and optional notes with a 1,000 character limit. Trim and validate before sending, retain inputs on failure, and display API field errors instead of only a generic validation message. Evidence and exact revision/version remain required.

Quotation clause refinement: use repository-owned `Collapsible`, `Badge`, `Button` and `Textarea` primitives for compact clause cards. Keep textareas at a bounded height, preserve clause text in form state while collapsed, and scroll only the sheet/dialog body so header and Save/Cancel stay pinned on desktop/mobile. Administrators see enabled review controls even when they contributed; ordinary employees retain independent review restrictions.

## 1. Design direction

Internal operational software: clear hierarchy, compact readable tables on desktop, practical forms/cards on mobile, explicit workflow actions, zero layout shift, and crisp micro-interactions. Use the working name **Fire Safety** without inventing a company logo or claim about its services. English is the default until another language is requested.

The supplied preset/base/template is authoritative. Preserve the exact tokens below; do not substitute a generic red theme.

```bash
npx shadcn@latest init --preset b2pkVETXH --base radix --template vite --pointer
```

## 2. Exact supplied theme tokens

Normalize copied formatting only: remove escaped hyphens/line continuation artifacts and keep all values. Install in the client global theme stylesheet using the generated Tailwind/shadcn mappings. Colour variable names match across both blocks; dark mode inherits the root radius.

```css
:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0.008 326);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0.008 326);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.145 0.008 326);
  --primary: oklch(0.514 0.222 16.935);
  --primary-foreground: oklch(0.969 0.015 12.422);
  --secondary: oklch(0.967 0.001 286.375);
  --secondary-foreground: oklch(0.21 0.006 285.885);
  --muted: oklch(0.96 0.003 325.6);
  --muted-foreground: oklch(0.542 0.034 322.5);
  --accent: oklch(0.96 0.003 325.6);
  --accent-foreground: oklch(0.212 0.019 322.12);
  --destructive: oklch(0.577 0.245 27.325);
  --border: oklch(0.922 0.005 325.62);
  --input: oklch(0.922 0.005 325.62);
  --ring: oklch(0.711 0.019 323.02);
  --chart-1: oklch(0.871 0.15 154.449);
  --chart-2: oklch(0.723 0.219 149.579);
  --chart-3: oklch(0.627 0.194 149.214);
  --chart-4: oklch(0.527 0.154 150.069);
  --chart-5: oklch(0.448 0.119 151.328);
  --radius: 0.875rem;
  --sidebar: oklch(0.985 0 0);
  --sidebar-foreground: oklch(0.145 0.008 326);
  --sidebar-primary: oklch(0.586 0.253 17.585);
  --sidebar-primary-foreground: oklch(0.969 0.015 12.422);
  --sidebar-accent: oklch(0.96 0.003 325.6);
  --sidebar-accent-foreground: oklch(0.212 0.019 322.12);
  --sidebar-border: oklch(0.922 0.005 325.62);
  --sidebar-ring: oklch(0.711 0.019 323.02);
}

.dark {
  --background: oklch(0.145 0.008 326);
  --foreground: oklch(0.985 0 0);
  --card: oklch(0.212 0.019 322.12);
  --card-foreground: oklch(0.985 0 0);
  --popover: oklch(0.212 0.019 322.12);
  --popover-foreground: oklch(0.985 0 0);
  --primary: oklch(0.455 0.188 13.697);
  --primary-foreground: oklch(0.969 0.015 12.422);
  --secondary: oklch(0.274 0.006 286.033);
  --secondary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.263 0.024 320.12);
  --muted-foreground: oklch(0.711 0.019 323.02);
  --accent: oklch(0.263 0.024 320.12);
  --accent-foreground: oklch(0.985 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --border: oklch(1 0 0 / 10%);
  --input: oklch(1 0 0 / 15%);
  --ring: oklch(0.542 0.034 322.5);
  --chart-1: oklch(0.871 0.15 154.449);
  --chart-2: oklch(0.723 0.219 149.579);
  --chart-3: oklch(0.627 0.194 149.214);
  --chart-4: oklch(0.527 0.154 150.069);
  --chart-5: oklch(0.448 0.119 151.328);
  --sidebar: oklch(0.21 0.006 285.885);
  --sidebar-foreground: oklch(0.985 0 0);
  --sidebar-primary: oklch(0.645 0.246 16.439);
  --sidebar-primary-foreground: oklch(0.969 0.015 12.422);
  --sidebar-accent: oklch(0.263 0.024 320.12);
  --sidebar-accent-foreground: oklch(0.985 0 0);
  --sidebar-border: oklch(1 0 0 / 10%);
  --sidebar-ring: oklch(0.542 0.034 322.5);
}
```

The dark block deliberately has no radius override: it inherits `--radius` from `:root`, matching the supplied CSS. Theme preference supports light/dark/system and survives refresh as a nonsensitive local setting. Apply before paint to avoid a theme flash. Use semantic utilities such as `bg-background`, `text-foreground`, `border-border` and `bg-primary` with generated mappings; never paste OKLCH literals across components. Print output uses readable white paper styling independently of current app theme.

Validate rendered text/action/focus contrast rather than assuming all palette pairings pass. Keep supplied base tokens; if a specific accessible pairing requires adjustment, document the component-level change and test it instead of silently replacing the theme. Charts share supplied green scale, so differentiate series through labels/patterns as well as colour. Status colours are separately defined semantic tokens with text/icons, not the chart scale.

## 3. Shell and navigation

Desktop: expandable sidebar (`<Sidebar variant="inset">`), sticky slim header (`h-12` or `h-14`) with breadcrumb/page title, global search (`Cmd+K`), assigned-project selector, notifications, theme switch and account menu. Default sidebar width approximately 256px; collapse preference persists in Jotai/localStorage. Avoid displaying unimplemented or unauthorized destinations.

Mobile: header with labelled menu/search/notifications, focus-managed drawer, readable page title, filter drawer and prominent primary action. Use single-column forms; line-item edit opens a full-width sheet/card. Tables can scroll internally, but the page must not overflow horizontally. Keep key action buttons reachable without obscuring fields; minimum touch target 44px.

| Group          | Screens                                                             |
| -------------- | ------------------------------------------------------------------- |
| Workspace      | My work dashboard, approvals, notifications                         |
| CRM            | Leads, customers, sites, follow-ups                                 |
| Engineering    | Design jobs, drawing revisions, BOQ/estimates, quotations           |
| Projects       | Project register and grouped left-rail project workspace            |
| Procurement    | Requisitions, RFQs/comparison, POs, deliveries/inspection           |
| Inventory      | Warehouse stock, thresholds, SRR, MIR, DC/POD, site returns         |
| Quality & AMC  | Checklist templates, handover, AMC contracts, PM visits, tickets    |
| Finance        | Invoices, credit notes, receipts, vendor bills, P&L, Tally exports  |
| HR             | Employees, KYC, attendance, leaves, salary structures, payroll      |
| Masters        | Vendors, items/units, categories, families, brands                  |
| Administration | Users, assignments, approval policies, settings, import/job history |

Role-visible navigation improves usability; backend policies still govern access.

Master directories reuse the shared shadcn `ServerDataTable` and `ListToolbar`, with URL search/status/sort/page state, a Sheet filter, Sheet/Dialog forms per Section 9, semantic status indicators and Sonner feedback. Vendor operational contacts are shown without bank fields; item rows show inherited category and unit context. Product entry is guided: the chosen family reveals typed specification controls, never JSON or delimiter syntax. Deactivation preserves referenced history.

Procurement sourcing uses permission-visible **Procurement → Requisitions & sourcing** and **Technical reviews** submenus. Both directories keep URL-backed search/status/sort/pagination in the shared table/toolbar. The commercial workspace separates approved demand, internal RFQ metadata, comparable offer cards/tables, exact-line engineering decisions and the durable manager decision. The design-head workspace shows only approved/offered technical specifications, makes and deviation notes—never rates, totals, taxes, freight or payment terms.

## 4. Screens and workflows

| Screen               | Main content                                                                                                                          | Primary actions / safeguards                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| My work              | Due follow-ups, assigned design requests, approval queue, open deliveries                                                             | Scope-filtered counts; quiet empty states explain actual next action                                                                                                                   |
| Notifications        | Personal assignment, deadline, return and approval events                                                                             | Header unread badge; server-paginated/searchable list; read/all-read actions; links recheck destination access                                                                         |
| Design job           | Stage stepper, stat figures (with buffer history `Popover`), 3-tab workspace (Design Revisions default, Site Surveys, Client Documents) | Latest revision expanded, older revisions collapsed; designer-only reasoned 3-day buffer (0–3 used); separated nav links vs. primary CTA                                               |
| Lead list/detail     | Full-width table + unified right-side `Sheet` workspace (Overview, Activity with inline quick-log, Follow-ups, Documents)             | `Configure` dropdown for admin setup; stage stepper + single primary next-step CTA + `⋯` menu for Hold/Lost; Lost requires reason                                                      |
| Design jobs register | Full-width 6-column table (conditional inline `Survey` badge), active stage pills + `Closed / Hold` dropdown + `Overdue SLA`          | 3-section grouped filter popover; URL-synced sort/filter/pagination                                                                                                                    |
| BOQ templates        | Section-card inline grid (`+ Add Section`, per-section `+ Add Item`, bundled accessories, section reordering)                         | Active-master validation, atomic bulk save (`rowVersion`), zero pricing                                                                                                                |
| Catalogue masters    | Families, reusable scope/specification definitions, stable variants, units/makes, default accessories and effective rate history      | Shadcn server tables and sheets; immutable new rate versions; purchase-manager rate permission; no stock balance implied                                                               |
| BOQ editor           | Section-card inline grid with `internal_bundled` accessories, `default_quantity`, notes, reorder, bulk save                           | Design engineer edits technical scope/quantities only (`draft`); submits directly to Design Head for Approve/Return; zero pricing/costing exposure                                      |
| Quotation editor     | Section-grouped lines, make Combobox, inline-editable Supply/Labour/Misc/Markup %, `rollup_children` / `lump_sum_parent`, readiness   | Rate override `Edited` badge + default tooltip; collapsible `Next-Step Readiness` checklist; server exact math; Excel formulas; 7-column redacted customer PDF                         |
| Project hub          | Grouped Left Sub-Nav Rail (Overview & Team, Materials, Execution, Quality & Handover, Documents & Finance)                            | Strict `B-06` start gate (Approved Design + Accepted Quotation); right-side `<Sheet>` forms; role-based default tab; `assertProjectWritable` guards                                    |
| Vendor comparison    | Equivalent line offers, totals/freight/lead time/spec differences                                                                     | Select + reason; single-source exception requires authorized approval                                                                                                                  |
| PO workspace         | Revision/lines/vendor/project/delivery/terms, approvals/history                                                                       | Submit, issue, amend, cancel/short-close with reasons                                                                                                                                  |
| Receipt/inspection   | Ordered/prior delivery/current delivery/accepted/rejected/return                                                                      | Partial/direct-site receipt; excessive quantity/substitution errors; retry-safe save                                                                                                   |
| Import wizard        | Template, upload, map, preview/validate, confirm, row results                                                                         | No background silent commit; duplicate strategy visible                                                                                                                                |
| Approval queue       | Exact target/revision, author, changes, evidence and decision history                                                                 | Approve/return/reject with permissions; self-approval unavailable; dual-approval countersigns tab                                                                                      |

Design details show customer approval as a separate decision from internal approval and quotation acceptance. **Start Project** opens a wide right-side **`<Sheet>`** (`w-full sm:max-w-3xl`, never a cramped modal) displaying the mandatory **Approved Design** and **Accepted Quotation** (`B-06`) baselines, active site, `manualFulfillmentPlan` toggle, and `<SearchableSelect />` for PM and team members, with idempotency protection and `409` duplicate links.

**Project Workspace Navigation:** Uses a flat, IDE-style **Left Sub-Nav Rail** (`w-56`) on desktop grouping tabs into five sections (**Overview & Team**, **Materials**, **Execution**, **Quality & Handover**, **Documents & Finance**), collapsing to a Group Selector + Sub-Tabs on mobile. Empty groups are hidden, users land on their role-appropriate default tab, forbidden/unknown `?tab=` falls back to the first visible tab, and unauthorized tabs never expose forbidden totals or preload forbidden records.

An approval panel shows author, exact revision, current step, eligible approver, evidence and reason. Action buttons wait for server result. Success shows durable record status; failure leaves input intact. Do not label draft PDFs final or provider-queued emails delivered.

## 5. Shared components, layout hierarchy, and motion system

### Component implementation rule

Use the actual repository-owned shadcn component layer in `client/src/components/ui`, not only shadcn-compatible colors and utility classes. All applicable screens use the shared shadcn `Button`, `Input`, `Textarea`, `Select`, `Checkbox`, `Dialog`, `Sheet`, `Popover`, `Command`, `Alert`, `Badge`, `Card`, `Table`, `Tabs`, `DropdownMenu`, `Tooltip`, `Separator` and `Skeleton` primitives rather than page-local imitations. Extend variants centrally when needed. Add missing components only after inspecting `client/components.json`; retain preset `b2pkVETXH`, the Radix base, Vite aliases and the exact light/dark tokens above. Native controls (such as raw `<input type="checkbox">`) are strictly eliminated in favor of repository-owned Shadcn primitives.

### Standardized Design System Pillars

#### 0. Visual Restraint & Anti-Slop Rules (apply before every other pillar)

Principle: every visual element must carry information or aid orientation; if removing it loses nothing, remove it. The behavioural rules below stay firm; these appearance rules keep the interface from looking like a generic template.

- **Neutral by default**: surfaces use `background`, `card`, `muted`. Colour is for (a) the one primary action, (b) focus and active navigation, (c) exceptional status.
- **Brand colour is not a status colour**: the supplied rose `--primary` is reserved for the primary button, focus ring and active nav indicator. Danger, overdue and lost states use `--destructive` and ALWAYS pair an icon with a word, so they are never separated from the brand by hue alone.
- **Flat over layered**: 1px borders and dividers instead of nested cards; no card inside a card. Shadows only on floating layers (popover, sheet, bulk bar), `shadow-md` or lighter.
- **No glass**: no `backdrop-blur` and no translucent `bg-*/95` on sticky headers or bars; use opaque `bg-background` or `bg-card`.
- **Component-level radius override** (documented per Section 2, tokens unchanged): `--radius` stays `0.875rem` and applies to Sheet, Dialog, Popover and Card. Button, Input, Select, Badge, table elements and the bulk bar use `rounded-md`. Verify in the generated `client/src/components/ui/*` files and adjust centrally.
- **Text before icons**: icons belong on icon-only buttons, navigation and status glyphs, not on every button and menu item.
- **Charts**: single-series charts use one neutral or primary tone; use the supplied green `--chart-*` scale only for genuine multi-series data, always with labels/patterns.
- **Quiet empty states**: one sentence plus one action when applicable.
- **Anti-patterns (do not generate)**: tinted pill badges in many hues, pulsing/ping dots, shimmer/glow/gradients, `shadow-2xl`, `rounded-2xl` on tools, KPI tile grids with delta pills and sparklines, staggered page-load animations, dashed-border icon empty states, text below `text-xs`, decorative icons on every row or heading.
- **Anti-slop review per screen** (light and dark): any blur/glow/heavy shadow? more than one accent hue in a normal table? brand colour used for anything but primary action/focus/active nav? card-in-card? metric without real API data? looping or entrance animation? every danger state shows icon and word? still readable in greyscale?

#### 1. Workspace Ergonomics & Anti-Clutter Rules

- **Density Control & Typography**: Default body uses `text-xs` (12px) to `text-sm` (14px), table cell padding `px-3 py-2` or `py-2.5` (never bulky `py-4`), icons `size-3.5` (14px) or `size-4` (16px). Optional 3-tier density switch: Compact (`h-8`, `text-xs`), Default (`h-10`, `text-sm`), Comfortable (`h-12`, `text-sm`).
- **Zero-Layout-Shift Tables**: Primary list tables occupy 100% width. NEVER mount contextual work panels above a table on row click and NEVER split one record's context across a top panel and a right sidebar. Clicking a row opens a unified `<Sheet side="right" className="w-full sm:max-w-2xl">` workspace while preserving table scroll position, filters, and pagination.
- **Active Table Row & URL Drawer Convention**: Highlight the currently inspected row in `ServerDataTable` with `bg-muted/60 data-[selected=true]:bg-muted/60`. Sync inspector drawer selection to URL search params (`?selectedId=<id>`) where deep-linking is helpful; closing the sheet strips `selectedId` without re-fetching the table query.
- **Header Action Discipline**: Keep at most 2–3 top-level buttons in page headers. Collapse infrequent admin/setup buttons (Services, Purposes, Sectors) into a single `Configure` `<DropdownMenu>` with a `Settings2` icon. Separate cross-module navigation links (BOQ, Quotations) from the primary workflow CTA using `<Separator orientation="vertical" className="h-6 hidden sm:block" />`.
- **Stage Steppers & Single Primary CTA**: Detail drawers and workflow pages display a compact horizontal stage progress bar, promote ONE logical next-step CTA per state, and tuck destructive or exception actions (`Put on hold`, `Mark lost`, `Abandon`) into a `⋯` `<DropdownMenu>` in the header.
- **Grouped Filter Popovers & Quick-Filter Bars**: Show only active pipeline stages as inline quick-filter pills; collapse terminal/exception states (`Won`, `Lost`, `On Hold`, `Paused`, `Cancelled`, `Abandoned`) into a compact `Closed / Hold` `<DropdownMenu>`. Pin urgent SLA toggles (`Overdue SLA`) to the far right (`ml-auto`). Inside filter popovers/sheets, group 6+ controls into 2–3 labeled sections separated by `<Separator />` and never duplicate full inline quick-filters unnecessarily.
- **Eliminate Low-Value Columns**: Do not dedicate full table columns to boolean flags that are false/optional on most rows (e.g., Survey Optional). Fold them into the primary title cell as conditional `<Badge>` chips only when true.
- **Collapsible Revision History**: On revision-heavy pages (Design Jobs, Quotations, POs), place primary work in the default tab and keep only the latest revision expanded by default; collapse older immutable revisions into single-line expandable accordion headers showing version badge, status, file counts, and timestamp. Fold secondary audit logs (e.g., buffer history) into a compact `<Popover>` inside the relevant stat card.
- **Inline Quick-Log & Silent Defaults**: Provide an inline composer at the top of Activity tabs (type pill toggle + 2-row textarea + submit button) instead of forcing a modal for simple notes. Auto-detect technical defaults silently (e.g., `Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata"` instead of exposing an IANA Timezone text input).

#### 2. Shared Operational Components

- **ServerDataTable & ListToolbar**: URL-synchronized search, allowlisted server sorting, status filters, bounded server pagination, sticky headers (`sticky top-0 z-10 bg-background border-b border-border`), tabular figures (`tabular-nums` / `font-mono`), active-row highlight (`bg-muted/60`), and a dedicated Sheet/Popover filter drawer.
- **Bulk Selection Bar**: Explicit per-row and current-page checkboxes with an animated floating Shadcn action bar (`fixed bottom-4 left-1/2 -translate-x-1/2 z-30 rounded-md border border-border bg-card px-3 py-2 shadow-md`); never implies "all filtered records" are selected.
- **LineItemEditor & Two-Tier Item Rows**: Replaces cramped single-line 6-column tables. Formats line items into two tiers:
  - _Tier 1 (Top)_: Item Name (`flex-1`), Quantity (`w-24`), Unit (`w-24`), and accessible Delete action button wrapped in a Shadcn `Tooltip`.
  - _Tier 2 (Bottom)_: Full-width specification / brand / model requirement subtly layered underneath with smaller text and muted styling.
- **Searchable Combobox / `<SearchableSelect />`**: Replaces standard `<Select>` dropdowns with a `cmdk`-backed `Command` palette inside a Radix `Popover` for any selector with more than 8 options or referencing master entities (Catalogue Items, Vendors, Customers, Assignees), matching Section 9.
- **DecimalInput**: Enforces `NUMERIC(18,2)` / `NUMERIC(18,4)` precision and Indian number grouping without float round-trip corruption.
- **ApprovalPanel & DocumentVersionPanel**: Displays author, exact revision (R02), current workflow step, required evidence (3–1,000 chars), and audited override controls for administrators.
- **ConflictDialog & MissingRequirementsPanel**: Traps 409 stale-version conflicts with explicit review/reload choices and renders structured 422 blockers inline.
- **ActivityTimeline & ImportWizard**: Standardizes immutable CRM/audit timelines (vertical `border-l-2 border-border/60` with left-offset icon circles and full datetime tooltips) and handles staged Excel imports with row-level validation previews.
- **Quiet Empty States**: when `items.length === 0`, render one muted sentence saying what is missing and, where an action exists, one `<Button>`. No dashed container, icon medallion or marketing copy.

#### 3. Forms, Validation, Sizing Scale & Mutation Architecture

- **React Hook Form + Zod**: Universal adoption of `useForm` with `zodResolver` and `useFieldArray`. Invalid fields display red borders (`border-destructive focus-visible:ring-destructive`) and inline error messages (`<p className="text-xs text-destructive">`) directly under the input.
- **Strict Dialog, Sheet & Route Sizing Scale**:
  - _Compact Dialog (`sm:max-w-md`)_: 1-step confirmations, deactivation, mark-lost reasons, unsaved-changes confirm, `rowVersion` reload confirm, and tiny 1–2 field reason prompts.
  - _Slide-Out Sheet (`side="right"`, `w-full sm:max-w-lg` / `sm:max-w-2xl` / `sm:max-w-3xl`)_: Standard for all create/edit/review forms (> 2 fields), multi-tab record inspectors (Leads, Customers, Vendors), and complex multi-section forms (Start Project, DPR, Stock Movement, Price Inquiry, Quotation Clauses, Comparison Matrix, Team/Delegates/Transfer PM). Uses pinned header, scrollable body (`flex-1 overflow-y-auto px-6 py-5`), and pinned footer (`border-t bg-card shrink-0`).
  - _Dedicated Routes_: Primary authoring hubs (BOQ Workspace, Quotation Workspace, Design Job Workspace, Requisition Workspace).
- **Collapsible Clause Cards**: Uses Shadcn `Collapsible`, `Badge`, and bounded-height `Textarea` primitives for quotation/PO clauses, preserving form state while collapsed.
- **API Field Error Mapping & Optimistic Concurrency**: Maps `{ fieldErrors, missingRequirements }` from 400/422 responses directly into inline form errors and summary alerts while keeping user inputs intact. Mutating requests transmit `expectedVersion` (`rowVersion`).

#### 4. Semantic Status System, Tabular Figures & Power-User Shortcuts

- **Status System** (dot or glyph plus a plain-text label; colour only where attention is needed, never random colours):
  - _Pending / Draft_: `text-muted-foreground` with a muted dot
  - _In Progress / Contacted_: `text-foreground` with a `bg-blue-500` dot
  - _Won / Active / Approved_: `text-foreground` with a `bg-emerald-500` dot
  - _Attention / Follow-up Due / On Hold_: amber dot; a chip (`bg-amber-500/10 text-amber-700 dark:text-amber-400`) is allowed
  - _Lost / Cancelled / Overdue_: `AlertTriangle` or `XCircle` icon plus label in `text-destructive`; a chip (`bg-destructive/10 text-destructive`) is allowed
  - Tinted chips are reserved for Attention and Danger so exceptions stand out; most table rows read as neutral text. Danger always carries an icon and a word, and the brand `--primary` is never used for status.
- **Tabular Figures**: Always apply `font-mono` or `tabular-nums` to currency amounts, dates, phone numbers, and numeric IDs.
- **Accessible Icon Buttons**: Every icon-only button (`Trash2`, `Send`, `ExternalLink`, `Copy`, `Eye`, `Download`) is wrapped in a Shadcn `<Tooltip>` with `<TooltipTrigger asChild>`, descriptive `<TooltipContent>`, and explicit `aria-label`.
- **Global Command Palette (`Cmd+K`) & Hotkeys**: Use shadcn `<CommandDialog>` for permitted global entity search, quick actions (`New Lead`, `Export View`), and module navigation. Standard hotkeys (disabled when typing inside inputs): `c` (create), `f` (focus search), `/` (open filters), `Esc` (close sheet/clear selection).

#### 5. Motion, Transitions & Micro-Interactions (Framer Motion + CSS)

- **Global Reduced Motion**: Wrap the app root (`main.tsx` / `App.tsx`) in `<MotionConfig reducedMotion="user">` so OS `prefers-reduced-motion` disables transform/layout motion while preserving opacity cues.
- **Shared Motion Presets Module (`client/src/lib/motion.ts`)**: Import all Framer Motion timing/transition constants from a single shared module:
  - `EASE_STANDARD = [0.2, 0, 0, 1]`
  - `SPRING_CRISP = { type: "spring", stiffness: 450, damping: 35, bounce: 0.05 }`
  - `DURATION_FAST = 0.15` (hover, focus, tab content fade)
  - `DURATION_BASE = 0.2` (bulk bar, accordions, filter chips, line items)
  - Never exceed `300ms` for interactive controls; keep spring `bounce <= 0.1`.
- **Standardized Motion Patterns**:
  - _Floating Bulk Action Bar_: `<AnimatePresence>` slide-up (`initial={{ opacity: 0, y: 12 }}`, `animate={{ opacity: 1, y: 0 }}`, `exit={{ opacity: 0, y: 12 }}`, `duration: 0.18`).
  - _Collapsible Revision & Clause Cards_: `<AnimatePresence initial={false}>` smooth height/opacity reveal (`height: 0 -> "auto"`, `overflow-hidden`, `duration: 0.2`) + `transition-transform duration-200` on chevrons.
  - _Dynamic Line Items & Filter Chips_: `<AnimatePresence mode="popLayout" initial={false}>` for smooth insertion/removal without layout jitter.
  - _Tab Content & Active Indicators_: Subtle content fade (`opacity: 0 -> 1`, `y: 4 -> 0`, `duration: 0.15`); the active tab indicator is a static underline or background change, with no shared-layout glide.
- **Strict Motion & Styling Guardrails**:
  - Animate GPU-composited properties (`transform`, `opacity`) wherever possible.
  - NEVER animate data table rows on sort, pagination, or filter refetches; use CSS `transition-colors duration-150` for hover/selection only.
  - No decorative motion: no staggered entrances, looping or pulsing indicators, or scale "pop" effects.
  - NEVER place Tailwind `shadow-*` classes inside ternary expressions in JSX; keep base shadow classes static and toggle border or background tokens instead.

## 6. Search, notifications, documents and printing

Search input debounces metadata requests, handles keyboard results and empty/forbidden cases, and groups only permitted lead/customer/design/project/vendor/PO matches. Never show unauthorized counts or sensitive matched snippets. No promise of CAD contents search.

Notifications show due time, record link, read state and channel delivery status where authorized. Settings identify configured/enabled/disabled channels. Manual WhatsApp links are labelled manual. Any deliberate external issue dialog previews recipient/address, revision and attachment before sending.

Document manager shows original filename, revision, author/time, type/size, readiness and approval; CAD download and separate PDF preview are explicit. Download access is rechecked. No overwrite option for approved originals. Print/export displays document number, revision, date, company placeholder, clear draft/final status and stable snapshot values; page breaks keep totals/signatures together and repeat table headers.

## 7. Responsive and accessibility verification

Check at 360, 390, 768, 1024 and 1440px widths with both themes. Check keyboard-only login, drawer, search, table selection, forms, approval and file preview. Modal/sheet focus is trapped/restored; icon buttons have accessible labels wrapped in `<Tooltip>`; status and errors use words as well as colour. Verify `prefers-reduced-motion: reduce` disables transform/layout animations cleanly and respects browser zoom.

States to design before considering a screen complete: loading (skeletons), empty (quiet), disconnected/retry, validation error, forbidden, stale edit (`rowVersion` 409), pending mutation, success and failed external delivery. No full offline sync is committed; show disconnected state and avoid claiming a draft reached the server.

## 8. Implementation roadmap & phased upgrade steps

1. **Typography, Density & Status Foundation**: Standardize base sizes (`text-xs` / `text-sm`), `tabular-nums` / `font-mono` on numeric/date columns, and semantic status indicators (`StatusBadge.tsx`).
2. **Global Motion Setup**: Wrap the application root in `<MotionConfig reducedMotion="user">` and use `client/src/lib/motion.ts`.
3. **URL State Synchronization**: Wire all table filters, sorting, search queries, pagination, and deep-linked inspector IDs (`?selectedId=`) into `URLSearchParams`.
4. **Zero-Layout-Shift Data Tables**: 100% width, opaque sticky headers, active-row highlights (`bg-muted/60`), conditional inline badges, and floating bulk action bar.
5. **Unified Tabbed Inspector Sheets**: Right-side `<Sheet sm:max-w-2xl>` workspaces with pinned header and full scrollable tabs.
6. **Header, Filter & Revision Hygiene**: `Configure` dropdown, grouped filter popovers, `Closed / Hold` dropdown, and collapsed older immutable revisions.
7. **Power-User Layer (`Cmd+K`, Hotkeys & Comboboxes)**: `<CommandDialog>`, keyboard shortcuts (`c`, `f`, `/`, `Esc`), and `<SearchableSelect />`.
8. **Verification Pass**: Light/dark themes, 360px–1800px viewports, keyboard navigation, `prefers-reduced-motion`, 409 stale-edit conflicts, and 422 inline field error mapping.

## 9. Permanent Layout, Form, Navigation & Upload Standards

1. **No `Dialog` Popups for Data-Heavy or Multi-Line Forms**: Centered `<Dialog>` modals are restricted strictly to 1-step confirmations, `rowVersion` reload prompts, and tiny 1–2 field reason actions. Any create/edit/review form (> 2 fields) or multi-line workflow (Start Project, DPR, Stock Movement, BOQ grids, Requisitions, MIR/DC, Vendor Bills, Receipts, Team/Delegates/Transfer PM, HR profiles) MUST render inside a right-side slide-over `<Sheet>` (`w-full sm:max-w-lg` / `sm:max-w-2xl` / `sm:max-w-3xl`) with a pinned header and footer, or on its own dedicated route.
2. **Bounded Selects & Mandatory `<SearchableSelect />` for Entity Dropdowns**: Base `SelectContent` in `client/src/components/ui/select.tsx` is strictly constrained (`max-h-72`, `w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]`) with `truncate` triggers/items. Reserve native `<Select>` for small fixed enums (`<= 8` static choices). Every searchable master/entity selector (> 8 options or database entities) MUST use `@/components/ui/searchable-select` (`<SearchableSelect />`).
3. **Wide-Screen Fluid Operational Workspaces**: Operational workspace, queue, directory, and detail `<main>` containers MUST use `mx-auto w-full max-w-[1800px] p-4 sm:p-6 lg:p-8`. Reserve `max-w-3xl` / `max-w-4xl` strictly for focused authentication, account/profile, public token forms, and error/not-found states.
4. **Grouped Left Sub-Nav Rail for Deep Workspaces**: Any detail hub with more than 6 tabs (such as the Project Workspace) MUST use a flat, IDE-style sticky Left Sub-Nav Rail (`w-56`) with grouped sections and restrained right-aligned counts on desktop, collapsing to a Group Selector + Sub-Tabs on mobile.
5. **Standardized Drag-and-Drop Private Uploads**: File and photo uploads (including DPR site photos, handover documents, test certificates, and expense receipts) MUST use the shared `UploadDropzone` (`client/src/components/shared/UploadDropzone.tsx`) posting to private `.staging/` storage and returning private file IDs (zero raw external URLs). Apply client-side EXIF-safe sequential compression (`createImageBitmap(..., { imageOrientation: 'from-image' })`) for non-EXIF-dependent field photos while keeping HR `mobile_field` attendance EXIF-preserved (`B-37`).