# Physical & Logical Database ERD

> **Auto-generated** from `server/src/infrastructure/database/schema/` by `server/src/scripts/generateDocs.ts`. Do not edit manually; run `npm run docs:generate`.

- **Total PostgreSQL tables:** 194
- **Total columns:** 3113
- **Total foreign keys:** 845
- **Total check constraints:** 550

## Core Identity, Organizations, RBAC & Platform

```mermaid
erDiagram
  BRANCHES ||--o{ USER_ROLE_ASSIGNMENTS : "branch_id"
  COMPANIES ||--o{ ADMIN_OVERRIDE_COUNTERSIGNS : "company_id"
  COMPANIES ||--o{ APPROVAL_ESCALATION_LOGS : "company_id"
  COMPANIES ||--o{ AUDIT_EVENTS : "company_id"
  COMPANIES ||--o{ BRANCHES : "company_id"
  COMPANIES ||--o{ COMPANY_COMMERCIAL_SETTINGS : "company_id"
  COMPANIES ||--o{ DOCUMENT_COUNTERS : "company_id"
  COMPANIES ||--o{ IDEMPOTENCY_RECORDS : "company_id"
  COMPANIES ||--o{ NOTIFICATIONS : "company_id"
  COMPANIES ||--o{ NOTIFICATION_DELIVERIES : "company_id"
  COMPANIES ||--o{ OUTBOX_JOBS : "company_id"
  COMPANIES ||--o{ ROLES : "company_id"
  COMPANIES ||--o{ SCOPED_GRANTS : "company_id"
  COMPANIES ||--o{ TASK_REASSIGNMENT_LOGS : "company_id"
  COMPANIES ||--o{ USERS : "company_id"
  COMPANIES ||--o{ USER_ROLE_ASSIGNMENTS : "company_id"
  OUTBOX_JOBS ||--o{ NOTIFICATION_DELIVERIES : "outbox_job_id"
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "permission_code"
  PERMISSIONS ||--o{ SCOPED_GRANTS : "permission_code"
  ROLES ||--o{ ROLE_PERMISSIONS : "role_id"
  ROLES ||--o{ USER_ROLE_ASSIGNMENTS : "role_id"
  USERS o|--o{ USERS : "covering_employee_id"
  USERS ||--o{ ADMIN_OVERRIDE_COUNTERSIGNS : "countersigner_user_id"
  USERS ||--o{ ADMIN_OVERRIDE_COUNTERSIGNS : "initiator_user_id"
  USERS ||--o{ APPROVAL_ESCALATION_LOGS : "escalated_to_user_id"
  USERS ||--o{ APPROVAL_ESCALATION_LOGS : "pending_approver_user_id"
  USERS ||--o{ AUDIT_EVENTS : "actor_user_id"
  USERS ||--o{ AUTH_SESSIONS : "user_id"
  USERS ||--o{ COMPANY_COMMERCIAL_SETTINGS : "default_supervisor_user_id"
  USERS ||--o{ IDEMPOTENCY_RECORDS : "actor_user_id"
  USERS ||--o{ NOTIFICATIONS : "recipient_user_id"
  USERS ||--o{ PASSWORD_RESET_TOKENS : "user_id"
  USERS ||--o{ SCOPED_GRANTS : "user_id"
  USERS ||--o{ TASK_REASSIGNMENT_LOGS : "from_user_id"
  USERS ||--o{ TASK_REASSIGNMENT_LOGS : "reassigned_by_user_id"
  USERS ||--o{ TASK_REASSIGNMENT_LOGS : "to_user_id"
  USERS ||--o{ USER_ROLE_ASSIGNMENTS : "user_id"
```

### `admin_override_countersigns`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `entity_type` | `varchar(80)` | NOT NULL | — |
| `entity_id` | `uuid` | NOT NULL | — |
| `revision_id` | `uuid` | NULL | — |
| `action` | `varchar(120)` | NOT NULL | — |
| `amount` | `numeric(18, 2)` | NULL | — |
| `currency` | `varchar(10)` | NULL | — |
| `initiator_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `status` | `varchar(20)` | NOT NULL | — |
| `countersigner_user_id` | `uuid` | NULL | FK -> `users.id` |
| `initiator_reason` | `text` | NOT NULL | — |
| `decision_reason` | `text` | NULL | — |
| `payload_hash` | `varchar(64)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `decided_at` | `timestamp with time zone` | NULL | — |
| `expires_at` | `timestamp with time zone` | NOT NULL | — |

### `approval_escalation_logs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `entity_type` | `varchar(60)` | NOT NULL | — |
| `entity_id` | `uuid` | NOT NULL | — |
| `cycle_key` | `varchar(120)` | NOT NULL | — |
| `pending_approver_user_id` | `uuid` | NULL | FK -> `users.id` |
| `reminder_sent_at` | `timestamp with time zone` | NULL | — |
| `escalated_at` | `timestamp with time zone` | NULL | — |
| `escalated_to_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `audit_events`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `actor_user_id` | `uuid` | NULL | FK -> `users.id` |
| `action` | `varchar(100)` | NOT NULL | — |
| `target_type` | `varchar(80)` | NOT NULL | — |
| `target_id` | `uuid` | NULL | — |
| `request_id` | `varchar(100)` | NOT NULL | — |
| `metadata` | `jsonb` | NOT NULL | — |
| `occurred_at` | `timestamp with time zone` | NOT NULL | — |

### `auth_sessions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `family_id` | `uuid` | NOT NULL | — |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `token_hash` | `varchar(64)` | NOT NULL | — |
| `access_version` | `integer` | NOT NULL | — |
| `user_agent` | `varchar(500)` | NULL | — |
| `ip_address` | `varchar(64)` | NULL | — |
| `expires_at` | `timestamp with time zone` | NOT NULL | — |
| `last_seen_at` | `timestamp with time zone` | NOT NULL | — |
| `revoked_at` | `timestamp with time zone` | NULL | — |
| `revoke_reason` | `varchar(200)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `branches`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(32)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `companies`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `name` | `varchar(160)` | NOT NULL | — |
| `timezone` | `varchar(64)` | NOT NULL | — |
| `currency_code` | `varchar(3)` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `company_commercial_settings`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `legal_name` | `varchar(200)` | NULL | — |
| `trade_name` | `varchar(160)` | NULL | — |
| `tagline` | `varchar(240)` | NULL | — |
| `address_line` | `varchar(500)` | NULL | — |
| `gstin` | `varchar(15)` | NULL | — |
| `pan` | `varchar(10)` | NULL | — |
| `contact_phone` | `varchar(40)` | NULL | — |
| `contact_email` | `varchar(254)` | NULL | — |
| `bank_account_details_json` | `jsonb` | NOT NULL | — |
| `full_letterhead_storage_name` | `varchar(255)` | NULL | — |
| `full_footer_storage_name` | `varchar(255)` | NULL | — |
| `brochure_storage_name` | `varchar(255)` | NULL | — |
| `logo_storage_name` | `varchar(255)` | NULL | — |
| `signature_storage_name` | `varchar(255)` | NULL | — |
| `stamp_storage_name` | `varchar(255)` | NULL | — |
| `quotation_settings_jsonb` | `jsonb` | NOT NULL | — |
| `default_markup_basis` | `varchar(30)` | NOT NULL | — |
| `is_production_commercial_enabled` | `boolean` | NOT NULL | — |
| `document_number_prefix` | `varchar(12)` | NOT NULL | — |
| `default_supervisor_user_id` | `uuid` | NULL | FK -> `users.id` |
| `admin_override_dual_approval_threshold` | `numeric(18, 2)` | NULL | — |
| `project_start_backdate_limit_days` | `integer` | NOT NULL | — |
| `expense_receipt_threshold` | `numeric(18, 2)` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `document_counters`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `document_type` | `varchar(50)` | NOT NULL | — |
| `period_key` | `varchar(20)` | NOT NULL | — |
| `next_value` | `integer` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `idempotency_records`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `actor_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `action` | `varchar(100)` | NOT NULL | — |
| `idempotency_key` | `varchar(100)` | NOT NULL | — |
| `payload_hash` | `varchar(64)` | NOT NULL | — |
| `response_status` | `integer` | NULL | — |
| `response_body` | `jsonb` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `expires_at` | `timestamp with time zone` | NOT NULL | — |

