import { activeCompanyProfile } from '../../config/profiles/index.js';
import { hasCompanyAmcVisibility, resolveAllowedAmcContractIds } from '../amc/amcScope.js';
import { csrfCookieName, hasCompanyPermission, hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { crmAccess } from '../crm/crm.service.js';
import { hasCompanyFinanceVisibility } from '../finance/financeScope.js';
import { hasCompanyStoreVisibility } from '../inventory/inventoryScope.js';
import {
  platformRepository,
  type ScopeContext,
} from './platform.repository.js';
import type { SearchEntityType } from './platform.schemas.js';

function needsAmcContractList(principal: AuthenticatedPrincipal): boolean {
  if (!activeCompanyProfile.enabledModules.amc) return false;
  if (hasCompanyAmcVisibility(principal)) return false;
  return (
    hasPermission(principal, 'amc.contract.read') ||
    hasPermission(principal, 'amc.visit.read') ||
    hasPermission(principal, 'amc.ticket.read')
  );
}

async function buildScopeContext(
  principal: AuthenticatedPrincipal,
  resolveAmcIds: boolean,
): Promise<ScopeContext> {
  const companyAmcVisibility = hasCompanyAmcVisibility(principal);
  const allowedAmcContractIds =
    resolveAmcIds && needsAmcContractList(principal)
      ? await resolveAllowedAmcContractIds(principal)
      : companyAmcVisibility
        ? null
        : [];
  return {
    companyId: principal.companyId,
    userId: principal.userId,
    isAdmin: hasCompanyPermission(principal, 'system.access.all'),
    permissions: new Set(principal.grants.map((g) => g.permissionCode)),
    enabledModules: { ...activeCompanyProfile.enabledModules },
    crm: crmAccess(principal),
    companyFinanceVisibility: hasCompanyFinanceVisibility(principal),
    companyStoreVisibility: hasCompanyStoreVisibility(principal),
    companyAmcVisibility,
    allowedAmcContractIds,
  };
}

export class PlatformService {
  async getBootstrap(principal: AuthenticatedPrincipal | null) {
    const { company, settings } = await platformRepository.getBootstrapBranding(
      principal?.companyId,
    );
    const companyName =
      settings?.legalName?.trim() ||
      settings?.tradeName?.trim() ||
      company?.name?.trim() ||
      activeCompanyProfile.defaults.defaultLegalName;
    const tradeName =
      settings?.tradeName?.trim() ||
      settings?.legalName?.trim() ||
      company?.name?.trim() ||
      activeCompanyProfile.defaults.defaultTradeName;
    const hasLogo = Boolean(settings?.logoStorageName);
    const updatedMs = settings && 'updatedAt' in settings && settings.updatedAt
      ? new Date(settings.updatedAt as string | Date).getTime()
      : null;
    const logoUrl = hasLogo
      ? updatedMs
        ? `/api/v1/platform/logo?v=${updatedMs}`
        : '/api/v1/platform/logo'
      : null;
    const base = {
      companyName,
      tradeName,
      tagline: settings?.tagline?.trim() || null,
      profileKey: activeCompanyProfile.key,
      themeKey: activeCompanyProfile.themeKey,
      hasLogo,
      logoUrl,
      csrfCookieName,
    };
    if (!principal) {
      return base;
    }
    return {
      ...base,
      enabledModules: { ...activeCompanyProfile.enabledModules },
      workWeekDays: [...activeCompanyProfile.workWeekDays],
      capabilities: {
        hasLogo: base.hasLogo,
        isProductionCommercialEnabled: Boolean(settings?.isProductionCommercialEnabled),
      },
    };
  }

  async getPublicLogoStorageName(companyId?: string): Promise<string | null> {
    const { settings } = await platformRepository.getBootstrapBranding(companyId);
    return settings?.logoStorageName ?? null;
  }

  async search(
    principal: AuthenticatedPrincipal,
    query: string,
    types: SearchEntityType[],
  ) {
    const wantsAmc = types.includes('amc_contracts') || types.includes('sites');
    return platformRepository.globalSearch(
      await buildScopeContext(principal, wantsAmc),
      query,
      types,
    );
  }

  async listPendingApprovals(
    principal: AuthenticatedPrincipal,
    moduleFilter: 'all' | 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc' | 'hr',
    limit: number,
  ) {
    const wantsAmc = moduleFilter === 'all' || moduleFilter === 'amc';
    return platformRepository.listPendingApprovals(
      await buildScopeContext(principal, wantsAmc),
      moduleFilter,
      limit,
    );
  }

  async getDashboardSummary(principal: AuthenticatedPrincipal) {
    return platformRepository.getDashboardSummary(
      await buildScopeContext(principal, true),
    );
  }

  async handleMessagingWebhook(
    provider: string,
    payload: {
      providerMessageId?: string;
      messageId?: string;
      requestId?: string;
      request_id?: string;
      status?: string;
      event?: string;
      reason?: string;
      error?: string;
      errorMessage?: string;
      deliveredAt?: string;
    },
    rawPayload: Record<string, unknown>,
  ) {
    return platformRepository.recordMessagingWebhook(provider, payload, rawPayload);
  }
}

export const platformService = new PlatformService();
