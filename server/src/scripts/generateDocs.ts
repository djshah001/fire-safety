import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { is } from 'drizzle-orm';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import {
  accountantPermissionCodes,
  boqAdminApproverPermissionCodes,
  designEngineerPermissionCodes,
  designHeadPermissionCodes,
  hrManagerPermissionCodes,
  managementPermissionCodes,
  permissionCatalog,
  projectManagerPermissionCodes,
  purchaseExecutivePermissionCodes,
  purchaseManagerPermissionCodes,
  receiverPermissionCodes,
  salesExecutivePermissionCodes,
  salesManagerPermissionCodes,
  siteEngineerPermissionCodes,
  storekeeperPermissionCodes,
  systemAdminPermissionCodes,
  type PermissionCode,
} from '../core/security/permissions.js';
import * as schema from '../infrastructure/database/schema/index.js';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

const PERMISSION_MATRIX_PATH = path.join(REPO_ROOT, 'docs', 'p0-permission-matrix.md');
const ERD_PATH = path.join(REPO_ROOT, 'docs', 'p0-erd.md');

type RoleTemplateMeta = {
  code: string;
  label: string;
  defaultScope: string;
  permissions: readonly PermissionCode[];
};

const ROLE_TEMPLATES: readonly RoleTemplateMeta[] = [
  {
    code: 'system_admin',
    label: 'System Administrator',
    defaultScope: 'COMPANY (audited admin override; >= threshold / identity actions require dual-approval countersign)',
    permissions: systemAdminPermissionCodes,
  },
  {
    code: 'management',
    label: 'Management / Director',
    defaultScope: 'COMPANY / PORTFOLIO + dual-approval countersignature & override reports',
    permissions: managementPermissionCodes,
  },
  {
    code: 'sales_executive',
    label: 'Sales Executive',
    defaultScope: 'ASSIGNED leads, opportunities, customer decisions & quotation issue',
    permissions: salesExecutivePermissionCodes,
  },
  {
    code: 'sales_manager',
    label: 'Sales Manager',
    defaultScope: 'PORTFOLIO / ASSIGNED / QUEUE (quote approval, payment plans, project start)',
    permissions: salesManagerPermissionCodes,
  },
  {
    code: 'design_engineer',
    label: 'Design Engineer',
    defaultScope: 'ASSIGNED design jobs & projects',
    permissions: designEngineerPermissionCodes,
  },
  {
    code: 'design_head',
    label: 'Design Head',
    defaultScope: 'ASSIGNED design jobs, substitution & quality reviews',
    permissions: designHeadPermissionCodes,
  },
  {
    code: 'purchase_executive',
    label: 'Purchase Executive',
    defaultScope: 'ASSIGNED projects & purchasing queue (masters, RFQs, offers, PO drafts)',
    permissions: purchaseExecutivePermissionCodes,
  },
  {
    code: 'purchase_manager',
    label: 'Purchase Manager',
    defaultScope: 'COMPANY / QUEUE (rates, BOQ purchase review, selection, PO approve/issue/amend)',
    permissions: purchaseManagerPermissionCodes,
  },
  {
    code: 'boq_admin_approver',
    label: 'BOQ Admin Approver',
    defaultScope: 'ASSIGNED BOQ final review (legacy/optional)',
    permissions: boqAdminApproverPermissionCodes,
  },
  {
    code: 'receiver',
    label: 'Receiver',
    defaultScope: 'WAREHOUSE + linked delivery scope',
    permissions: receiverPermissionCodes,
  },
  {
    code: 'storekeeper',
    label: 'Storekeeper',
    defaultScope: 'WAREHOUSE (stock, opening stock, reservations, dispatches, SRR)',
    permissions: storekeeperPermissionCodes,
  },
  {
    code: 'site_engineer',
    label: 'Site Engineer',
    defaultScope: 'ASSIGNED projects, POD verify, AMC field visits/tickets',
    permissions: siteEngineerPermissionCodes,
  },
  {
    code: 'project_manager',
    label: 'Project Manager',
    defaultScope: 'ASSIGNED projects, execution, quality, handover & AMC',
    permissions: projectManagerPermissionCodes,
  },
  {
    code: 'accountant',
    label: 'Accountant',
    defaultScope: 'COMPANY / PORTFOLIO finance scope (invoices, receipts, vendor bills, Tally export)',
    permissions: accountantPermissionCodes,
  },
  {
    code: 'hr_manager',
    label: 'HR Manager',
    defaultScope: 'COMPANY HR profiles, masters, KYC documents & HR data exchange (excludes bank verification)',
    permissions: hrManagerPermissionCodes,
  },
];

