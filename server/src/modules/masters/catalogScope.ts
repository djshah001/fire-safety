import { eq } from 'drizzle-orm';
import { items } from '../../infrastructure/database/schema/masters.js';

export const CATALOG_SCOPES = ['master', 'draft_custom'] as const;
export type CatalogScope = (typeof CATALOG_SCOPES)[number];

/**
 * Shared Drizzle predicate isolating general Master Catalog pickers, exports,
 * procurement/inventory/AMC selectors, and BOQ item search from unresolved
 * `draft_custom` items created during external BOQ Excel imports.
 */
export function isMasterCatalogItemCondition() {
  return eq(items.catalogScope, 'master');
}