### `notification_deliveries`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `outbox_job_id` | `uuid` | NULL | FK -> `outbox_jobs.id` |
| `channel` | `varchar(30)` | NOT NULL | — |
| `provider` | `varchar(40)` | NULL | — |
| `recipient_name` | `varchar(160)` | NULL | — |
| `recipient_contact` | `varchar(320)` | NOT NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `provider_message_id` | `varchar(200)` | NULL | — |
| `sent_at` | `timestamp with time zone` | NULL | — |
| `delivered_at` | `timestamp with time zone` | NULL | — |
| `error_message` | `varchar(1000)` | NULL | — |
| `provider_webhook_payload_json` | `jsonb` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `notifications`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `recipient_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `type` | `varchar(80)` | NOT NULL | — |
| `severity` | `notification_severity` | NOT NULL | — |
| `title` | `varchar(160)` | NOT NULL | — |
| `message` | `varchar(500)` | NOT NULL | — |
| `link` | `varchar(500)` | NULL | — |
| `target_type` | `varchar(80)` | NULL | — |
| `target_id` | `uuid` | NULL | — |
| `dedup_key` | `varchar(180)` | NOT NULL | — |
| `read_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `outbox_jobs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `type` | `varchar(100)` | NOT NULL | — |
| `payload_version` | `integer` | NOT NULL | — |
| `payload` | `jsonb` | NOT NULL | — |
| `dedup_key` | `varchar(200)` | NOT NULL | — |
| `status` | `outbox_job_status` | NOT NULL | — |
| `due_at` | `timestamp with time zone` | NOT NULL | — |
| `attempts` | `integer` | NOT NULL | — |
| `max_attempts` | `integer` | NOT NULL | — |
| `lease_owner` | `varchar(100)` | NULL | — |
| `lease_expires_at` | `timestamp with time zone` | NULL | — |
| `last_error` | `text` | NULL | — |
| `completed_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `password_reset_tokens`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `token_hash` | `varchar(64)` | NOT NULL | — |
| `expires_at` | `timestamp with time zone` | NOT NULL | — |
| `used_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `permissions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `code` | `varchar(100)` | NOT NULL | PK |
| `description` | `text` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `role_permissions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `role_id` | `uuid` | NOT NULL | FK -> `roles.id` |
| `permission_code` | `varchar(100)` | NOT NULL | FK -> `permissions.code` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `roles`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(64)` | NOT NULL | — |
| `name` | `varchar(100)` | NOT NULL | — |
| `description` | `text` | NULL | — |
| `is_system` | `boolean` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `scoped_grants`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `permission_code` | `varchar(100)` | NOT NULL | FK -> `permissions.code` |
| `scope_kind` | `scope_kind` | NOT NULL | — |
| `scope_id` | `uuid` | NULL | — |
| `reason` | `varchar(500)` | NOT NULL | — |
| `valid_from` | `timestamp with time zone` | NOT NULL | — |
| `valid_until` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `task_reassignment_logs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `from_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `to_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `entity_type` | `varchar(40)` | NOT NULL | — |
| `entity_id` | `uuid` | NOT NULL | — |
| `reason` | `varchar(500)` | NOT NULL | — |
| `reassigned_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `user_role_assignments`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `role_id` | `uuid` | NOT NULL | FK -> `roles.id` |
| `branch_id` | `uuid` | NULL | FK -> `branches.id` |
| `valid_from` | `timestamp with time zone` | NOT NULL | — |
| `valid_until` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `users`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `employee_code` | `varchar(40)` | NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `email` | `varchar(254)` | NOT NULL | — |
| `email_normalized` | `varchar(254)` | NOT NULL | — |
| `password_hash` | `varchar(255)` | NOT NULL | — |
| `status` | `user_status` | NOT NULL | — |
| `must_change_password` | `boolean` | NOT NULL | — |
| `access_version` | `integer` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `password_changed_at` | `timestamp with time zone` | NOT NULL | — |
| `disabled_at` | `timestamp with time zone` | NULL | — |
| `disabled_reason` | `varchar(500)` | NULL | — |
| `last_login_at` | `timestamp with time zone` | NULL | — |
| `is_on_leave` | `boolean` | NOT NULL | — |
| `leave_start_date` | `date` | NULL | — |
| `leave_end_date` | `date` | NULL | — |
| `covering_employee_id` | `uuid` | NULL | FK -> `users.id` |
| `leave_reason` | `varchar(500)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

## CRM & Masters

```mermaid
erDiagram
  BRANDS ||--o{ ITEMS : "costing_brand_id"
  BRANDS ||--o{ ITEM_BRANDS : "brand_id"
  BRANDS ||--o{ ITEM_BRAND_OFFERINGS : "brand_id"
  BRANDS ||--o{ VENDOR_BRANDS : "brand_id"
  COMPANIES ||--o{ BRANDS : "company_id"
  COMPANIES ||--o{ CRM_ACTIVITIES : "company_id"
  COMPANIES ||--o{ CRM_IMPORT_BATCHES : "company_id"
  COMPANIES ||--o{ CRM_IMPORT_ROWS : "company_id"
  COMPANIES ||--o{ CUSTOMERS : "company_id"
  COMPANIES ||--o{ CUSTOMER_ADDRESSES : "company_id"
  COMPANIES ||--o{ CUSTOMER_CONTACTS : "company_id"
  COMPANIES ||--o{ CUSTOMER_MEMBERS : "company_id"
  COMPANIES ||--o{ ITEMS : "company_id"
  COMPANIES ||--o{ ITEM_BRANDS : "company_id"
  COMPANIES ||--o{ ITEM_BRAND_OFFERINGS : "company_id"
  COMPANIES ||--o{ ITEM_CATEGORIES : "company_id"
  COMPANIES ||--o{ ITEM_DEFAULT_ACCESSORIES : "company_id"
  COMPANIES ||--o{ ITEM_FAMILIES : "company_id"
  COMPANIES ||--o{ ITEM_FAMILY_SPECIFICATIONS : "company_id"
  COMPANIES ||--o{ ITEM_RATE_VERSIONS : "company_id"
  COMPANIES ||--o{ LEADS : "company_id"
  COMPANIES ||--o{ LEAD_ATTACHMENTS : "company_id"
  COMPANIES ||--o{ LEAD_MEMBERS : "company_id"
  COMPANIES ||--o{ LEAD_PURPOSES : "company_id"
  COMPANIES ||--o{ LEAD_SERVICE_CATEGORIES : "company_id"
  COMPANIES ||--o{ MASTER_IMPORT_BATCHES : "company_id"
  COMPANIES ||--o{ MASTER_IMPORT_ROWS : "company_id"
  COMPANIES ||--o{ OPPORTUNITIES : "company_id"
  COMPANIES ||--o{ OPPORTUNITY_ATTACHMENTS : "company_id"
  COMPANIES ||--o{ OPPORTUNITY_MEMBERS : "company_id"
  COMPANIES ||--o{ REMINDER_OCCURRENCES : "company_id"
  COMPANIES ||--o{ REMINDER_RULES : "company_id"
  COMPANIES ||--o{ UNITS : "company_id"
  COMPANIES ||--o{ VENDORS : "company_id"
  COMPANIES ||--o{ VENDOR_ADDRESSES : "company_id"
  COMPANIES ||--o{ VENDOR_BANK_ACCOUNTS : "company_id"
  COMPANIES ||--o{ VENDOR_BILLS : "company_id"
  COMPANIES ||--o{ VENDOR_BILL_LINES : "company_id"
  COMPANIES ||--o{ VENDOR_BRANDS : "company_id"
  COMPANIES ||--o{ VENDOR_CONTACTS : "company_id"
  COMPANIES ||--o{ VENDOR_DOCUMENTS : "company_id"
  COMPANIES ||--o{ VENDOR_ITEM_CATEGORIES : "company_id"
  COMPANIES ||--o{ VENDOR_OFFERS : "company_id"
  COMPANIES ||--o{ VENDOR_OFFER_LINES : "company_id"
  COMPANIES ||--o{ VENDOR_ONBOARDING_INVITATIONS : "company_id"
  COMPANIES ||--o{ VENDOR_PAYMENTS : "company_id"
  COMPANIES ||--o{ VENDOR_PRICE_INQUIRIES : "company_id"
  COMPANIES ||--o{ VENDOR_PRICE_INQUIRY_INVITATIONS : "company_id"
  COMPANIES ||--o{ VENDOR_PRICE_INQUIRY_RESPONSES : "company_id"
  COMPANIES ||--o{ VENDOR_PRICE_LISTS : "company_id"
  CRM_IMPORT_BATCHES ||--o{ CRM_IMPORT_ROWS : "batch_id"
  CUSTOMERS o|--o{ CUSTOMERS : "merged_into_customer_id"
  CUSTOMERS ||--o{ CUSTOMER_ADDRESSES : "customer_id"
  CUSTOMERS ||--o{ CUSTOMER_CONTACTS : "customer_id"
  CUSTOMERS ||--o{ CUSTOMER_MEMBERS : "customer_id"
  CUSTOMERS ||--o{ LEADS : "customer_id"
  CUSTOMERS ||--o{ OPPORTUNITIES : "customer_id"
  CUSTOMER_CONTACTS ||--o{ LEADS : "primary_contact_id"
  CUSTOMER_CONTACTS ||--o{ OPPORTUNITIES : "primary_contact_id"
  GOODS_RECEIPT_LINES ||--o{ VENDOR_BILL_LINES : "goods_receipt_line_id"
  ITEMS ||--o{ ITEM_BRANDS : "item_id"
  ITEMS ||--o{ ITEM_BRAND_OFFERINGS : "item_id"
  ITEMS ||--o{ ITEM_DEFAULT_ACCESSORIES : "child_item_id"
  ITEMS ||--o{ ITEM_DEFAULT_ACCESSORIES : "parent_item_id"
  ITEMS ||--o{ ITEM_RATE_VERSIONS : "item_id"
  ITEMS ||--o{ VENDOR_BILL_LINES : "item_id"
  ITEMS ||--o{ VENDOR_PRICE_LISTS : "item_id"
  ITEM_BRAND_OFFERINGS ||--o{ ITEM_RATE_VERSIONS : "offering_id"
  ITEM_CATEGORIES ||--o{ ITEMS : "category_id"
  ITEM_CATEGORIES ||--o{ ITEM_FAMILIES : "category_id"
  ITEM_CATEGORIES ||--o{ VENDOR_ITEM_CATEGORIES : "category_id"
  ITEM_FAMILIES ||--o{ ITEMS : "family_id"
  ITEM_FAMILIES ||--o{ ITEM_FAMILY_SPECIFICATIONS : "family_id"
  LEADS ||--o{ CRM_ACTIVITIES : "lead_id"
  LEADS ||--o{ LEAD_ATTACHMENTS : "lead_id"
  LEADS ||--o{ LEAD_MEMBERS : "lead_id"
  LEADS ||--o{ LEAD_SERVICE_CATEGORIES : "lead_id"
  LEADS ||--o{ OPPORTUNITIES : "lead_id"
  LEADS ||--o{ REMINDER_OCCURRENCES : "lead_id"
  LEADS ||--o{ REMINDER_RULES : "lead_id"
  LEAD_PURPOSES ||--o{ LEADS : "purpose_id"
  MARKET_SECTORS ||--o{ LEADS : "sector_id"
  MASTER_IMPORT_BATCHES ||--o{ MASTER_IMPORT_ROWS : "batch_id"
  OPPORTUNITIES ||--o{ OPPORTUNITY_ATTACHMENTS : "opportunity_id"
  OPPORTUNITIES ||--o{ OPPORTUNITY_MEMBERS : "opportunity_id"
  PROCUREMENT_RFQS ||--o{ VENDOR_OFFERS : "rfq_id"
  PROCUREMENT_RFQ_LINES ||--o{ VENDOR_OFFER_LINES : "rfq_line_id"
  PROJECTS ||--o{ VENDOR_BILLS : "project_id"
  PURCHASE_ORDERS ||--o{ VENDOR_BILLS : "purchase_order_id"
  PURCHASE_ORDER_LINES ||--o{ VENDOR_BILL_LINES : "purchase_order_line_id"
  REMINDER_RULES ||--o{ REMINDER_OCCURRENCES : "rule_id"
  SERVICE_CATEGORIES ||--o{ LEADS : "service_category_id"
  SERVICE_CATEGORIES ||--o{ LEAD_SERVICE_CATEGORIES : "service_category_id"
  SITES ||--o{ LEADS : "site_id"
  SITES ||--o{ OPPORTUNITIES : "site_id"
  UNITS ||--o{ ITEMS : "unit_id"
  UNITS ||--o{ ITEM_FAMILIES : "default_unit_id"
  USERS ||--o{ BRANDS : "created_by_user_id"
  USERS ||--o{ CRM_ACTIVITIES : "created_by_user_id"
  USERS ||--o{ CRM_IMPORT_BATCHES : "created_by_user_id"
  USERS ||--o{ CUSTOMERS : "created_by_user_id"
  USERS ||--o{ CUSTOMER_ADDRESSES : "created_by_user_id"
  USERS ||--o{ CUSTOMER_CONTACTS : "created_by_user_id"
  USERS ||--o{ CUSTOMER_MEMBERS : "user_id"
  USERS ||--o{ ITEMS : "created_by_user_id"
  USERS ||--o{ ITEM_BRANDS : "created_by_user_id"
  USERS ||--o{ ITEM_BRAND_OFFERINGS : "created_by_user_id"
  USERS ||--o{ ITEM_CATEGORIES : "created_by_user_id"
  USERS ||--o{ ITEM_FAMILIES : "created_by_user_id"
  USERS ||--o{ ITEM_RATE_VERSIONS : "created_by_user_id"
  USERS ||--o{ LEADS : "created_by_user_id"
  USERS ||--o{ LEADS : "owner_user_id"
  USERS ||--o{ LEADS : "updated_by_user_id"
  USERS ||--o{ LEAD_ATTACHMENTS : "created_by_user_id"
  USERS ||--o{ LEAD_MEMBERS : "user_id"
  USERS ||--o{ LEAD_PURPOSES : "created_by_user_id"
  USERS ||--o{ MASTER_IMPORT_BATCHES : "created_by_user_id"
  USERS ||--o{ OPPORTUNITIES : "created_by_user_id"
  USERS ||--o{ OPPORTUNITY_ATTACHMENTS : "uploaded_by_user_id"
  USERS ||--o{ OPPORTUNITY_MEMBERS : "user_id"
  USERS ||--o{ REMINDER_OCCURRENCES : "assignee_user_id"
  USERS ||--o{ REMINDER_OCCURRENCES : "completed_by_user_id"
  USERS ||--o{ REMINDER_RULES : "assignee_user_id"
  USERS ||--o{ REMINDER_RULES : "created_by_user_id"
  USERS ||--o{ UNITS : "created_by_user_id"
  USERS ||--o{ VENDORS : "approved_by_user_id"
  USERS ||--o{ VENDORS : "assigned_buyer_user_id"
  USERS ||--o{ VENDORS : "created_by_user_id"
  USERS ||--o{ VENDOR_BANK_ACCOUNTS : "verified_by_user_id"
  USERS ||--o{ VENDOR_BILLS : "approved_by_user_id"
  USERS ||--o{ VENDOR_BILLS : "created_by_user_id"
  USERS ||--o{ VENDOR_CONTACTS : "created_by_user_id"
  USERS ||--o{ VENDOR_OFFERS : "recorded_by_user_id"
  USERS ||--o{ VENDOR_ONBOARDING_INVITATIONS : "invited_by_user_id"
  USERS ||--o{ VENDOR_PAYMENTS : "recorded_by_user_id"
  USERS ||--o{ VENDOR_PAYMENTS : "verified_by_user_id"
  USERS ||--o{ VENDOR_PRICE_INQUIRIES : "created_by_user_id"
  VENDORS ||--o{ VENDOR_ADDRESSES : "vendor_id"
  VENDORS ||--o{ VENDOR_BANK_ACCOUNTS : "vendor_id"
  VENDORS ||--o{ VENDOR_BILLS : "vendor_id"
  VENDORS ||--o{ VENDOR_BRANDS : "vendor_id"
  VENDORS ||--o{ VENDOR_CONTACTS : "vendor_id"
  VENDORS ||--o{ VENDOR_DOCUMENTS : "vendor_id"
  VENDORS ||--o{ VENDOR_ITEM_CATEGORIES : "vendor_id"
  VENDORS ||--o{ VENDOR_OFFERS : "vendor_id"
  VENDORS ||--o{ VENDOR_ONBOARDING_INVITATIONS : "vendor_id"
  VENDORS ||--o{ VENDOR_PAYMENTS : "vendor_id"
  VENDORS ||--o{ VENDOR_PRICE_INQUIRY_INVITATIONS : "vendor_id"
  VENDORS ||--o{ VENDOR_PRICE_INQUIRY_RESPONSES : "vendor_id"
  VENDORS ||--o{ VENDOR_PRICE_LISTS : "vendor_id"
  VENDOR_BILLS ||--o{ VENDOR_BILL_LINES : "vendor_bill_id"
  VENDOR_BILLS ||--o{ VENDOR_PAYMENTS : "vendor_bill_id"
  VENDOR_OFFERS ||--o{ VENDOR_OFFER_LINES : "vendor_offer_id"
  VENDOR_PRICE_INQUIRIES ||--o{ VENDOR_PRICE_INQUIRY_INVITATIONS : "inquiry_id"
  VENDOR_PRICE_INQUIRIES ||--o{ VENDOR_PRICE_INQUIRY_RESPONSES : "inquiry_id"
  VENDOR_PRICE_INQUIRY_INVITATIONS ||--o{ VENDOR_PRICE_INQUIRY_RESPONSES : "invitation_id"
  VENDOR_PRICE_INQUIRY_RESPONSES ||--o{ VENDOR_OFFERS : "source_price_inquiry_response_id"
```

### `brands`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(40)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `name_normalized` | `varchar(120)` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `crm_activities`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `type` | `crm_activity_type` | NOT NULL | — |
| `summary` | `varchar(2000)` | NOT NULL | — |
| `occurred_at` | `timestamp with time zone` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `crm_import_batches`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `type` | `crm_import_type` | NOT NULL | — |
| `status` | `crm_import_batch_status` | NOT NULL | — |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(100)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `total_rows` | `integer` | NOT NULL | — |
| `valid_rows` | `integer` | NOT NULL | — |
| `invalid_rows` | `integer` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `committed_at` | `timestamp with time zone` | NULL | — |

### `crm_import_rows`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `batch_id` | `uuid` | NOT NULL | FK -> `crm_import_batches.id` |
| `row_number` | `integer` | NOT NULL | — |
| `payload` | `jsonb` | NOT NULL | — |
| `issues` | `jsonb` | NOT NULL | — |
| `warnings` | `jsonb` | NOT NULL | — |
| `status` | `crm_import_row_status` | NOT NULL | — |
| `created_record_id` | `uuid` | NULL | — |
| `result_message` | `varchar(500)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `customer_addresses`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `label` | `varchar(80)` | NOT NULL | — |
| `address_line_1` | `varchar(200)` | NOT NULL | — |
| `address_line_2` | `varchar(200)` | NULL | — |
| `city` | `varchar(100)` | NOT NULL | — |
| `state` | `varchar(100)` | NULL | — |
| `postal_code` | `varchar(20)` | NULL | — |
| `country` | `varchar(100)` | NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `customer_contacts`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `name` | `varchar(120)` | NOT NULL | — |
| `job_title` | `varchar(100)` | NULL | — |
| `phone` | `varchar(30)` | NULL | — |
| `phone_normalized` | `varchar(20)` | NULL | — |
| `email` | `varchar(254)` | NULL | — |
| `email_normalized` | `varchar(254)` | NULL | — |
| `is_primary` | `boolean` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `customer_members`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `role` | `varchar(30)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `customers`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(50)` | NULL | — |
| `display_name` | `varchar(160)` | NOT NULL | — |
| `display_name_normalized` | `varchar(160)` | NOT NULL | — |
| `legal_name` | `varchar(200)` | NULL | — |
| `customer_type` | `varchar(30)` | NOT NULL | — |
| `tax_identifier` | `varchar(40)` | NULL | — |
| `gstin` | `varchar(15)` | NULL | — |
| `pan` | `varchar(10)` | NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `merged_into_customer_id` | `uuid` | NULL | FK -> `customers.id` |
| `merged_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `item_brand_offerings`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_id` | `uuid` | NULL | FK -> `brands.id` |
| `manufacturer_model` | `varchar(120)` | NOT NULL | — |
| `manufacturer_sku` | `varchar(100)` | NULL | — |
| `is_preferred` | `boolean` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `item_brands`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_id` | `uuid` | NOT NULL | FK -> `brands.id` |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `item_categories`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(40)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `name_normalized` | `varchar(120)` | NOT NULL | — |
| `display_order` | `integer` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `item_default_accessories`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `parent_item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `child_item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `default_qty_per_unit` | `numeric(18, 4)` | NOT NULL | — |
| `notes` | `text` | NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `item_families`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `category_id` | `uuid` | NOT NULL | FK -> `item_categories.id` |
| `code` | `varchar(50)` | NOT NULL | — |
| `name` | `varchar(160)` | NOT NULL | — |
| `name_normalized` | `varchar(160)` | NOT NULL | — |
| `scope_description` | `varchar(4000)` | NOT NULL | — |
| `default_unit_id` | `uuid` | NULL | FK -> `units.id` |
| `group_variants_in_pdf` | `boolean` | NOT NULL | — |
| `group_variants_in_documents` | `boolean` | NOT NULL | — |
| `shared_boq_description` | `text` | NULL | — |
| `allow_inline_variant_config` | `boolean` | NOT NULL | — |
| `variant_code_prefix` | `text` | NULL | — |
| `variant_name_template` | `text` | NULL | — |
| `variant_label_template` | `text` | NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `item_family_specifications`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `family_id` | `uuid` | NOT NULL | FK -> `item_families.id` |
| `key` | `varchar(60)` | NOT NULL | — |
| `label` | `varchar(100)` | NOT NULL | — |
| `value_type` | `varchar(20)` | NOT NULL | — |
| `unit_label` | `varchar(30)` | NULL | — |
| `unit_options_jsonb` | `jsonb` | NULL | — |
| `is_required` | `boolean` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `item_rate_versions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `offering_id` | `uuid` | NOT NULL | FK -> `item_brand_offerings.id` |
| `currency` | `varchar(3)` | NOT NULL | — |
| `effective_from` | `date` | NOT NULL | — |
| `supply_rate` | `numeric(18, 4)` | NOT NULL | — |
| `labour_rate` | `numeric(18, 4)` | NOT NULL | — |
| `miscellaneous_rate` | `numeric(18, 4)` | NOT NULL | — |
| `miscellaneous_note` | `varchar(1000)` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `items`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(50)` | NOT NULL | — |
| `name` | `varchar(160)` | NOT NULL | — |
| `name_normalized` | `varchar(160)` | NOT NULL | — |
| `specification` | `varchar(2000)` | NULL | — |
| `variant_label` | `text` | NULL | — |
| `family_id` | `uuid` | NULL | FK -> `item_families.id` |
| `costing_brand_id` | `uuid` | NULL | FK -> `brands.id` |
| `model` | `varchar(120)` | NULL | — |
| `specification_values` | `jsonb` | NOT NULL | — |
| `variant_spec_key` | `text` | NULL | — |
| `created_via` | `text` | NOT NULL | — |
| `catalog_scope` | `varchar(20)` | NOT NULL | — |
| `category_id` | `uuid` | NOT NULL | FK -> `item_categories.id` |
| `unit_id` | `uuid` | NOT NULL | FK -> `units.id` |
| `item_type` | `varchar(20)` | NOT NULL | — |
| `default_boq_visibility` | `varchar(30)` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `lead_attachments`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(100)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `lead_members`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `role` | `varchar(30)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `lead_purposes`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(40)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `name_normalized` | `varchar(120)` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `lead_service_categories`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `service_category_id` | `uuid` | NOT NULL | FK -> `service_categories.id` |
| `sort_order` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `leads`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `lead_number` | `varchar(40)` | NOT NULL | — |
| `inquiry_name` | `varchar(160)` | NOT NULL | — |
| `company_name` | `varchar(200)` | NULL | — |
| `contact_name` | `varchar(120)` | NOT NULL | — |
| `phone` | `varchar(30)` | NULL | — |
| `phone_normalized` | `varchar(20)` | NULL | — |
| `email` | `varchar(254)` | NULL | — |
| `email_normalized` | `varchar(254)` | NULL | — |
| `address` | `varchar(500)` | NULL | — |
| `source` | `varchar(100)` | NOT NULL | — |
| `service_category_id` | `uuid` | NOT NULL | FK -> `service_categories.id` |
| `purpose_id` | `uuid` | NOT NULL | FK -> `lead_purposes.id` |
| `sector_id` | `uuid` | NOT NULL | FK -> `market_sectors.id` |
| `owner_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `customer_id` | `uuid` | NULL | FK -> `customers.id` |
| `primary_contact_id` | `uuid` | NULL | FK -> `customer_contacts.id` |
| `site_id` | `uuid` | NULL | FK -> `sites.id` |
| `stage` | `lead_stage` | NOT NULL | — |
| `previous_stage` | `lead_stage` | NULL | — |
| `lost_reason` | `varchar(500)` | NULL | — |
| `qualification_notes` | `varchar(1000)` | NULL | — |
| `estimated_towers` | `integer` | NULL | — |
| `estimated_floors` | `integer` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `master_import_batches`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `type` | `master_import_type` | NOT NULL | — |
| `status` | `master_import_batch_status` | NOT NULL | — |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(100)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `total_rows` | `integer` | NOT NULL | — |
| `valid_rows` | `integer` | NOT NULL | — |
| `invalid_rows` | `integer` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `committed_at` | `timestamp with time zone` | NULL | — |

### `master_import_rows`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `batch_id` | `uuid` | NOT NULL | FK -> `master_import_batches.id` |
| `row_number` | `integer` | NOT NULL | — |
| `payload` | `jsonb` | NOT NULL | — |
| `issues` | `jsonb` | NOT NULL | — |
| `warnings` | `jsonb` | NOT NULL | — |
| `status` | `master_import_row_status` | NOT NULL | — |
| `created_record_id` | `uuid` | NULL | — |
| `result_message` | `varchar(500)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `opportunities`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `primary_contact_id` | `uuid` | NOT NULL | FK -> `customer_contacts.id` |
| `site_id` | `uuid` | NULL | FK -> `sites.id` |
| `title` | `varchar(200)` | NOT NULL | — |
| `commercial_state` | `opportunity_commercial_state` | NOT NULL | — |
| `previous_commercial_state` | `opportunity_commercial_state` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `opportunity_attachments`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `opportunity_id` | `uuid` | NOT NULL | FK -> `opportunities.id` |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(100)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `uploaded_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `opportunity_members`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `opportunity_id` | `uuid` | NOT NULL | FK -> `opportunities.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `role` | `varchar(30)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `reminder_occurrences`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `rule_id` | `uuid` | NOT NULL | FK -> `reminder_rules.id` |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `assignee_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `due_at` | `timestamp with time zone` | NOT NULL | — |
| `status` | `reminder_occurrence_status` | NOT NULL | — |
| `completed_at` | `timestamp with time zone` | NULL | — |
| `completed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `reminder_rules`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `assignee_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `title` | `varchar(200)` | NOT NULL | — |
| `timezone` | `varchar(80)` | NOT NULL | — |
| `recurrence` | `reminder_recurrence` | NOT NULL | — |
| `status` | `reminder_rule_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `units`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(30)` | NOT NULL | — |
| `name` | `varchar(80)` | NOT NULL | — |
| `name_normalized` | `varchar(80)` | NOT NULL | — |
| `symbol` | `varchar(20)` | NOT NULL | — |
| `allow_fractional` | `boolean` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_addresses`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `address_type` | `varchar(50)` | NOT NULL | — |
| `address_line_1` | `varchar(200)` | NOT NULL | — |
| `address_line_2` | `varchar(200)` | NULL | — |
| `city` | `varchar(100)` | NOT NULL | — |
| `state` | `varchar(100)` | NOT NULL | — |
| `postal_code` | `varchar(20)` | NOT NULL | — |
| `country` | `varchar(100)` | NOT NULL | — |
| `is_default` | `boolean` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_bank_accounts`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `account_holder_name` | `varchar(160)` | NOT NULL | — |
| `account_number` | `varchar(50)` | NOT NULL | — |
| `ifsc_code` | `varchar(11)` | NOT NULL | — |
| `bank_name` | `varchar(160)` | NOT NULL | — |
| `branch` | `varchar(160)` | NULL | — |
| `upi_id` | `varchar(100)` | NULL | — |
| `is_default` | `boolean` | NOT NULL | — |
| `verification_status` | `varchar(30)` | NOT NULL | — |
| `verified_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `verified_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_bill_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_bill_id` | `uuid` | NOT NULL | FK -> `vendor_bills.id` |
| `purchase_order_line_id` | `uuid` | NOT NULL | FK -> `purchase_order_lines.id` |
| `goods_receipt_line_id` | `uuid` | NULL | FK -> `goods_receipt_lines.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `description_snapshot` | `varchar(500)` | NOT NULL | — |
| `billed_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `billed_unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `po_unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `accepted_grn_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `tax_percent` | `numeric(5, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `line_total` | `numeric(18, 2)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_bills`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `bill_entry_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `purchase_order_id` | `uuid` | NOT NULL | FK -> `purchase_orders.id` |
| `vendor_invoice_number` | `varchar(100)` | NOT NULL | — |
| `bill_date` | `date` | NOT NULL | — |
| `due_date` | `date` | NOT NULL | — |
| `status` | `vendor_bill_status` | NOT NULL | — |
| `subtotal` | `numeric(18, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `deduction_amount` | `numeric(18, 2)` | NOT NULL | — |
| `grand_total` | `numeric(18, 2)` | NOT NULL | — |
| `amount_paid` | `numeric(18, 2)` | NOT NULL | — |
| `balance_due` | `numeric(18, 2)` | NOT NULL | — |
| `match_status` | `vendor_bill_match_status` | NOT NULL | — |
| `variance_notes` | `text` | NULL | — |
| `attachment_storage_name` | `varchar(255)` | NULL | — |
| `attachment_checksum_sha256` | `varchar(64)` | NULL | — |
| `attachment_mime_type` | `varchar(100)` | NULL | — |
| `attachment_original_name` | `varchar(255)` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_brands`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `brand_id` | `uuid` | NOT NULL | FK -> `brands.id` |
| `is_authorized_dealer` | `boolean` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_contacts`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `name` | `varchar(120)` | NOT NULL | — |
| `job_title` | `varchar(100)` | NULL | — |
| `phone` | `varchar(30)` | NULL | — |
| `phone_normalized` | `varchar(20)` | NULL | — |
| `alternate_phone` | `varchar(30)` | NULL | — |
| `email` | `varchar(254)` | NULL | — |
| `email_normalized` | `varchar(254)` | NULL | — |
| `is_primary` | `boolean` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_documents`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `document_type` | `varchar(50)` | NOT NULL | — |
| `original_file_name` | `varchar(255)` | NOT NULL | — |
| `file_size` | `integer` | NOT NULL | — |
| `mime_type` | `varchar(100)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `uploaded_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_item_categories`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `category_id` | `uuid` | NOT NULL | FK -> `item_categories.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_offer_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_offer_id` | `uuid` | NOT NULL | FK -> `vendor_offers.id` |
| `rfq_line_id` | `uuid` | NOT NULL | FK -> `procurement_rfq_lines.id` |
| `line_number` | `integer` | NOT NULL | — |
| `unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `line_total` | `numeric(18, 2)` | NOT NULL | — |
| `brand_offered` | `varchar(160)` | NOT NULL | — |
| `specification_offered` | `varchar(2000)` | NOT NULL | — |
| `equivalence` | `offer_equivalence` | NOT NULL | — |
| `deviation_notes` | `varchar(1000)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_offers`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `rfq_id` | `uuid` | NOT NULL | FK -> `procurement_rfqs.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `vendor_reference` | `varchar(160)` | NOT NULL | — |
| `currency` | `varchar(3)` | NOT NULL | — |
| `tax_basis` | `varchar(500)` | NOT NULL | — |
| `freight_amount` | `numeric(18, 2)` | NOT NULL | — |
| `lead_time_days` | `integer` | NULL | — |
| `payment_terms` | `varchar(1000)` | NOT NULL | — |
| `warranty` | `varchar(500)` | NOT NULL | — |
| `valid_until` | `date` | NULL | — |
| `subtotal` | `numeric(18, 2)` | NOT NULL | — |
| `total` | `numeric(18, 2)` | NOT NULL | — |
| `status` | `vendor_offer_status` | NOT NULL | — |
| `recorded_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `source_price_inquiry_response_id` | `uuid` | NULL | FK -> `vendor_price_inquiry_responses.id` |
| `submitted_at` | `timestamp with time zone` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_onboarding_invitations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `token` | `varchar(64)` | NOT NULL | — |
| `whatsapp_number` | `varchar(30)` | NOT NULL | — |
| `whatsapp_number_normalized` | `varchar(20)` | NOT NULL | — |
| `contact_name` | `varchar(120)` | NOT NULL | — |
| `company_name` | `varchar(160)` | NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `vendor_id` | `uuid` | NULL | FK -> `vendors.id` |
| `expires_at` | `timestamp with time zone` | NOT NULL | — |
| `invited_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `submitted_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_payments`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `payment_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `vendor_bill_id` | `uuid` | NOT NULL | FK -> `vendor_bills.id` |
| `payment_date` | `date` | NOT NULL | — |
| `payment_method` | `finance_payment_method` | NOT NULL | — |
| `amount` | `numeric(18, 2)` | NOT NULL | — |
| `reference_number` | `varchar(160)` | NULL | — |
| `status` | `receipt_status` | NOT NULL | — |
| `recorded_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `verified_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `verified_at` | `timestamp with time zone` | NULL | — |
| `notes` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_price_inquiries`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `inquiry_code` | `varchar(20)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `description` | `varchar(1000)` | NULL | — |
| `items` | `jsonb` | NOT NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `response_due_date` | `date` | NULL | — |
| `requisition_id` | `uuid` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_price_inquiry_invitations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `inquiry_id` | `uuid` | NOT NULL | FK -> `vendor_price_inquiries.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `token` | `varchar(64)` | NOT NULL | — |
| `whatsapp_number` | `varchar(30)` | NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `msg91_message_id` | `varchar(100)` | NULL | — |
| `sent_at` | `timestamp with time zone` | NULL | — |
| `expires_at` | `timestamp with time zone` | NOT NULL | — |
| `responded_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_price_inquiry_responses`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `invitation_id` | `uuid` | NOT NULL | FK -> `vendor_price_inquiry_invitations.id` |
| `inquiry_id` | `uuid` | NOT NULL | FK -> `vendor_price_inquiries.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `item_ref` | `jsonb` | NOT NULL | — |
| `unit_rate` | `numeric(18, 4)` | NOT NULL | — |
| `currency` | `varchar(3)` | NOT NULL | — |
| `lead_time_days` | `integer` | NULL | — |
| `notes` | `varchar(500)` | NULL | — |
| `moq` | `numeric(18, 4)` | NULL | — |
| `valid_until` | `date` | NULL | — |
| `submitted_at` | `timestamp with time zone` | NOT NULL | — |

### `vendor_price_lists`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `item_id` | `uuid` | NULL | FK -> `items.id` |
| `vendor_product_code` | `varchar(100)` | NULL | — |
| `vendor_product_name` | `varchar(200)` | NOT NULL | — |
| `description` | `varchar(1000)` | NULL | — |
| `unit_rate` | `numeric(18, 4)` | NOT NULL | — |
| `currency` | `varchar(3)` | NOT NULL | — |
| `lead_time_days` | `integer` | NULL | — |
| `minimum_order_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `effective_from` | `date` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `vendors`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(50)` | NOT NULL | — |
| `display_name` | `varchar(160)` | NOT NULL | — |
| `display_name_normalized` | `varchar(160)` | NOT NULL | — |
| `trade_name` | `varchar(200)` | NULL | — |
| `vendor_type` | `varchar(50)` | NOT NULL | — |
| `supplier_categories` | `jsonb` | NOT NULL | — |
| `website` | `varchar(255)` | NULL | — |
| `company_description` | `varchar(2000)` | NULL | — |
| `legal_name` | `varchar(200)` | NULL | — |
| `gst_status` | `varchar(20)` | NOT NULL | — |
| `gstin` | `varchar(15)` | NULL | — |
| `pan` | `varchar(10)` | NULL | — |
| `tax_identifier` | `varchar(40)` | NULL | — |
| `address_line_1` | `varchar(200)` | NULL | — |
| `address_line_2` | `varchar(200)` | NULL | — |
| `city` | `varchar(100)` | NULL | — |
| `state` | `varchar(100)` | NULL | — |
| `postal_code` | `varchar(20)` | NULL | — |
| `country` | `varchar(100)` | NULL | — |
| `brands_supplied` | `jsonb` | NOT NULL | — |
| `delivery_locations` | `varchar(1000)` | NULL | — |
| `typical_lead_time_days` | `integer` | NULL | — |
| `minimum_order_value` | `numeric(18, 2)` | NULL | — |
| `payment_terms` | `varchar(500)` | NULL | — |
| `credit_period_days` | `integer` | NULL | — |
| `credit_limit` | `numeric(18, 2)` | NULL | — |
| `preferred_currency` | `varchar(3)` | NOT NULL | — |
| `assigned_buyer_user_id` | `uuid` | NULL | FK -> `users.id` |
| `internal_notes` | `varchar(2000)` | NULL | — |
| `approval_status` | `varchar(30)` | NOT NULL | — |
| `is_archived` | `boolean` | NOT NULL | — |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

## Engineering, BOQ, Quotations & Projects

```mermaid
erDiagram
  BOQ_LINES o|--o{ BOQ_LINES : "parent_line_id"
  BOQ_LINES ||--o{ QUOTATION_LINES : "boq_line_id"
  BOQ_REVISIONS ||--o{ BOQ_EXCEL_IMPORTS : "boq_revision_id"
  BOQ_REVISIONS ||--o{ BOQ_LINES : "boq_revision_id"
  BOQ_REVISIONS ||--o{ BOQ_REVIEW_ACTIONS : "boq_revision_id"
  BOQ_REVISIONS ||--o{ BOQ_REVISION_CONTRIBUTORS : "boq_revision_id"
  BOQ_REVISIONS ||--o{ PROJECT_DESIGN_BASELINES : "boq_revision_id"
  BOQ_REVISIONS ||--o{ QUOTATION_REVISIONS : "boq_revision_id"
  BOQ_TEMPLATES ||--o{ BOQ_REVISIONS : "template_id"
  BOQ_TEMPLATES ||--o{ BOQ_TEMPLATE_ITEMS : "template_id"
  BOQ_TEMPLATE_ITEMS o|--o{ BOQ_TEMPLATE_ITEMS : "parent_line_id"
  BRANDS ||--o{ QUOTATION_LINES : "brand_id"
  COMPANIES ||--o{ BOQ_EXCEL_IMPORTS : "company_id"
  COMPANIES ||--o{ BOQ_LINES : "company_id"
  COMPANIES ||--o{ BOQ_REVIEW_ACTIONS : "company_id"
  COMPANIES ||--o{ BOQ_REVISIONS : "company_id"
  COMPANIES ||--o{ BOQ_REVISION_CONTRIBUTORS : "company_id"
  COMPANIES ||--o{ BOQ_TEMPLATES : "company_id"
  COMPANIES ||--o{ BOQ_TEMPLATE_ITEMS : "company_id"
  COMPANIES ||--o{ DESIGN_CUSTOMER_DECISIONS : "company_id"
  COMPANIES ||--o{ DESIGN_DEADLINE_EXTENSIONS : "company_id"
  COMPANIES ||--o{ DESIGN_JOBS : "company_id"
  COMPANIES ||--o{ DESIGN_PACKAGE_REVISIONS : "company_id"
  COMPANIES ||--o{ DESIGN_REVIEW_ACTIONS : "company_id"
  COMPANIES ||--o{ DESIGN_REVISION_FILES : "company_id"
  COMPANIES ||--o{ PROJECTS : "company_id"
  COMPANIES ||--o{ PROJECT_COMMERCIAL_BASELINES : "company_id"
  COMPANIES ||--o{ PROJECT_DESIGN_BASELINES : "company_id"
  COMPANIES ||--o{ PROJECT_MEMBERS : "company_id"
  COMPANIES ||--o{ QUOTATIONS : "company_id"
  COMPANIES ||--o{ QUOTATION_CUSTOMER_DECISIONS : "company_id"
  COMPANIES ||--o{ QUOTATION_ISSUE_DOCUMENTS : "company_id"
  COMPANIES ||--o{ QUOTATION_LINES : "company_id"
  COMPANIES ||--o{ QUOTATION_REVIEW_ACTIONS : "company_id"
  COMPANIES ||--o{ QUOTATION_REVISIONS : "company_id"
  COMPANIES ||--o{ QUOTATION_REVISION_CONTRIBUTORS : "company_id"
  COMPANIES ||--o{ SURVEY_REVISIONS : "company_id"
  COMPANIES ||--o{ SURVEY_REVISION_FILES : "company_id"
  CUSTOMERS ||--o{ PROJECTS : "customer_id"
  DESIGN_CUSTOMER_DECISIONS ||--o{ PROJECT_DESIGN_BASELINES : "design_customer_decision_id"
  DESIGN_JOBS ||--o{ BOQ_EXCEL_IMPORTS : "design_job_id"
  DESIGN_JOBS ||--o{ BOQ_REVISIONS : "design_job_id"
  DESIGN_JOBS ||--o{ DESIGN_DEADLINE_EXTENSIONS : "design_job_id"
  DESIGN_JOBS ||--o{ DESIGN_PACKAGE_REVISIONS : "design_job_id"
  DESIGN_JOBS ||--o{ PROJECT_DESIGN_BASELINES : "design_job_id"
  DESIGN_JOBS ||--o{ QUOTATIONS : "design_job_id"
  DESIGN_JOBS ||--o{ SURVEY_REVISIONS : "design_job_id"
  DESIGN_PACKAGE_REVISIONS ||--o{ BOQ_REVISIONS : "design_revision_id"
  DESIGN_PACKAGE_REVISIONS ||--o{ DESIGN_CUSTOMER_DECISIONS : "revision_id"
  DESIGN_PACKAGE_REVISIONS ||--o{ DESIGN_REVIEW_ACTIONS : "revision_id"
  DESIGN_PACKAGE_REVISIONS ||--o{ DESIGN_REVISION_FILES : "revision_id"
  DESIGN_PACKAGE_REVISIONS ||--o{ PROJECT_DESIGN_BASELINES : "design_revision_id"
  ESTIMATE_COST_LINES ||--o{ QUOTATION_LINES : "boq_cost_option_id"
  ITEMS ||--o{ BOQ_LINES : "item_id"
  ITEMS ||--o{ BOQ_TEMPLATE_ITEMS : "item_id"
  ITEM_BRAND_OFFERINGS ||--o{ QUOTATION_LINES : "offering_id"
  ITEM_RATE_VERSIONS ||--o{ QUOTATION_LINES : "default_rate_version_id"
  LEADS ||--o{ DESIGN_JOBS : "lead_id"
  LEAD_PURPOSES ||--o{ BOQ_TEMPLATES : "lead_purpose_id"
  MARKET_SECTORS ||--o{ BOQ_TEMPLATES : "sector_id"
  OPPORTUNITIES ||--o{ DESIGN_JOBS : "opportunity_id"
  OPPORTUNITIES ||--o{ PROJECTS : "opportunity_id"
  OPPORTUNITIES ||--o{ QUOTATIONS : "opportunity_id"
  PROJECTS ||--o{ PROJECT_COMMERCIAL_BASELINES : "project_id"
  PROJECTS ||--o{ PROJECT_DESIGN_BASELINES : "project_id"
  PROJECTS ||--o{ PROJECT_MEMBERS : "project_id"
  QUOTATIONS ||--o{ QUOTATION_REVISIONS : "quotation_id"
  QUOTATION_CUSTOMER_DECISIONS ||--o{ PROJECT_COMMERCIAL_BASELINES : "quotation_customer_decision_id"
  QUOTATION_LINES o|--o{ QUOTATION_LINES : "parent_line_id"
  QUOTATION_REVISIONS ||--o{ PROJECT_COMMERCIAL_BASELINES : "quotation_revision_id"
  QUOTATION_REVISIONS ||--o{ QUOTATION_CUSTOMER_DECISIONS : "quotation_revision_id"
  QUOTATION_REVISIONS ||--o{ QUOTATION_ISSUE_DOCUMENTS : "quotation_revision_id"
  QUOTATION_REVISIONS ||--o{ QUOTATION_LINES : "quotation_revision_id"
  QUOTATION_REVISIONS ||--o{ QUOTATION_REVIEW_ACTIONS : "quotation_revision_id"
  QUOTATION_REVISIONS ||--o{ QUOTATION_REVISION_CONTRIBUTORS : "quotation_revision_id"
  SITES ||--o{ PROJECTS : "site_id"
  SURVEY_REVISIONS ||--o{ SURVEY_REVISION_FILES : "survey_revision_id"
  UNITS ||--o{ BOQ_LINES : "unit_id"
  USERS ||--o{ BOQ_EXCEL_IMPORTS : "committed_by_user_id"
  USERS ||--o{ BOQ_EXCEL_IMPORTS : "created_by_user_id"
  USERS ||--o{ BOQ_REVIEW_ACTIONS : "actor_user_id"
  USERS ||--o{ BOQ_REVISIONS : "admin_approver_user_id"
  USERS ||--o{ BOQ_REVISIONS : "costing_user_id"
  USERS ||--o{ BOQ_REVISIONS : "created_by_user_id"
  USERS ||--o{ BOQ_REVISIONS : "purchase_head_user_id"
  USERS ||--o{ BOQ_REVISIONS : "submitted_by_user_id"
  USERS ||--o{ BOQ_REVISION_CONTRIBUTORS : "user_id"
  USERS ||--o{ BOQ_TEMPLATES : "admin_approver_user_id"
  USERS ||--o{ BOQ_TEMPLATES : "costing_user_id"
  USERS ||--o{ BOQ_TEMPLATES : "created_by_user_id"
  USERS ||--o{ BOQ_TEMPLATES : "purchase_head_user_id"
  USERS ||--o{ DESIGN_CUSTOMER_DECISIONS : "recorded_by_user_id"
  USERS ||--o{ DESIGN_DEADLINE_EXTENSIONS : "requested_by_user_id"
  USERS ||--o{ DESIGN_JOBS : "authorized_by_user_id"
  USERS ||--o{ DESIGN_JOBS : "design_head_user_id"
  USERS ||--o{ DESIGN_JOBS : "designer_user_id"
  USERS ||--o{ DESIGN_JOBS : "updated_by_user_id"
  USERS ||--o{ DESIGN_PACKAGE_REVISIONS : "created_by_user_id"
  USERS ||--o{ DESIGN_PACKAGE_REVISIONS : "submitted_by_user_id"
  USERS ||--o{ DESIGN_REVIEW_ACTIONS : "actor_user_id"
  USERS ||--o{ DESIGN_REVISION_FILES : "created_by_user_id"
  USERS ||--o{ PROJECTS : "started_by_user_id"
  USERS ||--o{ PROJECT_COMMERCIAL_BASELINES : "created_by_user_id"
  USERS ||--o{ PROJECT_DESIGN_BASELINES : "created_by_user_id"
  USERS ||--o{ PROJECT_MEMBERS : "assigned_by_user_id"
  USERS ||--o{ PROJECT_MEMBERS : "user_id"
  USERS ||--o{ QUOTATIONS : "created_by_user_id"
  USERS ||--o{ QUOTATION_CUSTOMER_DECISIONS : "recorded_by_user_id"
  USERS ||--o{ QUOTATION_ISSUE_DOCUMENTS : "created_by_user_id"
  USERS ||--o{ QUOTATION_REVIEW_ACTIONS : "actor_user_id"
  USERS ||--o{ QUOTATION_REVISIONS : "approved_by_user_id"
  USERS ||--o{ QUOTATION_REVISIONS : "created_by_user_id"
  USERS ||--o{ QUOTATION_REVISIONS : "issued_by_user_id"
  USERS ||--o{ QUOTATION_REVISIONS : "submitted_by_user_id"
  USERS ||--o{ QUOTATION_REVISION_CONTRIBUTORS : "user_id"
  USERS ||--o{ SURVEY_REVISIONS : "created_by_user_id"
  USERS ||--o{ SURVEY_REVISIONS : "finalized_by_user_id"
  USERS ||--o{ SURVEY_REVISION_FILES : "created_by_user_id"
```

### `boq_excel_imports`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `design_job_id` | `uuid` | NOT NULL | FK -> `design_jobs.id` |
| `boq_revision_id` | `uuid` | NOT NULL | FK -> `boq_revisions.id` |
| `storage_key` | `varchar(255)` | NOT NULL | — |
| `original_filename` | `varchar(255)` | NOT NULL | — |
| `file_sha256` | `varchar(64)` | NOT NULL | — |
| `byte_size` | `integer` | NOT NULL | — |
| `sheet_name` | `varchar(120)` | NULL | — |
| `header_row_index` | `integer` | NULL | — |
| `column_mapping_json` | `jsonb` | NULL | — |
| `parse_summary_json` | `jsonb` | NULL | — |
| `parsed_rows_json` | `jsonb` | NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `committed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `committed_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `boq_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `boq_revision_id` | `uuid` | NOT NULL | FK -> `boq_revisions.id` |
| `parent_line_id` | `uuid` | NULL | FK -> `boq_lines.id` |
| `line_visibility` | `varchar(30)` | NOT NULL | — |
| `line_number` | `integer` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `section` | `varchar(120)` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `item_code_snapshot` | `varchar(50)` | NOT NULL | — |
| `item_name_snapshot` | `varchar(160)` | NOT NULL | — |
| `specification_snapshot` | `varchar(2000)` | NOT NULL | — |
| `brand` | `varchar(120)` | NULL | — |
| `model` | `varchar(120)` | NULL | — |
| `unit_id` | `uuid` | NOT NULL | FK -> `units.id` |
| `unit_symbol_snapshot` | `varchar(20)` | NOT NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `drawing_reference` | `varchar(200)` | NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `source_row_index` | `integer` | NULL | — |
| `tender_section_path` | `text` | NULL | — |
| `tender_item_code` | `varchar(64)` | NULL | — |
| `tender_description` | `text` | NULL | — |
| `is_rate_only` | `boolean` | NOT NULL | — |
| `matched_via` | `varchar(30)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `boq_review_actions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `boq_revision_id` | `uuid` | NOT NULL | FK -> `boq_revisions.id` |
| `review_stage` | `varchar(30)` | NOT NULL | — |
| `decision` | `design_review_decision` | NOT NULL | — |
| `reason` | `varchar(1000)` | NULL | — |
| `actor_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `acted_at` | `timestamp with time zone` | NOT NULL | — |

### `boq_revision_contributors`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `boq_revision_id` | `uuid` | NOT NULL | FK -> `boq_revisions.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `contribution` | `varchar(30)` | NOT NULL | — |
| `contributed_at` | `timestamp with time zone` | NOT NULL | — |

### `boq_revisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `design_job_id` | `uuid` | NOT NULL | FK -> `design_jobs.id` |
| `design_revision_id` | `uuid` | NOT NULL | FK -> `design_package_revisions.id` |
| `template_id` | `uuid` | NULL | FK -> `boq_templates.id` |
| `template_name_snapshot` | `varchar(160)` | NULL | — |
| `costing_user_id` | `uuid` | NULL | FK -> `users.id` |
| `purchase_head_user_id` | `uuid` | NULL | FK -> `users.id` |
| `admin_approver_user_id` | `uuid` | NULL | FK -> `users.id` |
| `revision_number` | `integer` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `change_summary` | `varchar(1000)` | NOT NULL | — |
| `status` | `boq_revision_status` | NOT NULL | — |
| `estimate_currency` | `varchar(3)` | NOT NULL | — |
| `costing_date` | `date` | NULL | — |
| `calculation_version` | `varchar(40)` | NOT NULL | — |
| `rounding_version` | `varchar(40)` | NOT NULL | — |
| `section_order_jsonb` | `jsonb` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `submitted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `submitted_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `boq_template_items`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `template_id` | `uuid` | NOT NULL | FK -> `boq_templates.id` |
| `parent_line_id` | `uuid` | NULL | FK -> `boq_template_items.id` |
| `line_visibility` | `varchar(30)` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `section` | `varchar(120)` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `default_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `notes` | `text` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `boq_templates`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `sector_id` | `uuid` | NOT NULL | FK -> `market_sectors.id` |
| `lead_purpose_id` | `uuid` | NULL | FK -> `lead_purposes.id` |
| `code` | `varchar(60)` | NOT NULL | — |
| `name` | `varchar(160)` | NOT NULL | — |
| `description` | `text` | NULL | — |
| `section_order_jsonb` | `jsonb` | NULL | — |
| `costing_user_id` | `uuid` | NULL | FK -> `users.id` |
| `purchase_head_user_id` | `uuid` | NULL | FK -> `users.id` |
| `admin_approver_user_id` | `uuid` | NULL | FK -> `users.id` |
| `status` | `varchar(20)` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `design_customer_decisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `revision_id` | `uuid` | NOT NULL | FK -> `design_package_revisions.id` |
| `decision` | `design_customer_decision` | NOT NULL | — |
| `evidence_reference` | `varchar(1000)` | NOT NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `recorded_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `recorded_at` | `timestamp with time zone` | NOT NULL | — |

### `design_deadline_extensions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `design_job_id` | `uuid` | NOT NULL | FK -> `design_jobs.id` |
| `sequence_number` | `integer` | NOT NULL | — |
| `previous_due_at` | `timestamp with time zone` | NOT NULL | — |
| `new_due_at` | `timestamp with time zone` | NOT NULL | — |
| `reason` | `varchar(500)` | NOT NULL | — |
| `requested_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `design_jobs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `lead_id` | `uuid` | NOT NULL | FK -> `leads.id` |
| `opportunity_id` | `uuid` | NOT NULL | FK -> `opportunities.id` |
| `title` | `varchar(200)` | NOT NULL | — |
| `status` | `varchar(40)` | NOT NULL | — |
| `previous_status` | `varchar(40)` | NULL | — |
| `closed_reason` | `varchar(500)` | NULL | — |
| `closed_at` | `timestamp with time zone` | NULL | — |
| `designer_user_id` | `uuid` | NULL | FK -> `users.id` |
| `design_head_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `designer_assigned_at` | `timestamp with time zone` | NULL | — |
| `design_due_at` | `timestamp with time zone` | NULL | — |
| `buffer_extensions_used` | `integer` | NOT NULL | — |
| `designer_completed_at` | `timestamp with time zone` | NULL | — |
| `survey_requested` | `boolean` | NOT NULL | — |
| `authorization_notes` | `varchar(1000)` | NOT NULL | — |
| `authorized_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `authorized_at` | `timestamp with time zone` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `design_package_revisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `design_job_id` | `uuid` | NOT NULL | FK -> `design_jobs.id` |
| `revision_number` | `integer` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `change_summary` | `varchar(1000)` | NOT NULL | — |
| `status` | `design_revision_status` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `submitted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `submitted_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `design_review_actions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `revision_id` | `uuid` | NOT NULL | FK -> `design_package_revisions.id` |
| `decision` | `design_review_decision` | NOT NULL | — |
| `reason` | `varchar(1000)` | NULL | — |
| `actor_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `acted_at` | `timestamp with time zone` | NOT NULL | — |

### `design_revision_files`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `revision_id` | `uuid` | NOT NULL | FK -> `design_package_revisions.id` |
| `kind` | `design_file_kind` | NOT NULL | — |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(120)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `project_commercial_baselines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `quotation_revision_id` | `uuid` | NOT NULL | FK -> `quotation_revisions.id` |
| `quotation_customer_decision_id` | `uuid` | NOT NULL | FK -> `quotation_customer_decisions.id` |
| `customer_evidence_snapshot` | `varchar(1000)` | NOT NULL | — |
| `customer_order_reference` | `varchar(500)` | NULL | — |
| `original_contract_value` | `numeric(18, 2)` | NULL | — |
| `variation_cost_delta` | `numeric(18, 2)` | NOT NULL | — |
| `revised_contract_value` | `numeric(18, 2)` | NULL | — |
| `contractual_completion_date` | `date` | NULL | — |
| `ld_enabled` | `boolean` | NOT NULL | — |
| `ld_rate_percent_per_week` | `numeric(5, 2)` | NOT NULL | — |
| `ld_cap_percent` | `numeric(5, 2)` | NOT NULL | — |
| `retention_percent` | `numeric(5, 2)` | NOT NULL | — |
| `accepted_at` | `timestamp with time zone` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NULL | — |

### `project_design_baselines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `design_job_id` | `uuid` | NOT NULL | FK -> `design_jobs.id` |
| `design_revision_id` | `uuid` | NOT NULL | FK -> `design_package_revisions.id` |
| `design_customer_decision_id` | `uuid` | NOT NULL | FK -> `design_customer_decisions.id` |
| `boq_revision_id` | `uuid` | NULL | FK -> `boq_revisions.id` |
| `customer_evidence_snapshot` | `varchar(1000)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `project_members`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `role` | `varchar(30)` | NOT NULL | — |
| `assigned_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `projects`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_number` | `varchar(40)` | NOT NULL | — |
| `opportunity_id` | `uuid` | NOT NULL | FK -> `opportunities.id` |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `site_id` | `uuid` | NOT NULL | FK -> `sites.id` |
| `title` | `varchar(200)` | NOT NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `start_date` | `date` | NOT NULL | — |
| `target_completion_date` | `date` | NOT NULL | — |
| `start_reason` | `varchar(1000)` | NOT NULL | — |
| `started_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `manual_fulfillment_plan` | `boolean` | NOT NULL | — |
| `billing_mode` | `project_billing_mode` | NOT NULL | — |
| `dlp_remediation_snapshots_jsonb` | `jsonb` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `quotation_customer_decisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `quotation_revision_id` | `uuid` | NOT NULL | FK -> `quotation_revisions.id` |
| `decision` | `quotation_customer_decision` | NOT NULL | — |
| `evidence_reference` | `varchar(1000)` | NOT NULL | — |
| `customer_order_reference` | `varchar(200)` | NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `recorded_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `recorded_at` | `timestamp with time zone` | NOT NULL | — |

### `quotation_issue_documents`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `quotation_revision_id` | `uuid` | NOT NULL | FK -> `quotation_revisions.id` |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(120)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `template_version` | `varchar(40)` | NOT NULL | — |
| `is_demo` | `boolean` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `quotation_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `quotation_revision_id` | `uuid` | NOT NULL | FK -> `quotation_revisions.id` |
| `boq_line_id` | `uuid` | NOT NULL | FK -> `boq_lines.id` |
| `parent_line_id` | `uuid` | NULL | FK -> `quotation_lines.id` |
| `line_visibility` | `varchar(30)` | NOT NULL | — |
| `bundle_pricing_mode` | `varchar(30)` | NOT NULL | — |
| `line_number` | `integer` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `section_snapshot` | `varchar(120)` | NOT NULL | — |
| `item_code_snapshot` | `varchar(50)` | NOT NULL | — |
| `item_name_snapshot` | `varchar(160)` | NOT NULL | — |
| `specification_snapshot` | `varchar(2000)` | NOT NULL | — |
| `brand_id` | `uuid` | NULL | FK -> `brands.id` |
| `brand_name_snapshot` | `varchar(120)` | NULL | — |
| `offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `boq_cost_option_id` | `uuid` | NULL | FK -> `estimate_cost_lines.id` |
| `manufacturer_model_snapshot` | `varchar(120)` | NULL | — |
| `manufacturer_sku_snapshot` | `varchar(100)` | NULL | — |
| `unit_symbol_snapshot` | `varchar(20)` | NOT NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `default_rate_version_id` | `uuid` | NULL | FK -> `item_rate_versions.id` |
| `default_supply_rate` | `numeric(18, 4)` | NOT NULL | — |
| `default_labour_rate` | `numeric(18, 4)` | NOT NULL | — |
| `default_misc_rate` | `numeric(18, 4)` | NOT NULL | — |
| `is_rate_overridden` | `boolean` | NOT NULL | — |
| `supply_rate` | `numeric(18, 4)` | NOT NULL | — |
| `labour_rate` | `numeric(18, 4)` | NOT NULL | — |
| `miscellaneous_rate` | `numeric(18, 4)` | NOT NULL | — |
| `markup_percent` | `numeric(7, 4)` | NOT NULL | — |
| `markup_amount` | `numeric(18, 4)` | NOT NULL | — |
| `quoted_unit_rate` | `numeric(18, 4)` | NOT NULL | — |
| `discount_amount` | `numeric(20, 2)` | NOT NULL | — |
| `line_subtotal` | `numeric(20, 2)` | NOT NULL | — |
| `line_total` | `numeric(20, 2)` | NOT NULL | — |
| `is_rate_only` | `boolean` | NOT NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `quotation_review_actions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `quotation_revision_id` | `uuid` | NOT NULL | FK -> `quotation_revisions.id` |
| `decision` | `design_review_decision` | NOT NULL | — |
| `reason` | `varchar(1000)` | NULL | — |
| `actor_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `acted_at` | `timestamp with time zone` | NOT NULL | — |

### `quotation_revision_contributors`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `quotation_revision_id` | `uuid` | NOT NULL | FK -> `quotation_revisions.id` |
| `user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `contributed_at` | `timestamp with time zone` | NOT NULL | — |

### `quotation_revisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `quotation_id` | `uuid` | NOT NULL | FK -> `quotations.id` |
| `boq_revision_id` | `uuid` | NOT NULL | FK -> `boq_revisions.id` |
| `revision_number` | `integer` | NOT NULL | — |
| `status` | `quotation_revision_status` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `customer_name_snapshot` | `varchar(200)` | NOT NULL | — |
| `document_details` | `jsonb` | NOT NULL | — |
| `currency` | `varchar(3)` | NOT NULL | — |
| `validity_days` | `integer` | NOT NULL | — |
| `exclusions` | `varchar(4000)` | NOT NULL | — |
| `delivery_terms` | `varchar(2000)` | NOT NULL | — |
| `payment_terms` | `varchar(2000)` | NOT NULL | — |
| `calculation_version` | `varchar(40)` | NOT NULL | — |
| `rounding_version` | `varchar(40)` | NOT NULL | — |
| `tax_label` | `varchar(120)` | NULL | — |
| `subtotal` | `numeric(20, 2)` | NOT NULL | — |
| `line_discount_total` | `numeric(20, 2)` | NOT NULL | — |
| `additional_discount` | `numeric(20, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(20, 2)` | NOT NULL | — |
| `rounding_adjustment` | `numeric(20, 2)` | NOT NULL | — |
| `section_order_jsonb` | `jsonb` | NULL | — |
| `hide_miscellaneous` | `boolean` | NOT NULL | — |
| `markup_basis` | `varchar(30)` | NOT NULL | — |
| `pdf_columns_snapshot_jsonb` | `jsonb` | NULL | — |
| `pdf_render_snapshot_jsonb` | `jsonb` | NULL | — |
| `grand_total` | `numeric(20, 2)` | NOT NULL | — |
| `cash_percentage` | `numeric(5, 2)` | NULL | — |
| `non_cash_percentage` | `numeric(5, 2)` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `submitted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `submitted_at` | `timestamp with time zone` | NULL | — |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `issued_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `issued_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `quotations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `design_job_id` | `uuid` | NOT NULL | FK -> `design_jobs.id` |
| `opportunity_id` | `uuid` | NOT NULL | FK -> `opportunities.id` |
| `quotation_number` | `varchar(40)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `survey_revision_files`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `survey_revision_id` | `uuid` | NOT NULL | FK -> `survey_revisions.id` |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(120)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `survey_revisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `design_job_id` | `uuid` | NOT NULL | FK -> `design_jobs.id` |
| `revision_number` | `integer` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `change_summary` | `varchar(1000)` | NOT NULL | — |
| `surveyed_on` | `date` | NOT NULL | — |
| `status` | `survey_revision_status` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `finalized_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `finalized_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

## Procurement & Inventory

```mermaid
erDiagram
  BOQ_LINES ||--o{ PROCUREMENT_REQUISITION_LINES : "boq_line_id"
  BOQ_LINES ||--o{ STOCK_RESERVATIONS : "boq_line_id"
  BOQ_REVISIONS ||--o{ PROCUREMENT_REQUISITIONS : "boq_revision_id"
  COMPANIES ||--o{ DELIVERY_CHALLANS : "company_id"
  COMPANIES ||--o{ DELIVERY_CHALLAN_LINES : "company_id"
  COMPANIES ||--o{ DISCREPANCY_REPORTS : "company_id"
  COMPANIES ||--o{ GOODS_RECEIPTS : "company_id"
  COMPANIES ||--o{ GOODS_RECEIPT_LINES : "company_id"
  COMPANIES ||--o{ MATERIAL_ISSUE_REQUESTS : "company_id"
  COMPANIES ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "company_id"
  COMPANIES ||--o{ PROCUREMENT_REQUISITIONS : "company_id"
  COMPANIES ||--o{ PROCUREMENT_REQUISITION_LINES : "company_id"
  COMPANIES ||--o{ PROCUREMENT_RFQS : "company_id"
  COMPANIES ||--o{ PROCUREMENT_RFQ_LINES : "company_id"
  COMPANIES ||--o{ PROCUREMENT_RFQ_VENDORS : "company_id"
  COMPANIES ||--o{ PROCUREMENT_SELECTION_DECISIONS : "company_id"
  COMPANIES ||--o{ PROCUREMENT_SELECTION_LINE_AWARDS : "company_id"
  COMPANIES ||--o{ PROCUREMENT_SUBSTITUTION_REVIEWS : "company_id"
  COMPANIES ||--o{ PURCHASE_ORDERS : "company_id"
  COMPANIES ||--o{ PURCHASE_ORDER_DISPATCHES : "company_id"
  COMPANIES ||--o{ PURCHASE_ORDER_LINES : "company_id"
  COMPANIES ||--o{ PURCHASE_ORDER_REVISIONS : "company_id"
  COMPANIES ||--o{ STOCK_BALANCES : "company_id"
  COMPANIES ||--o{ STOCK_DOCUMENTS : "company_id"
  COMPANIES ||--o{ STOCK_DOCUMENT_LINES : "company_id"
  COMPANIES ||--o{ STOCK_LEDGER_ENTRIES : "company_id"
  COMPANIES ||--o{ STOCK_LOCATIONS : "company_id"
  COMPANIES ||--o{ STOCK_RESERVATIONS : "company_id"
  COMPANIES ||--o{ STOCK_TRANSFERS : "company_id"
  COMPANIES ||--o{ STOCK_TRANSFER_LINES : "company_id"
  COMPANIES ||--o{ STORE_REPLENISHMENT_REQUESTS : "company_id"
  COMPANIES ||--o{ SUPPLIER_RETURNS : "company_id"
  COMPANIES ||--o{ SUPPLIER_RETURN_LINES : "company_id"
  COMPANIES ||--o{ WAREHOUSES : "company_id"
  COMPANIES ||--o{ WAREHOUSE_ITEM_THRESHOLDS : "company_id"
  DELIVERY_CHALLANS ||--o{ DELIVERY_CHALLAN_LINES : "dc_id"
  DELIVERY_CHALLANS ||--o{ DISCREPANCY_REPORTS : "dc_id"
  DELIVERY_CHALLANS ||--o{ DISCREPANCY_REPORTS : "replacement_dc_id"
  GOODS_RECEIPTS ||--o{ DELIVERY_CHALLANS : "goods_receipt_id"
  GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_LINES : "goods_receipt_id"
  GOODS_RECEIPTS ||--o{ SUPPLIER_RETURNS : "goods_receipt_id"
  GOODS_RECEIPT_LINES ||--o{ SUPPLIER_RETURN_LINES : "goods_receipt_line_id"
  ITEMS ||--o{ DELIVERY_CHALLAN_LINES : "item_id"
  ITEMS ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "item_id"
  ITEMS ||--o{ PROCUREMENT_REQUISITION_LINES : "item_id"
  ITEMS ||--o{ PROCUREMENT_RFQ_LINES : "item_id"
  ITEMS ||--o{ PURCHASE_ORDER_LINES : "item_id"
  ITEMS ||--o{ STOCK_BALANCES : "item_id"
  ITEMS ||--o{ STOCK_DOCUMENT_LINES : "item_id"
  ITEMS ||--o{ STOCK_LEDGER_ENTRIES : "item_id"
  ITEMS ||--o{ STOCK_RESERVATIONS : "item_id"
  ITEMS ||--o{ STOCK_TRANSFER_LINES : "item_id"
  ITEMS ||--o{ STORE_REPLENISHMENT_REQUESTS : "item_id"
  ITEMS ||--o{ SUPPLIER_RETURN_LINES : "item_id"
  ITEMS ||--o{ WAREHOUSE_ITEM_THRESHOLDS : "item_id"
  ITEM_BRAND_OFFERINGS ||--o{ DELIVERY_CHALLAN_LINES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ PROCUREMENT_REQUISITION_LINES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ PURCHASE_ORDER_LINES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ STOCK_BALANCES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ STOCK_DOCUMENT_LINES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ STOCK_LEDGER_ENTRIES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ STOCK_RESERVATIONS : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ STOCK_TRANSFER_LINES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ STORE_REPLENISHMENT_REQUESTS : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ SUPPLIER_RETURN_LINES : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ WAREHOUSE_ITEM_THRESHOLDS : "brand_offering_id"
  MATERIAL_ISSUE_REQUESTS ||--o{ DELIVERY_CHALLANS : "mir_id"
  MATERIAL_ISSUE_REQUESTS ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "mir_id"
  MATERIAL_ISSUE_REQUEST_LINES ||--o{ DELIVERY_CHALLAN_LINES : "mir_line_id"
  PROCUREMENT_REQUISITIONS ||--o{ PROCUREMENT_REQUISITION_LINES : "requisition_id"
  PROCUREMENT_REQUISITIONS ||--o{ PROCUREMENT_RFQS : "requisition_id"
  PROCUREMENT_REQUISITIONS ||--o{ PURCHASE_ORDERS : "requisition_id"
  PROCUREMENT_REQUISITION_LINES ||--o{ PROCUREMENT_RFQ_LINES : "requisition_line_id"
  PROCUREMENT_REQUISITION_LINES ||--o{ PURCHASE_ORDER_LINES : "requisition_line_id"
  PROCUREMENT_RFQS ||--o{ PROCUREMENT_RFQ_LINES : "rfq_id"
  PROCUREMENT_RFQS ||--o{ PROCUREMENT_RFQ_VENDORS : "rfq_id"
  PROCUREMENT_RFQ_LINES ||--o{ PROCUREMENT_SELECTION_LINE_AWARDS : "rfq_line_id"
  PROCUREMENT_SELECTION_DECISIONS ||--o{ PROCUREMENT_SELECTION_LINE_AWARDS : "selection_decision_id"
  PROJECTS ||--o{ DELIVERY_CHALLANS : "project_id"
  PROJECTS ||--o{ DISCREPANCY_REPORTS : "project_id"
  PROJECTS ||--o{ MATERIAL_ISSUE_REQUESTS : "project_id"
  PROJECTS ||--o{ PROCUREMENT_REQUISITIONS : "project_id"
  PROJECTS ||--o{ PURCHASE_ORDERS : "project_id"
  PROJECTS ||--o{ STOCK_DOCUMENTS : "project_id"
  PROJECTS ||--o{ STOCK_LOCATIONS : "project_id"
  PROJECTS ||--o{ STOCK_RESERVATIONS : "project_id"
  PROJECTS ||--o{ STOCK_TRANSFERS : "project_id"
  PROJECTS ||--o{ SUPPLIER_RETURNS : "project_id"
  PROJECTS ||--o{ WAREHOUSES : "project_id"
  PROJECT_FLOORS ||--o{ MATERIAL_ISSUE_REQUESTS : "project_floor_id"
  PROJECT_PRIVATE_FILES ||--o{ DELIVERY_CHALLANS : "pod_photo_file_id"
  PROJECT_STRUCTURES ||--o{ MATERIAL_ISSUE_REQUESTS : "project_structure_id"
  PROJECT_VARIATION_LINES ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "variation_line_id"
  PROJECT_VARIATION_LINES ||--o{ PROCUREMENT_REQUISITION_LINES : "variation_line_id"
  PROJECT_VARIATION_LINES ||--o{ PURCHASE_ORDER_LINES : "variation_line_id"
  PURCHASE_COMPARISONS ||--o{ PROCUREMENT_SELECTION_DECISIONS : "comparison_id"
  PURCHASE_ORDERS ||--o{ DELIVERY_CHALLANS : "purchase_order_id"
  PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : "purchase_order_id"
  PURCHASE_ORDERS ||--o{ PROCUREMENT_SELECTION_LINE_AWARDS : "generated_po_id"
  PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_DISPATCHES : "purchase_order_id"
  PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_LINES : "purchase_order_id"
  PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_REVISIONS : "purchase_order_id"
  PURCHASE_ORDERS ||--o{ STORE_REPLENISHMENT_REQUESTS : "linked_po_id"
  PURCHASE_ORDERS ||--o{ SUPPLIER_RETURNS : "purchase_order_id"
  PURCHASE_ORDER_LINES ||--o{ DELIVERY_CHALLAN_LINES : "purchase_order_line_id"
  PURCHASE_ORDER_LINES ||--o{ GOODS_RECEIPT_LINES : "purchase_order_line_id"
  PURCHASE_ORDER_LINES ||--o{ SUPPLIER_RETURN_LINES : "purchase_order_line_id"
  PURCHASE_ORDER_REVISIONS ||--o{ PURCHASE_ORDER_DISPATCHES : "revision_id"
  PURCHASE_ORDER_REVISIONS ||--o{ PURCHASE_ORDER_LINES : "revision_id"
  QUOTATION_LINES ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "quotation_line_id"
  QUOTATION_LINES ||--o{ PROCUREMENT_REQUISITION_LINES : "quotation_line_id"
  QUOTATION_LINES ||--o{ PURCHASE_ORDER_LINES : "quotation_line_id"
  QUOTATION_REVISIONS ||--o{ MATERIAL_ISSUE_REQUESTS : "quotation_revision_id"
  QUOTATION_REVISIONS ||--o{ PROCUREMENT_REQUISITIONS : "quotation_revision_id"
  STOCK_DOCUMENTS ||--o{ STOCK_DOCUMENT_LINES : "stock_document_id"
  STOCK_LOCATIONS ||--o{ DELIVERY_CHALLANS : "site_location_id"
  STOCK_LOCATIONS ||--o{ STOCK_BALANCES : "location_id"
  STOCK_LOCATIONS ||--o{ STOCK_LEDGER_ENTRIES : "location_id"
  STOCK_RESERVATIONS ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "reservation_id"
  STOCK_TRANSFERS ||--o{ STOCK_TRANSFER_LINES : "transfer_id"
  STORE_REPLENISHMENT_REQUESTS ||--o{ PROCUREMENT_REQUISITION_LINES : "srr_id"
  STORE_REPLENISHMENT_REQUESTS ||--o{ PURCHASE_ORDER_LINES : "srr_id"
  SUPPLIER_RETURNS ||--o{ SUPPLIER_RETURN_LINES : "supplier_return_id"
  UNITS ||--o{ MATERIAL_ISSUE_REQUEST_LINES : "unit_id"
  UNITS ||--o{ PROCUREMENT_REQUISITION_LINES : "unit_id"
  UNITS ||--o{ PROCUREMENT_RFQ_LINES : "unit_id"
  UNITS ||--o{ PURCHASE_ORDER_LINES : "unit_id"
  USERS ||--o{ DELIVERY_CHALLANS : "dispatched_by_user_id"
  USERS ||--o{ DELIVERY_CHALLANS : "owner_user_id"
  USERS ||--o{ DELIVERY_CHALLANS : "resolved_by_user_id"
  USERS ||--o{ DELIVERY_CHALLANS : "verified_by_user_id"
  USERS ||--o{ DISCREPANCY_REPORTS : "owner_user_id"
  USERS ||--o{ DISCREPANCY_REPORTS : "resolved_by_user_id"
  USERS ||--o{ GOODS_RECEIPTS : "received_by_user_id"
  USERS ||--o{ GOODS_RECEIPT_LINES : "excess_approved_by_user_id"
  USERS ||--o{ GOODS_RECEIPT_LINES : "inspected_by_user_id"
  USERS ||--o{ MATERIAL_ISSUE_REQUESTS : "approved_by_user_id"
  USERS ||--o{ MATERIAL_ISSUE_REQUESTS : "non_consumable_exception_by"
  USERS ||--o{ MATERIAL_ISSUE_REQUESTS : "requested_by_user_id"
  USERS ||--o{ PROCUREMENT_REQUISITIONS : "approved_by_user_id"
  USERS ||--o{ PROCUREMENT_REQUISITIONS : "buyer_user_id"
  USERS ||--o{ PROCUREMENT_REQUISITIONS : "non_consumable_exception_by"
  USERS ||--o{ PROCUREMENT_REQUISITIONS : "purchase_manager_user_id"
  USERS ||--o{ PROCUREMENT_RFQS : "created_by_user_id"
  USERS ||--o{ PROCUREMENT_SELECTION_DECISIONS : "selected_by_user_id"
  USERS ||--o{ PROCUREMENT_SUBSTITUTION_REVIEWS : "reviewed_by_user_id"
  USERS ||--o{ PURCHASE_ORDERS : "created_by_user_id"
  USERS ||--o{ PURCHASE_ORDERS : "short_closed_by_user_id"
  USERS ||--o{ PURCHASE_ORDER_DISPATCHES : "sent_by_user_id"
  USERS ||--o{ PURCHASE_ORDER_REVISIONS : "approved_by_user_id"
  USERS ||--o{ PURCHASE_ORDER_REVISIONS : "prepared_by_user_id"
  USERS ||--o{ STOCK_DOCUMENTS : "posted_by_user_id"
  USERS ||--o{ STOCK_LEDGER_ENTRIES : "posted_by_user_id"
  USERS ||--o{ STOCK_RESERVATIONS : "reserved_by_user_id"
  USERS ||--o{ STOCK_TRANSFERS : "dispatched_by_user_id"
  USERS ||--o{ STOCK_TRANSFERS : "received_by_user_id"
  USERS ||--o{ STORE_REPLENISHMENT_REQUESTS : "requested_by_user_id"
  USERS ||--o{ SUPPLIER_RETURNS : "created_by_user_id"
  USERS ||--o{ WAREHOUSES : "in_charge_user_id"
  USERS ||--o{ WAREHOUSE_ITEM_THRESHOLDS : "updated_by_user_id"
  VENDORS ||--o{ PROCUREMENT_RFQ_VENDORS : "vendor_id"
  VENDORS ||--o{ PROCUREMENT_SELECTION_LINE_AWARDS : "winning_vendor_id"
  VENDORS ||--o{ PURCHASE_ORDERS : "vendor_id"
  VENDORS ||--o{ SUPPLIER_RETURNS : "vendor_id"
  VENDOR_OFFERS ||--o{ PROCUREMENT_SELECTION_DECISIONS : "selected_offer_id"
  VENDOR_OFFERS ||--o{ PROCUREMENT_SELECTION_LINE_AWARDS : "winning_offer_id"
  VENDOR_OFFER_LINES ||--o{ PROCUREMENT_SELECTION_LINE_AWARDS : "winning_offer_line_id"
  VENDOR_OFFER_LINES ||--o{ PROCUREMENT_SUBSTITUTION_REVIEWS : "vendor_offer_line_id"
  WAREHOUSES ||--o{ DELIVERY_CHALLANS : "warehouse_id"
  WAREHOUSES ||--o{ DISCREPANCY_REPORTS : "warehouse_id"
  WAREHOUSES ||--o{ MATERIAL_ISSUE_REQUESTS : "warehouse_id"
  WAREHOUSES ||--o{ PROCUREMENT_REQUISITIONS : "delivery_warehouse_id"
  WAREHOUSES ||--o{ STOCK_BALANCES : "warehouse_id"
  WAREHOUSES ||--o{ STOCK_DOCUMENTS : "destination_warehouse_id"
  WAREHOUSES ||--o{ STOCK_DOCUMENTS : "source_warehouse_id"
  WAREHOUSES ||--o{ STOCK_LEDGER_ENTRIES : "warehouse_id"
  WAREHOUSES ||--o{ STOCK_LOCATIONS : "warehouse_id"
  WAREHOUSES ||--o{ STOCK_RESERVATIONS : "warehouse_id"
  WAREHOUSES ||--o{ STOCK_TRANSFERS : "destination_warehouse_id"
  WAREHOUSES ||--o{ STOCK_TRANSFERS : "source_warehouse_id"
  WAREHOUSES ||--o{ STORE_REPLENISHMENT_REQUESTS : "warehouse_id"
  WAREHOUSES ||--o{ WAREHOUSE_ITEM_THRESHOLDS : "warehouse_id"
```

### `delivery_challan_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `dc_id` | `uuid` | NOT NULL | FK -> `delivery_challans.id` |
| `mir_line_id` | `uuid` | NULL | FK -> `material_issue_request_lines.id` |
| `purchase_order_line_id` | `uuid` | NULL | FK -> `purchase_order_lines.id` |
| `direct_mir_allocations_jsonb` | `jsonb` | NULL | — |
| `line_number` | `integer` | NOT NULL | — |
| `system_pack_code` | `text` | NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `dispatched_qty` | `numeric(18, 4)` | NOT NULL | — |
| `verified_received_qty` | `numeric(18, 4)` | NOT NULL | — |
| `damaged_or_short_qty` | `numeric(18, 4)` | NOT NULL | — |
| `line_remarks` | `varchar(1000)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `delivery_challans`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `dc_number` | `varchar(50)` | NOT NULL | — |
| `source_type` | `delivery_challan_source_type` | NOT NULL | — |
| `mir_id` | `uuid` | NULL | FK -> `material_issue_requests.id` |
| `purchase_order_id` | `uuid` | NULL | FK -> `purchase_orders.id` |
| `goods_receipt_id` | `uuid` | NULL | FK -> `goods_receipts.id` |
| `vendor_challan_number` | `varchar(100)` | NULL | — |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `warehouse_id` | `uuid` | NULL | FK -> `warehouses.id` |
| `site_location_id` | `uuid` | NULL | FK -> `stock_locations.id` |
| `status` | `delivery_challan_status` | NOT NULL | — |
| `dispatched_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `dispatched_at` | `timestamp with time zone` | NOT NULL | — |
| `transporter_name` | `varchar(160)` | NULL | — |
| `vehicle_number` | `varchar(50)` | NULL | — |
| `receiver_name` | `varchar(160)` | NULL | — |
| `pdf_storage_name` | `varchar(255)` | NULL | — |
| `pdf_checksum_sha256` | `varchar(64)` | NULL | — |
| `verified_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `verified_at` | `timestamp with time zone` | NULL | — |
| `is_warranty_cost` | `boolean` | NOT NULL | — |
| `pod_photo_storage_name` | `varchar(255)` | NULL | — |
| `pod_photo_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `pod_photo_checksum_sha256` | `varchar(64)` | NULL | — |
| `verification_notes` | `varchar(2000)` | NULL | — |
| `discrepancy_resolution_notes` | `varchar(2000)` | NULL | — |
| `owner_user_id` | `uuid` | NULL | FK -> `users.id` |
| `resolution_type` | `varchar(30)` | NULL | — |
| `replacement_dc_id` | `uuid` | NULL | — |
| `resolved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `resolved_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `discrepancy_reports`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `dc_id` | `uuid` | NOT NULL | FK -> `delivery_challans.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `warehouse_id` | `uuid` | NULL | FK -> `warehouses.id` |
| `owner_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `status` | `varchar(30)` | NOT NULL | — |
| `resolution_type` | `varchar(30)` | NULL | — |
| `replacement_dc_id` | `uuid` | NULL | FK -> `delivery_challans.id` |
| `discrepant_items_jsonb` | `jsonb` | NOT NULL | — |
| `resolution_notes` | `varchar(2000)` | NULL | — |
| `resolved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `resolved_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `goods_receipt_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `goods_receipt_id` | `uuid` | NOT NULL | FK -> `goods_receipts.id` |
| `purchase_order_line_id` | `uuid` | NOT NULL | FK -> `purchase_order_lines.id` |
| `line_number` | `integer` | NOT NULL | — |
| `delivered_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `accepted_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `rejected_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `rejection_reason` | `varchar(2000)` | NULL | — |
| `inspection_notes` | `varchar(2000)` | NULL | — |
| `inspected_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `inspected_at` | `timestamp with time zone` | NULL | — |
| `excess_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `excess_approval_reason` | `varchar(2000)` | NULL | — |
| `excess_approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `goods_receipts`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `purchase_order_id` | `uuid` | NOT NULL | FK -> `purchase_orders.id` |
| `grn_number` | `varchar(40)` | NOT NULL | — |
| `vendor_challan_number` | `varchar(100)` | NOT NULL | — |
| `vendor_challan_date` | `date` | NOT NULL | — |
| `received_at` | `timestamp with time zone` | NOT NULL | — |
| `received_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `status` | `goods_receipt_status` | NOT NULL | — |
| `delivery_location` | `varchar(500)` | NOT NULL | — |
| `vehicle_number` | `varchar(50)` | NULL | — |
| `transporter_name` | `varchar(160)` | NULL | — |
| `notes` | `varchar(2000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `material_issue_request_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `mir_id` | `uuid` | NOT NULL | FK -> `material_issue_requests.id` |
| `line_number` | `integer` | NOT NULL | — |
| `request_category` | `varchar(30)` | NOT NULL | — |
| `quotation_line_id` | `uuid` | NULL | FK -> `quotation_lines.id` |
| `variation_line_id` | `uuid` | NULL | FK -> `project_variation_lines.id` |
| `system_pack_code` | `text` | NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `unit_id` | `uuid` | NOT NULL | FK -> `units.id` |
| `requested_qty` | `numeric(18, 4)` | NOT NULL | — |
| `reserved_qty` | `numeric(18, 4)` | NOT NULL | — |
| `dispatched_qty` | `numeric(18, 4)` | NOT NULL | — |
| `direct_in_transit_qty` | `numeric(18, 4)` | NOT NULL | — |
| `direct_fulfilled_qty` | `numeric(18, 4)` | NOT NULL | — |
| `verified_received_qty` | `numeric(18, 4)` | NOT NULL | — |
| `damaged_or_short_qty` | `numeric(18, 4)` | NOT NULL | — |
| `reservation_id` | `uuid` | NULL | FK -> `stock_reservations.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `material_issue_requests`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `mir_number` | `varchar(50)` | NOT NULL | — |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `quotation_revision_id` | `uuid` | NULL | FK -> `quotation_revisions.id` |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `request_category` | `varchar(30)` | NOT NULL | — |
| `reason` | `text` | NULL | — |
| `non_consumable_exception_by` | `uuid` | NULL | FK -> `users.id` |
| `non_consumable_exception_reason` | `text` | NULL | — |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `is_warranty_cost` | `boolean` | NOT NULL | — |
| `status` | `material_issue_request_status` | NOT NULL | — |
| `project_structure_id` | `uuid` | NULL | FK -> `project_structures.id` |
| `project_floor_id` | `uuid` | NULL | FK -> `project_floors.id` |
| `requested_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `notes` | `varchar(2000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_requisition_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `requisition_id` | `uuid` | NOT NULL | FK -> `procurement_requisitions.id` |
| `boq_line_id` | `uuid` | NULL | FK -> `boq_lines.id` |
| `line_number` | `integer` | NOT NULL | — |
| `request_category` | `varchar(30)` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quotation_line_id` | `uuid` | NULL | FK -> `quotation_lines.id` |
| `variation_line_id` | `uuid` | NULL | FK -> `project_variation_lines.id` |
| `srr_id` | `uuid` | NULL | FK -> `store_replenishment_requests.id` |
| `item_code_snapshot` | `varchar(50)` | NOT NULL | — |
| `item_name_snapshot` | `varchar(160)` | NOT NULL | — |
| `brand_name_snapshot` | `varchar(120)` | NULL | — |
| `model_sku_snapshot` | `varchar(160)` | NULL | — |
| `specification_snapshot` | `varchar(2000)` | NOT NULL | — |
| `unit_id` | `uuid` | NOT NULL | FK -> `units.id` |
| `unit_symbol_snapshot` | `varchar(20)` | NOT NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `project_allocation_qty` | `numeric(18, 4)` | NOT NULL | — |
| `store_replenishment_qty` | `numeric(18, 4)` | NOT NULL | — |
| `destination_type` | `po_line_destination_type` | NOT NULL | — |
| `delivery_destination_type` | `text` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_requisitions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `boq_revision_id` | `uuid` | NULL | FK -> `boq_revisions.id` |
| `quotation_revision_id` | `uuid` | NULL | FK -> `quotation_revisions.id` |
| `requisition_number` | `varchar(40)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `request_category` | `varchar(30)` | NOT NULL | — |
| `reason` | `text` | NULL | — |
| `non_consumable_exception_by` | `uuid` | NULL | FK -> `users.id` |
| `non_consumable_exception_reason` | `text` | NULL | — |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `status` | `procurement_requisition_status` | NOT NULL | — |
| `buyer_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `purchase_manager_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `required_by` | `date` | NOT NULL | — |
| `delivery_location` | `varchar(500)` | NOT NULL | — |
| `delivery_destination_type` | `text` | NOT NULL | — |
| `delivery_warehouse_id` | `uuid` | NULL | FK -> `warehouses.id` |
| `notes` | `varchar(2000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_rfq_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `rfq_id` | `uuid` | NOT NULL | FK -> `procurement_rfqs.id` |
| `requisition_line_id` | `uuid` | NOT NULL | FK -> `procurement_requisition_lines.id` |
| `line_number` | `integer` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `item_code_snapshot` | `varchar(50)` | NOT NULL | — |
| `item_name_snapshot` | `varchar(160)` | NOT NULL | — |
| `specification_snapshot` | `varchar(2000)` | NOT NULL | — |
| `unit_id` | `uuid` | NOT NULL | FK -> `units.id` |
| `unit_symbol_snapshot` | `varchar(20)` | NOT NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_rfq_vendors`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `rfq_id` | `uuid` | NOT NULL | FK -> `procurement_rfqs.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_rfqs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `requisition_id` | `uuid` | NOT NULL | FK -> `procurement_requisitions.id` |
| `rfq_number` | `varchar(40)` | NOT NULL | — |
| `status` | `procurement_rfq_status` | NOT NULL | — |
| `response_due_date` | `date` | NOT NULL | — |
| `commercial_terms` | `varchar(2000)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_selection_decisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `comparison_id` | `uuid` | NOT NULL | FK -> `purchase_comparisons.id` |
| `selected_offer_id` | `uuid` | NOT NULL | FK -> `vendor_offers.id` |
| `selection_reason` | `varchar(2000)` | NOT NULL | — |
| `single_source_exception_reason` | `varchar(2000)` | NULL | — |
| `selected_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `selected_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_selection_line_awards`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `selection_decision_id` | `uuid` | NOT NULL | FK -> `procurement_selection_decisions.id` |
| `rfq_line_id` | `uuid` | NOT NULL | FK -> `procurement_rfq_lines.id` |
| `winning_vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `winning_offer_id` | `uuid` | NOT NULL | FK -> `vendor_offers.id` |
| `winning_offer_line_id` | `uuid` | NOT NULL | FK -> `vendor_offer_lines.id` |
| `awarded_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `selection_reason` | `varchar(2000)` | NOT NULL | — |
| `generated_po_id` | `uuid` | NULL | FK -> `purchase_orders.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `procurement_substitution_reviews`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `vendor_offer_line_id` | `uuid` | NOT NULL | FK -> `vendor_offer_lines.id` |
| `decision` | `substitution_decision` | NOT NULL | — |
| `reason` | `varchar(2000)` | NOT NULL | — |
| `reviewed_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `reviewed_at` | `timestamp with time zone` | NOT NULL | — |

### `purchase_order_dispatches`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `purchase_order_id` | `uuid` | NOT NULL | FK -> `purchase_orders.id` |
| `revision_id` | `uuid` | NOT NULL | FK -> `purchase_order_revisions.id` |
| `channel` | `purchase_order_dispatch_channel` | NOT NULL | — |
| `provider` | `varchar(40)` | NULL | — |
| `recipient_name` | `varchar(160)` | NOT NULL | — |
| `recipient_contact` | `varchar(320)` | NOT NULL | — |
| `status` | `purchase_order_dispatch_status` | NOT NULL | — |
| `provider_message_id` | `varchar(200)` | NULL | — |
| `sent_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `sent_at` | `timestamp with time zone` | NULL | — |
| `delivered_at` | `timestamp with time zone` | NULL | — |
| `error_message` | `varchar(1000)` | NULL | — |
| `provider_webhook_payload_json` | `jsonb` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `purchase_order_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `purchase_order_id` | `uuid` | NOT NULL | FK -> `purchase_orders.id` |
| `revision_id` | `uuid` | NOT NULL | FK -> `purchase_order_revisions.id` |
| `line_number` | `integer` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quotation_line_id` | `uuid` | NULL | FK -> `quotation_lines.id` |
| `variation_line_id` | `uuid` | NULL | FK -> `project_variation_lines.id` |
| `srr_id` | `uuid` | NULL | FK -> `store_replenishment_requests.id` |
| `item_code_snapshot` | `varchar(50)` | NOT NULL | — |
| `item_name_snapshot` | `varchar(160)` | NOT NULL | — |
| `brand_name_snapshot` | `varchar(120)` | NULL | — |
| `model_sku_snapshot` | `varchar(160)` | NULL | — |
| `specification_snapshot` | `varchar(2000)` | NOT NULL | — |
| `brand_offered` | `varchar(160)` | NOT NULL | — |
| `model_snapshot` | `varchar(160)` | NULL | — |
| `unit_id` | `uuid` | NOT NULL | FK -> `units.id` |
| `unit_symbol_snapshot` | `varchar(20)` | NOT NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `project_allocation_qty` | `numeric(18, 4)` | NOT NULL | — |
| `store_replenishment_qty` | `numeric(18, 4)` | NOT NULL | — |
| `allocated_received_qty` | `numeric(18, 4)` | NOT NULL | — |
| `store_received_qty` | `numeric(18, 4)` | NOT NULL | — |
| `destination_type` | `po_line_destination_type` | NOT NULL | — |
| `unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `tax_percent` | `numeric(5, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `line_total` | `numeric(18, 2)` | NOT NULL | — |
| `received_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `accepted_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `rejected_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `short_closed_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `requisition_line_id` | `uuid` | NULL | FK -> `procurement_requisition_lines.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `purchase_order_revisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `purchase_order_id` | `uuid` | NOT NULL | FK -> `purchase_orders.id` |
| `revision_number` | `integer` | NOT NULL | — |
| `status` | `purchase_order_revision_status` | NOT NULL | — |
| `subtotal` | `numeric(18, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `grand_total` | `numeric(18, 2)` | NOT NULL | — |
| `change_reason` | `varchar(2000)` | NULL | — |
| `prepared_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `submitted_at` | `timestamp with time zone` | NULL | — |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `approval_notes` | `varchar(2000)` | NULL | — |
| `issued_at` | `timestamp with time zone` | NULL | — |
| `issued_pdf_storage_id` | `varchar(255)` | NULL | — |
| `issued_pdf_checksum` | `varchar(64)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `purchase_orders`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `requisition_id` | `uuid` | NULL | FK -> `procurement_requisitions.id` |
| `po_number` | `varchar(40)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `status` | `purchase_order_status` | NOT NULL | — |
| `currency` | `varchar(3)` | NOT NULL | — |
| `payment_terms` | `varchar(1000)` | NOT NULL | — |
| `delivery_terms` | `varchar(1000)` | NOT NULL | — |
| `delivery_location` | `varchar(500)` | NOT NULL | — |
| `delivery_due_date` | `date` | NULL | — |
| `billing_address` | `varchar(500)` | NULL | — |
| `shipping_address` | `varchar(500)` | NULL | — |
| `notes` | `varchar(2000)` | NULL | — |
| `current_revision_number` | `integer` | NOT NULL | — |
| `subtotal` | `numeric(18, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `grand_total` | `numeric(18, 2)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `short_closed_at` | `timestamp with time zone` | NULL | — |
| `short_closed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `short_close_reason` | `varchar(2000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_balances`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `location_id` | `uuid` | NOT NULL | FK -> `stock_locations.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quantity_on_hand` | `numeric(18, 4)` | NOT NULL | — |
| `quantity_reserved` | `numeric(18, 4)` | NOT NULL | — |
| `last_movement_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_document_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `stock_document_id` | `uuid` | NOT NULL | FK -> `stock_documents.id` |
| `line_number` | `integer` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `unit_rate` | `numeric(18, 2)` | NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_documents`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `document_number` | `varchar(50)` | NOT NULL | — |
| `document_type` | `stock_document_type` | NOT NULL | — |
| `status` | `stock_document_status` | NOT NULL | — |
| `source_warehouse_id` | `uuid` | NULL | FK -> `warehouses.id` |
| `destination_warehouse_id` | `uuid` | NULL | FK -> `warehouses.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `reference_number` | `varchar(100)` | NULL | — |
| `document_date` | `date` | NOT NULL | — |
| `notes` | `varchar(2000)` | NULL | — |
| `posted_at` | `timestamp with time zone` | NULL | — |
| `posted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_ledger_entries`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `entry_number` | `varchar(50)` | NOT NULL | — |
| `posting_date` | `timestamp with time zone` | NOT NULL | — |
| `source_type` | `stock_ledger_source_type` | NOT NULL | — |
| `source_id` | `uuid` | NOT NULL | — |
| `source_reference` | `varchar(120)` | NOT NULL | — |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `location_id` | `uuid` | NOT NULL | FK -> `stock_locations.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `direction` | `stock_ledger_direction` | NOT NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `balance_before` | `numeric(18, 4)` | NOT NULL | — |
| `balance_after` | `numeric(18, 4)` | NOT NULL | — |
| `unit_cost` | `numeric(18, 2)` | NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `posted_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_locations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `code` | `varchar(50)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `location_type` | `stock_location_type` | NOT NULL | — |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `is_active` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_reservations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `reservation_number` | `varchar(50)` | NOT NULL | — |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `boq_line_id` | `uuid` | NULL | FK -> `boq_lines.id` |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quantity_reserved` | `numeric(18, 4)` | NOT NULL | — |
| `quantity_issued` | `numeric(18, 4)` | NOT NULL | — |
| `status` | `stock_reservation_status` | NOT NULL | — |
| `reserved_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `notes` | `varchar(1000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_transfer_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `transfer_id` | `uuid` | NOT NULL | FK -> `stock_transfers.id` |
| `line_number` | `integer` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `dispatched_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `received_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `stock_transfers`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `transfer_number` | `varchar(50)` | NOT NULL | — |
| `status` | `stock_transfer_status` | NOT NULL | — |
| `source_warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `destination_warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `challan_number` | `varchar(100)` | NULL | — |
| `vehicle_number` | `varchar(50)` | NULL | — |
| `transporter_name` | `varchar(160)` | NULL | — |
| `dispatched_at` | `timestamp with time zone` | NULL | — |
| `dispatched_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `received_at` | `timestamp with time zone` | NULL | — |
| `received_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `notes` | `varchar(2000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `store_replenishment_requests`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `srr_number` | `varchar(50)` | NOT NULL | — |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `requested_qty` | `numeric(18, 4)` | NOT NULL | — |
| `current_free_qty` | `numeric(18, 4)` | NOT NULL | — |
| `min_stock` | `numeric(18, 4)` | NOT NULL | — |
| `max_stock` | `numeric(18, 4)` | NOT NULL | — |
| `status` | `replenishment_request_status` | NOT NULL | — |
| `linked_po_id` | `uuid` | NULL | FK -> `purchase_orders.id` |
| `requested_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `notes` | `varchar(2000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `supplier_return_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `supplier_return_id` | `uuid` | NOT NULL | FK -> `supplier_returns.id` |
| `goods_receipt_line_id` | `uuid` | NOT NULL | FK -> `goods_receipt_lines.id` |
| `purchase_order_line_id` | `uuid` | NOT NULL | FK -> `purchase_order_lines.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `return_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `replacement_received_quantity` | `numeric(18, 4)` | NOT NULL | — |
| `remarks` | `varchar(2000)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `supplier_returns`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `rtv_number` | `varchar(40)` | NOT NULL | — |
| `purchase_order_id` | `uuid` | NOT NULL | FK -> `purchase_orders.id` |
| `goods_receipt_id` | `uuid` | NOT NULL | FK -> `goods_receipts.id` |
| `vendor_id` | `uuid` | NOT NULL | FK -> `vendors.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `status` | `supplier_return_status` | NOT NULL | — |
| `resolution_type` | `supplier_return_resolution_type` | NOT NULL | — |
| `transporter_name` | `varchar(160)` | NULL | — |
| `vehicle_number` | `varchar(50)` | NULL | — |
| `dispatch_date` | `date` | NULL | — |
| `reason` | `varchar(2000)` | NOT NULL | — |
| `credit_note_reference` | `varchar(160)` | NULL | — |
| `settled_at` | `timestamp with time zone` | NULL | — |
| `pdf_storage_name` | `varchar(255)` | NULL | — |
| `pdf_checksum_sha256` | `varchar(64)` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `warehouse_item_thresholds`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `min_stock` | `numeric(18, 4)` | NOT NULL | — |
| `max_stock` | `numeric(18, 4)` | NOT NULL | — |
| `low_stock_alert_active` | `boolean` | NOT NULL | — |
| `low_stock_alert_sent_at` | `timestamp with time zone` | NULL | — |
| `updated_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `warehouses`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(40)` | NOT NULL | — |
| `name` | `varchar(160)` | NOT NULL | — |
| `warehouse_type` | `warehouse_type` | NOT NULL | — |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `address_line1` | `varchar(255)` | NOT NULL | — |
| `city` | `varchar(100)` | NOT NULL | — |
| `state` | `varchar(100)` | NOT NULL | — |
| `postal_code` | `varchar(20)` | NULL | — |
| `in_charge_user_id` | `uuid` | NULL | FK -> `users.id` |
| `is_active` | `integer` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

## Execution & Quality

```mermaid
erDiagram
  BOQ_REVISIONS ||--o{ PROJECT_VARIATIONS : "revised_boq_revision_id"
  COMPANIES ||--o{ DAILY_PROGRESS_REPORTS : "company_id"
  COMPANIES ||--o{ DAILY_REPORT_MATERIAL_CONSUMPTION : "company_id"
  COMPANIES ||--o{ DAILY_REPORT_REVISIONS : "company_id"
  COMPANIES ||--o{ DAILY_REPORT_TASK_PROGRESS : "company_id"
  COMPANIES ||--o{ PROJECT_APPLIED_PACKS : "company_id"
  COMPANIES ||--o{ PROJECT_DELAYS : "company_id"
  COMPANIES ||--o{ PROJECT_EXPENSES : "company_id"
  COMPANIES ||--o{ PROJECT_FLOORS : "company_id"
  COMPANIES ||--o{ PROJECT_HANDOVER_DOCUMENTS : "company_id"
  COMPANIES ||--o{ PROJECT_HANDOVER_RECORDS : "company_id"
  COMPANIES ||--o{ PROJECT_MILESTONES : "company_id"
  COMPANIES ||--o{ PROJECT_PAYMENT_MILESTONES : "company_id"
  COMPANIES ||--o{ PROJECT_PRIVATE_FILES : "company_id"
  COMPANIES ||--o{ PROJECT_PUNCH_ITEMS : "company_id"
  COMPANIES ||--o{ PROJECT_REVIEW_DELEGATES : "company_id"
  COMPANIES ||--o{ PROJECT_STRUCTURES : "company_id"
  COMPANIES ||--o{ PROJECT_SYSTEM_PACKS : "company_id"
  COMPANIES ||--o{ PROJECT_TASKS : "company_id"
  COMPANIES ||--o{ PROJECT_VARIATIONS : "company_id"
  COMPANIES ||--o{ PROJECT_VARIATION_LINES : "company_id"
  COMPANIES ||--o{ QUALITY_CHECKLIST_TEMPLATES : "company_id"
  COMPANIES ||--o{ QUALITY_INSPECTIONS : "company_id"
  COMPANIES ||--o{ QUALITY_TEST_REPORTS : "company_id"
  CREDIT_NOTES ||--o{ PROJECT_PAYMENT_MILESTONES : "credit_note_id"
  DAILY_PROGRESS_REPORTS ||--o{ DAILY_REPORT_REVISIONS : "daily_report_id"
  DAILY_REPORT_REVISIONS ||--o{ DAILY_REPORT_MATERIAL_CONSUMPTION : "daily_report_revision_id"
  DAILY_REPORT_REVISIONS ||--o{ DAILY_REPORT_TASK_PROGRESS : "daily_report_revision_id"
  DESIGN_PACKAGE_REVISIONS ||--o{ PROJECT_VARIATIONS : "revised_design_revision_id"
  INVOICES ||--o{ PROJECT_PAYMENT_MILESTONES : "invoice_id"
  ITEMS ||--o{ DAILY_REPORT_MATERIAL_CONSUMPTION : "item_id"
  ITEMS ||--o{ PROJECT_VARIATION_LINES : "item_id"
  ITEM_BRAND_OFFERINGS ||--o{ DAILY_REPORT_MATERIAL_CONSUMPTION : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ PROJECT_VARIATION_LINES : "brand_offering_id"
  PROJECTS ||--o{ DAILY_PROGRESS_REPORTS : "project_id"
  PROJECTS ||--o{ DAILY_REPORT_MATERIAL_CONSUMPTION : "project_id"
  PROJECTS ||--o{ PROJECT_APPLIED_PACKS : "project_id"
  PROJECTS ||--o{ PROJECT_DELAYS : "project_id"
  PROJECTS ||--o{ PROJECT_EXPENSES : "project_id"
  PROJECTS ||--o{ PROJECT_FLOORS : "project_id"
  PROJECTS ||--o{ PROJECT_HANDOVER_DOCUMENTS : "project_id"
  PROJECTS ||--o{ PROJECT_HANDOVER_RECORDS : "project_id"
  PROJECTS ||--o{ PROJECT_MILESTONES : "project_id"
  PROJECTS ||--o{ PROJECT_PAYMENT_MILESTONES : "project_id"
  PROJECTS ||--o{ PROJECT_PRIVATE_FILES : "project_id"
  PROJECTS ||--o{ PROJECT_PUNCH_ITEMS : "project_id"
  PROJECTS ||--o{ PROJECT_REVIEW_DELEGATES : "project_id"
  PROJECTS ||--o{ PROJECT_STRUCTURES : "project_id"
  PROJECTS ||--o{ PROJECT_TASKS : "project_id"
  PROJECTS ||--o{ PROJECT_VARIATIONS : "project_id"
  PROJECTS ||--o{ QUALITY_INSPECTIONS : "project_id"
  PROJECTS ||--o{ QUALITY_TEST_REPORTS : "project_id"
  PROJECT_DELAYS ||--o{ PROJECT_TASKS : "linked_delay_id"
  PROJECT_FLOORS ||--o{ DAILY_PROGRESS_REPORTS : "project_floor_id"
  PROJECT_FLOORS ||--o{ PROJECT_PUNCH_ITEMS : "project_floor_id"
  PROJECT_FLOORS ||--o{ PROJECT_TASKS : "project_floor_id"
  PROJECT_FLOORS ||--o{ QUALITY_INSPECTIONS : "project_floor_id"
  PROJECT_FLOORS ||--o{ QUALITY_TEST_REPORTS : "project_floor_id"
  PROJECT_HANDOVER_RECORDS ||--o{ PROJECT_HANDOVER_DOCUMENTS : "handover_record_id"
  PROJECT_MILESTONES ||--o{ PROJECT_DELAYS : "affected_milestone_id"
  PROJECT_MILESTONES ||--o{ PROJECT_PAYMENT_MILESTONES : "linked_milestone_id"
  PROJECT_MILESTONES ||--o{ PROJECT_TASKS : "milestone_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_DELAYS : "eot_evidence_file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_EXPENSES : "receipt_file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_HANDOVER_DOCUMENTS : "file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_HANDOVER_RECORDS : "clearance_certificate_file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_HANDOVER_RECORDS : "completion_document_file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_HANDOVER_RECORDS : "noc_file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_PUNCH_ITEMS : "photo_file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_PUNCH_ITEMS : "rectification_photo_file_id"
  PROJECT_PRIVATE_FILES ||--o{ PROJECT_VARIATIONS : "customer_evidence_file_id"
  PROJECT_PRIVATE_FILES ||--o{ QUALITY_TEST_REPORTS : "certificate_file_id"
  PROJECT_STRUCTURES ||--o{ DAILY_PROGRESS_REPORTS : "project_structure_id"
  PROJECT_STRUCTURES ||--o{ PROJECT_FLOORS : "project_structure_id"
  PROJECT_STRUCTURES ||--o{ PROJECT_PUNCH_ITEMS : "project_structure_id"
  PROJECT_STRUCTURES ||--o{ PROJECT_TASKS : "project_structure_id"
  PROJECT_STRUCTURES ||--o{ QUALITY_INSPECTIONS : "project_structure_id"
  PROJECT_STRUCTURES ||--o{ QUALITY_TEST_REPORTS : "project_structure_id"
  PROJECT_SYSTEM_PACKS o|--o{ PROJECT_SYSTEM_PACKS : "cloned_from_pack_id"
  PROJECT_SYSTEM_PACKS ||--o{ PROJECT_APPLIED_PACKS : "pack_id"
  PROJECT_SYSTEM_PACKS ||--o{ PROJECT_MILESTONES : "source_pack_id"
  PROJECT_SYSTEM_PACKS ||--o{ PROJECT_SYSTEM_PACK_TASKS : "pack_id"
  PROJECT_SYSTEM_PACKS ||--o{ PROJECT_TASKS : "source_pack_id"
  PROJECT_SYSTEM_PACK_TASKS ||--o{ PROJECT_TASKS : "source_pack_task_id"
  PROJECT_TASKS o|--o{ PROJECT_TASKS : "depends_on_task_id"
  PROJECT_TASKS ||--o{ DAILY_REPORT_TASK_PROGRESS : "task_id"
  PROJECT_TASKS ||--o{ PROJECT_DELAYS : "task_id"
  PROJECT_TASKS ||--o{ QUALITY_TEST_REPORTS : "linked_task_id"
  PROJECT_VARIATIONS ||--o{ PROJECT_PAYMENT_MILESTONES : "variation_id"
  PROJECT_VARIATIONS ||--o{ PROJECT_VARIATION_LINES : "variation_id"
  QUALITY_CHECKLIST_TEMPLATES ||--o{ QUALITY_INSPECTIONS : "template_id"
  QUALITY_INSPECTIONS ||--o{ PROJECT_PUNCH_ITEMS : "inspection_id"
  QUALITY_INSPECTIONS ||--o{ PROJECT_PUNCH_ITEMS : "retest_inspection_id"
  QUALITY_INSPECTIONS ||--o{ PROJECT_PUNCH_ITEMS : "source_inspection_id"
  QUALITY_INSPECTIONS ||--o{ QUALITY_TEST_REPORTS : "inspection_id"
  QUALITY_TEST_REPORTS ||--o{ PROJECT_PUNCH_ITEMS : "retest_test_report_id"
  QUALITY_TEST_REPORTS ||--o{ PROJECT_PUNCH_ITEMS : "source_test_report_id"
  SITE_FLOORS ||--o{ PROJECT_FLOORS : "site_floor_id"
  SITE_STRUCTURES ||--o{ PROJECT_STRUCTURES : "site_structure_id"
  STOCK_LEDGER_ENTRIES ||--o{ DAILY_REPORT_MATERIAL_CONSUMPTION : "stock_ledger_entry_id"
  UNITS ||--o{ PROJECT_VARIATION_LINES : "unit_id"
  USERS ||--o{ DAILY_PROGRESS_REPORTS : "cancelled_by"
  USERS ||--o{ DAILY_PROGRESS_REPORTS : "reviewed_by_user_id"
  USERS ||--o{ DAILY_PROGRESS_REPORTS : "site_engineer_user_id"
  USERS ||--o{ DAILY_REPORT_REVISIONS : "submitted_by_user_id"
  USERS ||--o{ PROJECT_APPLIED_PACKS : "applied_by"
  USERS ||--o{ PROJECT_DELAYS : "cancelled_by"
  USERS ||--o{ PROJECT_DELAYS : "eot_approved_by"
  USERS ||--o{ PROJECT_DELAYS : "reported_by_user_id"
  USERS ||--o{ PROJECT_DELAYS : "reviewed_by_user_id"
  USERS ||--o{ PROJECT_EXPENSES : "approved_by_user_id"
  USERS ||--o{ PROJECT_EXPENSES : "cancelled_by"
  USERS ||--o{ PROJECT_EXPENSES : "submitted_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_DOCUMENTS : "accepted_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_DOCUMENTS : "uploaded_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_DOCUMENTS : "waiver_approved_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "clearance_accepted_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "clearance_uploaded_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "closure_exception_approved_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "completed_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "completion_accepted_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "completion_uploaded_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "ld_decided_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "noc_accepted_by_user_id"
  USERS ||--o{ PROJECT_HANDOVER_RECORDS : "noc_uploaded_by_user_id"
  USERS ||--o{ PROJECT_MILESTONES : "cancelled_by"
  USERS ||--o{ PROJECT_PRIVATE_FILES : "uploaded_by_user_id"
  USERS ||--o{ PROJECT_PUNCH_ITEMS : "assigned_to_user_id"
  USERS ||--o{ PROJECT_PUNCH_ITEMS : "cancelled_by"
  USERS ||--o{ PROJECT_PUNCH_ITEMS : "closed_by_user_id"
  USERS ||--o{ PROJECT_PUNCH_ITEMS : "reported_by_user_id"
  USERS ||--o{ PROJECT_REVIEW_DELEGATES : "created_by_user_id"
  USERS ||--o{ PROJECT_REVIEW_DELEGATES : "delegate_user_id"
  USERS ||--o{ PROJECT_REVIEW_DELEGATES : "delegator_user_id"
  USERS ||--o{ PROJECT_REVIEW_DELEGATES : "revoked_by_user_id"
  USERS ||--o{ PROJECT_TASKS : "assigned_user_id"
  USERS ||--o{ PROJECT_TASKS : "cancelled_by"
  USERS ||--o{ PROJECT_VARIATIONS : "cancelled_by"
  USERS ||--o{ PROJECT_VARIATIONS : "design_reviewed_by_user_id"
  USERS ||--o{ PROJECT_VARIATIONS : "initiator_user_id"
  USERS ||--o{ QUALITY_INSPECTIONS : "inspector_user_id"
  USERS ||--o{ QUALITY_INSPECTIONS : "reviewed_by_user_id"
  USERS ||--o{ QUALITY_TEST_REPORTS : "conducted_by_user_id"
```

### `daily_progress_reports`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `report_number` | `varchar(50)` | NOT NULL | — |
| `report_date` | `date` | NOT NULL | — |
| `work_area_or_shift` | `varchar(80)` | NOT NULL | — |
| `project_structure_id` | `uuid` | NULL | FK -> `project_structures.id` |
| `project_floor_id` | `uuid` | NULL | FK -> `project_floors.id` |
| `site_engineer_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `status` | `varchar(30)` | NOT NULL | — |
| `current_revision_number` | `integer` | NOT NULL | — |
| `submitted_at` | `timestamp with time zone` | NULL | — |
| `reviewed_at` | `timestamp with time zone` | NULL | — |
| `reviewed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `review_notes` | `varchar(1000)` | NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancelled_by` | `uuid` | NULL | FK -> `users.id` |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `daily_report_material_consumption`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `daily_report_revision_id` | `uuid` | NOT NULL | FK -> `daily_report_revisions.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quantity_consumed` | `numeric(14, 4)` | NOT NULL | — |
| `notes` | `varchar(500)` | NULL | — |
| `stock_ledger_entry_id` | `uuid` | NULL | FK -> `stock_ledger_entries.id` |
| `is_reversed` | `boolean` | NOT NULL | — |
| `unique_consumption_key` | `varchar(150)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `daily_report_revisions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `daily_report_id` | `uuid` | NOT NULL | FK -> `daily_progress_reports.id` |
| `revision_number` | `integer` | NOT NULL | — |
| `weather_condition` | `varchar(50)` | NOT NULL | — |
| `work_summary` | `varchar(2000)` | NOT NULL | — |
| `obstacles_encountered` | `varchar(1000)` | NULL | — |
| `corrective_actions` | `varchar(1000)` | NULL | — |
| `general_notes` | `varchar(1000)` | NULL | — |
| `manpower_count` | `integer` | NOT NULL | — |
| `manpower_details` | `jsonb` | NOT NULL | — |
| `equipment_details` | `jsonb` | NOT NULL | — |
| `site_photos` | `jsonb` | NOT NULL | — |
| `submitted_at` | `timestamp with time zone` | NOT NULL | — |
| `submitted_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `daily_report_task_progress`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `daily_report_revision_id` | `uuid` | NOT NULL | FK -> `daily_report_revisions.id` |
| `task_id` | `uuid` | NOT NULL | FK -> `project_tasks.id` |
| `work_completed_today` | `varchar(500)` | NOT NULL | — |
| `progress_percentage` | `integer` | NOT NULL | — |
| `quantity_completed_today` | `numeric(14, 4)` | NOT NULL | — |
| `unit_symbol` | `varchar(20)` | NULL | — |
| `notes` | `varchar(500)` | NULL | — |

### `project_applied_packs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `pack_id` | `uuid` | NOT NULL | FK -> `project_system_packs.id` |
| `pack_version` | `integer` | NOT NULL | — |
| `applied_by` | `uuid` | NOT NULL | FK -> `users.id` |
| `applied_at` | `timestamp with time zone` | NOT NULL | — |

### `project_delays`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `task_id` | `uuid` | NULL | FK -> `project_tasks.id` |
| `affected_milestone_id` | `uuid` | NULL | FK -> `project_milestones.id` |
| `cascade_applied` | `boolean` | NOT NULL | — |
| `applied_shifts_jsonb` | `jsonb` | NOT NULL | — |
| `is_eot_request` | `boolean` | NOT NULL | — |
| `eot_evidence_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `eot_approved_by` | `uuid` | NULL | FK -> `users.id` |
| `eot_approved_at` | `timestamp with time zone` | NULL | — |
| `is_reversed` | `boolean` | NOT NULL | — |
| `delay_number` | `varchar(50)` | NOT NULL | — |
| `reason_category` | `varchar(40)` | NOT NULL | — |
| `responsible_party` | `varchar(30)` | NOT NULL | — |
| `delay_days` | `integer` | NOT NULL | — |
| `original_target_date` | `date` | NOT NULL | — |
| `revised_target_date` | `date` | NOT NULL | — |
| `impact_description` | `varchar(1000)` | NOT NULL | — |
| `mitigation_plan` | `varchar(1000)` | NOT NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `reported_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `reviewed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `reviewed_at` | `timestamp with time zone` | NULL | — |
| `review_notes` | `varchar(1000)` | NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancelled_by` | `uuid` | NULL | FK -> `users.id` |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_expenses`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `expense_number` | `varchar(50)` | NOT NULL | — |
| `category` | `varchar(40)` | NOT NULL | — |
| `amount` | `numeric(14, 2)` | NOT NULL | — |
| `expense_date` | `date` | NOT NULL | — |
| `description` | `varchar(1000)` | NOT NULL | — |
| `receipt_file_url` | `varchar(500)` | NULL | — |
| `receipt_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `payment_mode` | `varchar(30)` | NOT NULL | — |
| `linked_vendor_bill_id` | `uuid` | NULL | — |
| `approval_threshold_tier` | `varchar(30)` | NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `submitted_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `review_notes` | `varchar(1000)` | NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancelled_by` | `uuid` | NULL | FK -> `users.id` |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_floors`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `project_structure_id` | `uuid` | NOT NULL | FK -> `project_structures.id` |
| `site_floor_id` | `uuid` | NOT NULL | FK -> `site_floors.id` |
| `name_snapshot` | `text` | NOT NULL | — |
| `floor_type` | `text` | NOT NULL | — |
| `level_index` | `integer` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `is_in_scope` | `boolean` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_handover_documents`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `handover_record_id` | `uuid` | NOT NULL | FK -> `project_handover_records.id` |
| `document_type` | `varchar(30)` | NOT NULL | — |
| `version_number` | `integer` | NOT NULL | — |
| `is_current` | `boolean` | NOT NULL | — |
| `document_number` | `varchar(100)` | NULL | — |
| `issuer_or_signatory` | `varchar(200)` | NULL | — |
| `document_date` | `date` | NULL | — |
| `expiry_date` | `date` | NULL | — |
| `file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `review_status` | `varchar(30)` | NOT NULL | — |
| `review_notes` | `text` | NULL | — |
| `uploaded_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `accepted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `accepted_at` | `timestamp with time zone` | NULL | — |
| `waiver_reason` | `text` | NULL | — |
| `waiver_approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `waiver_approved_at` | `timestamp with time zone` | NULL | — |
| `is_locked` | `boolean` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_handover_records`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `status` | `varchar(30)` | NOT NULL | — |
| `clearance_certificate_number` | `varchar(100)` | NULL | — |
| `clearance_certificate_issuer` | `varchar(200)` | NULL | — |
| `clearance_certificate_date` | `date` | NULL | — |
| `clearance_certificate_file_url` | `varchar(500)` | NULL | — |
| `clearance_certificate_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `clearance_certificate_status` | `varchar(30)` | NOT NULL | — |
| `clearance_uploaded_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `clearance_accepted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `clearance_accepted_at` | `timestamp with time zone` | NULL | — |
| `noc_number` | `varchar(100)` | NULL | — |
| `noc_issuer` | `varchar(200)` | NULL | — |
| `noc_date` | `date` | NULL | — |
| `noc_expiry_date` | `date` | NULL | — |
| `noc_file_url` | `varchar(500)` | NULL | — |
| `noc_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `noc_status` | `varchar(30)` | NOT NULL | — |
| `noc_uploaded_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `noc_accepted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `noc_accepted_at` | `timestamp with time zone` | NULL | — |
| `noc_expiry_alert_60d_sent_at` | `timestamp with time zone` | NULL | — |
| `noc_expiry_alert_30d_sent_at` | `timestamp with time zone` | NULL | — |
| `completion_document_number` | `varchar(100)` | NULL | — |
| `completion_signatory_name` | `varchar(200)` | NULL | — |
| `completion_date` | `date` | NULL | — |
| `completion_document_file_url` | `varchar(500)` | NULL | — |
| `completion_document_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `completion_document_status` | `varchar(30)` | NOT NULL | — |
| `completion_uploaded_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `completion_accepted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `completion_accepted_at` | `timestamp with time zone` | NULL | — |
| `is_locked` | `boolean` | NOT NULL | — |
| `required_test_types_jsonb` | `jsonb` | NOT NULL | — |
| `operational_completion_date` | `timestamp with time zone` | NULL | — |
| `completed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `completion_notes` | `varchar(2000)` | NULL | — |
| `ld_decision` | `varchar(20)` | NOT NULL | — |
| `ld_amount` | `numeric(18, 2)` | NULL | — |
| `ld_notes` | `text` | NULL | — |
| `ld_decided_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `ld_decided_at` | `timestamp with time zone` | NULL | — |
| `commercial_closure_date` | `timestamp with time zone` | NULL | — |
| `commercial_closure_notes` | `varchar(2000)` | NULL | — |
| `closure_exception_reason` | `text` | NULL | — |
| `closure_exception_approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `closure_reconciliation_snapshot` | `jsonb` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_milestones`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `source_pack_id` | `uuid` | NULL | FK -> `project_system_packs.id` |
| `milestone_number` | `varchar(40)` | NOT NULL | — |
| `name` | `varchar(200)` | NOT NULL | — |
| `description` | `varchar(1000)` | NULL | — |
| `target_date` | `date` | NOT NULL | — |
| `actual_date` | `date` | NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `progress_weight` | `numeric(5, 2)` | NOT NULL | — |
| `billing_percentage` | `numeric(5, 2)` | NOT NULL | — |
| `billing_status` | `varchar(30)` | NOT NULL | — |
| `billing_ready_at` | `timestamp with time zone` | NULL | — |
| `order_index` | `integer` | NOT NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancelled_by` | `uuid` | NULL | FK -> `users.id` |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_payment_milestones`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `row_type` | `project_payment_schedule_row_type` | NOT NULL | — |
| `title` | `text` | NOT NULL | — |
| `order_index` | `integer` | NOT NULL | — |
| `billing_percentage` | `numeric(5, 2)` | NOT NULL | — |
| `amount` | `numeric(18, 2)` | NOT NULL | — |
| `non_cash_amount` | `numeric(18, 2)` | NOT NULL | — |
| `cash_amount` | `numeric(18, 2)` | NOT NULL | — |
| `trigger_type` | `project_payment_schedule_trigger_type` | NOT NULL | — |
| `linked_milestone_id` | `uuid` | NULL | FK -> `project_milestones.id` |
| `needs_trigger_relink` | `boolean` | NOT NULL | — |
| `required_gate_type` | `text` | NULL | — |
| `variation_id` | `uuid` | NULL | FK -> `project_variations.id` |
| `billing_status` | `project_payment_schedule_billing_status` | NOT NULL | — |
| `invoice_id` | `uuid` | NULL | FK -> `invoices.id` |
| `superseded_invoice_ids` | `uuid[]` | NOT NULL | — |
| `credit_note_id` | `uuid` | NULL | FK -> `credit_notes.id` |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_private_files`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `category` | `varchar(50)` | NOT NULL | — |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(120)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `uploaded_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `project_punch_items`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `inspection_id` | `uuid` | NULL | FK -> `quality_inspections.id` |
| `source_inspection_id` | `uuid` | NULL | FK -> `quality_inspections.id` |
| `source_test_report_id` | `uuid` | NULL | FK -> `quality_test_reports.id` |
| `retest_inspection_id` | `uuid` | NULL | FK -> `quality_inspections.id` |
| `retest_test_report_id` | `uuid` | NULL | FK -> `quality_test_reports.id` |
| `item_number` | `varchar(50)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `description` | `varchar(1000)` | NOT NULL | — |
| `location` | `varchar(200)` | NOT NULL | — |
| `project_structure_id` | `uuid` | NULL | FK -> `project_structures.id` |
| `project_floor_id` | `uuid` | NULL | FK -> `project_floors.id` |
| `severity` | `varchar(30)` | NOT NULL | — |
| `is_dlp_item` | `boolean` | NOT NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `assigned_to_user_id` | `uuid` | NULL | FK -> `users.id` |
| `due_date` | `date` | NULL | — |
| `photo_url` | `varchar(500)` | NULL | — |
| `photo_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `rectified_at` | `timestamp with time zone` | NULL | — |
| `rectification_notes` | `varchar(1000)` | NULL | — |
| `rectification_photo_url` | `varchar(500)` | NULL | — |
| `rectification_photo_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `closed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `closed_at` | `timestamp with time zone` | NULL | — |
| `closure_remarks` | `varchar(1000)` | NULL | — |
| `reported_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancelled_by` | `uuid` | NULL | FK -> `users.id` |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_review_delegates`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `delegator_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `delegate_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `permission_code` | `varchar(120)` | NOT NULL | — |
| `valid_from` | `timestamp with time zone` | NOT NULL | — |
| `valid_to` | `timestamp with time zone` | NOT NULL | — |
| `reason` | `text` | NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `revoked_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `revoked_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_structures`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `site_structure_id` | `uuid` | NOT NULL | FK -> `site_structures.id` |
| `name_snapshot` | `text` | NOT NULL | — |
| `structure_type` | `text` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `is_in_scope` | `boolean` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_system_pack_tasks`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `pack_id` | `uuid` | NOT NULL | FK -> `project_system_packs.id` |
| `code` | `varchar(50)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `task_type` | `project_pack_task_type` | NOT NULL | — |
| `default_role` | `text` | NULL | — |
| `duration_days` | `integer` | NOT NULL | — |
| `order_index` | `integer` | NOT NULL | — |
| `depends_on_task_codes` | `text[]` | NOT NULL | — |
| `requires_pack_codes` | `text[]` | NOT NULL | — |
| `default_weightage` | `numeric(5, 2)` | NOT NULL | — |
| `required_test_types` | `text[]` | NOT NULL | — |
| `auto_hook_type` | `text` | NULL | — |
| `is_external_wait` | `boolean` | NOT NULL | — |
| `external_wait_party` | `text` | NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_system_packs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NULL | FK -> `companies.id` |
| `cloned_from_pack_id` | `uuid` | NULL | FK -> `project_system_packs.id` |
| `code` | `varchar(50)` | NOT NULL | — |
| `name` | `varchar(150)` | NOT NULL | — |
| `description` | `text` | NULL | — |
| `is_core` | `boolean` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `version` | `integer` | NOT NULL | — |
| `order_index` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_tasks`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `milestone_id` | `uuid` | NULL | FK -> `project_milestones.id` |
| `project_structure_id` | `uuid` | NULL | FK -> `project_structures.id` |
| `project_floor_id` | `uuid` | NULL | FK -> `project_floors.id` |
| `depends_on_task_id` | `uuid` | NULL | FK -> `project_tasks.id` |
| `source_pack_id` | `uuid` | NULL | FK -> `project_system_packs.id` |
| `source_pack_task_id` | `uuid` | NULL | FK -> `project_system_pack_tasks.id` |
| `task_number` | `varchar(40)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `description` | `varchar(1000)` | NULL | — |
| `task_type` | `text` | NOT NULL | — |
| `progress_source` | `project_task_progress_source` | NOT NULL | — |
| `required_test_types` | `text[]` | NOT NULL | — |
| `auto_hook_type` | `text` | NULL | — |
| `is_external_wait` | `boolean` | NOT NULL | — |
| `external_wait_party` | `text` | NULL | — |
| `linked_delay_id` | `uuid` | NULL | FK -> `project_delays.id` |
| `assigned_user_id` | `uuid` | NULL | FK -> `users.id` |
| `planned_start_date` | `date` | NOT NULL | — |
| `planned_end_date` | `date` | NOT NULL | — |
| `actual_start_date` | `date` | NULL | — |
| `actual_end_date` | `date` | NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `progress_percentage` | `integer` | NOT NULL | — |
| `weightage` | `numeric(5, 2)` | NOT NULL | — |
| `planned_quantity` | `numeric(14, 4)` | NULL | — |
| `actual_quantity` | `numeric(14, 4)` | NOT NULL | — |
| `unit_symbol` | `varchar(20)` | NULL | — |
| `blocked_reason` | `varchar(500)` | NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancelled_by` | `uuid` | NULL | FK -> `users.id` |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `project_variation_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `variation_id` | `uuid` | NOT NULL | FK -> `project_variations.id` |
| `line_number` | `integer` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `unit_id` | `uuid` | NULL | FK -> `units.id` |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `unit_rate` | `numeric(14, 2)` | NULL | — |
| `line_total` | `numeric(14, 2)` | NULL | — |
| `notes` | `varchar(500)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `project_variations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `variation_number` | `varchar(50)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `description` | `varchar(1000)` | NOT NULL | — |
| `reason_category` | `varchar(40)` | NOT NULL | — |
| `scope_delta_summary` | `varchar(2000)` | NOT NULL | — |
| `schedule_impact_days` | `integer` | NOT NULL | — |
| `cost_impact_amount` | `numeric(14, 2)` | NOT NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `initiator_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `design_review_notes` | `varchar(1000)` | NULL | — |
| `design_reviewed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `design_reviewed_at` | `timestamp with time zone` | NULL | — |
| `customer_evidence_snapshot` | `varchar(1000)` | NULL | — |
| `customer_evidence_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `customer_approved_at` | `timestamp with time zone` | NULL | — |
| `revised_boq_revision_id` | `uuid` | NULL | FK -> `boq_revisions.id` |
| `revised_design_revision_id` | `uuid` | NULL | FK -> `design_package_revisions.id` |
| `baseline_updated_at` | `timestamp with time zone` | NULL | — |
| `extra_material_items` | `jsonb` | NOT NULL | — |
| `material_plan_triggered_at` | `timestamp with time zone` | NULL | — |
| `material_plan_status_jsonb` | `jsonb` | NOT NULL | — |
| `linked_requisition_id` | `uuid` | NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancelled_by` | `uuid` | NULL | FK -> `users.id` |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `quality_checklist_templates`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(50)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `category` | `varchar(50)` | NOT NULL | — |
| `description` | `varchar(1000)` | NULL | — |
| `module_scope` | `varchar(30)` | NOT NULL | — |
| `version` | `integer` | NOT NULL | — |
| `items` | `jsonb` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `quality_inspections`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `template_id` | `uuid` | NULL | FK -> `quality_checklist_templates.id` |
| `project_structure_id` | `uuid` | NULL | FK -> `project_structures.id` |
| `project_floor_id` | `uuid` | NULL | FK -> `project_floors.id` |
| `inspection_number` | `varchar(50)` | NOT NULL | — |
| `title` | `varchar(200)` | NOT NULL | — |
| `category` | `varchar(50)` | NOT NULL | — |
| `inspection_date` | `date` | NOT NULL | — |
| `inspector_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `witness_name` | `varchar(100)` | NULL | — |
| `is_dlp_item` | `boolean` | NOT NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `results` | `jsonb` | NOT NULL | — |
| `summary_remarks` | `varchar(2000)` | NULL | — |
| `checklist_snapshot_jsonb` | `jsonb` | NOT NULL | — |
| `executor_outcome` | `varchar(30)` | NULL | — |
| `reviewer_decision` | `varchar(30)` | NOT NULL | — |
| `reviewed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `reviewed_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `quality_test_reports`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `inspection_id` | `uuid` | NULL | FK -> `quality_inspections.id` |
| `linked_task_id` | `uuid` | NULL | FK -> `project_tasks.id` |
| `project_structure_id` | `uuid` | NULL | FK -> `project_structures.id` |
| `project_floor_id` | `uuid` | NULL | FK -> `project_floors.id` |
| `system_pack_code` | `text` | NULL | — |
| `report_number` | `varchar(50)` | NOT NULL | — |
| `test_type` | `varchar(50)` | NOT NULL | — |
| `test_date` | `date` | NOT NULL | — |
| `test_location` | `varchar(200)` | NOT NULL | — |
| `parameters` | `jsonb` | NOT NULL | — |
| `acceptance_criteria_jsonb` | `jsonb` | NULL | — |
| `computed_result` | `varchar(20)` | NOT NULL | — |
| `conducted_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `witnessed_by` | `varchar(150)` | NULL | — |
| `is_dlp_item` | `boolean` | NOT NULL | — |
| `status` | `varchar(30)` | NOT NULL | — |
| `certificate_url` | `varchar(500)` | NULL | — |
| `certificate_file_id` | `uuid` | NULL | FK -> `project_private_files.id` |
| `remarks` | `varchar(1000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

## Finance & AMC

```mermaid
erDiagram
  AMC_CONTRACTS o|--o{ AMC_CONTRACTS : "renewed_from_amc_id"
  AMC_CONTRACTS ||--o{ AMC_BILLING_SCHEDULES : "amc_contract_id"
  AMC_CONTRACTS ||--o{ AMC_INSTALLED_ASSETS : "amc_contract_id"
  AMC_CONTRACTS ||--o{ AMC_SERVICE_TICKETS : "amc_contract_id"
  AMC_CONTRACTS ||--o{ AMC_SPARE_CONSUMPTIONS : "amc_contract_id"
  AMC_CONTRACTS ||--o{ AMC_VISITS : "amc_contract_id"
  AMC_INSTALLED_ASSETS ||--o{ AMC_SERVICE_TICKETS : "asset_id"
  AMC_SERVICE_TICKETS ||--o{ AMC_SPARE_CONSUMPTIONS : "ticket_id"
  AMC_VISITS ||--o{ AMC_SERVICE_TICKETS : "source_visit_id"
  AMC_VISITS ||--o{ AMC_SPARE_CONSUMPTIONS : "visit_id"
  COMPANIES ||--o{ ACCOUNTING_EXPORT_RUNS : "company_id"
  COMPANIES ||--o{ AMC_BILLING_SCHEDULES : "company_id"
  COMPANIES ||--o{ AMC_CONTRACTS : "company_id"
  COMPANIES ||--o{ AMC_INSTALLED_ASSETS : "company_id"
  COMPANIES ||--o{ AMC_SERVICE_TICKETS : "company_id"
  COMPANIES ||--o{ AMC_SPARE_CONSUMPTIONS : "company_id"
  COMPANIES ||--o{ AMC_VISITS : "company_id"
  COMPANIES ||--o{ CREDIT_NOTES : "company_id"
  COMPANIES ||--o{ INVOICES : "company_id"
  COMPANIES ||--o{ INVOICE_LINES : "company_id"
  COMPANIES ||--o{ RECEIPTS : "company_id"
  COMPANIES ||--o{ RECEIPT_ALLOCATIONS : "company_id"
  CUSTOMERS ||--o{ AMC_CONTRACTS : "customer_id"
  CUSTOMERS ||--o{ CREDIT_NOTES : "customer_id"
  CUSTOMERS ||--o{ INVOICES : "customer_id"
  CUSTOMERS ||--o{ RECEIPTS : "customer_id"
  INVOICES ||--o{ AMC_BILLING_SCHEDULES : "linked_invoice_id"
  INVOICES ||--o{ AMC_SPARE_CONSUMPTIONS : "linked_invoice_id"
  INVOICES ||--o{ CREDIT_NOTES : "invoice_id"
  INVOICES ||--o{ INVOICE_LINES : "invoice_id"
  INVOICES ||--o{ RECEIPT_ALLOCATIONS : "invoice_id"
  ITEMS ||--o{ AMC_INSTALLED_ASSETS : "item_id"
  ITEMS ||--o{ AMC_SPARE_CONSUMPTIONS : "item_id"
  ITEM_BRAND_OFFERINGS ||--o{ AMC_SPARE_CONSUMPTIONS : "brand_offering_id"
  PROJECTS ||--o{ AMC_CONTRACTS : "source_project_id"
  PROJECTS ||--o{ CREDIT_NOTES : "project_id"
  PROJECTS ||--o{ INVOICES : "project_id"
  PROJECTS ||--o{ RECEIPTS : "project_id"
  PROJECT_MILESTONES ||--o{ INVOICES : "milestone_id"
  PROJECT_PAYMENT_MILESTONES ||--o{ INVOICES : "payment_schedule_row_id"
  QUALITY_CHECKLIST_TEMPLATES ||--o{ AMC_VISITS : "checklist_template_id"
  QUOTATION_REVISIONS ||--o{ INVOICES : "quotation_revision_id"
  RECEIPTS ||--o{ RECEIPT_ALLOCATIONS : "receipt_id"
  SITES ||--o{ AMC_CONTRACTS : "site_id"
  SITES ||--o{ AMC_INSTALLED_ASSETS : "site_id"
  STOCK_LEDGER_ENTRIES ||--o{ AMC_SPARE_CONSUMPTIONS : "return_ledger_entry_id"
  STOCK_LEDGER_ENTRIES ||--o{ AMC_SPARE_CONSUMPTIONS : "stock_ledger_entry_id"
  USERS ||--o{ ACCOUNTING_EXPORT_RUNS : "generated_by_user_id"
  USERS ||--o{ AMC_CONTRACTS : "assigned_manager_user_id"
  USERS ||--o{ AMC_CONTRACTS : "created_by_user_id"
  USERS ||--o{ AMC_CONTRACTS : "default_technician_user_id"
  USERS ||--o{ AMC_SERVICE_TICKETS : "assigned_technician_user_id"
  USERS ||--o{ AMC_SERVICE_TICKETS : "closed_by_user_id"
  USERS ||--o{ AMC_SERVICE_TICKETS : "resolved_by_user_id"
  USERS ||--o{ AMC_SPARE_CONSUMPTIONS : "consumed_by_user_id"
  USERS ||--o{ AMC_SPARE_CONSUMPTIONS : "returned_by_user_id"
  USERS ||--o{ AMC_VISITS : "assigned_technician_user_id"
  USERS ||--o{ AMC_VISITS : "completed_by_user_id"
  USERS ||--o{ AMC_VISITS : "verified_by_user_id"
  USERS ||--o{ CREDIT_NOTES : "approved_by_user_id"
  USERS ||--o{ CREDIT_NOTES : "created_by_user_id"
  USERS ||--o{ INVOICES : "approved_by_user_id"
  USERS ||--o{ INVOICES : "created_by_user_id"
  USERS ||--o{ RECEIPTS : "recorded_by_user_id"
  USERS ||--o{ RECEIPTS : "verified_by_user_id"
  USERS ||--o{ RECEIPT_ALLOCATIONS : "allocated_by_user_id"
  WAREHOUSES ||--o{ AMC_SPARE_CONSUMPTIONS : "warehouse_id"
```

### `accounting_export_runs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `export_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `date_from` | `date` | NOT NULL | — |
| `date_to` | `date` | NOT NULL | — |
| `export_format` | `tally_export_format` | NOT NULL | — |
| `record_counts_json` | `jsonb` | NOT NULL | — |
| `file_storage_name` | `varchar(255)` | NOT NULL | — |
| `file_checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `generated_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `amc_billing_schedules`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `amc_contract_id` | `uuid` | NOT NULL | FK -> `amc_contracts.id` |
| `installment_number` | `integer` | NOT NULL | — |
| `due_date` | `date` | NOT NULL | — |
| `amount` | `numeric(18, 2)` | NOT NULL | — |
| `billing_status` | `amc_billing_status` | NOT NULL | — |
| `linked_invoice_id` | `uuid` | NULL | FK -> `invoices.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `amc_contracts`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `amc_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `site_id` | `uuid` | NOT NULL | FK -> `sites.id` |
| `source_project_id` | `uuid` | NULL | FK -> `projects.id` |
| `renewed_from_amc_id` | `uuid` | NULL | FK -> `amc_contracts.id` |
| `contract_type` | `amc_contract_type` | NOT NULL | — |
| `status` | `amc_contract_status` | NOT NULL | — |
| `start_date` | `date` | NOT NULL | — |
| `end_date` | `date` | NOT NULL | — |
| `visit_frequency` | `amc_visit_frequency` | NOT NULL | — |
| `billing_frequency` | `amc_billing_frequency` | NOT NULL | — |
| `contract_value` | `numeric(18, 2)` | NOT NULL | — |
| `currency` | `varchar(3)` | NOT NULL | — |
| `assigned_manager_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `default_technician_user_id` | `uuid` | NULL | FK -> `users.id` |
| `terms_notes` | `text` | NULL | — |
| `expiry_alert_60d_sent_at` | `timestamp with time zone` | NULL | — |
| `expiry_alert_30d_sent_at` | `timestamp with time zone` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `amc_installed_assets`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `amc_contract_id` | `uuid` | NOT NULL | FK -> `amc_contracts.id` |
| `site_id` | `uuid` | NOT NULL | FK -> `sites.id` |
| `item_id` | `uuid` | NULL | FK -> `items.id` |
| `asset_name` | `varchar(240)` | NOT NULL | — |
| `asset_category` | `amc_asset_category` | NOT NULL | — |
| `brand_make` | `varchar(120)` | NULL | — |
| `model_serial_no` | `varchar(160)` | NULL | — |
| `location_tag` | `varchar(200)` | NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `warranty_end_date` | `date` | NULL | — |
| `next_refill_or_hydrotest_date` | `date` | NULL | — |
| `refill_alert_sent_at` | `timestamp with time zone` | NULL | — |
| `status` | `amc_asset_status` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `amc_service_tickets`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `ticket_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `amc_contract_id` | `uuid` | NOT NULL | FK -> `amc_contracts.id` |
| `asset_id` | `uuid` | NULL | FK -> `amc_installed_assets.id` |
| `source_visit_id` | `uuid` | NULL | FK -> `amc_visits.id` |
| `priority` | `amc_ticket_priority` | NOT NULL | — |
| `reported_by_name` | `varchar(160)` | NOT NULL | — |
| `reported_at` | `timestamp with time zone` | NOT NULL | — |
| `responded_at` | `timestamp with time zone` | NULL | — |
| `sla_response_due_at` | `timestamp with time zone` | NULL | — |
| `sla_resolution_due_at` | `timestamp with time zone` | NULL | — |
| `issue_description` | `text` | NOT NULL | — |
| `assigned_technician_user_id` | `uuid` | NULL | FK -> `users.id` |
| `root_cause` | `text` | NULL | — |
| `resolution_notes` | `text` | NULL | — |
| `client_signatory_name` | `varchar(160)` | NULL | — |
| `status` | `amc_ticket_status` | NOT NULL | — |
| `resolved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `resolved_at` | `timestamp with time zone` | NULL | — |
| `closed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `closed_at` | `timestamp with time zone` | NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `amc_spare_consumptions`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `amc_contract_id` | `uuid` | NOT NULL | FK -> `amc_contracts.id` |
| `visit_id` | `uuid` | NULL | FK -> `amc_visits.id` |
| `ticket_id` | `uuid` | NULL | FK -> `amc_service_tickets.id` |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `is_billable` | `boolean` | NOT NULL | — |
| `billing_status` | `amc_spare_billing_status` | NOT NULL | — |
| `linked_invoice_id` | `uuid` | NULL | FK -> `invoices.id` |
| `stock_ledger_entry_id` | `uuid` | NULL | FK -> `stock_ledger_entries.id` |
| `return_ledger_entry_id` | `uuid` | NULL | FK -> `stock_ledger_entries.id` |
| `returned_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `returned_at` | `timestamp with time zone` | NULL | — |
| `return_reason` | `text` | NULL | — |
| `consumed_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `amc_visits`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `visit_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `amc_contract_id` | `uuid` | NOT NULL | FK -> `amc_contracts.id` |
| `scheduled_date` | `date` | NOT NULL | — |
| `actual_visit_date` | `date` | NULL | — |
| `assigned_technician_user_id` | `uuid` | NULL | FK -> `users.id` |
| `checklist_template_id` | `uuid` | NULL | FK -> `quality_checklist_templates.id` |
| `checklist_results_json` | `jsonb` | NOT NULL | — |
| `findings_summary` | `text` | NULL | — |
| `client_signatory_name` | `varchar(160)` | NULL | — |
| `client_signature_data_url` | `text` | NULL | — |
| `client_remarks` | `text` | NULL | — |
| `health_score_pct` | `numeric(5, 2)` | NULL | — |
| `photo_storage_names_json` | `jsonb` | NOT NULL | — |
| `report_pdf_storage_name` | `varchar(255)` | NULL | — |
| `report_pdf_checksum_sha256` | `varchar(64)` | NULL | — |
| `status` | `amc_visit_status` | NOT NULL | — |
| `started_at` | `timestamp with time zone` | NULL | — |
| `completed_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `completed_at` | `timestamp with time zone` | NULL | — |
| `verified_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `verified_at` | `timestamp with time zone` | NULL | — |
| `rejection_remarks` | `text` | NULL | — |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancellation_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `credit_notes`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `credit_note_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `invoice_id` | `uuid` | NOT NULL | FK -> `invoices.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `amc_contract_id` | `uuid` | NULL | — |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `status` | `credit_note_status` | NOT NULL | — |
| `credit_date` | `date` | NOT NULL | — |
| `reason` | `text` | NOT NULL | — |
| `subtotal` | `numeric(18, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `total_amount` | `numeric(18, 2)` | NOT NULL | — |
| `pdf_storage_name` | `varchar(255)` | NULL | — |
| `pdf_checksum_sha256` | `varchar(64)` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `issued_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `invoice_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `invoice_id` | `uuid` | NOT NULL | FK -> `invoices.id` |
| `line_number` | `integer` | NOT NULL | — |
| `description` | `varchar(500)` | NOT NULL | — |
| `hsn_sac_code` | `varchar(30)` | NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `unit_symbol` | `varchar(20)` | NOT NULL | — |
| `unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `tax_percent` | `numeric(5, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `line_total` | `numeric(18, 2)` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `invoices`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `invoice_number` | `varchar(40)` | NOT NULL | — |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `amc_contract_id` | `uuid` | NULL | — |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `quotation_revision_id` | `uuid` | NULL | FK -> `quotation_revisions.id` |
| `milestone_id` | `uuid` | NULL | FK -> `project_milestones.id` |
| `payment_schedule_row_id` | `uuid` | NULL | FK -> `project_payment_milestones.id` |
| `status` | `invoice_status` | NOT NULL | — |
| `invoice_date` | `date` | NOT NULL | — |
| `due_date` | `date` | NOT NULL | — |
| `currency` | `varchar(3)` | NOT NULL | — |
| `subtotal` | `numeric(18, 2)` | NOT NULL | — |
| `discount_amount` | `numeric(18, 2)` | NOT NULL | — |
| `tax_amount` | `numeric(18, 2)` | NOT NULL | — |
| `retention_amount` | `numeric(18, 2)` | NOT NULL | — |
| `rounding_adjustment` | `numeric(18, 2)` | NOT NULL | — |
| `grand_total` | `numeric(18, 2)` | NOT NULL | — |
| `credit_note_total` | `numeric(18, 2)` | NOT NULL | — |
| `amount_paid` | `numeric(18, 2)` | NOT NULL | — |
| `balance_due` | `numeric(18, 2)` | NOT NULL | — |
| `tax_breakdown_json` | `jsonb` | NOT NULL | — |
| `notes` | `text` | NULL | — |
| `pdf_storage_name` | `varchar(255)` | NULL | — |
| `pdf_checksum_sha256` | `varchar(64)` | NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `issued_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `receipt_allocations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `receipt_id` | `uuid` | NOT NULL | FK -> `receipts.id` |
| `invoice_id` | `uuid` | NOT NULL | FK -> `invoices.id` |
| `allocated_amount` | `numeric(18, 2)` | NOT NULL | — |
| `allocated_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `receipts`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `receipt_number` | `varchar(40)` | NOT NULL | — |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `amc_contract_id` | `uuid` | NULL | — |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `payment_method` | `finance_payment_method` | NOT NULL | — |
| `payment_bucket` | `finance_payment_bucket` | NOT NULL | — |
| `receipt_date` | `date` | NOT NULL | — |
| `amount` | `numeric(18, 2)` | NOT NULL | — |
| `allocated_amount` | `numeric(18, 2)` | NOT NULL | — |
| `unallocated_amount` | `numeric(18, 2)` | NOT NULL | — |
| `reference_number` | `varchar(160)` | NULL | — |
| `evidence_storage_name` | `varchar(255)` | NULL | — |
| `evidence_checksum_sha256` | `varchar(64)` | NULL | — |
| `evidence_mime_type` | `varchar(100)` | NULL | — |
| `evidence_original_name` | `varchar(255)` | NULL | — |
| `status` | `receipt_status` | NOT NULL | — |
| `recorded_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `verified_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `verified_at` | `timestamp with time zone` | NULL | — |
| `reversal_reason` | `text` | NULL | — |
| `reversed_at` | `timestamp with time zone` | NULL | — |
| `notes` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

## HR & People

```mermaid
erDiagram
  AMC_VISITS ||--o{ HR_ATTENDANCE_PUNCHES : "amc_visit_id"
  BRANCHES ||--o{ HR_EMPLOYEES : "branch_id"
  COMPANIES ||--o{ HR_ADVANCE_LEDGER : "company_id"
  COMPANIES ||--o{ HR_ATTENDANCE_MONTH_LOCKS : "company_id"
  COMPANIES ||--o{ HR_ATTENDANCE_PUNCHES : "company_id"
  COMPANIES ||--o{ HR_ATTENDANCE_REGULARIZATIONS : "company_id"
  COMPANIES ||--o{ HR_DAILY_ATTENDANCE : "company_id"
  COMPANIES ||--o{ HR_DEPARTMENTS : "company_id"
  COMPANIES ||--o{ HR_DESIGNATIONS : "company_id"
  COMPANIES ||--o{ HR_EMPLOYEES : "company_id"
  COMPANIES ||--o{ HR_EMPLOYEE_ADVANCES : "company_id"
  COMPANIES ||--o{ HR_EMPLOYEE_DOCUMENTS : "company_id"
  COMPANIES ||--o{ HR_EMPLOYEE_LEAVE_BALANCES : "company_id"
  COMPANIES ||--o{ HR_LEAVE_BALANCE_LEDGER : "company_id"
  COMPANIES ||--o{ HR_LEAVE_REQUESTS : "company_id"
  COMPANIES ||--o{ HR_LEAVE_REQUEST_DAYS : "company_id"
  COMPANIES ||--o{ HR_LEAVE_TYPES : "company_id"
  COMPANIES ||--o{ HR_PAYROLL_LINES : "company_id"
  COMPANIES ||--o{ HR_PAYROLL_LINE_ADJUSTMENTS : "company_id"
  COMPANIES ||--o{ HR_PAYROLL_RUNS : "company_id"
  COMPANIES ||--o{ HR_PT_SLABS : "company_id"
  COMPANIES ||--o{ HR_SALARY_STRUCTURES : "company_id"
  COMPANIES ||--o{ HR_SHIFTS : "company_id"
  COMPANIES ||--o{ HR_STATUTORY_CONFIGS : "company_id"
  HR_ATTENDANCE_REGULARIZATIONS ||--o{ HR_ATTENDANCE_PUNCHES : "regularization_id"
  HR_ATTENDANCE_REGULARIZATIONS ||--o{ HR_DAILY_ATTENDANCE : "approved_regularization_id"
  HR_DEPARTMENTS ||--o{ HR_DESIGNATIONS : "department_id"
  HR_DEPARTMENTS ||--o{ HR_EMPLOYEES : "department_id"
  HR_DESIGNATIONS ||--o{ HR_EMPLOYEES : "designation_id"
  HR_EMPLOYEES o|--o{ HR_EMPLOYEES : "reporting_manager_employee_id"
  HR_EMPLOYEES ||--o{ HR_ADVANCE_LEDGER : "employee_id"
  HR_EMPLOYEES ||--o{ HR_ATTENDANCE_PUNCHES : "employee_id"
  HR_EMPLOYEES ||--o{ HR_ATTENDANCE_REGULARIZATIONS : "employee_id"
  HR_EMPLOYEES ||--o{ HR_DAILY_ATTENDANCE : "employee_id"
  HR_EMPLOYEES ||--o{ HR_EMPLOYEE_ADVANCES : "employee_id"
  HR_EMPLOYEES ||--o{ HR_EMPLOYEE_DOCUMENTS : "employee_id"
  HR_EMPLOYEES ||--o{ HR_EMPLOYEE_LEAVE_BALANCES : "employee_id"
  HR_EMPLOYEES ||--o{ HR_LEAVE_BALANCE_LEDGER : "employee_id"
  HR_EMPLOYEES ||--o{ HR_LEAVE_REQUESTS : "employee_id"
  HR_EMPLOYEES ||--o{ HR_LEAVE_REQUEST_DAYS : "employee_id"
  HR_EMPLOYEES ||--o{ HR_PAYROLL_LINES : "employee_id"
  HR_EMPLOYEES ||--o{ HR_SALARY_STRUCTURES : "employee_id"
  HR_EMPLOYEE_ADVANCES ||--o{ HR_ADVANCE_LEDGER : "advance_id"
  HR_EMPLOYEE_LEAVE_BALANCES ||--o{ HR_LEAVE_BALANCE_LEDGER : "balance_id"
  HR_LEAVE_REQUESTS ||--o{ HR_LEAVE_BALANCE_LEDGER : "leave_request_id"
  HR_LEAVE_REQUESTS ||--o{ HR_LEAVE_REQUEST_DAYS : "leave_request_id"
  HR_LEAVE_TYPES ||--o{ HR_EMPLOYEE_LEAVE_BALANCES : "leave_type_id"
  HR_LEAVE_TYPES ||--o{ HR_LEAVE_BALANCE_LEDGER : "leave_type_id"
  HR_LEAVE_TYPES ||--o{ HR_LEAVE_REQUESTS : "leave_type_id"
  HR_LEAVE_TYPES ||--o{ HR_LEAVE_REQUEST_DAYS : "leave_type_id"
  HR_PAYROLL_LINES ||--o{ HR_PAYROLL_LINE_ADJUSTMENTS : "payroll_line_id"
  HR_PAYROLL_RUNS ||--o{ HR_ADVANCE_LEDGER : "payroll_run_id"
  HR_PAYROLL_RUNS ||--o{ HR_PAYROLL_LINES : "payroll_run_id"
  HR_SALARY_STRUCTURES ||--o{ HR_PAYROLL_LINES : "salary_structure_id"
  HR_SHIFTS ||--o{ HR_DAILY_ATTENDANCE : "shift_id"
  HR_SHIFTS ||--o{ HR_EMPLOYEES : "default_shift_id"
  PROJECTS ||--o{ HR_ATTENDANCE_PUNCHES : "project_id"
  USERS ||--o{ HR_ADVANCE_LEDGER : "created_by_user_id"
  USERS ||--o{ HR_ATTENDANCE_MONTH_LOCKS : "locked_by_user_id"
  USERS ||--o{ HR_ATTENDANCE_MONTH_LOCKS : "unlocked_by_user_id"
  USERS ||--o{ HR_ATTENDANCE_PUNCHES : "created_by_user_id"
  USERS ||--o{ HR_ATTENDANCE_REGULARIZATIONS : "decided_by_user_id"
  USERS ||--o{ HR_ATTENDANCE_REGULARIZATIONS : "requested_by_user_id"
  USERS ||--o{ HR_DAILY_ATTENDANCE : "overridden_by_user_id"
  USERS ||--o{ HR_DEPARTMENTS : "created_by_user_id"
  USERS ||--o{ HR_DEPARTMENTS : "updated_by_user_id"
  USERS ||--o{ HR_DESIGNATIONS : "created_by_user_id"
  USERS ||--o{ HR_DESIGNATIONS : "updated_by_user_id"
  USERS ||--o{ HR_EMPLOYEES : "bank_updated_by_user_id"
  USERS ||--o{ HR_EMPLOYEES : "bank_verified_by_user_id"
  USERS ||--o{ HR_EMPLOYEES : "created_by_user_id"
  USERS ||--o{ HR_EMPLOYEES : "updated_by_user_id"
  USERS ||--o{ HR_EMPLOYEES : "user_id"
  USERS ||--o{ HR_EMPLOYEE_ADVANCES : "approved_by_user_id"
  USERS ||--o{ HR_EMPLOYEE_ADVANCES : "requested_by_user_id"
  USERS ||--o{ HR_EMPLOYEE_DOCUMENTS : "uploaded_by_user_id"
  USERS ||--o{ HR_LEAVE_BALANCE_LEDGER : "created_by_user_id"
  USERS ||--o{ HR_LEAVE_REQUESTS : "covering_user_id"
  USERS ||--o{ HR_LEAVE_REQUESTS : "decided_by_user_id"
  USERS ||--o{ HR_LEAVE_REQUESTS : "requested_by_user_id"
  USERS ||--o{ HR_LEAVE_REQUESTS : "revoked_by_user_id"
  USERS ||--o{ HR_LEAVE_TYPES : "created_by_user_id"
  USERS ||--o{ HR_LEAVE_TYPES : "updated_by_user_id"
  USERS ||--o{ HR_PAYROLL_LINE_ADJUSTMENTS : "created_by_user_id"
  USERS ||--o{ HR_PAYROLL_RUNS : "approved_by_user_id"
  USERS ||--o{ HR_PAYROLL_RUNS : "cancelled_by_user_id"
  USERS ||--o{ HR_PAYROLL_RUNS : "paid_by_user_id"
  USERS ||--o{ HR_PAYROLL_RUNS : "prepared_by_user_id"
  USERS ||--o{ HR_PAYROLL_RUNS : "submitted_by_user_id"
  USERS ||--o{ HR_SALARY_STRUCTURES : "created_by_user_id"
  USERS ||--o{ HR_SALARY_STRUCTURES : "updated_by_user_id"
  USERS ||--o{ HR_SHIFTS : "created_by_user_id"
  USERS ||--o{ HR_SHIFTS : "updated_by_user_id"
  USERS ||--o{ HR_STATUTORY_CONFIGS : "updated_by_user_id"
```

### `hr_advance_ledger`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `advance_id` | `uuid` | NOT NULL | FK -> `hr_employee_advances.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `entry_type` | `varchar(30)` | NOT NULL | — |
| `amount_delta` | `numeric(18, 2)` | NOT NULL | — |
| `balance_after` | `numeric(18, 2)` | NOT NULL | — |
| `payroll_run_id` | `uuid` | NULL | FK -> `hr_payroll_runs.id` |
| `reason` | `text` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_attendance_month_locks`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `year` | `integer` | NOT NULL | — |
| `month` | `integer` | NOT NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `locked_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `locked_at` | `timestamp with time zone` | NULL | — |
| `unlocked_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `unlocked_at` | `timestamp with time zone` | NULL | — |
| `unlock_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_attendance_punches`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `punched_at` | `timestamp with time zone` | NOT NULL | — |
| `attendance_date` | `date` | NOT NULL | — |
| `is_debounced` | `boolean` | NOT NULL | — |
| `direction` | `varchar(10)` | NOT NULL | — |
| `source` | `varchar(30)` | NOT NULL | — |
| `device_label` | `varchar(80)` | NULL | — |
| `project_id` | `uuid` | NULL | FK -> `projects.id` |
| `amc_visit_id` | `uuid` | NULL | FK -> `amc_visits.id` |
| `latitude` | `numeric(9, 6)` | NULL | — |
| `longitude` | `numeric(9, 6)` | NULL | — |
| `location_accuracy_meters` | `integer` | NULL | — |
| `photo_storage_name` | `varchar(255)` | NULL | — |
| `photo_original_name` | `varchar(255)` | NULL | — |
| `photo_mime_type` | `varchar(120)` | NULL | — |
| `photo_size_bytes` | `integer` | NULL | — |
| `photo_checksum_sha256` | `varchar(64)` | NULL | — |
| `regularization_id` | `uuid` | NULL | FK -> `hr_attendance_regularizations.id` |
| `notes` | `text` | NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_attendance_regularizations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `request_number` | `varchar(40)` | NOT NULL | — |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `attendance_date` | `date` | NOT NULL | — |
| `request_type` | `varchar(30)` | NOT NULL | — |
| `requested_in_at` | `timestamp with time zone` | NULL | — |
| `requested_out_at` | `timestamp with time zone` | NULL | — |
| `requested_status` | `varchar(20)` | NULL | — |
| `reason` | `text` | NOT NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `requested_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `decided_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `decision_reason` | `text` | NULL | — |
| `decided_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_daily_attendance`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `attendance_date` | `date` | NOT NULL | — |
| `shift_id` | `uuid` | NULL | FK -> `hr_shifts.id` |
| `status` | `varchar(20)` | NOT NULL | — |
| `first_in_at` | `timestamp with time zone` | NULL | — |
| `last_out_at` | `timestamp with time zone` | NULL | — |
| `gross_minutes` | `integer` | NOT NULL | — |
| `worked_minutes` | `integer` | NOT NULL | — |
| `late_minutes` | `integer` | NOT NULL | — |
| `early_exit_minutes` | `integer` | NOT NULL | — |
| `overtime_minutes` | `integer` | NOT NULL | — |
| `punch_count` | `integer` | NOT NULL | — |
| `is_late` | `boolean` | NOT NULL | — |
| `worked_on_holiday` | `boolean` | NOT NULL | — |
| `worked_on_week_off` | `boolean` | NOT NULL | — |
| `leave_day_fraction` | `numeric(3, 1)` | NOT NULL | — |
| `paid_leave_fraction` | `numeric(3, 1)` | NOT NULL | — |
| `unpaid_leave_fraction` | `numeric(3, 1)` | NOT NULL | — |
| `approved_regularization_id` | `uuid` | NULL | FK -> `hr_attendance_regularizations.id` |
| `is_manual_override` | `boolean` | NOT NULL | — |
| `override_reason` | `text` | NULL | — |
| `overridden_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `overridden_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `computed_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_departments`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(30)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `description` | `text` | NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_designations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(30)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `department_id` | `uuid` | NULL | FK -> `hr_departments.id` |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_employee_advances`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `advance_number` | `varchar(40)` | NOT NULL | — |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `principal_amount` | `numeric(18, 2)` | NOT NULL | — |
| `monthly_emi_amount` | `numeric(18, 2)` | NOT NULL | — |
| `remaining_balance` | `numeric(18, 2)` | NOT NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `disbursed_at` | `date` | NULL | — |
| `recovery_start_month` | `varchar(7)` | NOT NULL | — |
| `reason` | `text` | NOT NULL | — |
| `requested_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `decision_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_employee_documents`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `document_type` | `varchar(40)` | NOT NULL | — |
| `title` | `varchar(160)` | NOT NULL | — |
| `original_name` | `varchar(255)` | NOT NULL | — |
| `storage_name` | `varchar(255)` | NOT NULL | — |
| `mime_type` | `varchar(120)` | NOT NULL | — |
| `size_bytes` | `integer` | NOT NULL | — |
| `checksum_sha256` | `varchar(64)` | NOT NULL | — |
| `issued_date` | `date` | NULL | — |
| `expiry_date` | `date` | NULL | — |
| `is_archived` | `boolean` | NOT NULL | — |
| `uploaded_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_employee_leave_balances`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `leave_type_id` | `uuid` | NOT NULL | FK -> `hr_leave_types.id` |
| `leave_year` | `integer` | NOT NULL | — |
| `opening_days` | `numeric(6, 1)` | NOT NULL | — |
| `accrued_days` | `numeric(6, 1)` | NOT NULL | — |
| `carry_forward_days` | `numeric(6, 1)` | NOT NULL | — |
| `adjusted_days` | `numeric(6, 1)` | NOT NULL | — |
| `used_days` | `numeric(6, 1)` | NOT NULL | — |
| `pending_days` | `numeric(6, 1)` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_employees`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `user_id` | `uuid` | NULL | FK -> `users.id` |
| `employee_code` | `varchar(50)` | NOT NULL | — |
| `biometric_user_id` | `varchar(64)` | NULL | — |
| `full_name` | `varchar(160)` | NOT NULL | — |
| `work_email` | `varchar(180)` | NULL | — |
| `personal_email` | `varchar(180)` | NULL | — |
| `phone` | `varchar(20)` | NULL | — |
| `alternate_phone` | `varchar(20)` | NULL | — |
| `emergency_contact_name` | `varchar(120)` | NULL | — |
| `emergency_contact_phone` | `varchar(20)` | NULL | — |
| `emergency_contact_relation` | `varchar(60)` | NULL | — |
| `date_of_birth` | `date` | NULL | — |
| `gender` | `varchar(20)` | NULL | — |
| `current_address` | `text` | NULL | — |
| `permanent_address` | `text` | NULL | — |
| `branch_id` | `uuid` | NULL | FK -> `branches.id` |
| `department_id` | `uuid` | NULL | FK -> `hr_departments.id` |
| `designation_id` | `uuid` | NULL | FK -> `hr_designations.id` |
| `reporting_manager_employee_id` | `uuid` | NULL | FK -> `hr_employees.id` |
| `default_shift_id` | `uuid` | NULL | FK -> `hr_shifts.id` |
| `employment_type` | `varchar(30)` | NOT NULL | — |
| `employment_status` | `varchar(30)` | NOT NULL | — |
| `joining_date` | `date` | NOT NULL | — |
| `probation_end_date` | `date` | NULL | — |
| `confirmation_date` | `date` | NULL | — |
| `resignation_date` | `date` | NULL | — |
| `exit_date` | `date` | NULL | — |
| `pan` | `varchar(10)` | NULL | — |
| `aadhaar_last4` | `varchar(4)` | NULL | — |
| `pf_uan` | `varchar(20)` | NULL | — |
| `esic_number` | `varchar(30)` | NULL | — |
| `esic_covered_until_period_end` | `date` | NULL | — |
| `bank_account_holder_name` | `varchar(160)` | NULL | — |
| `bank_name` | `varchar(120)` | NULL | — |
| `bank_branch` | `varchar(120)` | NULL | — |
| `bank_account_number` | `varchar(40)` | NULL | — |
| `bank_ifsc_code` | `varchar(11)` | NULL | — |
| `upi_id` | `varchar(100)` | NULL | — |
| `bank_verification_status` | `varchar(30)` | NOT NULL | — |
| `bank_updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `bank_verified_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `bank_verified_at` | `timestamp with time zone` | NULL | — |
| `notes` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_leave_balance_ledger`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `balance_id` | `uuid` | NOT NULL | FK -> `hr_employee_leave_balances.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `leave_type_id` | `uuid` | NOT NULL | FK -> `hr_leave_types.id` |
| `leave_year` | `integer` | NOT NULL | — |
| `entry_type` | `varchar(30)` | NOT NULL | — |
| `days_delta` | `numeric(6, 1)` | NOT NULL | — |
| `balance_after` | `numeric(6, 1)` | NOT NULL | — |
| `leave_request_id` | `uuid` | NULL | FK -> `hr_leave_requests.id` |
| `dedup_key` | `varchar(160)` | NULL | — |
| `reason` | `text` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_leave_request_days`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `leave_request_id` | `uuid` | NOT NULL | FK -> `hr_leave_requests.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `leave_type_id` | `uuid` | NOT NULL | FK -> `hr_leave_types.id` |
| `leave_date` | `date` | NOT NULL | — |
| `session` | `varchar(20)` | NOT NULL | — |
| `day_fraction` | `numeric(3, 1)` | NOT NULL | — |
| `is_paid` | `boolean` | NOT NULL | — |
| `is_sandwiched` | `boolean` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |

### `hr_leave_requests`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `request_number` | `varchar(40)` | NOT NULL | — |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `leave_type_id` | `uuid` | NOT NULL | FK -> `hr_leave_types.id` |
| `leave_year` | `integer` | NOT NULL | — |
| `start_date` | `date` | NOT NULL | — |
| `end_date` | `date` | NOT NULL | — |
| `start_session` | `varchar(20)` | NOT NULL | — |
| `end_session` | `varchar(20)` | NOT NULL | — |
| `total_days` | `numeric(6, 1)` | NOT NULL | — |
| `sandwiched_days` | `numeric(6, 1)` | NOT NULL | — |
| `reason` | `text` | NOT NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `covering_user_id` | `uuid` | NULL | FK -> `users.id` |
| `attachment_storage_name` | `varchar(255)` | NULL | — |
| `attachment_original_name` | `varchar(255)` | NULL | — |
| `attachment_mime_type` | `varchar(120)` | NULL | — |
| `attachment_size_bytes` | `integer` | NULL | — |
| `attachment_checksum_sha256` | `varchar(64)` | NULL | — |
| `requested_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `decided_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `decision_reason` | `text` | NULL | — |
| `decided_at` | `timestamp with time zone` | NULL | — |
| `revoked_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `revoke_reason` | `text` | NULL | — |
| `revoked_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_leave_types`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(30)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `description` | `text` | NULL | — |
| `is_paid` | `boolean` | NOT NULL | — |
| `annual_quota_days` | `numeric(6, 1)` | NOT NULL | — |
| `allow_half_day` | `boolean` | NOT NULL | — |
| `allow_negative_balance` | `boolean` | NOT NULL | — |
| `include_sandwiched_off_days` | `boolean` | NOT NULL | — |
| `max_carry_forward_days` | `numeric(6, 1)` | NOT NULL | — |
| `max_consecutive_days` | `integer` | NULL | — |
| `requires_document_after_days` | `numeric(6, 1)` | NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_payroll_line_adjustments`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `payroll_line_id` | `uuid` | NOT NULL | FK -> `hr_payroll_lines.id` |
| `adjustment_type` | `varchar(30)` | NOT NULL | — |
| `direction` | `varchar(10)` | NOT NULL | — |
| `is_esic_taxable` | `boolean` | NOT NULL | — |
| `amount` | `numeric(18, 2)` | NOT NULL | — |
| `description` | `varchar(200)` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_payroll_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `payroll_run_id` | `uuid` | NOT NULL | FK -> `hr_payroll_runs.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `salary_structure_id` | `uuid` | NULL | FK -> `hr_salary_structures.id` |
| `days_in_month` | `integer` | NOT NULL | — |
| `employed_days` | `integer` | NOT NULL | — |
| `non_employed_days` | `integer` | NOT NULL | — |
| `payable_days` | `numeric(5, 1)` | NOT NULL | — |
| `lop_days` | `numeric(5, 1)` | NOT NULL | — |
| `paid_leave_days` | `numeric(5, 1)` | NOT NULL | — |
| `unpaid_leave_days` | `numeric(5, 1)` | NOT NULL | — |
| `late_penalty_days` | `numeric(5, 1)` | NOT NULL | — |
| `unresolved_missed_punch_days` | `integer` | NOT NULL | — |
| `overtime_minutes` | `integer` | NOT NULL | — |
| `worked_on_holiday_days` | `integer` | NOT NULL | — |
| `worked_on_week_off_days` | `integer` | NOT NULL | — |
| `earned_basic` | `numeric(18, 2)` | NOT NULL | — |
| `earned_da` | `numeric(18, 2)` | NOT NULL | — |
| `earned_hra` | `numeric(18, 2)` | NOT NULL | — |
| `earned_conveyance` | `numeric(18, 2)` | NOT NULL | — |
| `earned_special` | `numeric(18, 2)` | NOT NULL | — |
| `earned_other_fixed` | `numeric(18, 2)` | NOT NULL | — |
| `overtime_pay` | `numeric(18, 2)` | NOT NULL | — |
| `holiday_work_pay` | `numeric(18, 2)` | NOT NULL | — |
| `week_off_work_pay` | `numeric(18, 2)` | NOT NULL | — |
| `positive_adjustments_total` | `numeric(18, 2)` | NOT NULL | — |
| `gross_earnings` | `numeric(18, 2)` | NOT NULL | — |
| `pf_wages` | `numeric(18, 2)` | NOT NULL | — |
| `eps_wages` | `numeric(18, 2)` | NOT NULL | — |
| `edli_wages` | `numeric(18, 2)` | NOT NULL | — |
| `emp_epf` | `numeric(18, 2)` | NOT NULL | — |
| `esic_wages` | `numeric(18, 2)` | NOT NULL | — |
| `emp_esic` | `numeric(18, 2)` | NOT NULL | — |
| `pt_amount` | `numeric(18, 2)` | NOT NULL | — |
| `tds_amount` | `numeric(18, 2)` | NOT NULL | — |
| `negative_adjustments_total` | `numeric(18, 2)` | NOT NULL | — |
| `net_before_advance` | `numeric(18, 2)` | NOT NULL | — |
| `advance_recovery_amount` | `numeric(18, 2)` | NOT NULL | — |
| `total_deductions` | `numeric(18, 2)` | NOT NULL | — |
| `net_pay` | `numeric(18, 2)` | NOT NULL | — |
| `empr_epf` | `numeric(18, 2)` | NOT NULL | — |
| `empr_eps` | `numeric(18, 2)` | NOT NULL | — |
| `empr_edli` | `numeric(18, 2)` | NOT NULL | — |
| `epf_admin_charges` | `numeric(18, 2)` | NOT NULL | — |
| `empr_esic` | `numeric(18, 2)` | NOT NULL | — |
| `total_employer_contributions` | `numeric(18, 2)` | NOT NULL | — |
| `planned_advance_recoveries_jsonb` | `jsonb` | NOT NULL | — |
| `payout_mode` | `varchar(20)` | NOT NULL | — |
| `hold_reason` | `text` | NULL | — |
| `employee_code_snapshot` | `varchar(50)` | NOT NULL | — |
| `employee_name_snapshot` | `varchar(160)` | NOT NULL | — |
| `department_name_snapshot` | `varchar(120)` | NULL | — |
| `designation_name_snapshot` | `varchar(120)` | NULL | — |
| `pan_snapshot` | `varchar(10)` | NULL | — |
| `pf_uan_snapshot` | `varchar(20)` | NULL | — |
| `esic_number_snapshot` | `varchar(30)` | NULL | — |
| `bank_verification_status_snapshot` | `varchar(30)` | NOT NULL | — |
| `bank_masked_snapshot` | `varchar(60)` | NULL | — |
| `payslip_storage_name` | `varchar(255)` | NULL | — |
| `payslip_checksum_sha256` | `varchar(64)` | NULL | — |
| `payslip_generated_at` | `timestamp with time zone` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_payroll_runs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `run_number` | `varchar(40)` | NOT NULL | — |
| `year` | `integer` | NOT NULL | — |
| `month` | `integer` | NOT NULL | — |
| `run_type` | `varchar(20)` | NOT NULL | — |
| `status` | `varchar(20)` | NOT NULL | — |
| `employee_count` | `integer` | NOT NULL | — |
| `total_gross_earnings` | `numeric(18, 2)` | NOT NULL | — |
| `total_employee_deductions` | `numeric(18, 2)` | NOT NULL | — |
| `total_advance_recoveries` | `numeric(18, 2)` | NOT NULL | — |
| `total_net_pay` | `numeric(18, 2)` | NOT NULL | — |
| `total_employer_contributions` | `numeric(18, 2)` | NOT NULL | — |
| `statutory_config_snapshot_jsonb` | `jsonb` | NOT NULL | — |
| `prepared_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `submitted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `submitted_at` | `timestamp with time zone` | NULL | — |
| `approved_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `approved_at` | `timestamp with time zone` | NULL | — |
| `approval_notes` | `text` | NULL | — |
| `paid_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `paid_at` | `timestamp with time zone` | NULL | — |
| `payment_date` | `date` | NULL | — |
| `payment_reference` | `varchar(120)` | NULL | — |
| `cancelled_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `cancelled_at` | `timestamp with time zone` | NULL | — |
| `cancel_reason` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_pt_slabs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `min_gross` | `numeric(18, 2)` | NOT NULL | — |
| `max_gross` | `numeric(18, 2)` | NULL | — |
| `monthly_tax` | `numeric(18, 2)` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |

### `hr_salary_structures`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `employee_id` | `uuid` | NOT NULL | FK -> `hr_employees.id` |
| `effective_from` | `date` | NOT NULL | — |
| `basic_salary` | `numeric(18, 2)` | NOT NULL | — |
| `dearness_allowance` | `numeric(18, 2)` | NOT NULL | — |
| `hra` | `numeric(18, 2)` | NOT NULL | — |
| `conveyance_allowance` | `numeric(18, 2)` | NOT NULL | — |
| `special_allowance` | `numeric(18, 2)` | NOT NULL | — |
| `other_fixed_allowance` | `numeric(18, 2)` | NOT NULL | — |
| `monthly_gross` | `numeric(18, 2)` | NOT NULL | — |
| `pf_applicable` | `boolean` | NOT NULL | — |
| `pf_capped_at_ceiling` | `boolean` | NOT NULL | — |
| `eps_eligible` | `boolean` | NOT NULL | — |
| `esic_applicable` | `boolean` | NOT NULL | — |
| `is_disabled_employee` | `boolean` | NOT NULL | — |
| `pt_applicable` | `boolean` | NOT NULL | — |
| `default_payout_mode` | `varchar(20)` | NOT NULL | — |
| `notes` | `text` | NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_shifts`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(30)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `start_time` | `varchar(5)` | NOT NULL | — |
| `end_time` | `varchar(5)` | NOT NULL | — |
| `is_overnight` | `boolean` | NOT NULL | — |
| `break_minutes` | `integer` | NOT NULL | — |
| `grace_minutes` | `integer` | NOT NULL | — |
| `late_marks_per_half_day` | `integer` | NOT NULL | — |
| `min_half_day_minutes` | `integer` | NOT NULL | — |
| `min_full_day_minutes` | `integer` | NOT NULL | — |
| `overtime_eligible` | `boolean` | NOT NULL | — |
| `overtime_threshold_minutes` | `integer` | NOT NULL | — |
| `is_default` | `boolean` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `hr_statutory_configs`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `epf_enabled` | `boolean` | NOT NULL | — |
| `epf_wage_ceiling` | `numeric(18, 2)` | NOT NULL | — |
| `eps_wage_ceiling` | `numeric(18, 2)` | NOT NULL | — |
| `epf_employee_rate` | `numeric(6, 4)` | NOT NULL | — |
| `epf_employer_rate` | `numeric(6, 4)` | NOT NULL | — |
| `eps_employer_rate` | `numeric(6, 4)` | NOT NULL | — |
| `edli_rate` | `numeric(6, 4)` | NOT NULL | — |
| `epf_admin_rate` | `numeric(6, 4)` | NOT NULL | — |
| `esic_enabled` | `boolean` | NOT NULL | — |
| `esic_wage_ceiling` | `numeric(18, 2)` | NOT NULL | — |
| `esic_disabled_wage_ceiling` | `numeric(18, 2)` | NOT NULL | — |
| `esic_employee_rate` | `numeric(6, 4)` | NOT NULL | — |
| `esic_employer_rate` | `numeric(6, 4)` | NOT NULL | — |
| `pt_enabled` | `boolean` | NOT NULL | — |
| `pt_state_code` | `varchar(10)` | NOT NULL | — |
| `apply_late_mark_penalty` | `boolean` | NOT NULL | — |
| `overtime_wage_basis` | `varchar(10)` | NOT NULL | — |
| `overtime_rate_multiplier` | `numeric(5, 2)` | NOT NULL | — |
| `holiday_work_multiplier` | `numeric(5, 2)` | NOT NULL | — |
| `week_off_work_multiplier` | `numeric(5, 2)` | NOT NULL | — |
| `tally_ledger_mapping_jsonb` | `jsonb` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

## Other Tables

```mermaid
erDiagram
  BOQ_LINES ||--o{ ESTIMATE_COST_LINES : "boq_line_id"
  BOQ_REVISIONS ||--o{ ESTIMATE_COST_LINES : "boq_revision_id"
  BRANDS ||--o{ ESTIMATE_COST_LINES : "brand_id_snapshot"
  COMPANIES ||--o{ COMPANY_HOLIDAYS : "company_id"
  COMPANIES ||--o{ COMPANY_UNIT_ALIASES : "company_id"
  COMPANIES ||--o{ DPR_STOCK_RESERVATIONS : "company_id"
  COMPANIES ||--o{ ESTIMATE_COST_LINES : "company_id"
  COMPANIES ||--o{ MARKET_SECTORS : "company_id"
  COMPANIES ||--o{ PURCHASE_COMPARISONS : "company_id"
  COMPANIES ||--o{ SERVICE_CATEGORIES : "company_id"
  COMPANIES ||--o{ SITES : "company_id"
  COMPANIES ||--o{ SITE_FLOORS : "company_id"
  COMPANIES ||--o{ SITE_RETURNS : "company_id"
  COMPANIES ||--o{ SITE_RETURN_LINES : "company_id"
  COMPANIES ||--o{ SITE_STRUCTURES : "company_id"
  CUSTOMERS ||--o{ SITES : "customer_id"
  DAILY_PROGRESS_REPORTS ||--o{ DPR_STOCK_RESERVATIONS : "daily_report_id"
  DAILY_REPORT_REVISIONS ||--o{ DPR_STOCK_RESERVATIONS : "daily_report_revision_id"
  ITEMS ||--o{ DPR_STOCK_RESERVATIONS : "item_id"
  ITEMS ||--o{ SITE_RETURN_LINES : "item_id"
  ITEM_BRAND_OFFERINGS ||--o{ DPR_STOCK_RESERVATIONS : "brand_offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ ESTIMATE_COST_LINES : "offering_id"
  ITEM_BRAND_OFFERINGS ||--o{ SITE_RETURN_LINES : "brand_offering_id"
  ITEM_RATE_VERSIONS ||--o{ ESTIMATE_COST_LINES : "rate_version_id"
  PROCUREMENT_RFQS ||--o{ PURCHASE_COMPARISONS : "rfq_id"
  PROJECTS ||--o{ DPR_STOCK_RESERVATIONS : "project_id"
  PROJECTS ||--o{ SITE_RETURNS : "project_id"
  SITES ||--o{ SITE_FLOORS : "site_id"
  SITES ||--o{ SITE_STRUCTURES : "site_id"
  SITE_RETURNS ||--o{ SITE_RETURN_LINES : "site_return_id"
  SITE_STRUCTURES ||--o{ SITE_FLOORS : "structure_id"
  STOCK_LOCATIONS ||--o{ SITE_RETURNS : "site_location_id"
  UNITS ||--o{ COMPANY_UNIT_ALIASES : "unit_id"
  USERS ||--o{ COMPANY_HOLIDAYS : "created_by_user_id"
  USERS ||--o{ COMPANY_HOLIDAYS : "updated_by_user_id"
  USERS ||--o{ COMPANY_UNIT_ALIASES : "created_by_user_id"
  USERS ||--o{ MARKET_SECTORS : "created_by_user_id"
  USERS ||--o{ SERVICE_CATEGORIES : "created_by_user_id"
  USERS ||--o{ SITES : "created_by_user_id"
  USERS ||--o{ SITES : "layout_verified_by_user_id"
  USERS ||--o{ SITE_FLOORS : "created_by_user_id"
  USERS ||--o{ SITE_RETURNS : "accepted_by_user_id"
  USERS ||--o{ SITE_RETURNS : "rejected_by_user_id"
  USERS ||--o{ SITE_RETURNS : "submitted_by_user_id"
  USERS ||--o{ SITE_STRUCTURES : "created_by_user_id"
  WAREHOUSES ||--o{ SITE_RETURNS : "warehouse_id"
```

### `company_holidays`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `holiday_date` | `date` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `holiday_type` | `varchar(30)` | NOT NULL | — |
| `is_active` | `boolean` | NOT NULL | — |
| `notes` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `updated_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `company_unit_aliases`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `alias_normalized` | `varchar(60)` | NOT NULL | — |
| `unit_id` | `uuid` | NOT NULL | FK -> `units.id` |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `dpr_stock_reservations`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `daily_report_id` | `uuid` | NOT NULL | FK -> `daily_progress_reports.id` |
| `daily_report_revision_id` | `uuid` | NOT NULL | FK -> `daily_report_revisions.id` |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quantity` | `numeric(14, 4)` | NOT NULL | — |
| `status` | `dpr_stock_reservation_status` | NOT NULL | — |
| `consumed_at` | `timestamp with time zone` | NULL | — |
| `released_at` | `timestamp with time zone` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `estimate_cost_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `boq_revision_id` | `uuid` | NOT NULL | FK -> `boq_revisions.id` |
| `boq_line_id` | `uuid` | NULL | FK -> `boq_lines.id` |
| `line_number` | `integer` | NOT NULL | — |
| `category` | `estimate_cost_category` | NOT NULL | — |
| `description` | `varchar(300)` | NOT NULL | — |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `unit_rate` | `numeric(18, 2)` | NOT NULL | — |
| `line_total` | `numeric(20, 2)` | NOT NULL | — |
| `rate_version_id` | `uuid` | NULL | FK -> `item_rate_versions.id` |
| `offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `brand_id_snapshot` | `uuid` | NULL | FK -> `brands.id` |
| `brand_name_snapshot` | `varchar(120)` | NULL | — |
| `manufacturer_model_snapshot` | `varchar(120)` | NULL | — |
| `manufacturer_sku_snapshot` | `varchar(100)` | NULL | — |
| `is_preferred_offering_snapshot` | `boolean` | NOT NULL | — |
| `supply_rate` | `numeric(18, 4)` | NULL | — |
| `labour_rate` | `numeric(18, 4)` | NULL | — |
| `miscellaneous_rate` | `numeric(18, 4)` | NULL | — |
| `markup_percent` | `numeric(7, 4)` | NULL | — |
| `markup_amount` | `numeric(18, 4)` | NULL | — |
| `quoted_unit_rate` | `numeric(18, 4)` | NULL | — |
| `notes` | `varchar(1000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `market_sectors`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(40)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `name_normalized` | `varchar(120)` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `purchase_comparisons`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `rfq_id` | `uuid` | NOT NULL | FK -> `procurement_rfqs.id` |
| `status` | `purchase_comparison_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `service_categories`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `code` | `varchar(40)` | NOT NULL | — |
| `name` | `varchar(120)` | NOT NULL | — |
| `name_normalized` | `varchar(120)` | NOT NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `site_floors`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `site_id` | `uuid` | NOT NULL | FK -> `sites.id` |
| `structure_id` | `uuid` | NOT NULL | FK -> `site_structures.id` |
| `name` | `text` | NOT NULL | — |
| `name_normalized` | `text` | NOT NULL | — |
| `floor_type` | `text` | NOT NULL | — |
| `level_index` | `integer` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `status` | `text` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `site_return_lines`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `site_return_id` | `uuid` | NOT NULL | FK -> `site_returns.id` |
| `line_number` | `integer` | NOT NULL | — |
| `item_id` | `uuid` | NOT NULL | FK -> `items.id` |
| `brand_offering_id` | `uuid` | NULL | FK -> `item_brand_offerings.id` |
| `quantity` | `numeric(18, 4)` | NOT NULL | — |
| `return_condition` | `site_return_line_condition` | NOT NULL | — |
| `damage_notes` | `varchar(1000)` | NULL | — |
| `condition_notes` | `varchar(1000)` | NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |

### `site_returns`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `return_number` | `varchar(50)` | NOT NULL | — |
| `project_id` | `uuid` | NOT NULL | FK -> `projects.id` |
| `warehouse_id` | `uuid` | NOT NULL | FK -> `warehouses.id` |
| `site_location_id` | `uuid` | NOT NULL | FK -> `stock_locations.id` |
| `status` | `site_return_status` | NOT NULL | — |
| `submitted_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `submitted_at` | `timestamp with time zone` | NOT NULL | — |
| `accepted_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `accepted_at` | `timestamp with time zone` | NULL | — |
| `rejected_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `rejected_at` | `timestamp with time zone` | NULL | — |
| `rejection_reason` | `varchar(1000)` | NULL | — |
| `reason` | `varchar(1000)` | NOT NULL | — |
| `notes` | `varchar(2000)` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `site_structures`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `site_id` | `uuid` | NOT NULL | FK -> `sites.id` |
| `name` | `text` | NOT NULL | — |
| `name_normalized` | `text` | NOT NULL | — |
| `structure_type` | `text` | NOT NULL | — |
| `sort_order` | `integer` | NOT NULL | — |
| `status` | `text` | NOT NULL | — |
| `notes` | `text` | NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |

### `sites`

| Column | SQL Type | Nullable | Key / Reference |
| --- | --- | --- | --- |
| `id` | `uuid` | NOT NULL | PK |
| `company_id` | `uuid` | NOT NULL | FK -> `companies.id` |
| `customer_id` | `uuid` | NOT NULL | FK -> `customers.id` |
| `name` | `varchar(120)` | NOT NULL | — |
| `address_line_1` | `varchar(200)` | NOT NULL | — |
| `address_line_2` | `varchar(200)` | NULL | — |
| `city` | `varchar(100)` | NOT NULL | — |
| `state` | `varchar(100)` | NULL | — |
| `postal_code` | `varchar(20)` | NULL | — |
| `country` | `varchar(100)` | NULL | — |
| `site_type` | `text` | NOT NULL | — |
| `layout_status` | `text` | NOT NULL | — |
| `layout_verified_by_user_id` | `uuid` | NULL | FK -> `users.id` |
| `layout_verified_at` | `timestamp with time zone` | NULL | — |
| `status` | `master_status` | NOT NULL | — |
| `row_version` | `integer` | NOT NULL | — |
| `created_by_user_id` | `uuid` | NOT NULL | FK -> `users.id` |
| `created_at` | `timestamp with time zone` | NOT NULL | — |
| `updated_at` | `timestamp with time zone` | NOT NULL | — |