function escapeMd(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function renderPermissionMatrixMarkdown(): string {
  const catalogEntries = Object.entries(permissionCatalog) as Array<[PermissionCode, string]>;
  const lines: string[] = [
    '# Permission and Field-Scope Matrix',
    '',
    '> **Auto-generated** from [`server/src/core/security/permissions.ts`](../server/src/core/security/permissions.ts) by `server/src/scripts/generateDocs.ts`. Do not edit manually; run `npm run docs:generate`.',
    '',
    'Policy: deny by default. Every API endpoint and job enforces action permission, record scope, workflow state, field redaction, and non-admin self-approval checks.',
    '',
    `- **Total defined permissions:** ${catalogEntries.length}`,
    `- **System role templates:** ${ROLE_TEMPLATES.length}`,
    '',
    '## 1. System role templates',
    '',
    '| Role Code | Role Name | Granted Count | Default Scope & Notes |',
    '| --- | --- | ---: | --- |',
  ];

  for (const role of ROLE_TEMPLATES) {
    lines.push(
      `| \`${role.code}\` | ${escapeMd(role.label)} | ${role.permissions.length} | ${escapeMd(role.defaultScope)} |`,
    );
  }

  lines.push(
    '',
    '## 2. Complete permission catalog',
    '',
    '| Permission Code | Description | Default Roles Holding Permission |',
    '| --- | --- | --- |',
  );

  for (const [code, description] of catalogEntries) {
    const nonAdminRoles = ROLE_TEMPLATES.filter(
      (role) => role.code !== 'system_admin' && role.permissions.includes(code),
    ).map((role) => `\`${role.code}\``);
    const rolesText =
      nonAdminRoles.length > 0
        ? `\`system_admin\`, ${nonAdminRoles.join(', ')}`
        : '`system_admin`';
    lines.push(
      `| \`${code}\` | ${escapeMd(description)} | ${rolesText} |`,
    );
  }

  lines.push('');
  return `${lines.join('\n')}`;
}

type DomainGroup = {
  title: string;
  match: (tableName: string) => boolean;
};

const DOMAIN_GROUPS: readonly DomainGroup[] = [
  {
    title: 'Core Identity, Organizations, RBAC & Platform',
    match: (t) =>
      [
        'companies',
        'branches',
        'users',
        'auth_sessions',
        'password_reset_tokens',
        'task_reassignment_logs',
        'roles',
        'permissions',
        'role_permissions',
        'user_role_assignments',
        'scoped_grants',
        'document_counters',
        'audit_events',
        'idempotency_records',
        'outbox_jobs',
        'notifications',
        'company_commercial_settings',
        'approval_escalation_logs',
        'notification_deliveries',
        'admin_override_countersigns',
      ].includes(t),
  },
  {
    title: 'CRM & Masters',
    match: (t) =>
      t.startsWith('lead') ||
      t.startsWith('customer') ||
      t.startsWith('opportunit') ||
      t.startsWith('reminder') ||
      t.startsWith('crm_') ||
      t.startsWith('vendor') ||
      t.startsWith('item') ||
      t.startsWith('brand') ||
      t.startsWith('master_') ||
      t === 'units' ||
      t === 'open_leads',
  },
  {
    title: 'Engineering, BOQ, Quotations & Projects',
    match: (t) =>
      t.startsWith('design_') ||
      t.startsWith('survey_') ||
      t.startsWith('boq_') ||
      t.startsWith('quotation') ||
      t.startsWith('payment_plan') ||
      t === 'projects' ||
      t.startsWith('project_member') ||
      t.startsWith('project_baseline') ||
      t.startsWith('project_commercial') ||
      t.startsWith('project_design'),
  },
  {
    title: 'Procurement & Inventory',
    match: (t) =>
      t.startsWith('procurement_') ||
      t.startsWith('purchase_order') ||
      t.startsWith('goods_receipt') ||
      t.startsWith('supplier_return') ||
      t.startsWith('store_') ||
      t.startsWith('warehouse') ||
      t.startsWith('stock_') ||
      t.startsWith('material_issue') ||
      t.startsWith('delivery_challan') ||
      t.startsWith('discrepancy_'),
  },
  {
    title: 'Execution & Quality',
    match: (t) =>
      t.startsWith('project_') ||
      t.startsWith('daily_') ||
      t.startsWith('quality_'),
  },
  {
    title: 'Finance & AMC',
    match: (t) =>
      t.startsWith('invoice') ||
      t.startsWith('credit_note') ||
      t.startsWith('receipt') ||
      t.startsWith('vendor_bill') ||
      t.startsWith('vendor_payment') ||
      t.startsWith('accounting_') ||
      t.startsWith('amc_'),
  },
  {
    title: 'HR & People',
    match: (t) => t.startsWith('hr_'),
  },
];

function classifyGroup(tableName: string): string {
  for (const group of DOMAIN_GROUPS) {
    if (group.match(tableName)) return group.title;
  }
  return 'Other Tables';
}

export function renderErdMarkdown(): string {
  const tableMap = new Map<string, ReturnType<typeof getTableConfig>>();
  for (const exported of Object.values(schema)) {
    if (!is(exported, PgTable)) continue;
    const cfg = getTableConfig(exported);
    if (!tableMap.has(cfg.name)) {
      tableMap.set(cfg.name, cfg);
    }
  }

  const tables = [...tableMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  let totalColumns = 0;
  let totalFks = 0;
  let totalChecks = 0;
  for (const t of tables) {
    totalColumns += t.columns.length;
    totalFks += t.foreignKeys.length;
    totalChecks += t.checks.length;
  }

  const lines: string[] = [
    '# Physical & Logical Database ERD',
    '',
    '> **Auto-generated** from `server/src/infrastructure/database/schema/` by `server/src/scripts/generateDocs.ts`. Do not edit manually; run `npm run docs:generate`.',
    '',
    `- **Total PostgreSQL tables:** ${tables.length}`,
    `- **Total columns:** ${totalColumns}`,
    `- **Total foreign keys:** ${totalFks}`,
    `- **Total check constraints:** ${totalChecks}`,
    '',
  ];

  const grouped = new Map<string, ReturnType<typeof getTableConfig>[]>();
  for (const group of DOMAIN_GROUPS) {
    grouped.set(group.title, []);
  }
  for (const t of tables) {
    const title = classifyGroup(t.name);
    const list = grouped.get(title) ?? [];
    list.push(t);
    grouped.set(title, list);
  }

  for (const [groupTitle, groupTables] of grouped.entries()) {
    if (groupTables.length === 0) continue;
    lines.push(`## ${groupTitle}`, '');

    const fkEdges = new Set<string>();
    for (const table of groupTables) {
      for (const fk of table.foreignKeys) {
        try {
          const ref = fk.reference();
          const parentCfg = getTableConfig(ref.foreignTable);
          const srcName = parentCfg.name.toUpperCase();
          const dstName = table.name.toUpperCase();
          const localCols = ref.columns.map((c) => c.name).join(',');
          if (srcName !== dstName) {
            fkEdges.add(`  ${srcName} ||--o{ ${dstName} : "${localCols}"`);
          } else {
            fkEdges.add(`  ${srcName} o|--o{ ${dstName} : "${localCols}"`);
          }
        } catch {
          // Ignore unresolved lazy self-reference metadata
        }
      }
    }

    if (fkEdges.size > 0) {
      lines.push('```mermaid', 'erDiagram');
      for (const edge of [...fkEdges].sort()) {
        lines.push(edge);
      }
      lines.push('```', '');
    }

    for (const table of groupTables) {
      const fkByCol = new Map<string, string>();
      for (const fk of table.foreignKeys) {
        try {
          const ref = fk.reference();
          const targetTable = getTableConfig(ref.foreignTable).name;
          for (let i = 0; i < ref.columns.length; i++) {
            const colName = ref.columns[i]?.name;
            const targetCol = ref.foreignColumns[i]?.name ?? 'id';
            if (colName) {
              fkByCol.set(colName, `${targetTable}.${targetCol}`);
            }
          }
        } catch {
          // Skip
        }
      }

      lines.push(`### \`${table.name}\``, '');
      lines.push('| Column | SQL Type | Nullable | Key / Reference |');
      lines.push('| --- | --- | --- | --- |');
      for (const col of table.columns) {
        const flags: string[] = [];
        if (col.primary) flags.push('PK');
        const fkTarget = fkByCol.get(col.name);
        if (fkTarget) flags.push(`FK -> \`${fkTarget}\``);
        lines.push(
          `| \`${col.name}\` | \`${escapeMd(col.getSQLType())}\` | ${col.notNull ? 'NOT NULL' : 'NULL'} | ${flags.join(', ') || '—'} |`,
        );
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

async function syncDocFile(targetPath: string, nextContent: string, checkOnly: boolean): Promise<boolean> {
  const normalizedNext = nextContent.replace(/\r\n/g, '\n');
  let current = '';
  try {
    current = (await readFile(targetPath, 'utf8')).replace(/\r\n/g, '\n');
  } catch {
    current = '';
  }

  if (current === normalizedNext) {
    return true;
  }

  if (checkOnly) {
    console.error(`Doc drift detected: ${path.relative(REPO_ROOT, targetPath)} is out of sync with source. Run "npm run docs:generate".`);
    return false;
  }

  await writeFile(targetPath, `${normalizedNext}`, 'utf8');
  console.log(`Updated ${path.relative(REPO_ROOT, targetPath)}`);
  return true;
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const matrixOk = await syncDocFile(
    PERMISSION_MATRIX_PATH,
    renderPermissionMatrixMarkdown(),
    checkOnly,
  );
  const erdOk = await syncDocFile(
    ERD_PATH,
    renderErdMarkdown(),
    checkOnly,
  );

  if (!matrixOk || !erdOk) {
    process.exitCode = 1;
  } else if (checkOnly) {
    console.log('docs:check passed (p0-permission-matrix.md and p0-erd.md are up to date).');
  }
}

void main();
